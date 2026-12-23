//! Called only after signature verification over the original bytes.
use super::checkout::{db_error, field, mode, now};
use super::refunds::{drain, sync_status};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
type Result<T> = std::result::Result<T, (u16, &'static str)>;
const BAD: (u16, &str) = (400, "Invalid event.");

fn dispute_status(kind: &str, status: Option<&str>) -> Option<&'static str> {
    Some(match kind {
        "payment.dispute.created" => "open",
        "payment.dispute.under_review" => "under_review",
        "payment.dispute.won" => "won",
        "payment.dispute.lost" => "lost",
        "payment.dispute.closed" => "closed",
        "payment.dispute.updated" => match status? {
            "open" | "created" => "open",
            "under_review" => "under_review",
            "won" => "won",
            "lost" => "lost",
            "closed" => "closed",
            _ => return None,
        },
        _ => return None,
    })
}

async fn dispute(
    conn: &mut PgConnection,
    e: &Value,
    status: &str,
    at: i64,
) -> Result<Option<String>> {
    let Some((id,total))=sqlx::query_as::<_,(String,i64)>("SELECT id,total FROM payments
        WHERE provider_payment=$1 AND checkout_env=$2 AND status IN ('captured','partly_refunded','refunded','disputed') FOR UPDATE")
        .bind(field(e,"payment_id")?).bind(mode()).fetch_optional(&mut *conn).await.map_err(db_error)? else{return Ok(None);};
    let amount = e["amount"]
        .as_i64()
        .filter(|n| *n > 0 && *n <= total)
        .ok_or(BAD)?;
    let reason = e["reason_code"]
        .as_str()
        .or_else(|| e["reason"].as_str())
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(200)
        .collect::<String>();
    let changed=sqlx::query("INSERT INTO disputes(payment_id,provider_dispute,amount,reason,status,respond_by,created,updated)
        VALUES($1,$2,$3,$4,$5,$6,$7,$7)
        ON CONFLICT(provider_dispute) DO UPDATE SET status=excluded.status,
            respond_by=coalesce(excluded.respond_by,disputes.respond_by),updated=excluded.updated
        WHERE disputes.payment_id=excluded.payment_id AND disputes.amount=excluded.amount
        AND disputes.status IN ('open','under_review')
        AND NOT (disputes.status='under_review' AND excluded.status='open')")
        .bind(&id).bind(field(e,"id")?).bind(amount).bind(reason).bind(status)
        .bind(e["respond_by"].as_i64().or_else(||e["respond_by_date"].as_i64())).bind(at)
        .execute(&mut *conn).await.map_err(db_error)?;
    if changed.rows_affected() == 0 {
        return Ok(None);
    }
    sync_status(conn, &id, at).await?;
    Ok(Some(id))
}

async fn refund(
    conn: &mut PgConnection,
    e: &Value,
    processed: bool,
    at: i64,
) -> Result<Option<String>> {
    if mode() == "test" && e["currency"] != "INR" {
        return Err(BAD);
    }
    let provider = field(e, "id")?;
    let Some(id) = sqlx::query_scalar::<_, String>(
        "SELECT id FROM payments WHERE provider_payment=$1 AND checkout_env=$2 FOR UPDATE",
    )
    .bind(field(e, "payment_id")?)
    .bind(mode())
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_error)?
    else {
        return Ok(None);
    };
    let Some((rid, old)) = sqlx::query_as::<_, (String, String)>(
        "SELECT id,status FROM refunds WHERE payment_id=$1 AND amount=$2
        AND (provider_refund=$3 OR (provider_refund IS NULL AND id=$4))
        AND status IN ('pending','failed') AND NOT denied LIMIT 1 FOR UPDATE",
    )
    .bind(&id)
    .bind(e["amount"].as_i64().ok_or(BAD)?)
    .bind(provider)
    .bind(e["receipt"].as_str())
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_error)?
    else {
        return Ok(None);
    };
    if old == "failed" && processed {
        sqlx::query("UPDATE refunds SET status='pending' WHERE id=$1")
            .bind(&rid)
            .execute(&mut *conn)
            .await
            .map_err(db_error)?;
    }
    sqlx::query("UPDATE refunds SET status=$2,provider_refund=$3,updated=$4 WHERE id=$1")
        .bind(rid)
        .bind(if processed { "processed" } else { "failed" })
        .bind(provider)
        .bind(at)
        .execute(&mut *conn)
        .await
        .map_err(db_error)?;
    sqlx::query(
        "UPDATE payments SET failed_step=CASE WHEN $2 THEN NULL ELSE 'refund' END,
        failures=CASE WHEN $2 THEN 0 ELSE failures+1 END,lease_until=NULL,settle_at=$3 WHERE id=$1",
    )
    .bind(&id)
    .bind(processed)
    .bind(if processed { at } else { at + 60 })
    .execute(&mut *conn)
    .await
    .map_err(db_error)?;
    sync_status(conn, &id, at).await?;
    Ok(processed.then_some(id))
}

