-- Schedule work on the payment, the lock shared by checkout, decisions and
-- webhooks. A lease survives process failure. No provider-side timed release.
ALTER TABLE payments
    ADD COLUMN settle_at BIGINT,
    ADD COLUMN lease_until BIGINT,
    ADD COLUMN reversing BIGINT CHECK (reversing BETWEEN 1 AND coach_share),
    ADD COLUMN failures INT NOT NULL DEFAULT 0 CHECK (failures>=0),
    ADD COLUMN failed_step TEXT CHECK (failed_step IN ('reverse','release','refund')),
    ADD COLUMN needs_recovery BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN reverse_due BIGINT NOT NULL DEFAULT 0 CHECK (reverse_due BETWEEN 0 AND coach_share),
    ADD COLUMN decision TEXT,
    ADD COLUMN report_decision TEXT,
    ADD COLUMN closure TEXT;
CREATE INDEX settlement_due ON payments(checkout_env,settle_at,id) WHERE settle_at IS NOT NULL;
CREATE INDEX settlement_alerts ON payments(updated,id)
    WHERE needs_recovery OR capture_review OR failed_step IS NOT NULL;
UPDATE payments p SET settle_at=t.release_after FROM transfers t
    WHERE p.checkout_env IS NOT NULL AND t.payment_id=p.id AND t.status IN ('held','pending','partly_reversed');

ALTER TABLE refunds DROP CONSTRAINT refunds_status_check,
    ADD CHECK (status IN ('review','pending','processed','failed')),
    ADD COLUMN reverse_amount BIGINT NOT NULL DEFAULT 0 CHECK (reverse_amount>=0),
    ADD COLUMN denied BOOLEAN NOT NULL DEFAULT false CHECK (NOT denied OR status='failed'),
    ADD COLUMN cancel_player TEXT;
CREATE INDEX cancellation_limit ON refunds(cancel_player,created DESC)
    WHERE cancel_player IS NOT NULL AND NOT denied;
CREATE INDEX refund_latest ON refunds(payment_id,created DESC,id DESC);
CREATE INDEX review_refunds ON refunds(created,id) WHERE status='review';
CREATE INDEX outstanding_refunds ON refunds(payment_id,created,id)
    WHERE status<>'processed' AND NOT denied;
CREATE UNIQUE INDEX one_review ON refunds(payment_id) WHERE status='review';

-- Review reserves balance through the original account_refund trigger.
-- Denials are terminal. A failed attempt can only reopen on the same row.
CREATE OR REPLACE FUNCTION guard_refund() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF (NEW.id,NEW.payment_id,NEW.amount,NEW.reason,NEW.reverse_amount,NEW.created) IS DISTINCT FROM
       (OLD.id,OLD.payment_id,OLD.amount,OLD.reason,OLD.reverse_amount,OLD.created)
       OR (NEW.cancel_player IS DISTINCT FROM OLD.cancel_player AND
           NOT public.closing_party(TG_RELID,OLD.cancel_player,NEW.cancel_player))
       OR (OLD.provider_refund IS NOT NULL AND OLD.provider_refund IS DISTINCT FROM NEW.provider_refund)
       OR ((NEW.created_by,NEW.denied) IS DISTINCT FROM (OLD.created_by,OLD.denied) AND NOT (
           (OLD.status='review' AND NEW.status IN ('pending','failed') AND NEW.created_by IS NOT NULL)
           OR (NEW.created_by IS NULL AND pg_trigger_depth()>1 AND OLD.denied=NEW.denied))) THEN
        RAISE EXCEPTION 'Immutable refund fields';
    END IF;
    IF NEW.status<>OLD.status AND NOT (
        (OLD.status='review' AND NEW.status IN ('pending','failed') AND NEW.created_by IS NOT NULL
         AND NEW.denied=(NEW.status='failed')) OR
        (OLD.status='pending' AND NEW.status IN ('processed','failed')) OR
        (OLD.status='failed' AND NOT OLD.denied AND NEW.status='pending')
    ) THEN RAISE EXCEPTION 'Illegal refund transition'; END IF;
    RETURN NEW;
