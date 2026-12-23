-- As with suspension (0016), cancel and release in a single statement.
-- Paid approvals have their own release and void path (0032).
CREATE FUNCTION cancel_blocked_requests() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    -- Request creation and acceptance lock the seller's profile. Either person
    -- may sell. Take both locks in order, then read the requests in a fresh snapshot.
    PERFORM account_id FROM public.coach_profiles
        WHERE account_id IN (NEW.blocker,NEW.blocked) ORDER BY account_id FOR NO KEY UPDATE;
    -- Expiry and suspension also lock requests before touching the waitlist.
    PERFORM id FROM public.coach_requests
        WHERE status='pending' AND NOT paid_request AND (coach_id,player_id) IN
            ((NEW.blocker,NEW.blocked),(NEW.blocked,NEW.blocker))
        ORDER BY created,id FOR UPDATE;
    -- Do not send the blocked pair an opening when their own hold is released.
    DELETE FROM public.waitlist WHERE (coach,player) IN
        ((NEW.blocker,NEW.blocked),(NEW.blocked,NEW.blocker));
    WITH cancelled AS (
        UPDATE public.coach_requests SET status='cancelled',revision=revision+1
            WHERE status='pending' AND NOT paid_request AND (coach_id,player_id) IN
                ((NEW.blocker,NEW.blocked),(NEW.blocked,NEW.blocker))
            RETURNING id
    )
    DELETE FROM public.reserved_slots s USING cancelled c WHERE s.request_id=c.id;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION cancel_blocked_requests() FROM PUBLIC;
CREATE TRIGGER block_free_requests AFTER INSERT ON blocks
    FOR EACH ROW EXECUTE FUNCTION cancel_blocked_requests();

CREATE FUNCTION cancel_unlisted_requests() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    -- Losing Pro approval alone leaves ordinary coaching requests intact.
    WITH cancelled AS (
        UPDATE public.coach_requests SET status='cancelled',revision=revision+1
            WHERE coach_id=NEW.account_id AND status='pending' AND NOT paid_request
              AND (NEW.status<>'approved' OR offer_kind='match_pack')
            RETURNING id
    )
    DELETE FROM public.reserved_slots s USING cancelled c WHERE s.request_id=c.id;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION cancel_unlisted_requests() FROM PUBLIC;
CREATE TRIGGER unlist_free_requests AFTER UPDATE ON coach_profiles
    FOR EACH ROW WHEN ((OLD.status='approved' AND NEW.status<>'approved')
        OR (OLD.pro_status='approved' AND NEW.pro_status<>'approved'))
    EXECUTE FUNCTION cancel_unlisted_requests();

-- Close already ineligible requests once on upgrade. Existing accepted sessions
-- and saved prices survive. Suspension already cancels pending orders in 0016.
DELETE FROM waitlist w WHERE EXISTS (SELECT 1 FROM blocks b
    WHERE (b.blocker,b.blocked) IN ((w.coach,w.player),(w.player,w.coach)));
WITH cancelled AS (
    UPDATE coach_requests r SET status='cancelled',revision=revision+1
    WHERE r.status='pending' AND NOT r.paid_request AND (
        EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker,b.blocked) IN
            ((r.coach_id,r.player_id),(r.player_id,r.coach_id)))
        OR NOT EXISTS (SELECT 1 FROM coach_profiles p WHERE p.account_id=r.coach_id
            AND p.status='approved'
            AND (r.offer_kind IS DISTINCT FROM 'match_pack' OR p.pro_status='approved')))
    RETURNING id
)
DELETE FROM reserved_slots s USING cancelled c WHERE s.request_id=c.id;
