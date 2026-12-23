//! The payment is the serialization point. Decisions reserve the player's
//! refund and a cumulative reversal target. Each lease covers one provider call.
use super::checkout::{DB, config, db_error, mode, now};
use super::money::{self, Booking, Event, refund_for};
use super::{Backend, provider::*};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
type Result<T> = std::result::Result<T, (u16, &'static str)>;

// Submitted feedback is delivered work, whether or not the player confirms it.
fn delivered(done: i32, unconfirmed: bool, total: i32) -> i32 {
    total.min(done + i32::from(unconfirmed))
}

fn cancellation(seller: bool, slot: Option<i64>, done: i32, total: i32, at: i64) -> Event {
    if done >= total {
        // Only an account closure gets here. Nothing is left to refund.
        Event::Completed
    } else if done > 0 {
        Event::PartlyDelivered
    } else if seller {
        Event::CoachCancel
    } else {
        slot.map_or(Event::PlayerCancelEarly, |s| Event::player_cancel(s, at))
    }
}

fn report(choice: &str, done: i32, total: i32) -> Event {
    match choice {
        "full" => Event::ReportUpheld,
        "partial" if (1..total).contains(&done) => Event::PartlyDelivered,
        "partial" => Event::ReportUpheld,
        "player_no_show" => Event::PlayerNoShow,
        "dismissed" => Event::ReportDismissed,
        _ => Event::Completed,
    }
}

fn reason(event: Event) -> &'static str {
    use Event::*;
    match event {
        PlayerCancelEarly => "player_cancel_early",
        PlayerCancelLate => "player_cancel_late",
        CoachCancel => "coach_cancel",
        PartlyDelivered => "partly_delivered",
        ReportUpheld => "report_upheld",
        SlotGone => "slot_gone",
        PlayerNoShow => "player_no_show",
        ReportDismissed => "dismissed",
        Completed => "completed",
    }
}

fn amounts(event: Event, b: Booking) -> (i64, i64) {
    let outcome = refund_for(event, b);
    (
        outcome.player_refund,
        b.split.coach_share - outcome.coach_share,
    )
}

pub fn quote(row: &Value, at: i64) -> Option<Value> {
    let total = row["units_total"].as_i64()? as i32;
    let done = delivered(
        row["units_done"].as_i64()? as i32,
        !row["feedback"].is_null(),
        total,
    );
    let slot = row["slot"].as_i64();
    let session = row["offer_kind"] == "session" || row["timedAtCheckout"] == true;
    if row["status"] != "accepted"
        || done >= total
        || (session && slot.map_or(total == 1, |s| s <= at))
    {
        return None;
    }
    let event = cancellation(row["incoming"] == true, slot, done, total, at);
    let booking = Booking {
        split: money::split(row["price"].as_i64()?),
        units_done: done,
        units_total: total,
    };
    Some(json!({"reason":reason(event),"amount":amounts(event,booking).0}))
}

#[derive(sqlx::FromRow, Default)]
struct Order {
    id: String,
    player: String,
    coach: String,
    request_id: Option<String>,
    price: i64,
    total: i64,
    coach_share: i64,
    units_total: i32,
    units_done: i32,
    slot: Option<i64>,
    session: bool,
    booking_status: String,
    cancelled_at: Option<i64>,
    decision: Option<String>,
    report_decision: Option<String>,
    closure: Option<String>,
    refunded: i64,
    unconfirmed: bool,
    problem_deadline: Option<i64>,
    ruled: bool,
}

