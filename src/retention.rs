use serde_json::{Value, json};
use sqlx::PgPool;

const DAY: i64 = 86_400;
const BATCH: i64 = 1000;

pub fn dry_run(args: &[String]) -> Result<bool, &'static str> {
    match args {
        [] => Ok(false),
        [flag] if flag == "--dry-run" => Ok(true),
        _ => Err("Usage: aegis purge [--dry-run]"),
    }
}

struct Cutoffs {
    now: i64,
    rejected: i64,
    history: i64,
    usage: i64,
    devices: i64,
    refresh: i64,
    team_invites: i64,
    team_posts: i64,
    team_messages: i64,
}

impl Cutoffs {
    fn new(now: i64) -> Self {
        Self {
            now,
            rejected: now - 30 * DAY,
            history: now - 90 * DAY,
            usage: now.div_euclid(DAY) - 7,
            devices: now - 365 * DAY,
            refresh: now - 30 * DAY,
            team_invites: now - 30 * DAY,
            team_posts: now - 30 * DAY,
            team_messages: now - 365 * DAY,
        }
    }
}

// Identifiers and predicates are fixed here. Bind only the cutoff and batch size.
// Use ctid within one statement for tables without a single-column primary key.
const SESSIONS: &str = "expires_at <= $1";
const FAILURES: &str = "locked_until <= $1 AND updated_at < $1::bigint - 15 * 60";
const HOLDS: &str = "release_at <= $1";
const PROFILES: &str = "status = 'rejected' AND updated < $1";
const REPORTS: &str = "status = 'resolved' AND purge_after < $1 AND NOT EXISTS
    (SELECT 1 FROM unsettled_bookings p WHERE p.request_id=reports.request_id)";
const USAGE: &str = "day < $1";
const DEVICES: &str = "updated_at < to_timestamp($1::bigint)";
// Expiry is created + 14 days. Account closure cascades immediately.
const TEAM_END: &str = "coalesce(decided, created + 1209600)";
const TEAM_IDLE: &str = "sent_at < $1 AND NOT EXISTS (
    SELECT 1 FROM team_messages recent WHERE recent.invite = team_messages.invite
    AND recent.sent_at >= $1)";
const AUDIT: &str = "at < extract(epoch FROM ((to_timestamp($1::bigint) AT TIME ZONE 'UTC'
                    - interval '2 years') AT TIME ZONE 'UTC'))::bigint";
// Aegis refreshes the row whenever it is opened on that device.
const PUSH: &str = "updated < $1";
const LOG: &str = "changed_at < ((to_timestamp($1::bigint) AT TIME ZONE 'UTC'
                   - interval '12 months') AT TIME ZONE 'UTC')";

async fn sweep(
    db: &PgPool,
    preview: bool,
    table: &str,
    key: &str,
    order: &str,
    filter: &str,
    cutoff: i64,
) -> Result<i64, sqlx::Error> {
    if preview {
        return sqlx::query_scalar(&format!("SELECT count(*) FROM {table} WHERE {filter}"))
            .bind(cutoff)
            .fetch_one(db)
            .await;
    }
    let sql = format!(
        "WITH batch AS MATERIALIZED (
             SELECT {key} FROM {table} WHERE {filter}
             ORDER BY {order} LIMIT $2 FOR UPDATE SKIP LOCKED)
         DELETE FROM {table} t USING batch b WHERE t.{key} = b.{key}"
    );
    let mut total = 0;
    loop {
        // A single statement in autocommit gives each batch its own transaction.
        let n = sqlx::query(&sql)
            .bind(cutoff)
            .bind(BATCH)
            .execute(db)
            .await?
            .rows_affected() as i64;
        total += n;
        if n < BATCH {
            return Ok(total);
        }
    }
}