END;
$$;
CREATE INDEX refund_actor ON refunds(created_by) WHERE created_by IS NOT NULL;

CREATE TABLE disputes (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    payment_id TEXT NOT NULL REFERENCES payments(id),
    provider_dispute TEXT NOT NULL UNIQUE,
    amount BIGINT NOT NULL CHECK (amount>0),
    reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open','under_review','won','lost','closed')),
    respond_by BIGINT,
    created BIGINT NOT NULL,
    updated BIGINT NOT NULL
);
CREATE INDEX disputes_export ON disputes(payment_id,id);
CREATE INDEX disputes_active ON disputes(created,id) WHERE status IN ('open','under_review');
CREATE INDEX disputes_freeze ON disputes(payment_id,status);
CREATE TRIGGER disputes_delete BEFORE DELETE ON disputes FOR EACH ROW EXECUTE FUNCTION guard_ledger_delete();
-- Retention only needs a membership test, never ledger or provider data.
CREATE VIEW unsettled_bookings AS
    SELECT p.request_id FROM payments p
    WHERE p.checkout_env IS NOT NULL AND p.request_id IS NOT NULL
      AND (p.settle_at IS NOT NULL OR p.needs_recovery OR p.capture_review
        OR EXISTS (SELECT 1 FROM refunds f WHERE f.payment_id=p.id AND f.status='review')
        OR EXISTS (SELECT 1 FROM disputes d WHERE d.payment_id=p.id AND d.status IN ('open','under_review')));
CREATE INDEX dispute_history ON reports(request_id,created DESC,id DESC);

CREATE TABLE coach_strikes (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    coach TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    request_id TEXT REFERENCES coach_requests(id) ON DELETE SET NULL,
    reason TEXT NOT NULL CHECK (reason IN ('coach_cancel','no_show_upheld')),
    created BIGINT NOT NULL,
    UNIQUE(request_id,reason)
);
CREATE INDEX recent_strikes ON coach_strikes(coach,created DESC,id);
CREATE INDEX strike_age ON coach_strikes(created);
-- Only the third most recent timestamp determines membership. Keep the
-- overview bounded even when the vast majority have fewer than three.
CREATE TABLE coach_review (
    coach TEXT PRIMARY KEY REFERENCES account_users(id) ON DELETE CASCADE,
    third_at BIGINT NOT NULL
);
CREATE INDEX review_threshold ON coach_review(third_at DESC,coach);
CREATE FUNCTION index_strike() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('strike'),hashtext(NEW.coach));
    INSERT INTO public.coach_review(coach,third_at)
        SELECT coach,created FROM public.coach_strikes WHERE coach=NEW.coach
        ORDER BY created DESC,id OFFSET 2 LIMIT 1
        ON CONFLICT (coach) DO UPDATE SET third_at=EXCLUDED.third_at;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION index_strike() FROM PUBLIC;
CREATE TRIGGER index_strike AFTER INSERT ON coach_strikes FOR EACH ROW EXECUTE FUNCTION index_strike();

ALTER TABLE staff_actions DROP CONSTRAINT staff_actions_action_check,
    ADD CHECK (action IN (
        'staff-add','staff-remove','pro-approve','pro-reject','verify','unverify',
        'approve','reject','resolve','suspend','unsuspend','game-add','game-hide','game-show','payout',
        'refund-approve','refund-deny','payment-retry','payment-handled','dispute-chat'
    ));
ALTER TABLE reports ADD COLUMN refund_choice TEXT CHECK (refund_choice IN ('full','partial','none'));

-- Also covers the local operator's resolve command without giving the
-- operator ledger access. Preserve a full award across concurrent outcomes.
CREATE FUNCTION payment_report() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    p public.payments;
    choice TEXT;