async fn order(conn: &mut PgConnection, id: &str) -> Result<Order> {
    // After retention a chargeback can still refer to a detached ledger row.
    sqlx::query("SELECT id FROM coach_requests WHERE id=(SELECT request_id FROM payments WHERE id=$1) FOR UPDATE")
        .bind(id).execute(&mut *conn).await.map_err(db_error)?;
    // Closing an account erases the feedback text. seller_done still records it.
    let mut r: Order = sqlx::query_as(
        "SELECT p.id,p.player,p.coach,p.request_id,p.price,p.total,p.coach_share,
        p.units_total,coalesce(r.units_done,p.units_total) AS units_done,r.slot,
        (p.slot IS NOT NULL OR coalesce(r.offer_kind='session',true)) AS session,
        coalesce(r.status,'archived') AS booking_status,
        r.cancelled_at,p.decision,p.report_decision,p.closure,
        p.refunded+coalesce((SELECT sum(amount)::bigint FROM refunds WHERE payment_id=p.id
            AND status='failed' AND NOT denied),0) AS refunded,
        coalesce(r.offer_kind='gameplay_review' AND r.status<>'completed'
            AND (r.feedback IS NOT NULL OR r.seller_done),false) AS unconfirmed,
        r.problem_deadline,
        EXISTS(SELECT 1 FROM reports WHERE request_id=p.request_id AND problem AND outcome='upheld') AS ruled
        FROM payments p LEFT JOIN coach_requests r ON r.id=p.request_id WHERE p.id=$1",
    )
    .bind(id)
    .fetch_one(conn)
    .await
    .map_err(db_error)?;
    r.units_done = delivered(r.units_done, r.unconfirmed, r.units_total);
    Ok(r)
}

impl Order {
    fn booking(&self) -> Booking {
        Booking {
            split: money::split(self.price / 100),
            units_done: self.units_done,
            units_total: self.units_total,
        }
    }

    // Several units bought with the first hour chosen at checkout.
    fn timed_pack(&self) -> bool {
        self.session && self.units_total > 1
    }

    // A single timed session is presumed delivered. Everything else pays by unit.
    fn undelivered(&self) -> bool {
        (!self.session || self.timed_pack()) && self.units_done < self.units_total
    }

    // A transfer's saved release time never changes, and older timed packs took
    // it from the first hour. Hold those, and cancelled orders with unconfirmed
    // feedback, until the player can no longer report a problem.
    fn release_at(&self, saved: i64) -> i64 {
        if self.timed_pack() || (self.unconfirmed && self.booking_status == "cancelled") {
            self.problem_deadline.unwrap_or(saved)
        } else {
            saved
        }
    }

    fn due(&self, saved: i64, at: i64) -> bool {
        at >= self.release_at(saved)
            || (!self.session && self.booking_status == "completed")
            || (!self.unconfirmed && self.booking_status == "cancelled")
    }

    // Timed packs used to settle in full after the first hour. Price any that
    // never paid out again, unless staff chose that outcome.
    fn settled_early(&self, transfer: &str) -> bool {
        self.timed_pack()
            && self.undelivered()
            && !self.ruled
            && self.decision.as_deref() == Some("completed")
            && matches!(transfer, "held" | "partly_reversed")
    }

    async fn record(
        &self,
        conn: &mut PgConnection,
        event: Event,
        player_cancel: bool,
        at: i64,
    ) -> Result<()> {
        let b = self.booking();
        if b.split.total != self.total || b.split.coach_share != self.coach_share {
            return Err(DB);
        }
        let (amount, reverse) = amounts(event, b);
        let delta = amount - self.refunded;
        let mut review = false;
        if delta > 0 {
            if player_cancel {
                sqlx::query("SELECT pg_advisory_xact_lock(hashtext('refund'),hashtext($1))")
                    .bind(&self.player)
                    .execute(&mut *conn)
                    .await
                    .map_err(db_error)?;
                review = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM refunds WHERE cancel_player=$1
                    AND NOT denied AND created>=$2 ORDER BY created DESC OFFSET 2 LIMIT 1)",
                )
                .bind(&self.player)
                .bind(at - 30 * 86400)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_error)?;
            }
            sqlx::query("INSERT INTO refunds(payment_id,amount,reverse_amount,reason,status,cancel_player,created,updated)
                SELECT id,$2,greatest(0,$3::bigint-reverse_due),$4,$5,$6,$7,$7 FROM payments WHERE id=$1")
                .bind(&self.id).bind(delta).bind(reverse).bind(reason(event))
                .bind(if review{"review"}else{"pending"}).bind(player_cancel.then_some(&self.player)).bind(at)
                .execute(&mut *conn).await.map_err(db_error)?;
        }
        // Zero-refund outcomes stay on payments. The original ledger accepts
        // strictly positive refunds only. Never reduce a previous award.
        sqlx::query(
            "UPDATE payments SET reverse_due=greatest(reverse_due,$2),
            decision=CASE WHEN decision IS NULL OR decision='dismissed' OR $3 THEN $4 ELSE decision END,
            report_decision=NULL,closure=NULL,settle_at=$5,updated=$5 WHERE id=$1",
        )
        .bind(&self.id)
        .bind(reverse)
        .bind(delta > 0 || event == Event::PlayerNoShow)
        .bind(reason(event))
        .bind(at)
        .execute(conn)
        .await
        .map_err(db_error)?;
        Ok(())
    }
}

