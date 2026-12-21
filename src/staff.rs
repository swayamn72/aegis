use crate::accounts::valid_username;
use hyper::HeaderMap;
use serde_json::{Value, json};
use sqlx::PgPool;

type Fail = (u16, &'static str);
type Res = Result<Value, Fail>;
const DB_ERROR: Fail = (503, "Service temporarily unavailable.");
pub const DENIED: Fail = (403, "Access denied.");
const BAD_ID: Fail = (400, "Invalid ID.");
const PROTECTED: Fail = (403, "Staff accounts cannot be suspended.");

pub fn web(headers: &HeaderMap) -> bool {
    if headers
        .get_all("x-aegis-client")
        .iter()
        .any(|v| v.as_bytes().eq_ignore_ascii_case(b"native"))
    {
        return false;
    }
    let mut origins = headers.get_all("origin").iter();
    let Some(origin) = origins.next() else {
        return true;
    };
    let Some(host) = headers.get("host").and_then(|h| h.to_str().ok()) else {
        return false;
    };
    origins.next().is_none()
        && !host.is_empty()
        && origin
            .to_str()
            .ok()
            .and_then(|s| {
                s.strip_prefix("https://")
                    .or_else(|| s.strip_prefix("http://"))
            })
            .is_some_and(|authority| authority.eq_ignore_ascii_case(host))
}

fn username(v: &Value) -> Result<&str, Fail> {
    v.as_str()
        .filter(|s| valid_username(s))
        .ok_or((400, "Enter a valid player tag."))
}

fn note(v: &Value) -> Result<Option<&str>, Fail> {
    match v {
        Value::Null => Ok(None),
        Value::String(s) if !s.contains('\0') && s.chars().count() <= 500 => {
            Ok(Some(s.trim()).filter(|s| !s.is_empty()))
        }
        _ => Err((400, "Enter a note of up to 500 characters.")),
    }
}

fn flag(v: &Value) -> Result<bool, Fail> {
    v.as_bool().ok_or((400, "Choose true or false."))
}

pub async fn handle(db: &PgPool, me: &str, op: &str, v: &Value) -> Res {
    let paid = crate::payments::payments_mode() != crate::payments::Mode::Off;
    if matches!(
        op,
        "staff_payout"
            | "staff_payouts"
            | "staff_payments"
            | "staff_recon"
            | "staff_reconcile"
            | "staff_export"
            | "staff_payment"
            | "staff_dispute_chat"
    ) && !paid
    {
        return Err((404, "Unknown action."));
    }
    match op {
        "staff_recon" => return crate::payments::recon::read(db, me, v).await,
        "staff_reconcile" => return crate::payments::recon::check(db, me, v).await,
        "staff_export" => return crate::payments::export::staff(db, me, v).await,
        _ => {}
    }
    if matches!(op, "staff_payment" | "staff_dispute_chat") {
        return payment_action(db, me, v, op == "staff_dispute_chat").await;
    }
    if op == "staff_payout" {
        return payout(db, me, v).await;
    }
    if op == "staff_overview" && paid {
        let mut data = read(db, me, op, v).await?;
        data["payments"] = true.into();
        data["coachReview"]=json!(sqlx::query_scalar::<_,String>("SELECT u.username FROM coach_review c JOIN account_users u ON u.id=c.coach
            WHERE c.third_at>=floor(extract(epoch FROM now()))::bigint-7776000 AND u.username_key IS NOT NULL
            AND EXISTS(SELECT 1 FROM staff WHERE account_id=$1) ORDER BY c.third_at DESC,c.coach LIMIT 50")
            .bind(me).fetch_all(db).await.map_err(|_|DB_ERROR)?);
        return Ok(data);
    }
    let mut detail = None;
    let cmd = match op {
        "staff_pro_review" => {
            detail = note(&v["note"])?;
            match v["decision"].as_str() {
                Some("approve") => "pro-approve",
                Some("reject") => "pro-reject",
                _ => return Err((400, "Choose approve or reject.")),
            }
        }
        "staff_verify" => {
            if flag(&v["verified"])? {
                "verify"
            } else {
                "unverify"
            }
        }
        "staff_listing" => {
            if flag(&v["hidden"])? {
                "reject"
            } else {
                "approve"
            }
        }
        "staff_resolve" => {
            let id = v["id"].as_i64().filter(|n| *n > 0).ok_or(BAD_ID)?;
            let choice = match &v["refund"] {
                Value::Null => None,
                Value::String(s) if matches!(s.as_str(), "full" | "partial" | "none") => {
                    Some(s.as_str())
                }
                _ => return Err((400, "Choose a refund outcome.")),
            };
            let result = resolve(
                db,
                Some(me),
                id,
                v["outcome"].as_str().unwrap_or_default(),
                note(&v["note"])?,
                choice,
            )
            .await?;
            if paid
                && let Some(payment) = sqlx::query_scalar::<_, String>(
                    "SELECT p.id FROM reports r
                JOIN payments p ON p.request_id=r.request_id WHERE r.id=$1 AND p.checkout_env=$2
                AND EXISTS(SELECT 1 FROM staff WHERE account_id=$3)",
                )
                .bind(id)
                .bind(crate::payments::mode())
                .bind(me)
                .fetch_optional(db)
                .await
                .map_err(|_| DB_ERROR)?
            {
                crate::payments::refunds::drain(db, &payment).await?;
            }
            return Ok(result);
        }
        "staff_suspend" => {
            let reason = v["reason"]
                .as_str()
                .filter(|s| !s.trim().is_empty() && !s.contains('\0') && s.chars().count() <= 200)
                .ok_or((400, "Enter a suspension reason of 1 to 200 characters."))?;
            detail = Some(reason.trim());
            "suspend"
        }
        "staff_unsuspend" => "unsuspend",
        _ => return read(db, me, op, v).await,
    };
    change(db, Some(me), cmd, username(&v["username"])?, detail, None).await
}

pub async fn admin(db: &PgPool, cmd: &str, tag: &str) -> Res {
    if cmd == "staff" {
        let rows: Vec<Value> = sqlx::query_scalar(
            "SELECT jsonb_build_object('username',u.username,'added_at',s.added_at)
            FROM staff s JOIN account_users u ON u.id=s.account_id
            WHERE s.account_id>coalesce((SELECT id FROM account_users WHERE username_key=$1),'')
            ORDER BY s.account_id LIMIT 100",
        )
        .bind(tag.to_ascii_lowercase())
        .fetch_all(db)
        .await
        .map_err(|_| DB_ERROR)?;
        return Ok(Value::Array(rows));
    }
    change(db, None, cmd, tag, None, None).await
}

pub async fn resolve(
    db: &PgPool,
    me: Option<&str>,
    id: i64,
    outcome: &str,
    note: Option<&str>,
    choice: Option<&str>,
) -> Res {
    if !matches!(outcome, "upheld" | "dismissed") {
        return Err((400, "Choose upheld or dismissed."));
    }
    change(
        db,
        me,
        "resolve",
        &id.to_string(),
        note,
        Some((outcome, choice)),
    )
    .await
}

// HTTP can only supply a resolved actor. The operator branch is reachable
// from CLI dispatch alone. Every changed row feeds the audit insert.
async fn change(
    db: &PgPool,
    me: Option<&str>,
    cmd: &str,
    tag: &str,
    detail: Option<&str>,
    resolution: Option<(&str, Option<&str>)>,
) -> Res {
    let outcome = resolution.map(|v| v.0);
    let choice = resolution
        .and_then(|v| v.1)
        .filter(|_| outcome == Some("upheld"));
    let actor = if me.is_some() {
        "SELECT u.id,u.username FROM staff s JOIN account_users u ON u.id=s.account_id
         WHERE s.account_id=$1 AND u.suspended_at IS NULL"
    } else {
        "SELECT $1::text AS id,'cli'::text AS username"
    };
    let mut extra = "";
    let mut missing = (404, "Account not found or already in that state.");
    let mutation = match cmd {
        "staff-add" if me.is_none() => {
            "INSERT INTO staff(account_id,added_at)
             SELECT id, floor(extract(epoch FROM statement_timestamp())) FROM account_users
             WHERE username_key=$2 AND suspended_at IS NULL FOR UPDATE
             ON CONFLICT DO NOTHING RETURNING account_id AS target"
        }
        "staff-remove" if me.is_none() => {
            "DELETE FROM staff WHERE account_id=(SELECT id FROM account_users WHERE username_key=$2)
             RETURNING account_id AS target"
        }
        "pro-approve" | "pro-reject" | "approve" | "reject" => {
            missing = (404, "No eligible profile for that tag.");
            match cmd {
                "pro-approve" => "UPDATE coach_profiles SET pro_status='approved'
                    WHERE pro_status='pending' AND status='approved'
                    AND account_id=(SELECT id FROM account_users WHERE username_key=$2)
                    AND EXISTS(SELECT 1 FROM allowed) RETURNING account_id AS target",
                "pro-reject" => "UPDATE coach_profiles SET pro_status='rejected'
                    WHERE pro_status IN ('pending','approved')
                    AND account_id=(SELECT id FROM account_users WHERE username_key=$2)
                    AND EXISTS(SELECT 1 FROM allowed) RETURNING account_id AS target",
                _ => "UPDATE coach_profiles SET status=CASE WHEN $4='approve' THEN 'approved' ELSE 'rejected' END
                    WHERE account_id=(SELECT id FROM account_users WHERE username_key=$2)
                    AND EXISTS(SELECT 1 FROM allowed) RETURNING account_id AS target",
            }
        }
        "verify" | "unverify" => {
            extra = ", verified AS (INSERT INTO verification_log(account_id,verified)
                SELECT target,$4='verify' FROM changed)";
            "UPDATE account_users SET verified=($4='verify') WHERE username_key=$2
             AND EXISTS(SELECT 1 FROM allowed) RETURNING id AS target"
        }
        "resolve" if outcome.is_some() => {
            missing = (404, "Open report not found.");
            if me.is_some() {
                "UPDATE reports SET status='resolved',outcome=$5,refund_choice=$6
                 WHERE id=$2::text::bigint AND status='open' AND EXISTS(SELECT 1 FROM allowed)
                 AND ($6::text IS DISTINCT FROM 'partial' OR EXISTS(SELECT 1 FROM coach_requests o
                     WHERE o.id=reports.request_id AND o.units_done BETWEEN 1 AND o.units_total-1))
                 RETURNING target"
            } else {
                "UPDATE reports SET status='resolved',outcome=$5 WHERE id=$2::text::bigint AND status='open'
                 AND EXISTS(SELECT 1 FROM allowed) RETURNING target"
            }
        }
        "suspend" | "unsuspend" if me.is_some() => {
            missing = (403, "This account cannot be suspended or reinstated.");
            "UPDATE account_users u SET suspended_at=CASE WHEN $4='suspend'
                THEN floor(extract(epoch FROM statement_timestamp()))::bigint END,
                suspended_reason=$3
             WHERE username_key=$2 AND (suspended_at IS NULL)=($4='suspend')
             AND EXISTS(SELECT 1 FROM allowed WHERE id<>u.id)
             AND NOT EXISTS(SELECT 1 FROM staff WHERE account_id=u.id) RETURNING u.id AS target"
        }
        _ => return Err((400, "Unknown moderation action.")),
    };
    let sql = format!(
        "WITH allowed AS ({actor}), changed AS ({mutation}) {extra},
        logged AS (
            INSERT INTO staff_actions(staff_id,staff_name,action,target_id,target_name,detail,at)
            SELECT a.id,a.username,$4,u.id,u.username,
                CASE WHEN $4='resolve' THEN 'Report #' || $2 || ' ' || $5::text ||
                    coalesce(' · ' || $3::text,'') ELSE $3::text END,
                floor(extract(epoch FROM statement_timestamp()))
            FROM changed c JOIN account_users u ON u.id=c.target CROSS JOIN allowed a
        ) SELECT EXISTS(SELECT 1 FROM allowed), EXISTS(SELECT 1 FROM changed)"
    );
    let annotated;
    let detail = if let Some(choice) = choice {
        annotated = format!("Refund {choice} · {}", detail.unwrap_or(""));
        Some(annotated.as_str())
    } else {
        detail
    };
    let mut query = sqlx::query_as(&sql)
        .bind(me)
        .bind(tag.to_ascii_lowercase())
        .bind(detail)
        .bind(cmd)
        .bind(outcome);
    if cmd == "resolve" && me.is_some() {
        query = query.bind(choice);
    }
    let (allowed, changed): (bool, bool) = query.fetch_one(db).await.map_err(|e| {
        if e.as_database_error().and_then(|e| e.code()).as_deref() == Some("P0403") {
            PROTECTED
        } else {
            DB_ERROR
        }
    })?;
    if !allowed {
        return Err(DENIED);
    }
    if !changed {
        return Err(missing);
    }
    Ok(match cmd {
        "verify" | "unverify" => json!({"username":tag,"verified":cmd=="verify"}),
        "resolve" => json!({"id":tag.parse::<i64>().ok(),"status":"resolved","outcome":outcome}),
        "approve" | "pro-approve" => json!({"status":"approved"}),
        "reject" | "pro-reject" => json!({"status":"rejected"}),
        "staff-add" | "staff-remove" => json!({"username":tag,"staff":cmd=="staff-add"}),
        _ => json!({"username":tag,"suspended":cmd=="suspend"}),
    })
}

const OVERVIEW: &str = "jsonb_build_object(
    'pendingPros',(SELECT count(*) FROM coach_profiles WHERE pro_status='pending'),
    'openReports',(SELECT count(*) FROM reports WHERE status='open'),
    'suspended',(SELECT count(*) FROM account_users WHERE suspended_at IS NOT NULL),
    'sellers',(SELECT count(*) FROM coach_profiles),
    'newPlayers',(SELECT count(*) FROM account_users WHERE created_at >=
        floor(extract(epoch FROM statement_timestamp()))::bigint-604800))";

