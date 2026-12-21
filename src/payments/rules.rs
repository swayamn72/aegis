//! Capacity applies to both the free and paid paths. All claimants lock
//! coach_profiles before the separate count statement (fresh snapshot).
use super::{Mode, payments_mode};
use sqlx::PgConnection;
use std::collections::HashMap;

type Fail = (u16, &'static str);
const DB: Fail = (503, "Service temporarily unavailable.");
const DAY: i64 = 86_400;
const IST: i64 = 19_800;
const DAILY: &str = "is fully booked for that day.";
const WEEKLY: &str = "is fully booked for that week.";
const ACTIVE: &str = "is fully booked for active orders.";

fn boundaries(slot: i64) -> (i64, i64) {
    let days = (slot + IST).div_euclid(DAY);
    let midnight = days * DAY - IST;
    // 1970-01-01 was a Thursday.
    (midnight, midnight - (days + 3).rem_euclid(7) * DAY)
}

pub fn loss(message: &str) -> Option<&'static str> {
    match message {
        DAILY => Some("day"),
        WEEKLY => Some("week"),
        ACTIVE => Some("orders"),
        _ => None,
    }
}

pub fn message(tag: &str, reason: &str) -> String {
    let suffix = match reason {
        "day" => DAILY,
        "week" => WEEKLY,
        _ => ACTIVE,
    };
    format!("@{tag} {suffix}")
}

#[derive(sqlx::FromRow, Default)]
struct Capacity {
    coach: String,
    slot: Option<i64>,
    max_per_day: Option<i32>,
    max_per_week: Option<i32>,
    max_active_orders: Option<i32>,
    daily: i64,
    weekly: i64,
    active: i64,
}

impl Capacity {
    fn full(&self) -> Option<&'static str> {
        let reached = |n, limit: Option<i32>| limit.is_some_and(|l| n >= i64::from(l));
        if self.slot.is_none() {
            reached(self.active, self.max_active_orders).then_some(ACTIVE)
        } else if reached(self.daily, self.max_per_day) {
            Some(DAILY)
        } else {
            reached(self.weekly, self.max_per_week).then_some(WEEKLY)
        }
    }
}

// Each probe stops at the largest configurable limit. No query per card
// or per time. The null slot probes active unscheduled orders once per coach.
async fn loads(
    conn: &mut PgConnection,
    targets: &[(&str, Option<i64>)],
    now: i64,
) -> Result<Vec<Capacity>, Fail> {
    let (coaches, slots): (Vec<_>, Vec<_>) = targets.iter().copied().unzip();
    let (days, weeks): (Vec<_>, Vec<_>) = slots
        .iter()
        .map(|s| boundaries(s.unwrap_or_default()))
        .unzip();
    let count = |start: &str, width: i64, limit: i32| {
        format!("(SELECT count(*) FROM (
        (SELECT 1 FROM coach_requests WHERE coach_id=t.coach AND status IN ('accepted','completed')
          AND slot>=t.{start} AND slot<t.{start}+{width} LIMIT {limit})
        UNION ALL
        (SELECT 1 FROM payments WHERE $5 AND coach=t.coach AND status='captured' AND request_id IS NULL
          AND slot>=t.{start} AND slot<t.{start}+{width} LIMIT {limit})
        ) claimed)")
    };
    let sql = format!(
        "SELECT t.coach,t.slot,p.max_per_day,p.max_per_week,p.max_active_orders,
        CASE WHEN t.slot IS NOT NULL AND max_per_day IS NOT NULL THEN {} ELSE 0 END AS daily,
        CASE WHEN t.slot IS NOT NULL AND max_per_week IS NOT NULL THEN {} ELSE 0 END AS weekly,
        CASE WHEN t.slot IS NULL AND max_active_orders IS NOT NULL THEN
          (SELECT count(*) FROM (SELECT 1 FROM coach_requests WHERE coach_id=t.coach
           AND status='accepted' AND slot IS NULL AND expires>$6 LIMIT 50) orders)
        ELSE 0 END AS active
        FROM unnest($1::text[],$2::bigint[],$3::bigint[],$4::bigint[]) AS t(coach,slot,d,w)
        JOIN coach_profiles p ON p.account_id=t.coach",
        count("d", DAY, 20),
        count("w", 7 * DAY, 50)
    );
    sqlx::query_as(&sql)
        .bind(coaches)
        .bind(slots)
        .bind(days)
        .bind(weeks)
        .bind(payments_mode() != Mode::Off)
        .bind(now)
        .fetch_all(conn)
        .await
        .map_err(|_| DB)
}

pub async fn check(
    conn: &mut PgConnection,
    coach: &str,
    slot: Option<i64>,
    now: i64,
) -> Result<(), Fail> {
    let load = loads(conn, &[(coach, slot)], now)
        .await?
        .pop()
        .ok_or((409, "This coach isn't available."))?;
    match load.full() {
        Some(message) => Err((409, message)),
        None => Ok(()),
    }
}

#[derive(sqlx::FromRow)]
pub struct Availability {
    pub id: String,
    pub slots: Vec<i64>,
    pub waitlisted: bool,
    pub booking_mode: String,
    pub unslotted: bool,
    pub horizon: Option<i64>,
    pub limited: bool,
    #[sqlx(skip)]
    pub full_slots: Vec<i64>,
    #[sqlx(skip)]
    pub orders_full: bool,
}

