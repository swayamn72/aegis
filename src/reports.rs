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
    let note = match &input["note"] {
        Value::Null => None,
        Value::String(s) if !s.contains('\0') && s.chars().count() <= 500 => {
            Some(s.trim()).filter(|s| !s.is_empty())
        }
        _ => return Err((400, "Enter a note of up to 500 characters.")),
    };
    Ok((reason, note))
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
        // Tag reports cover teammate matching only: a visible card or an invite between the pair.
        sqlx::query_scalar(
            "SELECT u.id FROM account_users u WHERE u.username_key=$1 AND u.id<>$2
             AND (EXISTS (SELECT 1 FROM player_cards c WHERE c.account_id=u.id AND c.visible)
               OR EXISTS (SELECT 1 FROM team_invites t WHERE least(t.sender,t.recipient)=least(u.id,$2)
                          AND greatest(t.sender,t.recipient)=greatest(u.id,$2)))",
        )
            .bind(tag.to_ascii_lowercase())
            .bind(me)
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
             ON CONFLICT (reporter, target, request_id) WHERE status = 'open' DO NOTHING",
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
    let result =
        sqlx::query("UPDATE reports SET status = 'resolved' WHERE id = $1 AND status = 'open'")
            .bind(id)
            .execute(db)
            .await
            .map_err(|_| DB_ERROR)?;
    if result.rows_affected() == 0 {
        return Err((404, "Open report not found."));
    }
    Ok(json!({"id": id, "status": "resolved"}))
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