const ACCOUNT: &str = "jsonb_build_object('username',u.username,'created',u.created_at,
    'verified',u.verified,'seller',p.status,'pro',p.pro_status,
    'suspended',u.suspended_at IS NOT NULL,
    'openReports',(SELECT count(*) FROM reports WHERE target=u.id AND status='open'))";

const ACCOUNT_DETAIL: &str = "jsonb_build_object('reason',u.suspended_reason,'suspendedAt',u.suspended_at,
    'upheldReports',(SELECT count(*) FROM reports WHERE target=u.id AND outcome='upheld'),
    'upheldNoShows',(SELECT count(*) FROM reports WHERE target=u.id AND outcome='upheld' AND reason='no_show'),
    'staff',EXISTS(SELECT 1 FROM staff WHERE account_id=u.id),
    'history',ARRAY(SELECT to_jsonb(h) FROM staff_actions h WHERE target_id=u.id
        ORDER BY at DESC,id DESC LIMIT 20),
    'reports',ARRAY(SELECT to_jsonb(r) || jsonb_build_object('reporterName',a.username,'targetName',b.username)
        FROM ((SELECT * FROM reports WHERE target=u.id ORDER BY created DESC,id DESC LIMIT 20)
            UNION ALL (SELECT * FROM reports WHERE reporter=u.id ORDER BY created DESC,id DESC LIMIT 20)) r
        JOIN account_users a ON a.id=r.reporter JOIN account_users b ON b.id=r.target
        ORDER BY r.created DESC,r.id DESC LIMIT 20))";

