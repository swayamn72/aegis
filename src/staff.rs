use crate::accounts::valid_username;
use hyper::HeaderMap;
use serde_json::{Value, json};
use sqlx::PgPool;

type Fail = (u16, &'static str);
type Res = Result<Value, Fail>;
const DB_ERROR: Fail = (503, "Service temporarily unavailable.");
pub const DENIED: Fail = (403, "Access denied.");
const BAD_ID: Fail = (400, "Invalid ID.");
const BAD_OUTCOME: Fail = (400, "Choose upheld or dismissed.");
const PROTECTED: Fail = (403, "Staff accounts cannot be suspended.");
const REFERRED: Fail = (403, "Another staff member must make this decision.");
const UNCONFIRMED: Fail = (
    409,
    "This transfer is unconfirmed. Match it in Razorpay before doing anything else.",
);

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

fn decision_note(v: &Value) -> Result<&str, Fail> {
    note(&v["note"])?.ok_or((400, "Enter a reason for this decision."))
}

// The affected player sees only this code, never the private note. Older clients omit it.
fn public_reason<'a>(v: &'a Value, allowed: &[&str]) -> Result<Option<&'a str>, Fail> {
    match &v["publicReason"] {
        Value::Null => Ok(None),
        Value::String(s) if allowed.contains(&s.as_str()) => Ok(Some(s)),
        _ => Err((400, "Choose a listed reason for the player.")),
    }
}

// The Pro status the reviewer saw. Older clients omit it. Only a rejection can start
// from two states, so an approval does not accept one.
fn expected_status<'a>(v: &'a Value, cmd: &str) -> Result<Option<&'a str>, Fail> {
    match v.get("expectedStatus") {
        None => Ok(None),
        Some(Value::String(s))
            if cmd == "pro-reject" && matches!(s.as_str(), "pending" | "approved") =>
        {
            Ok(Some(s))
        }
        _ => Err((400, "Refresh this application and try again.")),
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
        data["paymentMode"] = crate::payments::mode().into();
        data["coachReview"]=json!(sqlx::query_scalar::<_,String>("SELECT u.username FROM coach_review c JOIN account_users u ON u.id=c.coach
            WHERE c.third_at>=floor(extract(epoch FROM now()))::bigint-7776000 AND u.username_key IS NOT NULL
            AND c.coach<>$1 AND EXISTS(SELECT 1 FROM staff WHERE account_id=$1) ORDER BY c.third_at DESC,c.coach LIMIT 50")
            .bind(me).fetch_all(db).await.map_err(|_|DB_ERROR)?);
        return Ok(data);
    }
    let cmd = match op {
        "staff_pro_review" => match v["decision"].as_str() {
            Some("approve") => "pro-approve",
            Some("reject") => "pro-reject",
            _ => return Err((400, "Choose approve or reject.")),
        },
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
            let outcome = v["outcome"].as_str().unwrap_or_default();
            let allowed: &[&str] = match outcome {
                "upheld" => &["booking", "conduct", "other"],
                "dismissed" => &["insufficient", "other"],
                _ => return Err(BAD_OUTCOME),
            };
            let result = change(
                db,
                Some(me),
                "resolve",
                &id.to_string(),
                Decision {
                    detail: Some(decision_note(v)?),
                    reason: public_reason(v, allowed)?,
                    outcome: Some(outcome),
                    choice,
                    ..Default::default()
                },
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
                && crate::payments::refunds::drain(db, &payment).await.is_err()
            {
                // The decision is saved and due, so the worker settles it.
                eprintln!("Settlement after a report was delayed");
            }
            return Ok(result);
        }
        "staff_suspend" => "suspend",
        "staff_unsuspend" => "unsuspend",
        _ => return read(db, me, op, v).await,
    };
    let tag = username(&v["username"])?;
    let detail = if cmd == "suspend" {
        v["reason"]
            .as_str()
            .filter(|s| !s.trim().is_empty() && !s.contains('\0') && s.chars().count() <= 200)
            .ok_or((400, "Enter a suspension reason of 1 to 200 characters."))?
            .trim()
    } else {
        decision_note(v)?
    };
    let allowed: &[&str] = match cmd {
        "pro-reject" => &["proof", "profile", "conduct", "other"],
        "reject" => &["profile", "conduct", "other"],
        _ => &[],
    };
    let decision = Decision {
        detail: Some(detail),
        reason: public_reason(v, allowed)?,
        expected: if op == "staff_pro_review" {
            expected_status(v, cmd)?
        } else {
            None
        },
        ..Default::default()
    };
    change(db, Some(me), cmd, tag, decision).await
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
    change(db, None, cmd, tag, Decision::default()).await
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
        return Err(BAD_OUTCOME);
    }
    change(
        db,
        me,
        "resolve",
        &id.to_string(),
        Decision {
            detail: note,
            outcome: Some(outcome),
            choice,
            ..Default::default()
        },
    )
    .await
}

