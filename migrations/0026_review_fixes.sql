-- As in 0022, plus: remember who closed their account while a capture was still in flight,
-- so the player is refunded instead of the closed coach being paid.
CREATE OR REPLACE FUNCTION settlement_booking() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.status='completed' AND OLD.offer_kind<>'session' THEN
        UPDATE public.payments SET settle_at=0 WHERE request_id=NEW.id AND checkout_env IS NOT NULL;
    ELSIF NEW.status='cancelled' AND (OLD.player_id<>NEW.player_id OR OLD.coach_id<>NEW.coach_id) THEN
        UPDATE public.payments SET settle_at=0,
            closure=CASE WHEN OLD.coach_id<>NEW.coach_id THEN 'coach' ELSE 'player' END
            WHERE request_id=NEW.id AND checkout_env IS NOT NULL
            AND status IN ('authorised','captured','disputed','partly_refunded')
            AND (decision IS NULL OR decision='dismissed')
            AND (OLD.offer_kind<>'session' OR OLD.slot>NEW.cancelled_at);
    END IF;
    RETURN NULL;
END;
$$;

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
    -- A closed account cancels an approved booking whose capture may already have gone through.
    IF OLD.status='authorised' AND NEW.status='captured' AND OLD.mode='approve_first' AND OLD.closure IS NULL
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

-- As in 0021, but a hidden or suspended coach has no opening to announce.
CREATE OR REPLACE FUNCTION notify_waitlist(seller TEXT, stamp BIGINT) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
    WITH first_five AS MATERIALIZED (
        SELECT player FROM public.waitlist
        WHERE coach=seller AND notified_at IS NULL AND expires>stamp
          AND EXISTS (SELECT 1 FROM public.coach_profiles p JOIN public.account_users u ON u.id=p.account_id
              WHERE p.account_id=seller AND p.status='approved' AND u.suspended_at IS NULL)
        ORDER BY joined,queue_id LIMIT 5 FOR UPDATE
    ), marked AS (
        UPDATE public.waitlist w SET notified_at=stamp FROM first_five f
        WHERE w.coach=seller AND w.player=f.player AND w.notified_at IS NULL
        RETURNING w.player
    )
    INSERT INTO public.notices(account,kind,coach,created)
        SELECT player,'slot_open',seller,stamp FROM marked
$$;