const PROS: &str = "SELECT jsonb_build_object('username',username,'game',game,
    'specialty',specialty,'achievement',achievement,'proof',proof,'applied',pro_applied_at,
    'id',account_id) FROM coach_profiles WHERE pro_status='pending'
    AND (pro_applied_at,account_id)>($2,$3) ORDER BY pro_applied_at,account_id LIMIT 26";

const REPORTS: &str = "SELECT to_jsonb(r) || jsonb_build_object(
    'reporterName',a.username,'targetName',b.username,
    'paidCoachReport',r.problem AND r.target=o.coach_id AND EXISTS(SELECT 1 FROM payments p
        WHERE p.request_id=o.id AND p.checkout_env IS NOT NULL AND p.status IN ('captured','partly_refunded','disputed')),
    'partial',o.units_done BETWEEN 1 AND o.units_total-1,
    'order',CASE WHEN o.id IS NOT NULL THEN jsonb_build_object('title',o.title,
        'kind',coalesce(o.offer_kind,o.kind),'format',o.kind,'slot',o.slot,'status',o.status,'price',o.price) END)
    FROM reports r JOIN account_users a ON a.id=r.reporter JOIN account_users b ON b.id=r.target
    LEFT JOIN coach_requests o ON o.id=r.request_id
    WHERE r.status='open' AND (r.created,r.id)<($2,$3::text::bigint)
    ORDER BY r.created DESC,r.id DESC LIMIT 26";

