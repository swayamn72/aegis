use super::checkout::{config, db_error, mode, now};
use super::records::{BAD, DAY, IST, Result, audit, india_day};
use super::{Backend, provider::*};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{
    collections::{BTreeMap, BTreeSet},
    time::Duration,
};

// Settlement can trail capture by working days. This spans a weekend and
// a holiday, and bounds a check to eleven daily reports.
const NEARBY_DAYS: i64 = 5;

// Kind and provider ID.
type Key = (String, String);

#[derive(sqlx::FromRow)]
struct Entry {
    kind: String,
    payment_id: String,
    provider_id: Option<String>,
    amount: i64,
}

impl Entry {
    fn key(&self) -> Option<Key> {
        Some((self.kind.clone(), self.provider_id.clone()?))
    }
}

// Records on the days around the checked one, for its unresolved keys only.
#[derive(Default)]
struct Nearby {
    ledger: BTreeMap<Key, Vec<Entry>>,
    reports: BTreeMap<Key, Vec<i64>>,
}

fn index(rows: Vec<Settlement>) -> ProviderResult<BTreeMap<Key, i64>> {
    let mut by_id = BTreeMap::new();
    for row in rows {
        if by_id
            .insert((row.kind.to_owned(), row.id), row.amount)
            .is_some()
        {
            return Err(ProviderError::InvalidResponse);
        }
    }
    Ok(by_id)
}

// Keys present on only one side of the checked day.
fn unresolved(ours: &[Entry], theirs: &BTreeMap<Key, i64>) -> BTreeSet<Key> {
    let mine: BTreeSet<Key> = ours.iter().filter_map(Entry::key).collect();
    let other: BTreeSet<Key> = theirs.keys().cloned().collect();
    mine.symmetric_difference(&other).cloned().collect()
}

// Provider rows unknown to the nearby ledger are missing whatever other reports
// say. Rows matched there still need those reports to expose a duplicate.
fn needs_reports(
    keys: &BTreeSet<Key>,
    theirs: &BTreeMap<Key, i64>,
    ledger: &BTreeMap<Key, Vec<Entry>>,
) -> bool {
    keys.iter()
        .any(|key| !theirs.contains_key(key) || ledger.contains_key(key))
}

fn compare(
    ours: Vec<Entry>,
    mut theirs: BTreeMap<Key, i64>,
    nearby: &Nearby,
) -> ProviderResult<Vec<Value>> {
    let mut items = Vec::new();
    let mut seen = BTreeSet::new();
    for entry in ours {
        let mut found = Vec::new();
        let mut repeated = false;
        if let Some(key) = entry.key() {
            found.extend(theirs.remove(&key));
            found.extend(nearby.reports.get(&key).into_iter().flatten().copied());
            repeated = nearby.ledger.contains_key(&key) || !seen.insert(key);
        }
        let note = match found.as_slice() {
            _ if repeated => "Duplicate in Aegis",
            [] => "Missing at provider",
            [amount] if *amount == entry.amount => continue,
            [_] => "Amount differs",
            _ => "Duplicate at provider",
        };
        items.push(
            json!({"kind":entry.kind,"payment_id":entry.payment_id,"provider_id":entry.provider_id,
            "ours":entry.amount,"theirs":found.first(),"note":note}),
        );
    }
    for (key, amount) in theirs {
        let events = nearby
            .ledger
            .get(&key)
            .map(Vec::as_slice)
            .unwrap_or_default();
        let note = match events {
            [] => "Missing in Aegis",
            [_, _, ..] => "Duplicate in Aegis",
            [_] if nearby.reports.contains_key(&key) => "Duplicate at provider",
            [event] if event.amount == amount => continue,
            [_] => "Amount differs",
        };
        if items.len() == MAX_SETTLEMENTS {
            return Err(ProviderError::Limit);
        }
        let event = events.first();
        items.push(
            json!({"kind":key.0,"provider_id":key.1,"payment_id":event.map(|e| &e.payment_id),
            "ours":event.map(|e| e.amount),"theirs":amount,"note":note}),
        );
    }
    Ok(items)
}