pub async fn cancel(
    conn: &mut PgConnection,
    id: &str,
    seller: bool,
    v: &Value,
    at: i64,
) -> Result<()> {
    let r = order(conn, id).await?;
    if r.decision.as_deref().is_some_and(|s| s != "dismissed")
        || r.report_decision.is_some()
        || r.units_done >= r.units_total
        || (r.session && r.slot.map_or(r.units_total == 1, |slot| slot <= at))
    {
        return Err((409, "This booking can no longer be cancelled."));
    }
    let event = cancellation(seller, r.slot, r.units_done, r.units_total, at);
    if v.get("cancelReason").is_some_and(|s| s != reason(event)) {
        return Err((
            409,
            "Refund terms changed. Refresh and confirm the new amount.",
        ));
    }
    r.record(conn, event, !seller, at).await?;
    if seller {
        sqlx::query(
            "INSERT INTO coach_strikes(coach,request_id,reason,created)
          VALUES($1,$2,'coach_cancel',$3) ON CONFLICT DO NOTHING",
        )
        .bind(r.coach)
        .bind(r.request_id)
        .bind(at)
        .execute(conn)
        .await
        .map_err(db_error)?;
    }
    Ok(())
}

#[derive(sqlx::FromRow)]
struct State {
    provider_payment: String,
    provider_transfer: Option<String>,
    transfer: String,
    amount: i64,
    reversed: i64,
    reverse_due: i64,
    reversing: Option<i64>,
    release_after: i64,
    open_report: bool,
    disputed: bool,
    review: bool,
    lost: bool,
    needs_recovery: bool,
    refund_id: Option<String>,
    refund_status: Option<String>,
    refund_amount: Option<i64>,
}

fn eligible(due: bool, open_report: bool, disputed: bool) -> bool {
    due && !open_report && !disputed
}

enum Step {
    Reverse(ReverseTransfer),
    Refund(Refund),
    Release(ReleaseTransfer),
}
impl Step {
    fn name(&self) -> &'static str {
        match self {
            Self::Reverse(_) => "reverse",
            Self::Refund(_) => "refund",
            Self::Release(_) => "release",
        }
    }
    async fn execute(&self, p: &impl PaymentProvider) -> ProviderResult<Option<Refunded>> {
        match self {
            Self::Reverse(r) => p.reverse_transfer(r.clone()).await.map(|_| None),
            Self::Refund(r) => p.refund(r.clone()).await.map(Some),
            Self::Release(r) => p.release_transfer(r.clone()).await.map(|_| None),
        }
    }
}