const PAYOUTS: &str = "SELECT jsonb_build_object('id',p.account_id,'username',u.username,
    'providerAccount',p.provider_account,'kyc',p.kyc,'updated',p.updated)
    FROM payout_accounts p JOIN account_users u ON u.id=p.account_id
    WHERE (p.updated,p.account_id)>($2,$3) ORDER BY p.updated,p.account_id LIMIT 26";

// Limit each index scan before looking up order context. Never return provider
// destinations, webhook payloads or participant contact information.
const PAYMENTS:&str="SELECT jsonb_build_object('id',q.id,'at',q.at,'kind',q.kind,
    'paymentId',p.id,'title',p.title,'player',a.username,'coach',b.username,
    'amount',coalesce(d.amount,f.amount,p.total),'reason',coalesce(d.reason,f.reason),
    'respondBy',d.respond_by,'dispute',d.provider_dispute,'failure',p.failed_step,
    'captureReview',p.capture_review,'needsRecovery',p.needs_recovery,'requestId',p.request_id,
    'slot',coalesce(o.slot,p.slot),'created',p.created,'expires',o.expires,'completed',o.completed_at,
    'units',p.units_total,'done',o.units_done,'status',o.status,
    'reports',ARRAY(SELECT jsonb_build_object('reason',r.reason,'created',r.created,
        'status',coalesce(r.outcome,r.status),'note',r.note,'response',r.response)
        FROM reports r WHERE r.request_id=p.request_id ORDER BY r.created DESC,r.id DESC LIMIT 20))
    FROM (
      (SELECT id,created AS at,payment_id,'review' AS kind FROM refunds
        WHERE status='review' AND (created,id)>($2,$3) ORDER BY created,id LIMIT 26)
      UNION ALL
      (SELECT id,created,payment_id,'dispute' FROM disputes
        WHERE status IN ('open','under_review') AND (created,id)>($2,$3) ORDER BY created,id LIMIT 26)
      UNION ALL
      (SELECT id,updated,id,'alert' FROM payments
        WHERE (needs_recovery OR capture_review OR failed_step IS NOT NULL)
        AND (updated,id)>($2,$3) ORDER BY updated,id LIMIT 26)
      ORDER BY at,id LIMIT 26
    ) q JOIN payments p ON p.id=q.payment_id
    LEFT JOIN coach_requests o ON o.id=p.request_id
    LEFT JOIN account_users a ON a.id=p.player LEFT JOIN account_users b ON b.id=p.coach
    LEFT JOIN refunds f ON f.id=q.id AND q.kind='review'
    LEFT JOIN disputes d ON d.id=q.id AND q.kind='dispute'
    ORDER BY q.at,q.id";