#[derive(Default)]
struct Decision<'a> {
    detail: Option<&'a str>,
    reason: Option<&'a str>,
    outcome: Option<&'a str>,
    choice: Option<&'a str>,
    expected: Option<&'a str>,
}

// HTTP can only supply a resolved actor. The operator branch is reachable
// from CLI dispatch alone. Every changed row feeds the audit insert.
async fn change(
    db: &PgPool,
    me: Option<&str>,
    cmd: &str,
    tag: &str,
    decision: Decision<'_>,
) -> Res {
    let Decision {
        detail,
        reason,
        outcome,
        choice,
        expected,
    } = decision;
    let choice = choice.filter(|_| outcome == Some("upheld"));
    let actor = if me.is_some() {
        "SELECT u.id,u.username FROM staff s JOIN account_users u ON u.id=s.account_id
         WHERE s.account_id=$1 AND u.suspended_at IS NULL"
    } else {
        "SELECT $1::text AS id,'cli'::text AS username"
    };
    // Evaluate independence in the same statement as the write and its audit row.
    // Both general reports and booking problems store the two parties on reports.
    let independent = match (me, cmd) {
        (None, _) => "TRUE",
        (Some(_), "resolve") => {
            "NOT EXISTS(SELECT 1 FROM reports r
            WHERE r.id=$2::text::bigint AND actor.id IN (r.reporter,r.target))"
        }
        _ => "NOT EXISTS(SELECT 1 FROM account_users u WHERE u.username_key=$2 AND u.id=actor.id)",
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
                    WHERE pro_status IN ('pending','approved') AND ($7::text IS NULL OR pro_status=$7)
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
                // Only this attributable, independent decision can count publicly.
                "UPDATE reports SET status='resolved',outcome=$5,refund_choice=$7,
                 independently_reviewed=($5='upheld' AND reason='no_show' AND EXISTS(
                     SELECT 1 FROM coach_requests b WHERE b.id=reports.request_id
                     AND b.coach_id=reports.target AND b.player_id=reports.reporter))
                 WHERE id=$2::text::bigint AND status='open' AND EXISTS(SELECT 1 FROM allowed)
                 AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.request_id=reports.request_id AND p.checkout_env<>$8)
                 AND ($7::text IS DISTINCT FROM 'partial' OR EXISTS(SELECT 1 FROM coach_requests o
                     WHERE o.id=reports.request_id AND o.units_done+
                      (o.offer_kind='gameplay_review' AND (o.feedback IS NOT NULL OR o.seller_done))::int BETWEEN 1 AND o.units_total-1))
                 RETURNING target"
            } else {
                missing = (
                    404,
                    "Open report not found. For a paid booking, set AEGIS_PAYMENTS to its environment.",
                );
                "UPDATE reports SET status='resolved',outcome=$5 WHERE id=$2::text::bigint AND status='open'
                 AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.request_id=reports.request_id AND p.checkout_env<>$7)
                 AND EXISTS(SELECT 1 FROM allowed) RETURNING target"
            }
        }
        "suspend" | "unsuspend" if me.is_some() => {
            missing = (403, "This account cannot be suspended or reinstated.");
            "UPDATE account_users u SET suspended_at=CASE WHEN $4='suspend'
                THEN floor(extract(epoch FROM statement_timestamp()))::bigint END,
                suspended_reason=CASE WHEN $4='suspend' THEN $3::text END
             WHERE username_key=$2 AND (suspended_at IS NULL)=($4='suspend')
             AND EXISTS(SELECT 1 FROM allowed WHERE id<>u.id)
             AND NOT EXISTS(SELECT 1 FROM staff WHERE account_id=u.id) RETURNING u.id AS target"
        }
        _ => return Err((400, "Unknown moderation action.")),
    };
    // Only a resolution's tag is a number. Never cast a player tag.
    let report = if cmd == "resolve" {
        "$2::text::bigint"
    } else {
        "NULL::bigint"
    };
    let sql = format!(
        "WITH actor AS ({actor}), allowed AS (SELECT * FROM actor WHERE {independent}),
        changed AS ({mutation}) {extra},
        logged AS (
            INSERT INTO staff_actions(staff_id,staff_name,action,target_id,target_name,
                report_id,public_reason,detail,at)
            SELECT a.id,a.username,$4,u.id,u.username,{report},$6::text,
                CASE WHEN $4='resolve' THEN 'Report #' || $2 || ' ' || $5::text ||
                    coalesce(' · ' || $3::text,'') ELSE $3::text END,
                floor(extract(epoch FROM statement_timestamp()))
            FROM changed c JOIN account_users u ON u.id=c.target CROSS JOIN allowed a
        ) SELECT EXISTS(SELECT 1 FROM actor), EXISTS(SELECT 1 FROM allowed), EXISTS(SELECT 1 FROM changed)"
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
        .bind(outcome)
        .bind(reason);
    if cmd == "resolve" {
        // The CLI never starts a provider, so mode() is always off there.
        query = if me.is_some() {
            query.bind(choice).bind(crate::payments::mode())
        } else {
            query.bind(crate::payments::operator_env().map_err(|msg| (400, msg))?)
        };
    } else if cmd == "pro-reject" {
        query = query.bind(expected);
    }
    let (authorized, independent, changed): (bool, bool, bool) =
        query.fetch_one(db).await.map_err(|e| {
            if e.as_database_error().and_then(|e| e.code()).as_deref() == Some("P0403") {
                PROTECTED
            } else {
                DB_ERROR
            }
        })?;
    if !authorized {
        return Err(DENIED);
    }
    // A party who guesses a report ID must not learn that the hidden case exists.
    if !independent && cmd != "resolve" {
        return Err(REFERRED);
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

// Staff reads leave out every case the reader is part of, before any LIMIT or count.
// A resolution whose report is purged or was never linked is hidden from everyone,
// because its parties can no longer be checked. Payment entries start with the payment
// ID and target the player, so the coach is checked on the payment itself.
macro_rules! audit_visible {
    () => {
        "h.target_id IS DISTINCT FROM $1 AND (h.action<>'resolve' OR EXISTS(
            SELECT 1 FROM reports c WHERE c.id=h.report_id AND $1 NOT IN (c.reporter,c.target)))
            AND NOT EXISTS(SELECT 1 FROM payments m WHERE m.id=left(h.detail,36)
                AND $1 IN (m.player,m.coach))"
    };
}

