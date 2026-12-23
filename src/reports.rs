use serde_json::{Value, json};
use sqlx::PgPool;

type Fail = (u16, &'static str);
type Res = Result<Value, Fail>;
const DB_ERROR: Fail = (503, "Service temporarily unavailable.");
const PAGE: usize = 50;

fn id(value: &Value) -> Result<Option<&str>, Fail> {
    if value.is_null() {
        return Ok(None);
    }
    let bad = (400, "Invalid ID.");
    let raw = value.as_str().ok_or(bad)?;
    let uuid = uuid::Uuid::parse_str(raw).map_err(|_| bad)?;
    if uuid.to_string() != raw {
        return Err(bad);
    }
    Ok(Some(raw))
}

fn details(input: &Value) -> Result<(&str, Option<&str>), Fail> {
    let reason = match input["reason"].as_str() {
        Some(r @ ("harassment" | "scam_or_payment" | "inappropriate" | "no_show" | "other")) => r,
        _ => return Err((400, "Choose a report reason.")),
    };
    Ok((reason, note(&input["note"])?))
}

fn note(value: &Value) -> Result<Option<&str>, Fail> {
    let note = match value {
        Value::Null => None,
        Value::String(s) if !s.contains('\0') && s.chars().count() <= 500 => {
            Some(s.trim()).filter(|s| !s.is_empty())
        }
        _ => return Err((400, "Enter a note of up to 500 characters.")),
    };
    Ok(note)
}

fn problem_details(input: &Value) -> Result<(&str, Option<&str>), Fail> {
    let reason = match input["reason"].as_str() {
        Some(r @ ("no_show" | "late" | "conditions_not_met" | "behaviour" | "other")) => r,
        _ => return Err((400, "Choose a problem reason.")),
    };
    let note = note(&input["note"])?;
    if matches!(reason, "conditions_not_met" | "other") && note.is_none() {
        return Err((400, "Add a note about what happened."));
    }
    Ok((reason, note))
}

async fn problem(db: &PgPool, me: &str, input: &Value, now: i64) -> Res {
    let request = id(&input["requestId"])?.ok_or((400, "Choose an order."))?;
    let (reason, note) = problem_details(input)?;
    // Use the worker's lock order. Once this payment lock is held, the
    // worker's next eligibility check will see the committed report.
    let mut tx = db.begin().await.map_err(|_| DB_ERROR)?;
    sqlx::query(
        "SELECT id FROM payments WHERE request_id=$1 AND checkout_env IS NOT NULL
        AND $2 IN (coach,player) FOR UPDATE",
    )
    .bind(request)
    .bind(me)
    .execute(&mut *tx)
    .await
    .map_err(|_| DB_ERROR)?;
    let (eligible, added): (bool, bool) = sqlx::query_as(
        "WITH eligible AS (
            SELECT id,CASE WHEN coach_id=$2 THEN player_id ELSE coach_id END AS target
            FROM coach_requests WHERE id=$1 AND $2 IN (coach_id,player_id)
              AND ((status='accepted' AND expires IS NULL) OR problem_deadline >= $3)
            LIMIT 1 FOR SHARE
         ), saved AS (
            INSERT INTO reports(reporter,target,request_id,reason,note,created,problem)
            SELECT $2,target,id,$4,$5,$3,true FROM eligible
            ON CONFLICT DO NOTHING RETURNING id
         ) SELECT EXISTS(SELECT 1 FROM eligible), EXISTS(SELECT 1 FROM saved)",
    )
    .bind(request)
    .bind(me)
    .bind(now)
    .bind(reason)
    .bind(note)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| DB_ERROR)?;
    if !eligible {
        return Err((
            403,
            "Problems can be reported up to 3 days after the order ends.",
        ));
    }
    if !added {
        return Err((409, "You already have an open report for this order."));
    }
    tx.commit().await.map_err(|_| DB_ERROR)?;
    Ok(json!({"reported":true}))
}

async fn respond(db: &PgPool, me: &str, input: &Value, now: i64) -> Res {
    let id = input["id"]
        .as_i64()
        .filter(|n| *n > 0)
        .ok_or((400, "Choose a report."))?;
    let invalid = (400, "Add your side in 1 to 500 characters.");
    let response = note(&input["response"])
        .map_err(|_| invalid)?
        .ok_or(invalid)?;
    let updated = sqlx::query(
        "UPDATE reports SET response=$3,responded_at=$4
        WHERE id=$1 AND target=$2 AND problem AND status='open' AND responded_at IS NULL",
    )
    .bind(id)
    .bind(me)
    .bind(response)
    .bind(now)
    .execute(db)
    .await
    .map_err(|_| DB_ERROR)?;
    if updated.rows_affected() == 0 {
        return Err((
            403,
            "Only the reported participant can respond once to an open problem.",
        ));
    }
    Ok(json!({"responded":true}))
}