// Seek past retained requests. Lock parents first to exclude new FK references,
// then check reports in a fresh READ COMMITTED snapshot before touching chat.
const ROOMS: &str = "SELECT id, coalesce(completed_at,expires,slot,created) FROM coach_requests r
    WHERE (coalesce(completed_at,expires,slot,created), id) > ($1, $2) AND coalesce(completed_at,expires,slot,created) <= $3
    AND NOT EXISTS (SELECT 1 FROM unsettled_bookings p WHERE p.request_id=r.id)
    AND NOT EXISTS (SELECT 1 FROM reports WHERE request_id = r.id AND status = 'open')
    AND (EXISTS (SELECT 1 FROM session_messages WHERE room = r.id)
         OR EXISTS (SELECT 1 FROM reserved_slots WHERE request_id = r.id)
         OR (NOT EXISTS (SELECT 1 FROM reviews WHERE request_id = r.id)
             AND NOT EXISTS (SELECT 1 FROM player_reviews WHERE request_id = r.id)
             AND NOT EXISTS (SELECT 1 FROM reports WHERE request_id = r.id)))
    ORDER BY coalesce(completed_at,expires,slot,created), id LIMIT 500 FOR UPDATE SKIP LOCKED";
const CHILDREN: &str = "WITH eligible AS (
        SELECT id FROM coach_requests r WHERE id = ANY($1)
        AND NOT EXISTS (SELECT 1 FROM unsettled_bookings p WHERE p.request_id=r.id)
        AND NOT EXISTS (SELECT 1 FROM reports WHERE request_id = r.id AND status = 'open')
    ), chat AS MATERIALIZED (
        SELECT seq FROM session_messages WHERE room IN (SELECT id FROM eligible)
        LIMIT $2 FOR UPDATE SKIP LOCKED
    ), holds AS MATERIALIZED (
        SELECT request_id, account_id, slot FROM reserved_slots
        WHERE request_id IN (SELECT id FROM eligible) LIMIT $2 FOR UPDATE SKIP LOCKED
    ), messages AS (
        DELETE FROM session_messages m USING chat c WHERE m.seq = c.seq RETURNING 1
    ), slots AS (
        DELETE FROM reserved_slots s USING holds h
        WHERE s.request_id = h.request_id AND s.account_id = h.account_id AND s.slot=h.slot RETURNING 1
    ) SELECT (SELECT count(*) FROM messages), (SELECT count(*) FROM slots)";

// Never rely on cascades for a large room or for children skipped under lock.
// Keep only the purged unit total for later listing restoration. The live
// profile already includes these units and must not count them again.
const REQUESTS: &str = "WITH removed AS (
    DELETE FROM coach_requests r WHERE id = ANY($1)
    AND NOT EXISTS (SELECT 1 FROM unsettled_bookings p WHERE p.request_id=r.id)
    AND NOT EXISTS (SELECT 1 FROM reports WHERE request_id = r.id)
    AND NOT EXISTS (SELECT 1 FROM reviews WHERE request_id = r.id)
    AND NOT EXISTS (SELECT 1 FROM player_reviews WHERE request_id = r.id)
    AND NOT EXISTS (SELECT 1 FROM session_messages WHERE room = r.id)
    AND NOT EXISTS (SELECT 1 FROM reserved_slots WHERE request_id = r.id)
    RETURNING coach_id,units_done
), archived AS (
    UPDATE account_users SET archived_units=archived_units+t.units
    FROM (SELECT coach_id,sum(units_done) units FROM removed WHERE units_done>0 GROUP BY coach_id) t
    WHERE id=t.coach_id AND username_key IS NOT NULL
) SELECT count(*) FROM removed";

async fn history(db: &PgPool, cutoff: i64) -> Result<(i64, i64, i64), sqlx::Error> {
    let mut totals = (0, 0, 0);
    let mut cursor = (i64::MIN, String::new());
    loop {
        let mut tx = db.begin().await?;
        let rows: Vec<(String, i64)> = sqlx::query_as(ROOMS)
            .bind(cursor.0)
            .bind(&cursor.1)
            .bind(cutoff)
            .fetch_all(&mut *tx)
            .await?;
        let Some((id, slot)) = rows.last() else {
            tx.commit().await?;
            return Ok(totals);
        };
        let ids: Vec<_> = rows.iter().map(|(id, _)| id.as_str()).collect();
        let (messages, slots): (i64, i64) = sqlx::query_as(CHILDREN)
            .bind(&ids)
            .bind(BATCH)
            .fetch_one(&mut *tx)
            .await?;
        let requests: i64 = sqlx::query_scalar(REQUESTS)
            .bind(&ids)
            .fetch_one(&mut *tx)
            .await?;
        tx.commit().await?;
        totals.0 += requests;
        totals.1 += messages;
        totals.2 += slots;
        if messages < BATCH && slots < BATCH {
            cursor = (*slot, id.clone());
        }
    }
}