const OVERVIEW: &str = "jsonb_build_object(
    'pendingPros',(SELECT count(*) FROM coach_profiles WHERE pro_status='pending'),
    'openReports',(SELECT count(*) FROM reports WHERE status='open' AND $1 NOT IN (reporter,target)),
    'suspended',(SELECT count(*) FROM account_users WHERE suspended_at IS NOT NULL),
    'sellers',(SELECT count(*) FROM coach_profiles),
    'newPlayers',(SELECT count(*) FROM account_users WHERE created_at >=
        floor(extract(epoch FROM statement_timestamp()))::bigint-604800))";

const ACCOUNT: &str = "jsonb_build_object('username',u.username,'created',u.created_at,
    'verified',u.verified,'seller',p.status,'pro',p.pro_status,
    'suspended',u.suspended_at IS NOT NULL,
    'openReports',(SELECT count(*) FROM reports WHERE target=u.id AND status='open'
        AND $1 NOT IN (reporter,target)))";

const ACCOUNT_DETAIL: &str = concat!(
    "jsonb_build_object('reason',CASE WHEN u.id<>$1 THEN u.suspended_reason END,
    'suspendedAt',u.suspended_at,
    'conflict',u.id=$1,
    'upheldReports',(SELECT count(*) FROM reports WHERE target=u.id AND outcome='upheld'
        AND $1 NOT IN (reporter,target)),
    'upheldNoShows',(SELECT count(*) FROM reports WHERE target=u.id AND outcome='upheld' AND reason='no_show'
        AND $1 NOT IN (reporter,target)),
    'staff',EXISTS(SELECT 1 FROM staff WHERE account_id=u.id),
    'history',ARRAY(SELECT to_jsonb(h)-'report_id'-'public_reason' FROM staff_actions h
        WHERE h.target_id=u.id AND ",
    audit_visible!(),
    " ORDER BY h.at DESC,h.id DESC LIMIT 20),
    'reports',ARRAY(SELECT to_jsonb(r) || jsonb_build_object('reporterName',a.username,'targetName',b.username)
        FROM ((SELECT * FROM reports WHERE target=u.id AND $1 NOT IN (reporter,target)
                ORDER BY created DESC,id DESC LIMIT 20)
            UNION ALL (SELECT * FROM reports WHERE reporter=u.id AND $1 NOT IN (reporter,target)
                ORDER BY created DESC,id DESC LIMIT 20)) r
        JOIN account_users a ON a.id=r.reporter JOIN account_users b ON b.id=r.target
        ORDER BY r.created DESC,r.id DESC LIMIT 20))"
);