impl Availability {
    pub fn fully_booked(&self) -> bool {
        self.slots.is_empty() && (!self.unslotted || self.orders_full)
    }
}

pub async fn availability(
    conn: &mut PgConnection,
    ids: &[&str],
    viewer: Option<&str>,
    now: i64,
) -> Result<HashMap<String, Availability>, Fail> {
    let rows:Vec<Availability>=sqlx::query_as("SELECT p.account_id AS id,p.booking_mode,
        p.max_per_day IS NOT NULL OR p.max_per_week IS NOT NULL OR p.max_active_orders IS NOT NULL AS limited,
        EXISTS(SELECT 1 FROM waitlist WHERE coach=p.account_id AND player=$2 AND expires>$3) AS waitlisted,
        ARRAY(SELECT s FROM unnest(p.slots) s WHERE s>$3 AND NOT EXISTS (
            SELECT 1 FROM reserved_slots r WHERE r.account_id=p.account_id
            AND r.during && int8range(s,s+3600)) ORDER BY s LIMIT 12) AS slots,
        f.unslotted,f.horizon
        FROM coach_profiles p CROSS JOIN LATERAL (
          SELECT coalesce(bool_or(no_slot),false) AS unslotted,
            $3::bigint+max(valid_days) FILTER (WHERE NOT no_slot)*86400 AS horizon
          FROM (SELECT o.valid_days,CASE WHEN $4 THEN o.kind<>'session' ELSE o.kind='gameplay_review' END AS no_slot
            FROM offers o JOIN games g ON g.slug=o.game AND g.active
            WHERE o.seller=p.account_id AND o.active AND (o.kind<>'match_pack' OR p.pro_status='approved') LIMIT 12) choices
        ) f WHERE p.account_id=ANY($1) AND p.status='approved' LIMIT 50")
        .bind(ids).bind(viewer).bind(now).bind(payments_mode()!=Mode::Off)
        .fetch_all(&mut *conn).await.map_err(|_|DB)?;
    let mut results = HashMap::new();
    for mut r in rows {
        r.slots.retain(|s| Some(*s) < r.horizon);
        results.insert(r.id.clone(), r);
    }
    let mut targets = vec![];
    for r in results.values().filter(|r| r.limited) {
        targets.extend(r.slots.iter().map(|&s| (r.id.as_str(), Some(s))));
        if r.unslotted {
            targets.push((r.id.as_str(), None));
        }
    }
    if !targets.is_empty() {
        for c in loads(conn, &targets, now).await? {
            if c.full().is_some()
                && let Some(row) = results.get_mut(&c.coach)
            {
                if let Some(s) = c.slot {
                    row.slots.retain(|&v| v != s);
                    row.full_slots.push(s);
                } else {
                    row.orders_full = true;
                }
            }
        }
    }
    Ok(results)
}

// A pending paid request may overlap an existing request, never a hold.
// Bound each half-open hour to 100 pending starts under the profile lock.
// Any new one-hour hold can then intersect at most 200 pending requests.
pub async fn pending_space(conn: &mut PgConnection, coach: &str, slot: i64) -> Result<(), Fail> {
    let full:bool=sqlx::query_scalar("SELECT count(*)=100 FROM (SELECT 1 FROM coach_requests
        WHERE coach_id=$1 AND paid_request AND status='pending' AND slot>$2 AND slot<$3 LIMIT 100) pending")
        .bind(coach).bind(slot-3600).bind(slot+3600).fetch_one(conn).await.map_err(|_|DB)?;
    if full {
        return Err((409, "This time is no longer free."));
    }
    Ok(())
}

pub async fn displace(conn: &mut PgConnection, coach: &str, slot: i64) -> Result<(), Fail> {
    sqlx::query(
        "UPDATE coach_requests SET status='declined',revision=revision+1 WHERE id IN (
        SELECT r.id FROM payments p JOIN coach_requests r ON r.id=p.request_id
        WHERE r.coach_id=$1 AND r.paid_request AND r.status='pending' AND p.checkout_env IS NOT NULL
        AND r.slot>$2 AND r.slot<$3 ORDER BY r.created,r.id LIMIT 200 FOR UPDATE OF p,r)",
    )
    .bind(coach)
    .bind(slot - 3600)
    .bind(slot + 3600)
    .execute(conn)
    .await
    .map_err(|_| DB)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sunday_to_monday_in_india() {
        let monday = 4 * DAY - IST;
        assert_eq!(boundaries(monday - 60), (monday - DAY, monday - 7 * DAY));
        assert_eq!(boundaries(monday), (monday, monday));
        assert_eq!(boundaries(monday + DAY), (monday + DAY, monday));
    }
    #[test]
    fn limits_are_independent_and_inclusive() {
        let mut c = Capacity {
            slot: Some(DAY),
            daily: 2,
            weekly: 4,
            active: 1,
            ..Default::default()
        };
        assert_eq!(c.full(), None);
        c.max_active_orders = Some(1);
        c.max_per_day = Some(3);
        c.max_per_week = Some(5);
        assert_eq!(c.full(), None);
        c.max_per_week = Some(4);
        assert_eq!(c.full(), Some(WEEKLY));
        c.max_per_day = Some(1);
        assert_eq!(c.full(), Some(DAILY));
        c.slot = None;
        assert_eq!(c.full(), Some(ACTIVE));
        c.max_active_orders = None;
        assert_eq!(c.full(), None);
    }
}