const PLACEHOLDERS: &str = "SELECT id FROM account_users
    WHERE username_key IS NULL AND id > $1 ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED";
const UNUSED: &str = "u.username_key IS NULL AND u.username = 'Deleted account'
    AND NOT EXISTS (SELECT 1 FROM coach_requests WHERE coach_id = u.id OR player_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM reports WHERE reporter = u.id OR target = u.id)
    AND NOT EXISTS (SELECT 1 FROM reviews WHERE player = u.id OR coach = u.id)
    AND NOT EXISTS (SELECT 1 FROM player_reviews WHERE player = u.id OR seller = u.id)
    AND NOT EXISTS (SELECT 1 FROM session_messages WHERE sender = u.id)
    AND NOT EXISTS (SELECT 1 FROM reserved_slots WHERE account_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker = u.id OR blocked = u.id)
    AND NOT EXISTS (SELECT 1 FROM coach_profiles WHERE account_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM account_sessions WHERE account_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM verification_log WHERE account_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM ai_usage WHERE account_id = u.id)";

async fn placeholders(db: &PgPool) -> Result<i64, sqlx::Error> {
    let sql = format!("DELETE FROM account_users u WHERE id = ANY($1) AND {UNUSED}");
    let mut after = String::new();
    let mut total = 0;
    loop {
        let mut tx = db.begin().await?;
        let ids: Vec<String> = sqlx::query_scalar(PLACEHOLDERS)
            .bind(&after)
            .bind(BATCH)
            .fetch_all(&mut *tx)
            .await?;
        if let Some(last) = ids.last() {
            after.clone_from(last);
            total += sqlx::query(&sql)
                .bind(&ids)
                .execute(&mut *tx)
                .await?
                .rows_affected() as i64;
        }
        tx.commit().await?;
        if ids.len() < BATCH as usize {
            return Ok(total);
        }
    }
}

// Project the rows left by earlier sweeps. Counting only today's orphans would
// miss placeholders freed by this run. Inline the filters for indexed probes.
const PREVIEW: &str = "WITH
    reports AS NOT MATERIALIZED (
        SELECT reporter, target, request_id, status FROM public.reports
        WHERE status = 'open' OR purge_after >= $2 OR EXISTS
            (SELECT 1 FROM unsettled_bookings p WHERE p.request_id=reports.request_id)),
    expired AS NOT MATERIALIZED (
        SELECT id FROM public.coach_requests r WHERE coalesce(completed_at,expires,slot,created) <= $1
        AND NOT EXISTS (SELECT 1 FROM unsettled_bookings p WHERE p.request_id=r.id)
        AND NOT EXISTS (SELECT 1 FROM reports WHERE request_id = r.id AND status = 'open')),
    coach_requests AS NOT MATERIALIZED (
        SELECT coach_id,player_id,offer_id FROM public.coach_requests r WHERE coalesce(completed_at,expires,slot,created) > $1
        OR EXISTS (SELECT 1 FROM unsettled_bookings p WHERE p.request_id=r.id)
        OR EXISTS (SELECT 1 FROM reports WHERE request_id = r.id)
        OR EXISTS (SELECT 1 FROM reviews WHERE request_id = r.id)
        OR EXISTS (SELECT 1 FROM player_reviews WHERE request_id = r.id)),
    session_messages AS NOT MATERIALIZED (
        SELECT sender FROM public.session_messages m
        WHERE NOT EXISTS (SELECT 1 FROM expired WHERE id = m.room)),
    reserved_slots AS NOT MATERIALIZED (
        SELECT account_id FROM public.reserved_slots s
        WHERE NOT EXISTS (SELECT 1 FROM expired WHERE id = s.request_id)),
    account_sessions AS NOT MATERIALIZED (
        SELECT account_id FROM public.account_sessions WHERE expires_at > $2),
    coach_profiles AS NOT MATERIALIZED (
        SELECT account_id FROM public.coach_profiles WHERE status <> 'rejected' OR updated >= $3),
    ai_usage AS NOT MATERIALIZED (SELECT account_id FROM public.ai_usage WHERE day >= $4),
    verification_log AS NOT MATERIALIZED (
        SELECT account_id FROM public.verification_log WHERE changed_at >=
            ((to_timestamp($2::bigint) AT TIME ZONE 'UTC' - interval '12 months') AT TIME ZONE 'UTC'))
    SELECT
        (SELECT count(*) FROM expired e
         WHERE NOT EXISTS (SELECT 1 FROM reports WHERE request_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM reviews WHERE request_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM player_reviews WHERE request_id = e.id)),
        (SELECT count(*) FROM public.session_messages WHERE room IN (SELECT id FROM expired)),
        (SELECT count(*) FROM public.reserved_slots WHERE request_id IN (SELECT id FROM expired)),";