async fn state(conn: &mut PgConnection, id: &str) -> Result<State> {
    sqlx::query_as("SELECT p.provider_payment,t.provider_transfer,t.status AS transfer,t.amount,t.reversed,
        p.reverse_due,p.reversing,t.release_after,p.needs_recovery,
        EXISTS(SELECT 1 FROM reports WHERE request_id=p.request_id AND status='open') AS open_report,
        EXISTS(SELECT 1 FROM disputes WHERE payment_id=p.id AND status IN ('open','under_review')) AS disputed,
        EXISTS(SELECT 1 FROM refunds WHERE payment_id=p.id AND status='review') AS review,
        EXISTS(SELECT 1 FROM disputes WHERE payment_id=p.id AND status='lost') AS lost,
        f.id AS refund_id,f.status AS refund_status,f.amount AS refund_amount
        FROM payments p JOIN transfers t ON t.payment_id=p.id
        LEFT JOIN LATERAL (SELECT id,status,amount FROM refunds WHERE payment_id=p.id
            AND status<>'processed' AND NOT denied ORDER BY created,id LIMIT 1) f ON true
        WHERE p.id=$1 LIMIT 1")
        .bind(id).fetch_one(conn).await.map_err(db_error)
}

async fn claim(db: &PgPool, id: &str, at: i64) -> Result<Option<Step>> {
    let mut tx = db.begin().await.map_err(db_error)?;
    if sqlx::query(
        "SELECT id FROM payments WHERE id=$1 AND checkout_env=$2 AND settle_at<=$3
        AND status IN ('captured','partly_refunded','refunded','disputed')
        AND coalesce(lease_until,0)<=$3 AND NOT capture_review FOR UPDATE SKIP LOCKED",
    )
    .bind(id)
    .bind(mode())
    .bind(at)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?
    .is_none()
    {
        return Ok(None);
    }
    let mut s = state(&mut tx, id).await?;
    let r = order(&mut tx, id).await?;
    let mut wake = None;
    let mut recovery = false;
    let due = r.due(s.release_after, at);
    let next = if ((s.disputed || s.review) && !s.lost) || s.needs_recovery {
        None
    } else {
        let event = if s.lost {
            None
        } else if let Some(choice) = &r.report_decision {
            Some(
                if choice == "dismissed"
                    && due
                    && !s.open_report
                    && r.undelivered()
                    && r.decision.is_none()
                {
                    Event::PartlyDelivered
                } else {
                    report(choice, r.units_done, r.units_total)
                },
            )
        } else if let Some(side) = &r.closure {
            Some(cancellation(
                side == "coach",
                r.slot,
                r.units_done,
                r.units_total,
                r.cancelled_at.unwrap_or(at),
            ))
        } else if due
            && !s.open_report
            && (r.decision.as_deref().is_none_or(|v| v == "dismissed")
                || r.settled_early(&s.transfer))
        {
            Some(if r.undelivered() {
                Event::PartlyDelivered
            } else {
                Event::Completed
            })
        } else {
            None
        };
        if let Some(event) = event {
            r.record(&mut tx, event, r.closure.as_deref() == Some("player"), at)
                .await?;
            s = state(&mut tx, id).await?;
        }
        let target = s
            .reversing
            .unwrap_or(if s.lost { s.amount } else { s.reverse_due });
        if s.transfer == "pending" {
            // An unmatched held transfer must be reconciled, never recreated.
            recovery = true;
            None
        } else if !s.lost && s.refund_status.as_deref() == Some("review") {
            None
        } else if target > s.reversed {
            if s.transfer == "released" {
                recovery = true;
                None
            } else {
                Some(Step::Reverse(ReverseTransfer {
                    reconcile_only: s.reversing.is_some(),
                    transfer_id: s.provider_transfer.ok_or(DB)?,
                    amount: target - s.reversed,
                    target,
                }))
            }
        } else if s.lost {
            recovery = s.refund_id.is_some();
            None
        } else if s.refund_id.is_some() && r.refunded > r.total - s.amount + s.reversed {
            // Aegis can use only its original fee plus confirmed reversals.
            recovery = true;
            None
        } else if matches!(s.transfer.as_str(), "held" | "partly_reversed")
            && eligible(due, s.open_report, s.disputed)
        {
            Some(Step::Release(ReleaseTransfer {
                transfer_id: s.provider_transfer.ok_or(DB)?,
            }))
        } else if let Some(refund) = s.refund_id {
            if s.refund_status.as_deref() == Some("failed") {
                sqlx::query("UPDATE refunds SET status='pending',updated=$2 WHERE id=$1 AND status='failed' AND NOT denied")
                    .bind(&refund).bind(at).execute(&mut *tx).await.map_err(db_error)?;
            }
            Some(Step::Refund(Refund {
                payment_id: s.provider_payment,
                amount: s.refund_amount.ok_or(DB)?,
                idempotency_key: refund,
            }))
        } else {
            if !due && matches!(s.transfer.as_str(), "held" | "partly_reversed") {
                wake = Some(r.release_at(s.release_after));
            }
            None
        }
    };
    let lease = next.as_ref().map(|_| at + 90);
    let reversing = match &next {
        Some(Step::Reverse(req)) => Some(req.target),
        _ => None,
    };
    sqlx::query(
        "UPDATE payments SET settle_at=$2,lease_until=$3,needs_recovery=needs_recovery OR $4,
        reversing=coalesce(reversing,$5) WHERE id=$1",
    )
    .bind(id)
    .bind(lease.or(wake))
    .bind(lease)
    .bind(recovery)
    .bind(reversing)
    .execute(&mut *tx)
    .await
    .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(next)
}

pub(super) async fn sync_status(conn: &mut PgConnection, id: &str, at: i64) -> Result<()> {
    sqlx::query("UPDATE payments p SET status=CASE
        WHEN EXISTS(SELECT 1 FROM disputes WHERE payment_id=p.id AND status IN ('open','under_review','lost')) THEN 'disputed'
        WHEN balance.amount=total THEN 'refunded' WHEN balance.amount>0 THEN 'partly_refunded'
        ELSE 'captured' END,updated=$2 FROM
        (SELECT coalesce(sum(amount),0) amount FROM refunds WHERE payment_id=$1 AND status='processed') balance
        WHERE p.id=$1").bind(id).bind(at).execute(conn).await.map_err(db_error)?;
    Ok(())
}

async fn finish(
    db: &PgPool,
    id: &str,
    lease: i64,
    step: Step,
    result: ProviderResult<Option<Refunded>>,
) -> Result<bool> {
    let at = now();
    let mut tx = db.begin().await.map_err(db_error)?;
    let Some(failures) = sqlx::query_scalar::<_, i32>(
        "SELECT failures FROM payments WHERE id=$1 AND lease_until=$2 FOR UPDATE",
    )
    .bind(id)
    .bind(lease)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?
    else {
        return Ok(false);
    };
    let mut delay = 0;
    let mut failure = None;
    let uncertain = matches!(&step,Step::Reverse(req) if result==Err(ProviderError::Uncertain) ||
        (req.reconcile_only && result.is_err()));
    match result {
        Err(_) => {
            failure = Some(step.name());
            delay = 60_i64 << failures.min(6);
            if let Step::Refund(req) = step {
                sqlx::query("UPDATE refunds SET status='failed',updated=$2 WHERE id=$1 AND status='pending'")
                    .bind(req.idempotency_key).bind(at).execute(&mut *tx).await.map_err(db_error)?;
            }
        }
        Ok(Some(refund)) => {
            let Step::Refund(req) = step else {
                return Err(DB);
            };
            sqlx::query("UPDATE refunds SET status=$2,provider_refund=$3,updated=$4 WHERE id=$1 AND status='pending'")
                .bind(req.idempotency_key).bind(if refund.processed{"processed"}else{"pending"})
                .bind(refund.refund_id).bind(at).execute(&mut *tx).await.map_err(db_error)?;
            if refund.processed {
                sync_status(&mut tx, id, at).await?;
            } else {
                delay = 300;
            }
        }
        Ok(None) => match step {
            Step::Reverse(req) => {
                sqlx::query("UPDATE transfers SET reversed=$2,status=CASE WHEN amount=$2 THEN 'reversed' ELSE 'partly_reversed' END,
                    updated=$3 WHERE payment_id=$1 AND provider_transfer=$4 AND reversed<$2")
                    .bind(id).bind(req.target).bind(at).bind(req.transfer_id).execute(&mut *tx).await.map_err(db_error)?;
            }
            Step::Release(req) => {
                sqlx::query("UPDATE transfers SET status='released',updated=$3 WHERE payment_id=$1 AND provider_transfer=$2
                    AND status IN ('held','partly_reversed')").bind(id).bind(req.transfer_id).bind(at)
                    .execute(&mut *tx).await.map_err(db_error)?;
            }
            _ => return Err(DB),
        },
    }
    sqlx::query(
        "UPDATE payments SET lease_until=NULL,settle_at=$2,failed_step=$3,
        reversing=CASE WHEN $5 THEN reversing END,needs_recovery=needs_recovery OR ($5 AND failures>=2),
        failures=CASE WHEN $3::text IS NULL THEN 0 ELSE failures+1 END,updated=$4 WHERE id=$1",
    )
    .bind(id)
    .bind(at + delay)
    .bind(failure)
    .bind(at)
    .bind(uncertain)
    .execute(&mut *tx)
    .await
    .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(delay == 0)
}

pub async fn drain(db: &PgPool, id: &str) -> Result<()> {
    let (db, id) = (db.clone(), id.to_owned());
    super::checkout::detached(async move { drain_now(&db, &id).await }).await
}

async fn drain_now(db: &PgPool, id: &str) -> Result<()> {
    for _ in 0..4 {
        let at = now();
        let Some(step) = claim(db, id, at).await? else {
            break;
        };
        let result = match &config()?.backend {
            Backend::Fake(p) => step.execute(p).await,
            Backend::Test(p) => step.execute(p.as_ref()).await,
        };
        if !finish(db, id, at + 90, step, result).await? {
            break;
        }
    }
    Ok(())
}

pub(super) async fn sweep(db: &PgPool, at: i64) -> Result<()> {
    use futures_util::{StreamExt, stream};
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM payments WHERE checkout_env=$1 AND settle_at<=$2
        AND status IN ('captured','partly_refunded','refunded','disputed')
        AND NOT capture_review AND coalesce(lease_until,0)<=$2 ORDER BY settle_at,id LIMIT 40",
    )
    .bind(mode())
    .bind(at)
    .fetch_all(db)
    .await
    .map_err(db_error)?;
    stream::iter(ids)
        .for_each_concurrent(4, |id| async move {
            if drain(db, &id).await.is_err() {
                eprintln!("Settlement retry failed");
            }
        })
        .await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::fake::{Call, FakeProvider};
    use super::*;
    use Event::*;

    #[test]
    fn event_mapping_and_reversal_targets() {
        let split = money::split(301);
        for (seller, slot, done, expected) in [
            (false, Some(86410), 0, PlayerCancelEarly),
            (false, Some(86409), 0, PlayerCancelLate),
            (false, None, 0, PlayerCancelEarly),
            (false, None, 1, PartlyDelivered),
            (true, None, 0, CoachCancel),
            (true, Some(30), 0, CoachCancel),
            (true, Some(30), 1, PartlyDelivered),
            (false, None, 3, Completed),
            (true, None, 3, Completed),
        ] {
            assert_eq!(cancellation(seller, slot, done, 3, 10), expected);
        }
        for (choice, done, expected) in [
            ("full", 1, ReportUpheld),
            ("partial", 1, PartlyDelivered),
            ("partial", 0, ReportUpheld),
            ("none", 0, Completed),
            ("player_no_show", 0, PlayerNoShow),
            ("dismissed", 0, ReportDismissed),
        ] {
            assert_eq!(report(choice, done, 3), expected);
        }
        let b = Booking {
            split,
            units_total: 3,
            units_done: 1,
        };
        for event in [
            PlayerCancelEarly,
            PlayerCancelLate,
            CoachCancel,
            ReportUpheld,
            PlayerNoShow,
            ReportDismissed,
            PartlyDelivered,
            Completed,
        ] {
            let (refund, reversed) = amounts(event, b);
            let o = refund_for(event, b);
            assert_eq!(split.coach_share - reversed, o.coach_share);
            assert_eq!(refund + o.coach_share + o.aegis_keeps, split.total);
        }
    }

    #[test]
    fn delivered_feedback_is_never_quoted_as_unused() {
        let row = |total: i64, feedback: Value| {
            json!({"status":"accepted","offer_kind":"gameplay_review","slot":null,"price":300,
                "units_done":0,"units_total":total,"feedback":feedback})
        };
        assert_eq!(
            quote(&row(1, Value::Null), 10),
            Some(json!({"reason":"player_cancel_early","amount":30000}))
        );
        assert_eq!(quote(&row(1, json!("Nice aim")), 10), None);
        assert_eq!(
            quote(&row(3, json!("Nice aim")), 10),
            Some(json!({"reason":"partly_delivered","amount":21000}))
        );
        assert_eq!(delivered(1, true, 3), 2);
        assert_eq!(delivered(3, true, 3), 3);
    }

    #[test]
    fn timed_packs_wait_for_the_report_window() {
        let mut r = Order {
            session: true,
            units_total: 3,
            units_done: 1,
            booking_status: "accepted".into(),
            problem_deadline: Some(100),
            ..Order::default()
        };
        // The first hour's release time has passed, but the order is still open.
        assert_eq!(r.release_at(5), 100);
        assert!(r.undelivered() && !r.due(5, 99) && r.due(5, 100));
        r.booking_status = "completed".into();
        r.units_done = 3;
        assert!(!r.undelivered() && !r.due(500, 99) && r.due(500, 100));

        // Only an automatic full settlement that never paid out is priced again.
        r.units_done = 1;
        r.decision = Some("completed".into());
        assert!(r.settled_early("held"));
        assert!(!r.settled_early("released"));
        r.ruled = true;
        assert!(!r.settled_early("held"));

        // One timed session keeps its own release time and presumed delivery.
        r.units_total = 1;
        r.units_done = 0;
        assert_eq!(r.release_at(5), 5);
        assert!(!r.undelivered() && r.due(5, 5));
    }

    #[test]
    fn unconfirmed_feedback_can_be_reported_after_cancelling() {
        let mut r = Order {
            units_total: 3,
            units_done: 1,
            booking_status: "cancelled".into(),
            problem_deadline: Some(100),
            ..Order::default()
        };
        assert!(r.due(500, 10));
        r.unconfirmed = true;
        assert!(!r.due(500, 99) && r.due(500, 100));
        r.booking_status = "expired".into();
        assert!(!r.due(500, 499) && r.due(500, 500));
    }

    #[test]
    fn either_freeze_blocks_release() {
        for due in [false, true] {
            assert_eq!(eligible(due, false, false), due);
            assert!(!eligible(due, true, false));
            assert!(!eligible(due, false, true));
            assert!(!eligible(due, true, true));
        }
    }

    #[tokio::test]
    async fn retries_keep_the_same_refund_and_reversal() {
        let p = FakeProvider::default();
        let reverse = ReverseTransfer {
            reconcile_only: false,
            transfer_id: "trf".into(),
            amount: 150,
            target: 150,
        };
        p.fail_next(Call::ReverseTransfer(reverse.clone()));
        assert!(Step::Reverse(reverse.clone()).execute(&p).await.is_err());
        assert_eq!(
            p.reverse_transfer(reverse.clone()).await.unwrap(),
            p.reverse_transfer(reverse).await.unwrap()
        );
        let refund = Refund {
            payment_id: "pay".into(),
            amount: 300,
            idempotency_key: "same".into(),
        };
        p.fail_next(Call::Refund(refund.clone()));
        let step = Step::Refund(refund);
        assert!(step.execute(&p).await.is_err());
        assert_eq!(
            step.execute(&p).await.unwrap(),
            step.execute(&p).await.unwrap()
        );
        let release = ReleaseTransfer {
            transfer_id: "trf".into(),
        };
        p.fail_next(Call::ReleaseTransfer(release.clone()));
        let step = Step::Release(release);
        assert!(step.execute(&p).await.is_err());
        assert_eq!(step.execute(&p).await, Ok(None));
        assert_eq!(step.execute(&p).await, Ok(None));
    }
}