const PROS: &str =
    "SELECT jsonb_build_object('username',username,'game',game,'conflict',account_id=$1,
    'specialty',specialty,'achievement',achievement,'proof',proof,'applied',pro_applied_at,
    'id',account_id) FROM coach_profiles WHERE pro_status='pending'
    AND (pro_applied_at,account_id)>($2,$3) ORDER BY pro_applied_at,account_id LIMIT 26";

const REPORTS: &str = "SELECT to_jsonb(r) || jsonb_build_object(
    'conflict',$1 IN (r.reporter,r.target),
    'reporterName',a.username,'targetName',b.username,
    'paidCoachReport',r.problem AND r.target=o.coach_id AND EXISTS(SELECT 1 FROM payments p
        WHERE p.request_id=o.id AND p.checkout_env=$4 AND p.status IN ('captured','partly_refunded','disputed')),
    'partial',o.units_done+(o.offer_kind='gameplay_review' AND (o.feedback IS NOT NULL OR o.seller_done))::int BETWEEN 1 AND o.units_total-1,
    'order',CASE WHEN o.id IS NOT NULL THEN jsonb_build_object('title',o.title,
        'kind',coalesce(o.offer_kind,o.kind),'format',o.kind,'slot',o.slot,'status',o.status,'price',o.price) END)
    FROM reports r JOIN account_users a ON a.id=r.reporter JOIN account_users b ON b.id=r.target
    LEFT JOIN coach_requests o ON o.id=r.request_id
    WHERE r.status='open' AND $1 NOT IN (r.reporter,r.target) AND (r.created,r.id)<($2,$3::text::bigint)
    AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.request_id=r.request_id AND p.checkout_env<>$4)
    ORDER BY r.created DESC,r.id DESC LIMIT 26";

// $4 is the running payment environment. Simulator and Razorpay test rows never mix.
const PAYOUTS: &str = "SELECT jsonb_build_object('id',p.account_id,'username',u.username,
    'conflict',p.account_id=$1,
    'providerAccount',CASE WHEN p.account_id<>$1 THEN p.provider_account END,
    'kyc',p.kyc,'updated',p.updated)
    FROM payout_accounts p JOIN account_users u ON u.id=p.account_id
    WHERE p.checkout_env=$4 AND (p.updated,p.account_id)>($2,$3)
    ORDER BY p.updated,p.account_id LIMIT 26";

// Limit each index scan before looking up order context. Never return provider
// destinations, webhook payloads or participant contact information. Provider
// references are included because staff need them to find evidence in Razorpay.
const PAYMENTS:&str="SELECT jsonb_build_object('id',q.id,'at',q.at,'kind',q.kind,
    'paymentId',p.id,'title',p.title,'player',a.username,'coach',b.username,
    'amount',coalesce(d.amount,f.amount,p.total),'reason',coalesce(d.reason,f.reason),
    'respondBy',d.respond_by,'dispute',d.provider_dispute,'disputeStatus',d.status,
    'providerPayment',p.provider_payment,'providerTransfer',t.provider_transfer,
    'transfer',t.status,'transferAmount',t.amount,'transferReversed',t.reversed,
    'reversing',p.reversing IS NOT NULL,'failure',p.failed_step,
    'captureReview',p.capture_review,'needsRecovery',p.needs_recovery,'requestId',p.request_id,
    'slot',coalesce(o.slot,p.slot),'created',p.created,'expires',o.expires,'completed',o.completed_at,
    'units',p.units_total,'done',o.units_done+(o.offer_kind='gameplay_review' AND (o.feedback IS NOT NULL OR o.seller_done))::int,'status',o.status,
    'reports',ARRAY(SELECT jsonb_build_object('reason',r.reason,'created',r.created,
        'status',coalesce(r.outcome,r.status),'note',r.note,'response',r.response)
        FROM reports r WHERE r.request_id=p.request_id ORDER BY r.created DESC,r.id DESC LIMIT 20))
    FROM (
      (SELECT r.id,r.created AS at,r.payment_id,'review' AS kind
        FROM refunds r JOIN payments p ON p.id=r.payment_id
        WHERE r.status='review' AND p.checkout_env=$4 AND $1 NOT IN (p.player,p.coach)
        AND (r.created,r.id)>($2,$3) ORDER BY r.created,r.id LIMIT 26)
      UNION ALL
      (SELECT x.id,x.created,x.payment_id,'dispute'
        FROM disputes x JOIN payments p ON p.id=x.payment_id
        WHERE x.status IN ('open','under_review') AND p.checkout_env=$4 AND $1 NOT IN (p.player,p.coach)
        AND (x.created,x.id)>($2,$3) ORDER BY x.created,x.id LIMIT 26)
      UNION ALL
      (SELECT p.id,p.updated,p.id,'alert' FROM payments p
        WHERE (p.needs_recovery OR p.capture_review OR p.failed_step IS NOT NULL)
        AND p.checkout_env=$4 AND $1 NOT IN (p.player,p.coach)
        AND (p.updated,p.id)>($2,$3) ORDER BY p.updated,p.id LIMIT 26)
      ORDER BY at,id LIMIT 26
    ) q JOIN payments p ON p.id=q.payment_id
    LEFT JOIN LATERAL (SELECT status,amount,reversed,provider_transfer FROM transfers
        WHERE payment_id=p.id ORDER BY created,id LIMIT 1) t ON true
    LEFT JOIN coach_requests o ON o.id=p.request_id
    LEFT JOIN account_users a ON a.id=p.player LEFT JOIN account_users b ON b.id=p.coach
    LEFT JOIN refunds f ON f.id=q.id AND q.kind='review'
    LEFT JOIN disputes d ON d.id=q.id AND q.kind='dispute'
    ORDER BY q.at,q.id";

