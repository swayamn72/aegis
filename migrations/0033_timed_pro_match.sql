-- One-off pro matches booked for a specific hour share the session payout
-- window. Older packs scheduled after purchase still have a null payment slot.
CREATE OR REPLACE FUNCTION settlement_booking() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.status='completed' AND OLD.offer_kind<>'session' THEN
        UPDATE public.payments SET settle_at=0
            WHERE request_id=NEW.id AND checkout_env IS NOT NULL AND slot IS NULL;
    ELSIF NEW.status='cancelled' AND (OLD.player_id<>NEW.player_id OR OLD.coach_id<>NEW.coach_id) THEN
        UPDATE public.payments SET settle_at=0,
            closure=CASE WHEN OLD.coach_id<>NEW.coach_id THEN 'coach' ELSE 'player' END
            WHERE request_id=NEW.id AND checkout_env IS NOT NULL
            AND status IN ('authorised','captured','disputed','partly_refunded')
            AND (decision IS NULL OR decision='dismissed')
            AND ((OLD.offer_kind<>'session' AND slot IS NULL) OR OLD.slot>NEW.cancelled_at);
    END IF;
    RETURN NULL;
END;
$$;