BEGIN
    SELECT * INTO p FROM public.payments WHERE request_id=NEW.request_id AND checkout_env IS NOT NULL
        AND status IN ('captured','partly_refunded','refunded','disputed') FOR UPDATE;
    IF NOT FOUND THEN RETURN NEW; END IF;
    IF NEW.status='open' THEN
        -- Serialize report admission with the worker's eligibility check.
        RETURN NEW;
    END IF;
    IF NEW.problem AND NEW.outcome='upheld' AND NEW.target=p.coach THEN
        choice := coalesce(NEW.refund_choice,'full');
        IF NEW.reason='no_show' THEN
            INSERT INTO public.coach_strikes(coach,request_id,reason,created)
                VALUES (p.coach,NEW.request_id,'no_show_upheld',NEW.resolved_at) ON CONFLICT DO NOTHING;
        END IF;
    ELSIF NEW.problem AND NEW.outcome='upheld' AND NEW.reason='no_show' AND NEW.target=p.player THEN
        choice := 'player_no_show';
    ELSE
        choice := 'dismissed';
    END IF;
    UPDATE public.payments SET settle_at=0,report_decision=CASE
        WHEN 'full' IN (choice,report_decision) THEN 'full'
        WHEN 'partial' IN (choice,report_decision) THEN 'partial'
        WHEN 'player_no_show' IN (choice,report_decision) THEN 'player_no_show'
        ELSE coalesce(report_decision,choice) END WHERE id=p.id;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION payment_report() FROM PUBLIC;
CREATE TRIGGER payment_report BEFORE INSERT ON reports
    FOR EACH ROW WHEN (NEW.request_id IS NOT NULL) EXECUTE FUNCTION payment_report();
CREATE TRIGGER payment_resolution AFTER UPDATE OF status ON reports
    FOR EACH ROW WHEN (NEW.request_id IS NOT NULL AND OLD.status='open' AND NEW.status='resolved')
    EXECUTE FUNCTION payment_report();

-- The existing closure function changes participants and cancels accepted
-- orders. Preserve the side responsible until the worker prices that decision.
CREATE FUNCTION settlement_booking() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.status='completed' AND OLD.offer_kind<>'session' THEN
        UPDATE public.payments SET settle_at=0 WHERE request_id=NEW.id AND checkout_env IS NOT NULL;
    ELSIF NEW.status='cancelled' AND (OLD.player_id<>NEW.player_id OR OLD.coach_id<>NEW.coach_id) THEN
        UPDATE public.payments SET settle_at=0,
            closure=CASE WHEN OLD.coach_id<>NEW.coach_id THEN 'coach' ELSE 'player' END
            WHERE request_id=NEW.id AND checkout_env IS NOT NULL
            AND status IN ('captured','disputed','partly_refunded')
            AND (decision IS NULL OR decision='dismissed')
            AND (OLD.offer_kind<>'session' OR OLD.slot>NEW.cancelled_at);
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION settlement_booking() FROM PUBLIC;
CREATE TRIGGER settlement_booking AFTER UPDATE OF status ON coach_requests
    FOR EACH ROW WHEN (OLD.status='accepted' AND NEW.status<>OLD.status)
    EXECUTE FUNCTION settlement_booking();

CREATE FUNCTION anonymise_refunds() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_TABLE_NAME='payments' THEN
        UPDATE public.refunds SET cancel_player=NEW.player WHERE payment_id=NEW.id AND cancel_player=OLD.player;
        RETURN NULL;
    END IF;
    UPDATE public.refunds SET created_by=NULL WHERE created_by=OLD.id;
    -- BEFORE DELETE: returning NULL would silently cancel the account deletion.
    RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION anonymise_refunds() FROM PUBLIC;
CREATE TRIGGER anonymise_refunds AFTER UPDATE OF player ON payments
    FOR EACH ROW WHEN (NEW.player<>OLD.player) EXECUTE FUNCTION anonymise_refunds();
CREATE TRIGGER anonymise_refund_actor BEFORE DELETE ON account_users FOR EACH ROW EXECUTE FUNCTION anonymise_refunds();

