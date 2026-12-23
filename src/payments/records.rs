use super::checkout::{DB, db_error, mode};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use std::{env, sync::OnceLock};

pub(super) type Result<T> = std::result::Result<T, (u16, &'static str)>;
pub(super) const BAD: (u16, &str) = (400, "Invalid date or cursor.");
pub(super) const DAY: i64 = 86400;
pub(super) const IST: i64 = 19800;
pub(super) fn india_day(at: i64) -> i64 {
    (at + IST).div_euclid(DAY)
}

static BUSINESS: OnceLock<Option<Value>> = OnceLock::new();

pub(super) fn issuer() -> Option<&'static Value> {
    BUSINESS.get().and_then(Option::as_ref)
}

fn valid_gstin(s: &str) -> bool {
    let c = s.as_bytes();
    c.len() == 15
        && c[..2].iter().all(u8::is_ascii_digit)
        && c[2..7].iter().all(u8::is_ascii_uppercase)
        && c[7..11].iter().all(u8::is_ascii_digit)
        && c[11].is_ascii_uppercase()
        && (c[12].is_ascii_uppercase() || matches!(c[12], b'1'..=b'9'))
        && c[13] == b'Z'
        && (c[14].is_ascii_uppercase() || c[14].is_ascii_digit())
}

pub(super) fn init() -> std::result::Result<(), &'static str> {
    let gstin = match env::var("AEGIS_GSTIN") {
        Err(env::VarError::NotPresent) => None,
        Ok(s) if valid_gstin(&s) => Some(s),
        _ => return Err("AEGIS_GSTIN must be a valid 15-character GSTIN."),
    };
    let field = |name| env::var(name).ok().filter(|s| !s.trim().is_empty());
    let details = match (
        field("AEGIS_BUSINESS_NAME"),
        field("AEGIS_BUSINESS_ADDRESS"),
        gstin,
    ) {
        (Some(name), Some(address), Some(gstin)) => {
            Some(json!({ "name":name,"address":address,"gstin":gstin }))
        }
        _ => None,
    };
    BUSINESS
        .set(details)
        .map_err(|_| "Records already initialized.")?;
    super::export::init()
}

pub(super) async fn audit(
    conn: &mut PgConnection,
    me: &str,
    action: &str,
    detail: &str,
) -> Result<()> {
    let saved = sqlx::query(
        "INSERT INTO staff_actions(staff_id,staff_name,action,detail,at)
        SELECT s.account_id,u.username,$2,$3,floor(extract(epoch FROM statement_timestamp()))
        FROM staff s JOIN account_users u ON u.id=s.account_id
        WHERE s.account_id=$1 AND u.suspended_at IS NULL",
    )
    .bind(me)
    .bind(action)
    .bind(detail)
    .execute(conn)
    .await
    .map_err(db_error)?;
    if saved.rows_affected() != 1 {
        return Err(crate::staff::DENIED);
    }
    Ok(())
}

fn balances(rows: Vec<(i64, i64, i64, i64)>) -> Value {
    let mut recent = [0; 3];
    let mut lifetime = [0; 3];
    for (day, amount, paid, returned) in rows {
        let totals = if day == -1 {
            &mut lifetime
        } else {
            &mut recent
        };
        totals[0] += amount - paid - returned;
        totals[1] += paid;
        totals[2] += returned;
    }
    let summary =
        |[held, paid, returned]: [i64; 3]| json!({"held":held,"paid":paid,"returned":returned});
    json!({"recent":summary(recent),"all":summary(lifetime)})
}

fn uuid(value: &Value) -> Result<&str> {
    value
        .as_str()
        .filter(|s| uuid::Uuid::parse_str(s).is_ok())
        .ok_or(BAD)
}

