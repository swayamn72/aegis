use super::checkout::{config, db_error, mode, now};
use super::records::{BAD, DAY, IST, Result, audit, india_day};
use super::{Backend, provider::*};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{collections::BTreeMap, time::Duration};

#[derive(sqlx::FromRow)]
struct Entry {
    kind: String,
    payment_id: String,
    provider_id: Option<String>,
    amount: i64,
}

fn compare(
    ours: Vec<Entry>,
    theirs: Vec<Settlement>,
) -> std::result::Result<Vec<Value>, ProviderError> {
    let mut by_id = BTreeMap::new();
    for row in theirs {
        if by_id
            .insert((row.kind.to_owned(), row.id), row.amount)
            .is_some()
        {
            return Err(ProviderError::InvalidResponse);
        }
    }
    let mut items = Vec::new();
    for entry in ours {
        let amount = entry
            .provider_id
            .as_ref()
            .and_then(|id| by_id.remove(&(entry.kind.clone(), id.clone())));
        if amount == Some(entry.amount) {
            continue;
        }
        let note = if amount.is_none() {
            "Missing at provider"
        } else {
            "Amount differs"
        };
        items.push(
            json!({"kind":entry.kind,"payment_id":entry.payment_id,"provider_id":entry.provider_id,
            "ours":entry.amount,"theirs":amount,"note":note}),
        );
    }
    for ((kind, id), amount) in by_id {
        if items.len() == MAX_SETTLEMENTS {
            return Err(ProviderError::Limit);
        }
        items.push(json!({"kind":kind,"provider_id":id,"theirs":amount,"note":"Missing in Aegis"}));
    }
    Ok(items)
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
    let outcome = if ours.len() >= MAX_SETTLEMENTS {
        Err(ProviderError::Limit)
    } else {
        let backend = &config()?.backend;
        tokio::time::timeout(Duration::from_secs(45), async {
            match backend {
                Backend::Fake(p) => p.settlements(date).await,
                Backend::Test(p) => p.settlements(date).await,
            }
        })
        .await
        .unwrap_or(Err(ProviderError::Unavailable))
        .and_then(|theirs| {
            counts["theirs"] = json!(theirs.len());
            compare(ours, theirs)
        })
    };
    let (status, items) = match outcome {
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
    #[tokio::test]
    async fn diff_and_simulator() {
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