async fn transfer(
    conn: &mut PgConnection,
    e: &Value,
    processed: bool,
    at: i64,
) -> Result<Option<String>> {
    let provider = field(e, "id")?;
    if mode() == "test" && (e["currency"] != "INR" || (processed && e["status"] != "processed")) {
        return Err(BAD);
    }
    let Some((id,known))=sqlx::query_as::<_,(String,bool)>("SELECT p.id,t.provider_transfer IS NOT NULL
        FROM payments p JOIN transfers t ON t.payment_id=p.id
        WHERE p.checkout_env=$1 AND (p.provider_payment=$2 OR p.id=(SELECT payment_id FROM transfers WHERE provider_transfer=$3))
        AND (t.provider_transfer=$3 OR (t.provider_transfer IS NULL AND t.status='pending'
            AND p.destination=$4 AND t.amount=$5)) AND t.status IN ('pending','held')
        LIMIT 1 FOR UPDATE OF p")
        .bind(mode()).bind(e["source"].as_str()).bind(provider).bind(e["recipient"].as_str())
        .bind(e["amount"].as_i64()).fetch_optional(&mut *conn).await.map_err(db_error)?
        else{return Ok(None);};
    if !processed
        || e["on_hold"] == false
        || !e["on_hold_until"].is_null()
        || (mode() == "test" && e["amount_reversed"] != 0)
    {
        sqlx::query("UPDATE payments SET needs_recovery=true,updated=$2 WHERE id=$1")
            .bind(&id)
            .bind(at)
            .execute(conn)
            .await
            .map_err(db_error)?;
        return Ok(None);
    }
    if known || e["on_hold"] != true {
        return Ok(None);
    }
    sqlx::query("UPDATE transfers SET status='held',provider_transfer=$2,updated=$3 WHERE payment_id=$1 AND status='pending'")
        .bind(&id).bind(provider).bind(at).execute(&mut *conn).await.map_err(db_error)?;
    sqlx::query("UPDATE payments SET needs_recovery=false WHERE id=$1")
        .bind(&id)
        .execute(conn)
        .await
        .map_err(db_error)?;
    Ok(Some(id))
}

pub(super) async fn receive(db: &PgPool, key: &str, kind: &str, payload: &Value) -> Result<()> {
    let at = now();
    let mut tx = db.begin().await.map_err(db_error)?;
    if sqlx::query(
        "INSERT INTO payment_events(provider,event_id,kind,received_at,processed_at)
        VALUES('razorpay',$1,$2,$3,$3) ON CONFLICT DO NOTHING",
    )
    .bind(key)
    .bind(kind)
    .bind(at)
    .execute(&mut *tx)
    .await
    .map_err(db_error)?
    .rows_affected()
        == 0
    {
        return Ok(());
    }
    let d = &payload["dispute"]["entity"];
    let wake = match kind {
        "refund.processed" | "refund.failed" => {
            refund(
                &mut tx,
                &payload["refund"]["entity"],
                kind == "refund.processed",
                at,
            )
            .await?
        }
        "transfer.processed" | "transfer.failed" => {
            transfer(
                &mut tx,
                &payload["transfer"]["entity"],
                kind == "transfer.processed",
                at,
            )
            .await?
        }
        _ => {
            if let Some(status) = dispute_status(kind, d["status"].as_str()) {
                dispute(&mut tx, d, status, at).await?
            } else {
                None
            }
        }
    };
    if let Some(id) = &wake {
        sqlx::query("UPDATE payments SET settle_at=$2 WHERE id=$1")
            .bind(id)
            .bind(at)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    if let Some(id) = wake {
        drain(db, &id).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::dispute_status;

    #[test]
    fn only_supported_dispute_events_change_a_hold() {
        for (kind, expected) in [
            ("created", "open"),
            ("under_review", "under_review"),
            ("won", "won"),
            ("lost", "lost"),
            ("closed", "closed"),
        ] {
            assert_eq!(
                dispute_status(&format!("payment.dispute.{kind}"), None),
                Some(expected)
            );
            assert_eq!(
                dispute_status("payment.dispute.updated", Some(kind)),
                Some(expected)
            );
        }
        assert_eq!(
            dispute_status("payment.dispute.updated", Some("unknown")),
            None
        );
        assert_eq!(dispute_status("payment.dispute.unknown", Some("won")), None);
    }
}