// A session identifies the other participant. Never trust a client-supplied
// account ID to attach a report to an unrelated request.
async fn target(
    db: &PgPool,
    me: &str,
    account: Option<&str>,
    request: Option<&str>,
) -> Result<String, Fail> {
    if account == Some(me) {
        return Err((400, "Choose another account."));
    }
    if let Some(room) = request {
        let other: Option<String> = sqlx::query_scalar(
            "SELECT CASE WHEN coach_id = $2 THEN player_id ELSE coach_id END
             FROM coach_requests WHERE id = $1 AND (coach_id = $2 OR player_id = $2)",
        )
        .bind(room)
        .bind(me)
        .fetch_optional(db)
        .await
        .map_err(|_| DB_ERROR)?;
        return other
            .filter(|other| account.is_none_or(|a| a == other))
            .ok_or((403, "Choose a session with this account."));
    }
    let account = account.ok_or((400, "Choose an account or session."))?;
    sqlx::query_scalar("SELECT id FROM account_users WHERE id = $1")
        .bind(account)
        .fetch_optional(db)
        .await
        .map_err(|_| DB_ERROR)?
        .ok_or((404, "Account not found."))
}

pub async fn handle(db: &PgPool, op: &str, me: &str, input: &Value, now: i64) -> Res {
    if op == "problem" {
        return problem(db, me, input, now).await;
    }
    if op == "problem_response" {
        return respond(db, me, input, now).await;
    }
    if op == "blocks" {
        let after = id(&input["after"])?.unwrap_or_default();
        let mut rows: Vec<Value> = sqlx::query_scalar(
            "SELECT jsonb_build_object('id', b.blocked, 'username', u.username, 'created', b.created)
             FROM blocks b JOIN account_users u ON u.id = b.blocked
             WHERE b.blocker = $1 AND b.blocked > $2 ORDER BY b.blocked LIMIT $3",
        )
        .bind(me)
        .bind(after)
        .bind((PAGE + 1) as i64)
        .fetch_all(db)
        .await
        .map_err(|_| DB_ERROR)?;
        let next = (rows.len() > PAGE).then(|| rows[PAGE - 1]["id"].clone());
        rows.truncate(PAGE);
        return Ok(json!({"blocks": rows, "next": next}));
    }
    let account = id(&input["targetId"])?;
    let request = id(&input["requestId"])?;
    let report = (op == "report").then(|| details(input)).transpose()?;
    let other = if let Some(tag) = input.get("target") {
        let tag = tag
            .as_str()
            .filter(|s| {
                crate::accounts::valid_username(s) && account.is_none() && request.is_none()
            })
            .ok_or((400, "Choose one player tag."))?;
        // A public tryout exposes a tag even without a visible player card.
        sqlx::query_scalar(
            "SELECT u.id FROM account_users u WHERE u.username_key=$1 AND u.id<>$2
             AND (EXISTS (SELECT 1 FROM player_cards c WHERE c.account_id=u.id AND c.visible AND u.suspended_at IS NULL)
               OR EXISTS (SELECT 1 FROM team_posts p JOIN games g ON g.slug=p.game AND g.active
                          WHERE p.author=u.id AND p.is_public AND p.expires>$3 AND u.suspended_at IS NULL)
               OR EXISTS (SELECT 1 FROM team_invites t WHERE least(t.sender,t.recipient)=least(u.id,$2)
                          AND greatest(t.sender,t.recipient)=greatest(u.id,$2)))",
        )
            .bind(tag.to_ascii_lowercase())
            .bind(me)
            .bind(now)
            .fetch_optional(db)
            .await
            .map_err(|_| DB_ERROR)?
            .ok_or((404, "Player not found."))?
    } else {
        target(db, me, account, request).await?
    };
    if let Some((reason, note)) = report {
        let result = sqlx::query(
            "INSERT INTO reports (reporter, target, request_id, reason, note, created)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT DO NOTHING",
        )
        .bind(me)
        .bind(other)
        .bind(request)
        .bind(reason)
        .bind(note)
        .bind(now)
        .execute(db)
        .await
        .map_err(|_| DB_ERROR)?;
        return Ok(json!({"reported": true, "duplicate": result.rows_affected() == 0}));
    }
    let query = match op {
        "block" => sqlx::query(
            "INSERT INTO blocks (blocker, blocked, created) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        ).bind(me).bind(other).bind(now),
        "unblock" => sqlx::query("DELETE FROM blocks WHERE blocker = $1 AND blocked = $2")
            .bind(me).bind(other),
        _ => return Err((404, "Unknown action.")),
    };
    query.execute(db).await.map_err(|_| DB_ERROR)?;
    Ok(json!({"blocked": op == "block"}))
}

pub async fn open(db: &PgPool) -> Res {
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(r) || jsonb_build_object('reporterName', a.username, 'targetName', b.username)
         FROM reports r JOIN account_users a ON a.id = r.reporter JOIN account_users b ON b.id = r.target
         WHERE r.status = 'open' ORDER BY r.created DESC, r.id DESC LIMIT 50",
    )
    .fetch_all(db)
    .await
    .map_err(|_| DB_ERROR)?;
    Ok(Value::Array(rows))
}