// Any unreadable or truncated report fails the whole check. A partial
// search could otherwise pass a duplicate or invent a missing entry.
async fn reports(
    provider: &impl PaymentProvider,
    days: Vec<SettlementDay>,
    keys: &BTreeSet<Key>,
) -> ProviderResult<BTreeMap<Key, Vec<i64>>> {
    let mut found: BTreeMap<Key, Vec<i64>> = BTreeMap::new();
    for day in days {
        for row in provider.settlements(day).await? {
            let key = (row.kind.to_owned(), row.id);
            if keys.contains(&key) {
                found.entry(key).or_default().push(row.amount);
            }
        }
    }
    Ok(found)
}

fn day_label(v: &Value) -> Result<&str> {
    v.as_str()
        .filter(|s| {
            s.len() == 10
                && s.bytes().enumerate().all(|(i, b)| {
                    if i == 4 || i == 7 {
                        b == b'-'
                    } else {
                        b.is_ascii_digit()
                    }
                })
        })
        .ok_or(BAD)
}

async fn ledger(db: &PgPool, start: i64) -> Result<Vec<Entry>> {
    sqlx::query_as("SELECT e.kind,e.payment_id,
        CASE e.kind WHEN 'payment' THEN p.provider_payment WHEN 'refund' THEN f.provider_refund
          ELSE t.provider_transfer END AS provider_id,
        CASE e.kind WHEN 'payment' THEN p.total WHEN 'refund' THEN f.amount ELSE t.amount END AS amount
        FROM (SELECT at,id,kind,source,payment_id FROM money_events
            WHERE env=$1 AND at>=$2 AND at<$3 AND kind IN ('payment','refund','transfer')
            ORDER BY at,id LIMIT 5000) e
        JOIN payments p ON p.id=e.payment_id
        LEFT JOIN refunds f ON e.kind='refund' AND f.id=e.source
        LEFT JOIN transfers t ON e.kind='transfer' AND t.id=e.source
        ORDER BY e.at,e.id")
        .bind(mode()).bind(start).bind(start+DAY).fetch_all(db).await.map_err(db_error)
}

// Look up by provider ID so the cost follows the unresolved entries, not the
// size of the surrounding days. The checked day itself is already compared.
async fn nearby_ledger(db: &PgPool, start: i64, keys: &BTreeSet<Key>) -> Result<Vec<Entry>> {
    let (kinds, ids): (Vec<String>, Vec<String>) = keys.iter().cloned().unzip();
    sqlx::query_as(
        "SELECT e.kind,e.payment_id,k.id AS provider_id,coalesce(p.total,f.amount,t.amount) AS amount
        FROM unnest($2::text[],$3::text[]) AS k(kind,id)
        LEFT JOIN payments p ON k.kind='payment' AND p.provider_payment=k.id
        LEFT JOIN refunds f ON k.kind='refund' AND f.provider_refund=k.id
        LEFT JOIN transfers t ON k.kind='transfer' AND t.provider_transfer=k.id
        JOIN money_events e ON e.payment_id=coalesce(p.id,f.payment_id,t.payment_id)
            AND e.kind=k.kind AND e.source=coalesce(p.id,f.id,t.id)
        WHERE e.env=$1 AND e.at>=$4 AND e.at<$5 AND NOT (e.at>=$6 AND e.at<$7)
        LIMIT 10000",
    )
    .bind(mode())
    .bind(kinds)
    .bind(ids)
    .bind(start - NEARBY_DAYS * DAY)
    .bind(start + (NEARBY_DAYS + 1) * DAY)
    .bind(start)
    .bind(start + DAY)
    .fetch_all(db)
    .await
    .map_err(db_error)
}

async fn nearby_days(db: &PgPool, label: &str, stamp: i64) -> Result<Vec<SettlementDay>> {
    let days: Vec<(i32, i32, i32, i64)> = sqlx::query_as(
        "SELECT
        extract(year FROM d)::int,extract(month FROM d)::int,extract(day FROM d)::int,
        extract(epoch FROM (d::timestamp AT TIME ZONE 'Asia/Kolkata'))::bigint
        FROM (SELECT $1::text::date+i AS d FROM generate_series(-$2::int,$2::int) i WHERE i<>0) v",
    )
    .bind(label)
    .bind(NEARBY_DAYS as i32)
    .fetch_all(db)
    .await
    .map_err(db_error)?;
    Ok(days
        .into_iter()
        .filter(|(.., start)| *start <= stamp)
        .map(|(year, month, day, start)| SettlementDay {
            year,
            month,
            day,
            start,
        })
        .collect())
}

// The outer error is ours. The inner one is recorded as a failed check.
async fn examine(
    db: &PgPool,
    label: &str,
    stamp: i64,
    date: SettlementDay,
    ours: Vec<Entry>,
    counts: &mut Value,
) -> Result<ProviderResult<Vec<Value>>> {
    if ours.len() >= MAX_SETTLEMENTS {
        return Ok(Err(ProviderError::Limit));
    }
    let backend = &config()?.backend;
    // One deadline covers every report read by this check.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(45);
    let report = tokio::time::timeout_at(deadline, async {
        match backend {
            Backend::Fake(p) => p.settlements(date).await,
            Backend::Test(p) => p.settlements(date).await,
        }
    })
    .await
    .unwrap_or(Err(ProviderError::Unavailable))
    .and_then(|rows| {
        counts["theirs"] = json!(rows.len());
        index(rows)
    });
    let theirs = match report {
        Ok(theirs) => theirs,
        Err(e) => return Ok(Err(e)),
    };
    let keys = unresolved(&ours, &theirs);
    let mut nearby = Nearby::default();
    if !keys.is_empty() {
        let events = nearby_ledger(db, date.start, &keys).await?;
        if events.len() >= 2 * MAX_SETTLEMENTS {
            return Ok(Err(ProviderError::Limit));
        }
        for event in events {
            if let Some(key) = event.key() {
                nearby.ledger.entry(key).or_default().push(event);
            }
        }
    }
    if needs_reports(&keys, &theirs, &nearby.ledger) {
        let days = nearby_days(db, label, stamp).await?;
        let found = tokio::time::timeout_at(deadline, async {
            match backend {
                Backend::Fake(p) => reports(p, days, &keys).await,
                Backend::Test(p) => reports(&**p, days, &keys).await,
            }
        })
        .await
        .unwrap_or(Err(ProviderError::Unavailable));
        match found {
            Ok(found) => nearby.reports = found,
            Err(e) => return Ok(Err(e)),
        }
    }
    Ok(compare(ours, theirs, &nearby))
}

async fn run(db: &PgPool, me: Option<&str>, label: &str) -> Result<Value> {
    // Claim before network I/O. A crash leaves a visible failed attempt.
    // A later staff retry supersedes even an in-flight response.
    let attempt = uuid::Uuid::new_v4().to_string();
    let mut tx = db.begin().await.map_err(db_error)?;
    if let Some(me) = me {
        audit(&mut tx, me, "reconcile", label).await?;
    }
    let stamp = now();
    let (year, month, day, start): (i32, i32, i32, i64) = sqlx::query_as(
        "SELECT
        extract(year FROM d)::int,extract(month FROM d)::int,extract(day FROM d)::int,
        extract(epoch FROM (d::timestamp AT TIME ZONE 'Asia/Kolkata'))::bigint
        FROM (SELECT $1::text::date AS d) v",
    )
    .bind(label)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| {
        if e.as_database_error()
            .and_then(|e| e.code())
            .is_some_and(|c| c.starts_with("22"))
        {
            BAD
        } else {
            db_error(e)
        }
    })?;
    if start > stamp || year < 1970 {
        return Err(BAD);
    }
    let claim:Option<String>=sqlx::query_scalar("INSERT INTO recon_runs AS r(env,day,status,checked_at,counts,scheduled,attempt)
        VALUES ($1,$2::text::date,'failed',$3,'{\"interrupted\":true}',$4,$5)
        ON CONFLICT(env,day) DO UPDATE SET status='failed',checked_at=excluded.checked_at,
            counts=excluded.counts,attempt=excluded.attempt,scheduled=r.scheduled OR excluded.scheduled
        WHERE NOT excluded.scheduled OR NOT r.scheduled RETURNING id")
        .bind(mode()).bind(label).bind(stamp).bind(me.is_none()).bind(&attempt)
        .fetch_optional(&mut *tx).await.map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    let Some(run) = claim else {
        return Ok(Value::Null);
    };
    let date = SettlementDay {
        year,
        month,
        day,
        start,
    };
    let ours = ledger(db, start).await?;
    let mut counts = json!({"ours":ours.len().min(MAX_SETTLEMENTS)});
    let (status, items) = match examine(db, label, stamp, date, ours, &mut counts).await? {
        Ok(items) => {
            counts["mismatches"] = json!(items.len());
            (if items.is_empty() { "ok" } else { "mismatch" }, items)
        }
        Err(e) => {
            counts["limited"] = json!(e == ProviderError::Limit);
            ("failed", Vec::new())
        }
    };
    let mut tx = db.begin().await.map_err(db_error)?;
    let updated=sqlx::query("UPDATE recon_runs SET status=$3,checked_at=$4,counts=$5
        WHERE id=$1 AND attempt=$2 AND ($6::text IS NULL OR EXISTS(SELECT 1 FROM staff WHERE account_id=$6))")
        .bind(&run).bind(attempt).bind(status).bind(now()).bind(&counts).bind(me)
        .execute(&mut *tx).await.map_err(db_error)?;
    if updated.rows_affected() != 1 {
        return Err((409, "Reconciliation superseded or access changed."));
    }
    if !items.is_empty() {
        sqlx::query(
            "INSERT INTO recon_items(run,pos,kind,payment_id,provider_id,ours,theirs,note)
            SELECT $1,n,item->>'kind',item->>'payment_id',item->>'provider_id',
                (item->>'ours')::bigint,(item->>'theirs')::bigint,item->>'note'
            FROM jsonb_array_elements($2) WITH ORDINALITY AS entries(item,n)",
        )
        .bind(&run)
        .bind(Value::Array(items))
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    Ok(json!({"day":label,"status":status,"counts":counts}))
}

fn scheduled_day(at: i64) -> Option<i64> {
    let midnight = india_day(at) * DAY - IST;
    (at >= midnight + 6 * 3600).then_some(midnight - DAY)
}

pub(crate) async fn daily(db: &PgPool, at: i64) -> Result<()> {
    let Some(previous) = scheduled_day(at) else {
        return Ok(());
    };
    let label: Option<String> = sqlx::query_scalar(
        "SELECT to_char(d,'YYYY-MM-DD')
        FROM (SELECT (to_timestamp($1::bigint) AT TIME ZONE 'Asia/Kolkata')::date d) v
        WHERE NOT EXISTS(SELECT 1 FROM recon_runs WHERE env=$2 AND day=d AND scheduled)",
    )
    .bind(previous)
    .bind(mode())
    .fetch_optional(db)
    .await
    .map_err(db_error)?;
    if let Some(day) = label {
        run(db, None, &day).await?;
    }
    Ok(())
}

pub(crate) async fn check(db: &PgPool, me: &str, v: &Value) -> Result<Value> {
    run(db, Some(me), day_label(&v["day"])?).await
}

pub(crate) async fn read(db: &PgPool, me: &str, v: &Value) -> Result<Value> {
    if v["day"].is_null() {
        let rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('day',to_char(d,'YYYY-MM-DD'),
            'checked',r.checked_at,'status',r.status,'counts',r.counts)
            FROM (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date-i d FROM generate_series(0,13) i) days
            LEFT JOIN recon_runs r ON r.day=d AND r.env=$1
            WHERE EXISTS(SELECT 1 FROM staff WHERE account_id=$2) ORDER BY d DESC LIMIT 14")
            .bind(mode()).bind(me).fetch_all(db).await.map_err(db_error)?;
        if rows.is_empty() {
            return Err(crate::staff::DENIED);
        }
        return Ok(json!({"days":rows}));
    }
    let day = day_label(&v["day"])?;
    let after = &v["after"];
    let (pos, attempt) = if after.is_null() {
        (0, None)
    } else {
        (
            after["pos"]
                .as_i64()
                .filter(|n| (1..=5000).contains(n))
                .ok_or(BAD)? as i32,
            Some(after["attempt"].as_str().ok_or(BAD)?),
        )
    };
    let mut data: Value = sqlx::query_scalar(
        "SELECT jsonb_build_object('status',r.status,'counts',r.counts,
        'attempt',r.attempt,'items',ARRAY(SELECT to_jsonb(i)-'run' FROM recon_items i
        WHERE i.run=r.id AND i.pos>$4 ORDER BY pos LIMIT 51))
        FROM recon_runs r WHERE env=$1 AND day=$2::text::date
        AND EXISTS(SELECT 1 FROM staff WHERE account_id=$3) AND ($5::text IS NULL OR r.attempt=$5)",
    )
    .bind(mode())
    .bind(day)
    .bind(me)
    .bind(pos)
    .bind(attempt)
    .fetch_optional(db)
    .await
    .map_err(db_error)?
    .ok_or((409, "Refresh the reconciliation list."))?;
    let items = data["items"].as_array_mut().ok_or(BAD)?;
    let more = items.len() > 50;
    items.truncate(50);
    data["next"] = if more {
        json!({"pos":pos+50,"attempt":data["attempt"]})
    } else {
        Value::Null
    };
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::super::fake::FakeProvider;
    use super::*;
    #[test]
    fn prior_india_day_only_after_six() {
        let midnight = 234 * DAY - IST;
        assert_eq!(scheduled_day(midnight + 21599), None);
        assert_eq!(scheduled_day(midnight + 21600), Some(midnight - DAY));
        assert_eq!(scheduled_day(midnight + DAY - 1), Some(midnight - DAY));
        assert_eq!(scheduled_day(midnight + DAY), None);
    }
    fn entry(amount: i64) -> Entry {
        Entry {
            kind: "payment".into(),
            payment_id: "local".into(),
            provider_id: Some("one".into()),
            amount,
        }
    }
    fn key() -> Key {
        ("payment".into(), "one".into())
    }
    fn nearby(ledger: &[i64], reports: &[i64]) -> Nearby {
        let mut nearby = Nearby::default();
        if !ledger.is_empty() {
            let events = ledger.iter().map(|n| entry(*n)).collect();
            nearby.ledger.insert(key(), events);
        }
        if !reports.is_empty() {
            nearby.reports.insert(key(), reports.to_vec());
        }
        nearby
    }
    #[test]
    fn nearby_dates_match_without_hiding_differences() {
        let check = |ours: &[i64], theirs: Option<i64>, ledger: &[i64], reports: &[i64]| {
            let ours = ours.iter().map(|n| entry(*n)).collect();
            let theirs = theirs.map(|n| (key(), n)).into_iter().collect();
            let items = compare(ours, theirs, &nearby(ledger, reports)).unwrap();
            assert!(items.len() <= 1);
            items
                .first()
                .map(|v| v["note"].as_str().unwrap().to_owned())
                .unwrap_or_default()
        };
        // The checked day holds the ledger entry.
        assert_eq!(check(&[23], None, &[], &[23]), "");
        assert_eq!(check(&[23], None, &[], &[]), "Missing at provider");
        assert_eq!(check(&[23], None, &[], &[99]), "Amount differs");
        assert_eq!(check(&[23], None, &[], &[23, 23]), "Duplicate at provider");
        assert_eq!(check(&[23], None, &[23], &[23]), "Duplicate in Aegis");
        assert_eq!(check(&[23, 23], Some(23), &[], &[]), "Duplicate in Aegis");
        // The checked day holds the provider row.
        assert_eq!(check(&[], Some(23), &[23], &[]), "");
        assert_eq!(check(&[], Some(23), &[], &[]), "Missing in Aegis");
        assert_eq!(check(&[], Some(99), &[23], &[]), "Amount differs");
        assert_eq!(check(&[], Some(23), &[23], &[23]), "Duplicate at provider");
        assert_eq!(check(&[], Some(23), &[23, 23], &[]), "Duplicate in Aegis");
        // The same ID under another kind is a different record.
        let refund = BTreeMap::from([(("refund".to_owned(), "one".to_owned()), 23)]);
        let items = compare(vec![entry(23)], refund, &Nearby::default()).unwrap();
        assert_eq!(items.len(), 2);
    }
    #[test]
    fn other_reports_are_read_only_when_they_can_matter() {
        let needed = |ours: Vec<Entry>, theirs: Option<i64>, ledger: &[i64]| {
            let theirs = theirs.map(|n| (key(), n)).into_iter().collect();
            let keys = unresolved(&ours, &theirs);
            needs_reports(&keys, &theirs, &nearby(ledger, &[]).ledger)
        };
        assert!(!needed(vec![], None, &[]));
        assert!(!needed(vec![entry(23)], Some(23), &[]));
        assert!(!needed(vec![entry(23)], Some(99), &[]));
        assert!(!needed(vec![], Some(23), &[]));
        assert!(needed(vec![], Some(23), &[23]));
        assert!(needed(vec![entry(23)], None, &[]));
        let mut unsent = entry(23);
        unsent.provider_id = None;
        assert!(!needed(vec![unsent], None, &[]));
    }
    #[tokio::test]
    async fn nearby_reports_collect_copies_and_fail_closed() {
        let p = FakeProvider::default();
        let day = |offset: i64| SettlementDay {
            year: 0,
            month: 0,
            day: 0,
            start: (234 + offset) * DAY - IST,
        };
        let row = |id: String| Settlement {
            kind: "payment",
            id,
            amount: 23,
        };
        let keys = BTreeSet::from([key()]);
        p.inject(day(1), row("other".into()));
        p.inject(day(2), row("one".into()));
        let days = || vec![day(-1), day(1), day(2), day(3)];
        let found = reports(&p, days(), &keys).await.unwrap();
        assert_eq!(found, BTreeMap::from([(key(), vec![23])]));
        p.inject(day(-1), row("one".into()));
        let found = reports(&p, days(), &keys).await.unwrap();
        assert_eq!(found[&key()], [23, 23]);
        for n in 0..MAX_SETTLEMENTS {
            p.inject(day(3), row(n.to_string()));
        }
        assert_eq!(reports(&p, days(), &keys).await, Err(ProviderError::Limit));
    }
    #[tokio::test]
    async fn diff_and_simulator() {
        let compare = |ours: Vec<Entry>, theirs: Vec<Settlement>| {
            index(theirs).and_then(|theirs| super::compare(ours, theirs, &Nearby::default()))
        };
        let p = FakeProvider::default();
        let day = SettlementDay {
            year: 0,
            month: 0,
            day: 0,
            start: now(),
        };
        let ours = || {
            vec![Entry {
                kind: "payment".into(),
                payment_id: "local".into(),
                provider_id: Some("one".into()),
                amount: 23,
            }]
        };
        assert_eq!(
            compare(ours(), vec![]).unwrap()[0]["note"],
            "Missing at provider"
        );
        p.capture(Capture {
            payment_id: "one".into(),
            amount: 23,
        })
        .await
        .unwrap();
        let list = p.settlements(day).await.unwrap();
        assert!(compare(ours(), list.clone()).unwrap().is_empty());
        assert_eq!(
            compare(vec![], list).unwrap()[0]["note"],
            "Missing in Aegis"
        );
        p.inject(
            day,
            Settlement {
                kind: "payment",
                id: "one".into(),
                amount: 99,
            },
        );
        let result = compare(ours(), p.settlements(day).await.unwrap()).unwrap();
        assert_eq!(result[0]["note"], "Amount differs");
        assert_eq!(result[0]["theirs"], 99);
    }
}