async fn payment_action(db: &PgPool, me: &str, v: &Value, chat: bool) -> Res {
    let id = v["paymentId"]
        .as_str()
        .filter(|s| uuid::Uuid::parse_str(s).is_ok())
        .ok_or(BAD_ID)?;
    let action = if chat {
        "chat"
    } else {
        v["decision"].as_str().ok_or(BAD_ID)?
    };
    let detail = note(&v["note"])?;
    let pay = v["payCoach"] == true;
    let mut tx = db.begin().await.map_err(|_| DB_ERROR)?;
    let (player,room):(String,Option<String>)=sqlx::query_as("SELECT player,request_id FROM payments
        WHERE id=$1 AND checkout_env=$2 AND EXISTS(SELECT 1 FROM staff WHERE account_id=$3) FOR UPDATE")
        .bind(id).bind(crate::payments::mode()).bind(me).fetch_optional(&mut *tx).await.map_err(|_|DB_ERROR)?.ok_or(DENIED)?;
    let stale = (409, "This item has changed. Refresh Payments.");
    let mut res = json!({"saved":true});
    let mut wake = false;
    let audit = match action {
        "approve" | "deny" => {
            let approve = action == "approve";
            let reason: String = sqlx::query_scalar(
                "UPDATE refunds SET status=CASE WHEN $3 THEN 'pending' ELSE 'failed' END,
                denied=NOT $3,created_by=$4,updated=floor(extract(epoch FROM now()))
                WHERE payment_id=$1 AND id=$2 AND status='review' RETURNING reason",
            )
            .bind(id)
            .bind(v["id"].as_str().ok_or(BAD_ID)?)
            .bind(approve)
            .bind(me)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|_| DB_ERROR)?
            .ok_or(stale)?;
            if pay && (approve || reason != "player_cancel_late") {
                return Err((400, "Only denied late cancellations can pay the coach."));
            }
            if !approve && !pay && reason == "player_cancel_late" {
                sqlx::query("UPDATE payments SET reverse_due=coach_share WHERE id=$1")
                    .bind(id)
                    .execute(&mut *tx)
                    .await
                    .map_err(|_| DB_ERROR)?;
            }
            wake = true;
            if approve {
                "refund-approve"
            } else {
                "refund-deny"
            }
        }
        "retry" => {
            if sqlx::query("SELECT id FROM payments WHERE id=$1 AND failed_step IS NOT NULL AND lease_until IS NULL AND NOT needs_recovery")
                .bind(id).fetch_optional(&mut *tx).await.map_err(|_|DB_ERROR)?.is_none(){return Err(stale);}
            wake = true;
            "payment-retry"
        }
        "handled" => {
            if detail.is_none() {
                return Err((400, "A reconciliation note is required."));
            }
            if sqlx::query("UPDATE payments SET needs_recovery=false,capture_review=false,settle_at=NULL,failed_step=NULL
                WHERE id=$1 AND (needs_recovery OR capture_review) AND lease_until IS NULL")
                .bind(id).execute(&mut *tx).await.map_err(|_|DB_ERROR)?.rows_affected()!=1{return Err(stale);}
            "payment-handled"
        }
        "chat" if chat => {
            if !sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(SELECT 1 FROM disputes WHERE payment_id=$1
                AND status IN ('open','under_review'))",
            )
            .bind(id)
            .fetch_one(&mut *tx)
            .await
            .map_err(|_| DB_ERROR)?
            {
                return Err(stale);
            }
            let mut messages:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('author',u.username,'text',m.body,'at',m.sent_at)
                FROM session_messages m JOIN account_users u ON u.id=m.sender WHERE m.room=$1
                AND EXISTS(SELECT 1 FROM disputes WHERE payment_id=$2 AND status IN ('open','under_review'))
                AND EXISTS(SELECT 1 FROM staff WHERE account_id=$3) ORDER BY m.seq DESC LIMIT 100")
                .bind(room).bind(id).bind(me).fetch_all(&mut *tx).await.map_err(|_|DB_ERROR)?;
            messages.reverse();
            res = json!({"messages":messages});
            "dispute-chat"
        }
        _ => return Err((400, "Choose a payment action.")),
    };
    if wake {
        sqlx::query("UPDATE payments SET settle_at=0 WHERE id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|_| DB_ERROR)?;
    }
    let detail = format!(
        "{id} {}{}",
        if pay { "Pay the coach. " } else { "" },
        detail.unwrap_or("")
    );
    if detail.chars().count() > 500 {
        return Err((400, "Shorten the note to 440 characters."));
    }
    if sqlx::query(
        "INSERT INTO staff_actions(staff_id,staff_name,action,target_id,target_name,detail,at)
        SELECT s.account_id,a.username,$2,u.id,u.username,$3,floor(extract(epoch FROM now()))
        FROM staff s JOIN account_users a ON a.id=s.account_id LEFT JOIN account_users u ON u.id=$4
        WHERE s.account_id=$1 AND a.suspended_at IS NULL",
    )
    .bind(me)
    .bind(audit)
    .bind(detail)
    .bind(player)
    .execute(&mut *tx)
    .await
    .map_err(|_| DB_ERROR)?
    .rows_affected()
        != 1
    {
        return Err(DENIED);
    }
    tx.commit().await.map_err(|_| DB_ERROR)?;
    if wake {
        crate::payments::refunds::drain(db, id).await?;
    }
    Ok(res)
}

async fn payout(db: &PgPool, me: &str, v: &Value) -> Res {
    let id = v["id"]
        .as_str()
        .and_then(|s| uuid::Uuid::parse_str(s).ok())
        .ok_or(BAD_ID)?;
    let status = v["kyc"]
        .as_str()
        .filter(|s| matches!(*s, "pending" | "active" | "rejected" | "suspended"))
        .ok_or((400, "Choose a payout status."))?;
    let invalid = (400, "Enter a valid Razorpay account ID.");
    let account = match &v["providerAccount"] {
        Value::Null => None,
        Value::String(s) if s.is_empty() => None,
        Value::String(s)
            if s.len() == 18
                && s.starts_with("acc_")
                && s[4..].bytes().all(|b| b.is_ascii_alphanumeric()) =>
        {
            Some(s.as_str())
        }
        _ => return Err(invalid),
    };
    if status == "active" && account.is_none() {
        return Err(invalid);
    }
    let result=sqlx::query("WITH actor AS (
        SELECT u.id,u.username FROM staff s JOIN account_users u ON u.id=s.account_id WHERE s.account_id=$1
    ), previous AS (SELECT provider_account FROM payout_accounts WHERE account_id=$2
    ), changed AS (
        UPDATE payout_accounts SET provider_account=coalesce($3,provider_account),kyc=$4,
            updated=floor(extract(epoch FROM statement_timestamp()))
        WHERE account_id=$2 AND provider='razorpay' AND EXISTS(SELECT 1 FROM actor)
        RETURNING account_id,updated
    ) INSERT INTO staff_actions(staff_id,staff_name,action,target_id,target_name,detail,at)
        SELECT a.id,a.username,'payout',u.id,u.username,
            $4 || CASE WHEN $3 IS DISTINCT FROM p.provider_account AND $3 IS NOT NULL THEN
                ' · payout account …' || coalesce(right(p.provider_account,4),'none') || ' → …' || right($3,4) ELSE '' END,
            c.updated
        FROM actor a CROSS JOIN previous p CROSS JOIN changed c JOIN account_users u ON u.id=c.account_id")
        .bind(me).bind(id.to_string()).bind(account).bind(status).execute(db).await.map_err(|e|{
            if e.as_database_error().is_some_and(|e|e.is_unique_violation()){
                (409,"This Razorpay account is already linked.")
            }else{DB_ERROR}
        })?;
    if result.rows_affected() == 0 {
        return Err(DENIED);
    }
    Ok(json!({"kyc":status}))
}

const LOG: &str = "SELECT to_jsonb(h) FROM staff_actions h
    WHERE (at,id)<($2,$3::text::bigint) ORDER BY at DESC,id DESC LIMIT 51";

fn cursor(v: &Value, pros: bool) -> Result<(i64, String), Fail> {
    if v.is_null() {
        return Ok(if pros {
            (0, String::new())
        } else {
            (i64::MAX, i64::MAX.to_string())
        });
    }
    let at = v["at"].as_i64().filter(|n| *n >= 0).ok_or(BAD_ID)?;
    let id = if pros {
        let id = v["id"].as_str().ok_or(BAD_ID)?;
        if uuid::Uuid::parse_str(id).is_err() {
            return Err(BAD_ID);
        }
        id.to_owned()
    } else {
        v["id"]
            .as_i64()
            .filter(|n| *n > 0)
            .ok_or(BAD_ID)?
            .to_string()
    };
    Ok((at, id))
}

async fn read(db: &PgPool, me: &str, op: &str, v: &Value) -> Res {
    let mut page = None;
    let mut tag = None;
    let expr = match op {
        "staff_overview" => OVERVIEW.to_owned(),
        "staff_accounts" => {
            let prefix = v["query"]
                .as_str()
                .filter(|s| {
                    (2..=20).contains(&s.len())
                        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                })
                .ok_or((400, "Enter 2 to 20 letters, numbers or underscores."))?;
            tag = Some(prefix.to_ascii_lowercase());
            // A literal range keeps underscores literal and works with a generic plan.
            format!(
                r#"to_jsonb(ARRAY(SELECT {ACCOUNT} FROM account_users u
                LEFT JOIN coach_profiles p ON p.account_id=u.id
                WHERE u.username_key COLLATE "C">=$2 AND u.username_key COLLATE "C"<($2||'{{')
                ORDER BY u.username_key COLLATE "C" LIMIT 20))"#
            )
        }
        "staff_account" => {
            tag = Some(username(&v["username"])?.to_ascii_lowercase());
            format!(
                "(SELECT {ACCOUNT} || {ACCOUNT_DETAIL} FROM account_users u
                LEFT JOIN coach_profiles p ON p.account_id=u.id WHERE u.username_key=$2 LIMIT 1)"
            )
        }
        _ => {
            let (sql, field, time, size) = match op {
                "staff_payments" => (PAYMENTS, "items", "at", 25),
                "staff_payouts" => (PAYOUTS, "payouts", "updated", 25),
                "staff_pros" => (PROS, "pros", "applied", 25),
                "staff_reports" => (REPORTS, "reports", "created", 25),
                "staff_log" => (LOG, "actions", "at", 50),
                _ => return Err((404, "Unknown action.")),
            };
            page = Some((field, time, size));
            format!("to_jsonb(ARRAY({sql}))")
        }
    };
    let sql = format!("SELECT {expr} WHERE EXISTS(SELECT 1 FROM staff WHERE account_id=$1)");
    let mut query = sqlx::query_scalar::<_, Option<Value>>(&sql).bind(me);
    if let Some(key) = tag {
        query = query.bind(key);
    }
    if page.is_some() {
        let pros = matches!(op, "staff_pros" | "staff_payouts" | "staff_payments");
        let (at, id) = cursor(&v[if pros { "after" } else { "before" }], pros)?;
        query = query.bind(at).bind(id);
    }
    let mut data = query
        .fetch_optional(db)
        .await
        .map_err(|_| DB_ERROR)?
        .ok_or(DENIED)?
        .ok_or((404, "Account not found."))?;
    if let Some((field, time, size)) = page {
        let rows = data.as_array_mut().ok_or(DB_ERROR)?;
        let next =
            (rows.len() > size).then(|| json!({"at":rows[size-1][time],"id":rows[size-1]["id"]}));
        rows.truncate(size);
        return Ok(json!({(field):rows,"next":next}));
    }
    if op == "staff_accounts" {
        return Ok(json!({"accounts":data}));
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origin_must_match_host_including_port() {
        let mut headers = HeaderMap::new();
        headers.insert("host", "local.test:4173".parse().unwrap());
        assert!(web(&headers));
        for origin in [
            "null",
            "http://local.test",
            "https://local.test:4173.evil",
            "http://evil",
        ] {
            headers.insert("origin", origin.parse().unwrap());
            assert!(!web(&headers));
        }
        headers.insert("origin", "http://local.test:4173".parse().unwrap());
        assert!(web(&headers));
        headers.insert("x-aegis-client", "native".parse().unwrap());
        assert!(!web(&headers));
    }

    #[tokio::test]
    async fn invalid_input_fails_before_queries() {
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        for (op, input) in [
            ("staff_account", json!({"username":"ab"})),
            ("staff_account", json!({"username":"a".repeat(21)})),
            ("staff_accounts", json!({"query":"a"})),
            ("staff_accounts", json!({"query":"a%"})),
            (
                "staff_pro_review",
                json!({"username":"player","decision":"allow"}),
            ),
            (
                "staff_pro_review",
                json!({"username":"player","decision":"reject","note":"a".repeat(501)}),
            ),
            ("staff_suspend", json!({"username":"player","reason":"   "})),
            (
                "staff_suspend",
                json!({"username":"player","reason":"a".repeat(201)}),
            ),
            (
                "staff_suspend",
                json!({"username":"player","reason":"bad\0input"}),
            ),
            ("staff_unsuspend", json!({"username":"bad tag"})),
            ("staff_listing", json!({"username":"player","hidden":1})),
            (
                "staff_verify",
                json!({"username":"player","verified":"true"}),
            ),
            ("staff_resolve", json!({"id":1})),
            ("staff_resolve", json!({"id":1,"outcome":"resolved"})),
            (
                "staff_resolve",
                json!({"id":1,"outcome":"upheld","note":"x".repeat(501)}),
            ),
            ("staff_resolve", json!({"id":-1})),
            ("staff_resolve", json!({"id":0})),
            ("staff_resolve", json!({"id":"invalid"})),
            ("staff_log", json!({"before":{"at":1,"id":0}})),
            ("staff_reports", json!({"before":12})),
        ] {
            assert_eq!(
                handle(&db, "me", op, &input).await.unwrap_err().0,
                400,
                "{op}"
            );
        }
    }
}