pub(crate) async fn earnings(db: &PgPool, me: &str, v: &Value, at: i64) -> Result<Value> {
    let before = &v["before"];
    let (stamp, id) = if before.is_null() {
        (i64::MAX, "")
    } else {
        (before["at"].as_i64().ok_or(BAD)?, uuid(&before["id"])?)
    };
    let mut data = json!({});
    if before.is_null() {
        let totals = sqlx::query_as(
            "SELECT day,amount,paid,reversed FROM earnings_totals
            WHERE coach=$1 AND env=$2 AND day BETWEEN $3::bigint-89 AND $3
            UNION ALL SELECT day,amount,paid,reversed FROM earnings_totals
            WHERE coach=$1 AND env=$2 AND day=-1 LIMIT 91",
        )
        .bind(me)
        .bind(mode())
        .bind(india_day(at))
        .fetch_all(db)
        .await
        .map_err(db_error)?;
        data["totals"] = balances(totals);
    }
    let mut rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object(
        'id',t.id,'at',t.created,'title',p.title,'number',i.number,'paymentId',p.id,
        'player',coalesce(a.username,'deleted user'),'share',t.amount-t.reversed,
        'returned',t.reversed,'updated',t.updated,'releaseAfter',
        CASE WHEN (p.slot IS NOT NULL AND p.units_total>1)
                OR (r.offer_kind='gameplay_review' AND r.status='cancelled' AND r.seller_done)
             THEN coalesce(r.problem_deadline,t.release_after) ELSE t.release_after END,'status',
        CASE WHEN t.status IN ('released','reversed') THEN t.status
             WHEN p.needs_recovery OR p.capture_review THEN 'review'
             WHEN EXISTS(SELECT 1 FROM disputes WHERE payment_id=p.id AND status IN ('open','under_review')) THEN 'dispute'
             WHEN EXISTS(SELECT 1 FROM reports WHERE request_id=p.request_id AND status='open') THEN 'report'
             ELSE t.status END)
        FROM (SELECT id,created,payment_id,status,amount,reversed,updated,release_after FROM transfers
            WHERE coach=$1 AND checkout_env=$2 AND (created,id)<($3,$4)
            ORDER BY created DESC,id DESC LIMIT 26) t JOIN payments p ON p.id=t.payment_id AND p.coach=$1
        LEFT JOIN account_users a ON a.id=p.player AND a.username_key IS NOT NULL
        LEFT JOIN coach_requests r ON r.id=p.request_id
        LEFT JOIN fee_invoices i ON i.payment_id=p.id ORDER BY t.created DESC,t.id DESC")
        .bind(me).bind(mode()).bind(stamp).bind(id).fetch_all(db).await.map_err(db_error)?;
    data["next"] = if rows.len() > 25 {
        json!({"at":rows[24]["at"],"id":rows[24]["id"]})
    } else {
        Value::Null
    };
    rows.truncate(25);
    data["items"] = Value::Array(rows);
    Ok(data)
}

// Use a stable cursor even when multiple payments share the same second.
// A balance reserved by a pending refund is not yet money returned.
pub(crate) async fn history(db: &PgPool, me: &str, v: &Value) -> Result<Value> {
    let before = &v["before"];
    let (at, id) = if before.is_null() {
        (i64::MAX, "")
    } else {
        (before["at"].as_i64().ok_or(BAD)?, uuid(&before["id"])?)
    };
    let mut rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',p.id,'at',p.created,'title',p.title,
            'coach',coalesce(u.username,'deleted user'),'total',p.total,'number',i.number,
            'status',CASE WHEN p.capture_review THEN 'review' ELSE p.status END,
            'refunded',coalesce(f.processed,0),'pending',coalesce(f.pending,0),
            'refundReview',coalesce(f.review,false))
         FROM (SELECT id,created,title,coach,total,status,capture_review FROM payments
           WHERE player=$1 AND checkout_env=$2 AND (created,id)<($3,$4)
             AND (status<>'created' OR capture_review)
           ORDER BY created DESC,id DESC LIMIT 26) p
         LEFT JOIN account_users u ON u.id=p.coach AND u.username_key IS NOT NULL
         LEFT JOIN fee_invoices i ON i.payment_id=p.id
         LEFT JOIN LATERAL (
            SELECT sum(amount) FILTER (WHERE status='processed') AS processed,
                   sum(amount) FILTER (WHERE status='pending') AS pending,
                   bool_or(status IN ('review','failed') AND NOT denied) AS review
              FROM refunds WHERE payment_id=p.id) f ON true
         ORDER BY p.created DESC,p.id DESC",
    )
    .bind(me)
    .bind(mode())
    .bind(at)
    .bind(id)
    .fetch_all(db)
    .await
    .map_err(db_error)?;
    let next = (rows.len() > 25).then(|| json!({"at":rows[24]["at"],"id":rows[24]["id"]}));
    rows.truncate(25);
    Ok(json!({"items":rows,"next":next}))
}

