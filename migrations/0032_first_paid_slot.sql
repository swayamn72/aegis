-- Timed paid approvals now own the same pair of one-hour reservations as
-- instant bookings. Release them before booking_changed notifies the waitlist,
-- including transitions made by expiry, payment failure or account closure.
CREATE FUNCTION release_pending_slot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    DELETE FROM public.reserved_slots WHERE request_id=OLD.id AND slot=OLD.slot;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION release_pending_slot() FROM PUBLIC;
CREATE TRIGGER release_pending_slot BEFORE UPDATE OF status ON coach_requests
    FOR EACH ROW WHEN (OLD.paid_request AND OLD.status='pending' AND OLD.slot IS NOT NULL
        AND NEW.status IN ('declined','cancelled','expired'))
    EXECUTE FUNCTION release_pending_slot();

-- Earlier test checkouts could authorise several requests for one hour.
-- Preserve existing bookings, then give each free hour to the earliest
-- authorisation. The normal decline trigger voids conflicting authorisations.
DO $$
DECLARE
    claim RECORD;
BEGIN
    FOR claim IN
        SELECT r.id,r.coach_id,r.player_id,r.slot
        FROM coach_requests r JOIN payments p ON p.request_id=r.id
        WHERE r.paid_request AND r.status='pending' AND r.slot IS NOT NULL
          AND p.status='authorised' AND p.mode='approve_first'
        ORDER BY p.authorised_at,r.created,r.id
        FOR UPDATE OF r,p
    LOOP
        BEGIN
            INSERT INTO reserved_slots(account_id,request_id,slot)
            VALUES (claim.coach_id,claim.id,claim.slot),(claim.player_id,claim.id,claim.slot);
        EXCEPTION WHEN exclusion_violation THEN
            UPDATE coach_requests SET status='declined',revision=revision+1 WHERE id=claim.id;
        END;
    END LOOP;
END;
$$;
