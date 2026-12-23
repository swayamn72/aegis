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
// A paid request holds its time while pending, so it counts like a booking.
// `accepting` is the request being approved or rescheduled, which must not count
// against itself. It is empty for every other caller and matches no ID.
async fn loads(
    conn: &mut PgConnection,
    targets: &[(&str, Option<i64>)],
    now: i64,
    accepting: &str,
) -> Result<Vec<Capacity>, Fail> {
    let (coaches, slots): (Vec<_>, Vec<_>) = targets.iter().copied().unzip();
    let (days, weeks): (Vec<_>, Vec<_>) = slots
        .iter()
        .map(|s| boundaries(s.unwrap_or_default()))
        .unzip();
    let count = |start: &str, width: i64, limit: i32| {
        format!("(SELECT count(*) FROM (
        (SELECT 1 FROM coach_requests WHERE coach_id=t.coach AND status IN ('accepted','completed') AND id<>$7
          AND slot>=t.{start} AND slot<t.{start}+{width} LIMIT {limit})
        UNION ALL
        (SELECT 1 FROM coach_requests WHERE coach_id=t.coach AND paid_request AND status='pending'
          AND slot>=t.{start} AND slot<t.{start}+{width} AND id<>$7 LIMIT {limit})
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
        .bind(accepting)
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
    check_accepting(conn, coach, slot, now, "").await
}

/// Capacity for approving or rescheduling request `id`, without counting that request.
pub async fn check_accepting(
    conn: &mut PgConnection,
    coach: &str,
    slot: Option<i64>,
    now: i64,
    id: &str,
) -> Result<(), Fail> {
    let load = loads(conn, &[(coach, slot)], now, id)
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
    held: Vec<i64>,
    #[sqlx(skip)]
    pub full_slots: Vec<i64>,
    #[sqlx(skip)]
    pub orders_full: bool,
}

impl Availability {
    pub fn fully_booked(&self) -> bool {
        self.slots.is_empty() && (!self.unslotted || self.orders_full)
    }

    /// Moves every open time on this slot's day to the full list.
    fn fill_day(&mut self, slot: i64) {
        let day = boundaries(slot).0;
        let start = self.slots.partition_point(|&s| s < day);
        let end = self.slots.partition_point(|&s| s < day + DAY);
        self.full_slots.extend(self.slots.drain(start..end));
    }
}

/// `held` is sorted, so only the first hold ending after this start can overlap.
fn free(slot: i64, held: &[i64]) -> bool {
    let next = held.partition_point(|&h| h <= slot - 3600);
    held.get(next).is_none_or(|&h| h >= slot + 3600)
}

/// One sorted start per day. Times on the same day share their day and week counts.
fn per_day(slots: &[i64]) -> Vec<i64> {
    let mut days = slots.to_vec();
    days.dedup_by_key(|s| boundaries(*s).0);
    days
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
        ARRAY(SELECT s FROM unnest(p.slots) s WHERE s>$3 ORDER BY s) AS slots,
        ARRAY(SELECT r.slot FROM reserved_slots r WHERE r.account_id=p.account_id
            AND r.during && int8range($3,NULL) ORDER BY r.slot) AS held,
        f.unslotted,f.horizon
        FROM coach_profiles p CROSS JOIN LATERAL (
          SELECT coalesce(bool_or(no_slot),false) AS unslotted,
            $3::bigint+max(valid_days) FILTER (WHERE NOT no_slot)*86400 AS horizon
          FROM (SELECT o.valid_days,CASE WHEN $4 THEN NOT (o.kind='session' OR (o.kind='match_pack' AND o.units=1))
                ELSE o.kind='gameplay_review' END AS no_slot
            FROM offers o JOIN games g ON g.slug=o.game AND g.active
            WHERE o.seller=p.account_id AND o.active AND (o.kind<>'match_pack' OR p.pro_status='approved') LIMIT 12) choices
        ) f WHERE p.account_id=ANY($1) AND p.status='approved' LIMIT 50")
        .bind(ids).bind(viewer).bind(now).bind(payments_mode()!=Mode::Off)
        .fetch_all(&mut *conn).await.map_err(|_|DB)?;
    let mut results = HashMap::new();
    for mut r in rows {
        r.slots
            .retain(|s| Some(*s) < r.horizon && free(*s, &r.held));
        results.insert(r.id.clone(), r);
    }
    let mut targets = vec![];
    for r in results.values().filter(|r| r.limited) {
        targets.extend(
            per_day(&r.slots)
                .into_iter()
                .map(|s| (r.id.as_str(), Some(s))),
        );
        if r.unslotted {
            targets.push((r.id.as_str(), None));
        }
    }
    if !targets.is_empty() {
        for c in loads(conn, &targets, now, "").await? {
            if c.full().is_some()
                && let Some(row) = results.get_mut(&c.coach)
            {
                if let Some(s) = c.slot {
                    row.fill_day(s);
                } else {
                    row.orders_full = true;
                }
            }
        }
        for row in results.values_mut() {
            row.full_slots.sort_unstable();
        }
    }
    Ok(results)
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
    fn holds_block_only_overlapping_hours() {
        let held = [10 * 3600, 14 * 3600];
        for (slot, open) in [
            (9 * 3600, true),
            (9 * 3600 + 60, false),
            (10 * 3600, false),
            (11 * 3600 - 60, false),
            (11 * 3600, true),
            (13 * 3600, true),
            (13 * 3600 + 60, false),
            (15 * 3600, true),
        ] {
            assert_eq!(free(slot, &held), open, "{slot}");
        }
        assert!(free(0, &[]));
    }
    #[test]
    fn a_full_day_leaves_every_other_day_open() {
        // Ten times a day for 90 days, 14:00 to 23:00 in India.
        let monday = 4 * DAY - IST;
        let slots: Vec<i64> = (0..90)
            .flat_map(|d| (14..24).map(move |h| monday + d * DAY + h * 3600))
            .collect();
        let days = per_day(&slots);
        assert_eq!(days.len(), 90);
        assert!(days.iter().eq(slots.iter().step_by(10)));
        let mut a = Availability {
            id: "coach".into(),
            slots: slots.clone(),
            waitlisted: false,
            booking_mode: "instant".into(),
            unslotted: false,
            horizon: None,
            limited: true,
            held: vec![],
            full_slots: vec![],
            orders_full: false,
        };
        a.fill_day(days[1]);
        assert_eq!(a.full_slots, slots[10..20]);
        assert_eq!(a.slots, [&slots[..10], &slots[20..]].concat());
        assert!(!a.fully_booked());
        for day in days {
            a.fill_day(day);
        }
        assert_eq!(a.full_slots.len(), 900);
        assert!(a.fully_booked());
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