-- As in 0021, also accept disputes after a full refund.
CREATE OR REPLACE FUNCTION guard_payment() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.refunded<>0 THEN RAISE EXCEPTION 'Payment must start without refunds'; END IF;
        RETURN NEW;
    END IF;
    IF (NEW.checkout_env,NEW.offer_id,NEW.offer_revision,NEW.capture_minutes,NEW.destination)
        IS DISTINCT FROM (OLD.checkout_env,OLD.offer_id,OLD.offer_revision,OLD.capture_minutes,OLD.destination)
       OR (OLD.provider_payment IS NOT NULL AND NEW.provider_payment IS DISTINCT FROM OLD.provider_payment)
       OR (OLD.authorised_at IS NOT NULL AND NEW.authorised_at IS DISTINCT FROM OLD.authorised_at)
       OR (NEW.id,NEW.title,NEW.game,NEW.slot,NEW.units_total,NEW.provider,NEW.provider_order,
        NEW.mode,NEW.total,NEW.price,NEW.player_fee,NEW.seller_fee,NEW.coach_share,NEW.aegis_fee,
        NEW.gst_in_fee,NEW.created) IS DISTINCT FROM
       (OLD.id,OLD.title,OLD.game,OLD.slot,OLD.units_total,OLD.provider,OLD.provider_order,
        OLD.mode,OLD.total,OLD.price,OLD.player_fee,OLD.seller_fee,OLD.coach_share,OLD.aegis_fee,
        OLD.gst_in_fee,OLD.created)
       OR (NEW.player<>OLD.player AND NOT public.closing_party(TG_RELID,OLD.player,NEW.player))
       OR (NEW.coach<>OLD.coach AND NOT public.closing_party(TG_RELID,OLD.coach,NEW.coach))
       -- Attach once, while authorised. Only the FK may detach on retention.
       OR (NEW.request_id IS DISTINCT FROM OLD.request_id AND NOT (
           (NEW.request_id IS NULL AND pg_trigger_depth()>1) OR
           (OLD.request_id IS NULL AND OLD.status='authorised' AND NEW.status='authorised'
            AND NEW.provider_payment IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.coach_requests r WHERE r.id=NEW.request_id
                AND ((NEW.mode='instant' AND r.status='accepted' AND NOT r.paid_request)
                  OR (NEW.mode='approve_first' AND r.status='pending' AND r.paid_request))
                AND r.player_id=NEW.player AND r.coach_id=NEW.coach
                AND r.offer_id=NEW.offer_id AND r.price*100=NEW.price
                AND r.slot IS NOT DISTINCT FROM NEW.slot AND r.units_total=NEW.units_total)))) THEN
        RAISE EXCEPTION 'Immutable payment fields';
    END IF;
    IF NEW.refunded<>OLD.refunded AND pg_trigger_depth()=1 THEN
        RAISE EXCEPTION 'Refund total is maintained by refunds';
    END IF;
    IF OLD.status='authorised' AND NEW.status='captured' AND OLD.mode='approve_first'
       AND NOT EXISTS (SELECT 1 FROM public.coach_requests
                       WHERE id=OLD.request_id AND paid_request AND status='accepted') THEN
        RAISE EXCEPTION 'Coach approval required';
    END IF;
    IF NEW.status<>OLD.status AND NOT (
        (OLD.status='created' AND NEW.status IN ('authorised','failed','voided')) OR
        (OLD.status='authorised' AND NEW.status IN ('captured','voided','failed')) OR
        (OLD.status IN ('captured','partly_refunded') AND NEW.status IN ('refunded','partly_refunded','disputed')) OR
        (OLD.status='refunded' AND NEW.status='disputed') OR
        (OLD.status='disputed' AND NEW.status IN ('captured','refunded','partly_refunded'))
    ) THEN RAISE EXCEPTION 'Illegal payment transition'; END IF;
    RETURN NEW;
END;
$$;