async fn expire(db: &PgPool, preview: bool, now: i64) -> Result<i64, sqlx::Error> {
    if preview {
        return sqlx::query_scalar(
            "SELECT count(*) FROM coach_requests WHERE status='accepted' AND expires<=$1",
        )
        .bind(now)
        .fetch_one(db)
        .await;
    }
    let mut total = 0;
    loop {
        let n = sqlx::query(
            "UPDATE coach_requests SET status='expired' WHERE id IN
            (SELECT id FROM coach_requests WHERE status='accepted' AND expires<=$1
             ORDER BY expires,id LIMIT $2 FOR UPDATE SKIP LOCKED)",
        )
        .bind(now)
        .bind(BATCH)
        .execute(db)
        .await?
        .rows_affected() as i64;
        total += n;
        if n < BATCH {
            return Ok(total);
        }
    }
}

pub async fn purge(db: &PgPool, preview: bool) -> Result<Value, sqlx::Error> {
    let now = sqlx::query_scalar("SELECT floor(extract(epoch FROM now()))::bigint")
        .fetch_one(db)
        .await?;
    let c = Cutoffs::new(now);
    let mut counts = json!({"expired_orders":expire(db,preview,now).await?});
    let revealed: i64 = if preview {
        sqlx::query_scalar(
            "SELECT count(*) FROM coach_requests WHERE review_pending AND review_deadline <= $1",
        )
        .bind(now)
        .fetch_one(db)
        .await?
    } else {
        let mut total = 0;
        loop {
            let n = crate::coaches::reveal_due(db, now, BATCH).await?;
            total += n;
            if n < BATCH {
                break total;
            }
        }
    };
    counts["review_orders"] = revealed.into();
    let ended = format!("status <> 'accepted' AND {TEAM_END} < $1");
    for (table, key, order, filter, cutoff) in [
        (
            "account_sessions",
            "token_hash",
            "expires_at",
            SESSIONS,
            c.now,
        ),
        (
            "account_refresh_tokens",
            "id",
            "least(expires, revoked)",
            "least(expires, revoked) <= $1",
            c.refresh,
        ),
        (
            "account_login_failures",
            "username_key",
            "updated_at",
            FAILURES,
            c.now,
        ),
        ("deleted_usernames", "name_hash", "release_at", HOLDS, c.now),
        (
            "coach_profiles",
            "account_id",
            "updated",
            PROFILES,
            c.rejected,
        ),
        ("reports", "id", "purge_after", REPORTS, c.now),
        ("staff_actions", "id", "at,id", AUDIT, c.now),
        (
            "recon_runs",
            "id",
            "checked_at,id",
            "checked_at < extract(epoch FROM ((to_timestamp($1::bigint) AT TIME ZONE 'Asia/Kolkata'
                - interval '8 years') AT TIME ZONE 'Asia/Kolkata'))::bigint",
            c.now,
        ),
        (
            "suspended_refresh",
            "fingerprint",
            "expires",
            "expires <= $1",
            c.now,
        ),
        ("verification_log", "ctid", "changed_at", LOG, c.now),
        (
            "payment_events",
            "ctid",
            "received_at",
            "received_at < $1",
            c.now - 180 * DAY,
        ),
        (
            "coach_strikes",
            "id",
            "created",
            "created < $1",
            c.now - 90 * DAY,
        ),
        ("waitlist", "ctid", "expires", "expires <= $1", c.now),
        (
            "google_logins",
            "state_hash",
            "expires",
            "expires <= $1",
            c.now,
        ),
        ("notices", "id", "created", "created < $1", c.now - 30 * DAY),
        // The sender clears these itself; this covers servers with alerts turned off.
        ("push_queue", "id", "created", "created < $1", c.now - DAY),
        ("push_devices", "id", "updated", PUSH, c.now - 60 * DAY),
        ("ai_usage", "actor", "day", USAGE, c.usage),
        ("player_devices", "id", "updated_at", DEVICES, c.devices),
        ("team_invites", "id", TEAM_END, &ended, c.team_invites),
        ("team_posts", "id", "expires", "expires < $1", c.team_posts),
        (
            "team_messages",
            "seq",
            "sent_at",
            TEAM_IDLE,
            c.team_messages,
        ),
    ] {
        counts[table] = sweep(db, preview, table, key, order, filter, cutoff)
            .await?
            .into();
    }
    let (requests, messages, slots, users, offers) = if preview {
        let sql = format!(
            "{PREVIEW} (SELECT count(*) FROM account_users u WHERE {UNUSED}),
            (SELECT count(*) FROM offers f WHERE NOT active AND updated<$3
             AND EXISTS(SELECT 1 FROM coach_profiles WHERE account_id=f.seller)
             AND NOT EXISTS(SELECT 1 FROM coach_requests WHERE offer_id=f.id))"
        );
        sqlx::query_as(&sql)
            .bind(c.history)
            .bind(c.now)
            .bind(c.rejected)
            .bind(c.usage)
            .fetch_one(db)
            .await?
    } else {
        let (requests, messages, slots) = history(db, c.history).await?;
        let offers = sweep(
            db,
            false,
            "offers",
            "id",
            "updated",
            "NOT active AND updated<$1
            AND NOT EXISTS(SELECT 1 FROM coach_requests WHERE offer_id=offers.id)",
            c.rejected,
        )
        .await?;
        (requests, messages, slots, placeholders(db).await?, offers)
    };
    counts["offers"] = offers.into();
    counts["coach_requests"] = requests.into();
    counts["session_messages"] = messages.into();
    counts["reserved_slots"] = slots.into();
    counts["account_users"] = users.into();
    Ok(counts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn purge_accepts_only_one_optional_flag() {
        assert_eq!(dry_run(&[]), Ok(false));
        assert_eq!(dry_run(&["--dry-run".into()]), Ok(true));
        for arg in ["", "dry-run", "--dry_run", "--help"] {
            assert!(dry_run(&[arg.into()]).is_err());
        }
        assert!(dry_run(&["--dry-run".into(), "--dry-run".into()]).is_err());
        assert!(dry_run(&["--dry-run".into(), "extra".into()]).is_err());
    }

    #[test]
    fn elapsed_days_preserve_time_of_day() {
        let c = Cutoffs::new(400 * DAY + 123);
        assert_eq!(c.rejected, 370 * DAY + 123);
        assert_eq!(c.history, 310 * DAY + 123);
        assert_eq!(c.devices, 35 * DAY + 123);
        assert_eq!(c.refresh, 370 * DAY + 123);
    }

    #[test]
    fn team_windows_start_at_decision_or_expiry_and_last_message() {
        let c = Cutoffs::new(400 * DAY + 123);
        assert_eq!(c.team_invites, 370 * DAY + 123);
        assert_eq!(c.team_posts, 370 * DAY + 123);
        assert_eq!(c.team_invites - 14 * DAY, 356 * DAY + 123);
        assert_eq!(c.team_messages, 35 * DAY + 123);
    }

    #[test]
    fn usage_cutoff_changes_at_utc_midnight() {
        assert_eq!(Cutoffs::new(20 * DAY - 1).usage, 12);
        assert_eq!(Cutoffs::new(20 * DAY).usage, 13);
    }
}
