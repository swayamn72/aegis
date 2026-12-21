-- Dashboard-assisted onboarding. No financial details enter Aegis.
ALTER TABLE payout_accounts ALTER COLUMN provider_account DROP NOT NULL,
    ADD CHECK (kyc<>'active' OR provider_account IS NOT NULL);
CREATE INDEX payout_queue ON payout_accounts(updated,account_id);
ALTER TABLE staff_actions DROP CONSTRAINT staff_actions_action_check,
    ADD CHECK (action IN (
        'staff-add','staff-remove','pro-approve','pro-reject','verify','unverify',
        'approve','reject','resolve','suspend','unsuspend','game-add','game-hide','game-show','payout'
    ));

-- Keep the quote independent of listing cleanup. The destination is the Route
-- linked account identifier, verified again at claim. Never cross modes on retry.
ALTER TABLE payments
    ADD COLUMN checkout_env TEXT CHECK (checkout_env IN ('fake','test')),
    ADD COLUMN offer_id TEXT,
    ADD COLUMN offer_revision INT,
    ADD COLUMN destination TEXT,
    ADD COLUMN capture_minutes INT CHECK (capture_minutes BETWEEN 1 AND 4320),
    ADD COLUMN authorised_at BIGINT,
    ADD COLUMN retry_at BIGINT,
    ADD COLUMN capture_review BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN slot_lost BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX checkout_review ON payments(updated,id) WHERE capture_review;
CREATE UNIQUE INDEX checkout_booking ON payments(request_id) WHERE checkout_env IS NOT NULL;
CREATE INDEX checkout_open ON payments(checkout_env,coach,slot,created) WHERE status='created';
CREATE INDEX checkout_abandoned ON payments(checkout_env,created,id) WHERE status='created';
CREATE INDEX checkout_retry ON payments(checkout_env,retry_at,id)
    WHERE status='authorised' AND request_id IS NOT NULL;
CREATE INDEX checkout_active ON coach_requests(player_id,coach_id,expires)
    WHERE status IN ('pending','accepted');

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
                AND r.status='accepted' AND r.player_id=NEW.player AND r.coach_id=NEW.coach
                AND r.offer_id=NEW.offer_id AND r.price*100=NEW.price
                AND r.slot IS NOT DISTINCT FROM NEW.slot AND r.units_total=NEW.units_total)))) THEN
        RAISE EXCEPTION 'Immutable payment fields';
    END IF;
    IF NEW.refunded<>OLD.refunded AND pg_trigger_depth()=1 THEN
        RAISE EXCEPTION 'Refund total is maintained by refunds';
    END IF;
    IF NEW.status<>OLD.status AND NOT (
        (OLD.status='created' AND NEW.status IN ('authorised','failed','voided')) OR
        (OLD.status='authorised' AND NEW.status IN ('captured','voided','failed')) OR
        (OLD.status IN ('captured','partly_refunded') AND NEW.status IN ('refunded','partly_refunded','disputed')) OR
        (OLD.status='disputed' AND NEW.status IN ('captured','refunded','partly_refunded'))
    ) THEN RAISE EXCEPTION 'Illegal payment transition'; END IF;
    RETURN NEW;
END;
$$;