fn check_totals(data: &Value) -> Result<()> {
    let amount = |key: &str| data[key].as_i64().ok_or(DB);
    if amount("price")? + amount("serviceFee")? != amount("total")?
        || amount("serviceFee")? + amount("sellerFee")? != amount("fee")?
        || amount("gst")? > amount("fee")?
    {
        return Err(DB);
    }
    Ok(())
}

pub(crate) async fn receipt(db: &PgPool, me: &str, v: &Value, web: bool) -> Result<Value> {
    let after = if v["after"].is_null() {
        ""
    } else {
        uuid(&v["after"])?
    };
    let mut data:Value=sqlx::query_scalar("SELECT jsonb_build_object(
        'number',i.number,'date',i.issued,'title',p.title,'status',p.status,
        'business',p.invoice_issuer,'mode',p.checkout_env,'checkoutTerms',p.checkout_terms,
        'player',coalesce(a.username,'deleted user'),'coach',coalesce(b.username,'deleted user'),
        'price',p.price,'serviceFee',p.player_fee,'sellerFee',p.seller_fee,'total',p.total,'fee',i.fee,'gst',i.gst,
        'refunds',ARRAY(SELECT jsonb_build_object('id',f.id,'amount',f.amount,'date',f.updated,
          'status',CASE WHEN f.denied THEN 'denied' ELSE f.status END)
          FROM refunds f WHERE f.payment_id=p.id AND f.id>$5 ORDER BY f.id LIMIT 26))
        FROM payments p JOIN fee_invoices i ON i.payment_id=p.id
        LEFT JOIN account_users a ON a.id=p.player AND a.username_key IS NOT NULL
        LEFT JOIN account_users b ON b.id=p.coach AND b.username_key IS NOT NULL
        WHERE p.id=$1 AND p.checkout_env=$2 AND p.status IN ('captured','refunded','partly_refunded','disputed')
        AND ($3 IN (p.player,p.coach) OR ($4 AND EXISTS(SELECT 1 FROM staff WHERE account_id=$3)))")
        .bind(uuid(&v["paymentId"])?).bind(mode()).bind(me).bind(web).bind(after)
        .fetch_optional(db).await.map_err(db_error)?.ok_or(crate::staff::DENIED)?;
    check_totals(&data)?;
    let rows = data["refunds"].as_array_mut().ok_or(DB)?;
    let next = (rows.len() > 25).then(|| rows[24]["id"].clone());
    rows.truncate(25);
    data["next"] = json!(next);
    data["heading"] = if data["business"].is_object() {
        "Tax invoice"
    } else {
        "Receipt"
    }
    .into();
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn earnings_include_net_releases_and_partial_returns() {
        let data = balances(vec![
            (1, 8500, 0, 0),
            (2, 8500, 4250, 4250),
            (-1, 25500, 4250, 12750),
        ]);
        assert_eq!(
            data["recent"],
            json!({"held":8500,"paid":4250,"returned":4250})
        );
        assert_eq!(
            data["all"],
            json!({"held":8500,"paid":4250,"returned":12750})
        );
        assert_eq!(balances(vec![])["all"]["held"], 0);
    }
    #[test]
    fn receipt_fee_includes_tax() {
        let mut data = json!({"price":10000,"serviceFee":500,"sellerFee":1500,"total":10500,"fee":2000,"gst":305});
        assert!(check_totals(&data).is_ok());
        data["total"] = 10805.into();
        assert!(check_totals(&data).is_err());
        data["total"] = 10500.into();
        data["fee"] = 500.into();
        assert!(check_totals(&data).is_err());
    }
    #[test]
    fn gstin_format() {
        let mut sample = b"00XXXXX0000X1ZX".to_vec();
        assert!(valid_gstin(std::str::from_utf8(&sample).unwrap()));
        for index in [0, 2, 7, 11, 12, 13, 14] {
            let old = sample[index];
            sample[index] = b'_';
            assert!(!valid_gstin(std::str::from_utf8(&sample).unwrap()));
            sample[index] = old;
        }
        assert!(!valid_gstin(""));
        assert!(!valid_gstin("१२३४५"));
    }
}