pub async fn resolve(db: &PgPool, raw: &str) -> Res {
    let id = raw
        .parse::<i64>()
        .ok()
        .filter(|&n| n > 0)
        .ok_or((400, "Use resolve ID."))?;
    crate::staff::resolve(db, None, id, &crate::market::resolve_outcome()?, None, None).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_reasons_and_optional_notes() {
        for reason in [
            "harassment",
            "scam_or_payment",
            "inappropriate",
            "no_show",
            "other",
        ] {
            assert_eq!(details(&json!({"reason":reason})), Ok((reason, None)));
        }
        for reason in [
            json!(null),
            json!(1),
            json!(""),
            json!("Other"),
            json!("spam"),
        ] {
            assert_eq!(details(&json!({"reason":reason})).unwrap_err().0, 400);
        }
        for note in [json!(null), json!("  ")] {
            assert_eq!(
                details(&json!({"reason":"other","note":note})),
                Ok(("other", None))
            );
        }
    }

    #[test]
    fn note_counts_characters_and_rejects_invalid_input() {
        let note = "界".repeat(500);
        assert_eq!(
            details(&json!({"reason":"other","note":note})),
            Ok(("other", Some(note.as_str())))
        );
        for note in [json!("界".repeat(501)), json!("a\0b"), json!(42), json!([])] {
            assert_eq!(
                details(&json!({"reason":"other","note":note}))
                    .unwrap_err()
                    .0,
                400
            );
        }
    }

    #[tokio::test]
    async fn invalid_problems_fail_before_queries() {
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        let request = "12345678-90ab-cdef-0123-456789abcdef";
        for reason in [
            "no_show",
            "late",
            "conditions_not_met",
            "behaviour",
            "other",
        ] {
            assert_eq!(
                problem_details(&json!({"reason":reason,"note":" ok "})),
                Ok((reason, Some("ok")))
            );
        }
        for (reason, note) in [
            ("other", " "),
            ("conditions_not_met", ""),
            ("scam_or_payment", "x"),
            ("unknown", "x"),
            ("late", &"a".repeat(501)),
            ("behaviour", "a\0b"),
        ] {
            let input = json!({"requestId":request,"reason":reason,"note":note});
            assert_eq!(
                handle(&db, "problem", "me", &input, 0).await.unwrap_err().0,
                400
            );
        }
        for response in [
            json!(" "),
            json!(true),
            json!("a".repeat(501)),
            json!("x\0"),
        ] {
            let input = json!({"id":1,"response":response});
            assert_eq!(
                handle(&db, "problem_response", "me", &input, 0)
                    .await
                    .unwrap_err()
                    .0,
                400
            );
        }
    }

    #[tokio::test]
    async fn invalid_targets_and_ids_fail_before_queries() {
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        let me = "12345678-90ab-cdef-0123-456789abcdef";
        for op in ["report", "block", "unblock"] {
            for input in [
                json!({"reason":"other"}),
                json!({"reason":"other","targetId":me}),
                json!({"reason":"other","targetId":me.to_uppercase()}),
                json!({"reason":"other","requestId":"invalid"}),
                json!({"reason":"other","targetId":42}),
                json!({"reason":"other","target":"bad tag"}),
                json!({"reason":"other","target":"Valid","requestId":me}),
            ] {
                assert_eq!(handle(&db, op, me, &input, 0).await.unwrap_err().0, 400);
            }
        }
        assert_eq!(
            handle(&db, "blocks", me, &json!({"after":false}), 0)
                .await
                .unwrap_err()
                .0,
            400
        );
        for raw in ["", "0", "-1", "1.3", "9223372036854775808"] {
            assert_eq!(resolve(&db, raw).await.unwrap_err().0, 400);
        }
    }
}