fn transfer_id(s: &str) -> bool {
    (5..=100).contains(&s.len())
        && s.starts_with("trf_")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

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
    if action == "record" && crate::payments::payments_mode() == crate::payments::Mode::Test {
        let provider_id = v["providerTransfer"]
            .as_str()
            .filter(|s| transfer_id(s))
            .ok_or((400, "Enter the Razorpay transfer ID."))?;
        // No database lock across network I/O. These fields are immutable,
        // and the final write rechecks the role, environment and pending state.
        let (source,destination,amount):(String,String,i64)=sqlx::query_as(
            "SELECT p.provider_payment,p.destination,t.amount FROM payments p JOIN transfers t ON t.payment_id=p.id
             WHERE p.id=$1 AND p.checkout_env='test' AND $2 NOT IN (p.player,p.coach)
               AND p.needs_recovery AND t.status='pending' AND p.lease_until IS NULL
               AND EXISTS (SELECT 1 FROM staff WHERE account_id=$2)")
            .bind(id).bind(me).fetch_optional(db).await.map_err(|_|DB_ERROR)?.ok_or(DENIED)?;
        if !crate::payments::verify_hold(provider_id, &source, &destination, amount).await {
            return Err((
                409,
                "Could not verify the held transfer with Razorpay. Check the payment, coach and amount.",
            ));
        }
    }
    let mut tx = db.begin().await.map_err(|_| DB_ERROR)?;
    // A party gets the same answer as for a payment that does not exist here.
    let (player, room): (String, Option<String>) = sqlx::query_as(
        "SELECT player,request_id FROM payments
        WHERE id=$1 AND checkout_env=$2 AND $3 NOT IN (player,coach)
        AND EXISTS(SELECT 1 FROM staff WHERE account_id=$3) FOR UPDATE",
    )
    .bind(id)
    .bind(crate::payments::mode())
    .bind(me)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| DB_ERROR)?
    .ok_or(DENIED)?;
    let unconfirmed: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM transfers WHERE payment_id=$1 AND status='pending')",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| DB_ERROR)?;
    // Nobody knows whether the provider made this transfer. Repeating the step could pay
    // twice, and clearing the alert would hide an unpaid coach.
    if unconfirmed && matches!(action, "retry" | "recheck" | "handled") {
        return Err(UNCONFIRMED);
    }
    let stale = (409, "This item has changed. Refresh Payments.");
    let mut res = json!({"saved":true});
    let mut wake = false;
    let mut prefix = String::new();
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
            if pay {
                prefix = "Pay the coach. ".into();
            }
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
        // An uncertain reversal keeps its target, so the worker only asks the provider
        // what happened. It never sends the reversal again.
        "recheck" => {
            if sqlx::query(
                "UPDATE payments SET needs_recovery=false WHERE id=$1 AND needs_recovery
                AND reversing IS NOT NULL AND NOT capture_review AND lease_until IS NULL",
            )
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|_| DB_ERROR)?
            .rows_affected()
                != 1
            {
                return Err(stale);
            }
            wake = true;
            prefix = "Checked with provider. ".into();
            "payment-retry"
        }
        // The only staff correction of the ledger. It needs provider evidence: a transfer
        // reconciliation found in this environment, unknown to Aegis, for the exact amount.
        "record" => {
            let transfer = v["providerTransfer"]
                .as_str()
                .filter(|s| transfer_id(s))
                .ok_or((400, "Enter the Razorpay transfer ID."))?;
            if detail.is_none() {
                return Err((400, "A reconciliation note is required."));
            }
            let unmatched = (
                409,
                "No unmatched Razorpay transfer has this ID and amount. Run reconciliation for its date first.",
            );
            let recorded = sqlx::query(
                "UPDATE transfers t SET status='held',provider_transfer=$2,
                updated=floor(extract(epoch FROM now()))
                WHERE t.payment_id=$1 AND t.status='pending' AND t.provider_transfer IS NULL
                AND EXISTS(SELECT 1 FROM payments p WHERE p.id=$1 AND p.needs_recovery AND p.lease_until IS NULL)
                AND EXISTS(SELECT 1 FROM recon_runs r JOIN recon_items i ON i.run=r.id
                    WHERE r.env=$3 AND r.status='mismatch' AND i.kind='transfer'
                    AND i.provider_id=$2 AND i.payment_id IS NULL AND i.theirs=t.amount AND i.note='Missing in Aegis')",
            )
            .bind(id)
            .bind(transfer)
            .bind(crate::payments::mode())
            .execute(&mut *tx)
            .await
            .map_err(|e| {
                if e.as_database_error().is_some_and(|e| e.is_unique_violation()) {
                    (409, "This Razorpay transfer is already recorded.")
                } else {
                    DB_ERROR
                }
            })?;
            if recorded.rows_affected() != 1 {
                return Err(if unconfirmed { unmatched } else { stale });
            }
            sqlx::query("UPDATE payments SET needs_recovery=false WHERE id=$1")
                .bind(id)
                .execute(&mut *tx)
                .await
                .map_err(|_| DB_ERROR)?;
            wake = true;
            res["ledger"] = "corrected".into();
            prefix = format!("Ledger corrected: {transfer} is held. ");
            "reconcile"
        }
        // An acknowledgement clears the alert and leaves settlement stopped. It must
        // never read as a correction.
        "handled" => {
            if detail.is_none() {
                return Err((400, "A reconciliation note is required."));
            }
            if sqlx::query("UPDATE payments SET needs_recovery=false,capture_review=false,settle_at=NULL,failed_step=NULL
                WHERE id=$1 AND (needs_recovery OR capture_review) AND lease_until IS NULL")
                .bind(id).execute(&mut *tx).await.map_err(|_|DB_ERROR)?.rows_affected()!=1{return Err(stale);}
            res["ledger"] = "unchanged".into();
            prefix = "Ledger unchanged. ".into();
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
    let detail = format!("{id} {prefix}{}", detail.unwrap_or(""));
    if detail.chars().count() > 500 {
        return Err((400, "Shorten the note."));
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
    if wake && crate::payments::refunds::drain(db, id).await.is_err() {
        // The decision is saved and still due. An error here would invite a second one.
        res["queued"] = true.into();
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
    let cashfree = crate::payments::provider_name() == "cashfree";
    let invalid = if cashfree {
        (400, "Enter a valid Cashfree vendor ID.")
    } else {
        (400, "Enter a valid Razorpay account ID.")
    };
    let account = match &v["providerAccount"] {
        Value::Null => None,
        Value::String(s) if s.is_empty() => None,
        Value::String(s)
            if cashfree
                && (3..=50).contains(&s.len())
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') =>
        {
            Some(s.as_str())
        }
        Value::String(s)
            if !cashfree
                && s.len() == 18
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
    let evidence = note(&v["note"])?;
    if evidence.is_some_and(|s| s.chars().count() > 400) {
        return Err((400, "Shorten the note to 400 characters."));
    }
    // The version the reviewer saw. Older clients omit it.
    let seen = match &v["updated"] {
        Value::Null => None,
        at => Some(at.as_i64().ok_or((400, "Refresh Payouts and try again."))?),
    };
    let id = id.to_string();
    if id == me {
        return Err(REFERRED);
    }
    let result=sqlx::query("WITH actor AS (
        SELECT u.id,u.username FROM staff s JOIN account_users u ON u.id=s.account_id
        WHERE s.account_id=$1 AND s.account_id<>$2 AND u.suspended_at IS NULL
    ), previous AS (SELECT provider_account FROM payout_accounts WHERE account_id=$2 AND checkout_env=$5
    ), changed AS (
        UPDATE payout_accounts SET provider_account=coalesce($3,provider_account),kyc=$4,
            updated=greatest(updated+1,floor(extract(epoch FROM statement_timestamp()))::bigint)
        WHERE account_id=$2 AND checkout_env=$5 AND provider=$8
        AND ($6::bigint IS NULL OR updated=$6) AND EXISTS(SELECT 1 FROM actor)
        RETURNING account_id,updated
    ) INSERT INTO staff_actions(staff_id,staff_name,action,target_id,target_name,detail,at)
        SELECT a.id,a.username,'payout',u.id,u.username,
            $4 || ' · ' || $5 || CASE WHEN $3 IS DISTINCT FROM p.provider_account AND $3 IS NOT NULL THEN
                ' · payout account …' || coalesce(right(p.provider_account,4),'none') || ' → …' || right($3,4) ELSE '' END
                || coalesce(' · ' || $7::text,''),
            floor(extract(epoch FROM statement_timestamp()))
        FROM actor a CROSS JOIN previous p CROSS JOIN changed c JOIN account_users u ON u.id=c.account_id")
        .bind(me).bind(id).bind(account).bind(status).bind(crate::payments::mode()).bind(seen).bind(evidence)
        .bind(crate::payments::provider_name())
        .execute(db).await.map_err(|e|{
            if e.as_database_error().is_some_and(|e|e.is_unique_violation()){
                (409,"This payout account is already linked.")
            }else{DB_ERROR}
        })?;
    if result.rows_affected() == 0 {
        return Err(if seen.is_some() {
            (409, "This payout account has changed. Refresh Payouts.")
        } else {
            DENIED
        });
    }
    Ok(json!({"kyc":status}))
}

const LOG: &str = concat!(
    "SELECT to_jsonb(h)-'report_id'-'public_reason' FROM staff_actions h
    WHERE (h.at,h.id)<($2,$3::text::bigint) AND ",
    audit_visible!(),
    " ORDER BY h.at DESC,h.id DESC LIMIT 51"
);

// The outcome comes from the audited text, so later changes cannot rewrite history.
// A general report stays private from its target. Only a booking problem reaches both sides.
const DECISIONS: &str = "SELECT to_jsonb(ARRAY(
    SELECT jsonb_build_object('id',d.id,'at',d.at,'kind',d.kind,
        'reason',coalesce(d.public_reason,'other'),'role',d.role)
    FROM (
        SELECT h.id,h.at,h.public_reason,'owner' AS role,
            CASE h.action WHEN 'pro-reject' THEN 'pro_rejected' ELSE 'listing_hidden' END AS kind
        FROM staff_actions h
        WHERE h.target_id=$1 AND h.action IN ('pro-reject','reject') AND h.id<$3
        UNION ALL
        SELECT h.id,h.at,h.public_reason,CASE WHEN r.reporter=$1 THEN 'reporter' ELSE 'subject' END,
            CASE WHEN starts_with(h.detail,'Report #' || r.id || ' upheld')
                THEN 'report_upheld' ELSE 'report_dismissed' END
        FROM reports r JOIN staff_actions h ON h.report_id=r.id
        WHERE (r.reporter=$1 OR (r.target=$1 AND r.problem)) AND h.action='resolve' AND h.id<$3
    ) d ORDER BY d.id DESC LIMIT 21))
    FROM account_users u WHERE u.id=$1 AND u.username=$2 AND u.suspended_at IS NULL";

/// Decisions about the signed-in player: their own listing and Pro reviews, reports they
/// filed and booking problems they received. Open to every account, not only staff.
pub async fn support_decisions(db: &PgPool, me: &str, v: &Value) -> Res {
    const PAGE: usize = 20;
    let tag = username(&v["username"])?;
    let before = match &v["before"] {
        Value::Null => i64::MAX,
        id => id.as_i64().filter(|n| *n > 0).ok_or(BAD_ID)?,
    };
    // A different tab may have replaced the session. The tag check fails that request.
    let mut data: Value = sqlx::query_scalar(DECISIONS)
        .bind(me)
        .bind(tag)
        .bind(before)
        .fetch_optional(db)
        .await
        .map_err(|_| DB_ERROR)?
        .ok_or(crate::accounts::SIGN_IN)?;
    let rows = data.as_array_mut().ok_or(DB_ERROR)?;
    let next = (rows.len() > PAGE).then(|| rows[PAGE - 1]["id"].clone());
    rows.truncate(PAGE);
    Ok(json!({"decisions":rows,"next":next}))
}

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
    if matches!(op, "staff_payouts" | "staff_payments" | "staff_reports") {
        query = query.bind(crate::payments::mode());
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
            ("staff_resolve", json!({"id":1,"note":"Reviewed"})),
            (
                "staff_resolve",
                json!({"id":1,"outcome":"resolved","note":"Reviewed"}),
            ),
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

    #[tokio::test]
    async fn public_reasons_must_fit_the_decision() {
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        let invalid = (400, "Choose a listed reason for the player.");
        for (op, input, reasons) in [
            (
                "staff_pro_review",
                json!({"decision":"reject"}),
                vec![json!("booking"), json!("Proof"), json!(""), json!(1)],
            ),
            (
                "staff_pro_review",
                json!({"decision":"approve"}),
                vec![json!("other")],
            ),
            (
                "staff_listing",
                json!({"hidden":true}),
                vec![json!("proof"), json!(["other"])],
            ),
            (
                "staff_listing",
                json!({"hidden":false}),
                vec![json!("other")],
            ),
            (
                "staff_resolve",
                json!({"outcome":"upheld"}),
                vec![json!("insufficient"), json!("proof")],
            ),
            (
                "staff_resolve",
                json!({"outcome":"dismissed"}),
                vec![json!("booking"), json!("conduct"), json!(false)],
            ),
        ] {
            for reason in reasons {
                let mut input = input.clone();
                input["id"] = 1.into();
                input["username"] = "player".into();
                input["note"] = "Reviewed".into();
                input["publicReason"] = reason;
                assert_eq!(
                    handle(&db, "me", op, &input).await,
                    Err(invalid),
                    "{op} {input}"
                );
            }
        }
        assert_eq!(public_reason(&json!({}), &["other"]), Ok(None));
        assert_eq!(
            public_reason(&json!({"publicReason":"other"}), &["other"]),
            Ok(Some("other"))
        );
    }

    #[tokio::test]
    async fn expected_pro_status_is_strict() {
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        for (decision, expected) in [
            ("reject", Value::Null),
            ("reject", json!("")),
            ("reject", json!("Pending")),
            ("reject", json!("rejected")),
            ("reject", json!(["pending"])),
            ("approve", json!("pending")),
        ] {
            let input = json!({"username":"player","decision":decision,"note":"Reviewed",
                "expectedStatus":expected});
            assert_eq!(
                handle(&db, "me", "staff_pro_review", &input).await,
                Err((400, "Refresh this application and try again.")),
                "{input}"
            );
        }
        assert_eq!(expected_status(&json!({}), "pro-reject"), Ok(None));
        for status in ["pending", "approved"] {
            assert_eq!(
                expected_status(&json!({"expectedStatus":status}), "pro-reject"),
                Ok(Some(status))
            );
        }
    }

    #[tokio::test]
    async fn support_decisions_check_input_before_queries() {
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        for input in [
            json!({}),
            json!({"username":1}),
            json!({"username":"bad tag"}),
            json!({"username":"player","before":0}),
            json!({"username":"player","before":-1}),
            json!({"username":"player","before":1.5}),
            json!({"username":"player","before":"2"}),
            json!({"username":"player","before":{"id":2}}),
        ] {
            assert_eq!(
                support_decisions(&db, "me", &input).await.unwrap_err().0,
                400,
                "{input}"
            );
        }
    }

    #[test]
    fn staff_reads_filter_the_readers_cases_before_limits() {
        for sql in [REPORTS, LOG] {
            let filter = sql.find("$1 NOT IN (").unwrap();
            assert!(filter < sql.rfind("LIMIT").unwrap());
        }
        assert!(OVERVIEW.contains("$1 NOT IN (reporter,target)"));
        assert!(ACCOUNT.contains("$1 NOT IN (reporter,target)"));
        assert_eq!(
            ACCOUNT_DETAIL
                .matches("$1 NOT IN (reporter,target)")
                .count(),
            4
        );
        for sql in [ACCOUNT_DETAIL, LOG] {
            assert!(sql.contains(audit_visible!()));
            assert!(sql.contains("-'report_id'-'public_reason'"));
        }
    }

    #[test]
    fn payment_queues_stay_in_one_environment_and_hide_the_readers_payments() {
        // One filter for each of the refund, dispute and alert scans, inside its limit.
        for filter in ["p.checkout_env=$4", "$1 NOT IN (p.player,p.coach)"] {
            assert_eq!(PAYMENTS.matches(filter).count(), 3, "{filter}");
        }
        assert!(PAYOUTS.find("p.checkout_env=$4").unwrap() < PAYOUTS.find("LIMIT").unwrap());
        assert!(audit_visible!().contains("$1 IN (m.player,m.coach)"));
    }

    #[test]
    fn transfer_ids_are_strict() {
        for id in ["trf_A1b2C3d4E5f6G7", "trf_pay_fake_1-2"] {
            assert!(transfer_id(id));
        }
        let long = format!("trf_{}", "a".repeat(97));
        for id in ["", "trf_", "pay_A1b2", "trf_a b", "trf_a/../b", &long] {
            assert!(!transfer_id(id), "{id}");
        }
    }

    #[test]
    fn moderation_reasons_are_required_and_count_characters() {
        for value in [
            Value::Null,
            json!(42),
            json!(" \n\t"),
            json!("a\0b"),
            json!("界".repeat(501)),
        ] {
            assert_eq!(decision_note(&json!({"note":value})).unwrap_err().0, 400);
        }
        let longest = "界".repeat(500);
        assert_eq!(
            decision_note(&json!({"note":longest})),
            Ok(longest.as_str())
        );
        assert_eq!(
            decision_note(&json!({"note":"  Reviewed  "})),
            Ok("Reviewed")
        );
    }
}
