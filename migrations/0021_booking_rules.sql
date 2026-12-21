ALTER TABLE coach_profiles
    ADD COLUMN booking_mode TEXT NOT NULL DEFAULT 'instant' CHECK (booking_mode IN ('instant','approve_first')),
    ADD COLUMN max_per_day INT CHECK (max_per_day BETWEEN 1 AND 20),
    ADD COLUMN max_per_week INT CHECK (max_per_week BETWEEN 1 AND 50),
    ADD COLUMN max_active_orders INT CHECK (max_active_orders BETWEEN 1 AND 50);

-- A paid request holds no slot. Keep the timeout and overlap scans independent
-- of the size of the ledger and of legacy free requests.
ALTER TABLE coach_requests ADD COLUMN paid_request BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX approval_timeout ON coach_requests(created,id) WHERE paid_request AND status='pending';
CREATE INDEX approval_overlap ON coach_requests(coach_id,slot,id) WHERE paid_request AND status='pending';
CREATE INDEX approval_seller ON coach_requests(coach_id,created,id) WHERE paid_request AND status='pending';
CREATE INDEX approval_player ON coach_requests(player_id,created,id) WHERE paid_request AND status='pending';
CREATE INDEX capacity_slots ON coach_requests(coach_id,slot)
    WHERE slot IS NOT NULL AND status IN ('accepted','completed');
CREATE INDEX capacity_active ON coach_requests(coach_id,expires)
    WHERE slot IS NULL AND status='accepted';
CREATE INDEX capacity_unlinked ON payments(coach,slot) WHERE status='captured' AND request_id IS NULL;
ALTER TABLE payments ADD COLUMN capacity_loss TEXT CHECK (capacity_loss IN ('day','week','orders'));
CREATE INDEX approval_void ON payments(checkout_env,retry_at,id)
    WHERE status='voided' AND mode='approve_first' AND retry_at IS NOT NULL;

CREATE TABLE waitlist (
    coach TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    player TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    joined BIGINT NOT NULL,
    notified_at BIGINT,
    expires BIGINT NOT NULL,
    queue_id BIGINT GENERATED ALWAYS AS IDENTITY,
    PRIMARY KEY(coach,player),
    CHECK (coach<>player)
);
CREATE INDEX waiting ON waitlist(coach,joined,queue_id) WHERE notified_at IS NULL;
CREATE INDEX player_waitlist ON waitlist(player,coach);
CREATE INDEX active_waitlist ON waitlist(player,expires);
CREATE INDEX waitlist_cleanup ON waitlist(expires);

CREATE TABLE notices (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    account TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind='slot_open'),
    coach TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    created BIGINT NOT NULL,
    seen BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX latest_notices ON notices(account,created DESC,id DESC);
CREATE INDEX unseen_notices ON notices(account,id) WHERE NOT seen;
CREATE INDEX notices_export ON notices(account,id);
CREATE INDEX notices_coach ON notices(coach);
CREATE INDEX notices_cleanup ON notices(created);

-- Trigger-only writes also cover suspension, account closure and daily expiry.
CREATE FUNCTION notify_waitlist(seller TEXT, stamp BIGINT) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
    WITH first_five AS MATERIALIZED (
        SELECT player FROM public.waitlist
        WHERE coach=seller AND notified_at IS NULL AND expires>stamp
        ORDER BY joined,queue_id LIMIT 5 FOR UPDATE
    ), marked AS (
        UPDATE public.waitlist w SET notified_at=stamp FROM first_five f
        WHERE w.coach=seller AND w.player=f.player AND w.notified_at IS NULL
        RETURNING w.player
    )
    INSERT INTO public.notices(account,kind,coach,created)
        SELECT player,'slot_open',seller,stamp FROM marked
$$;
REVOKE ALL ON FUNCTION notify_waitlist(TEXT,BIGINT) FROM PUBLIC;

CREATE FUNCTION listing_opened() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM public.notify_waitlist(NEW.account_id,floor(extract(epoch FROM statement_timestamp()))::bigint);
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION listing_opened() FROM PUBLIC;
CREATE TRIGGER listing_opened AFTER UPDATE OF slots,max_per_day,max_per_week,max_active_orders ON coach_profiles
    FOR EACH ROW WHEN (NOT NEW.slots <@ OLD.slots
        OR coalesce(NEW.max_per_day,21)>OLD.max_per_day
        OR coalesce(NEW.max_per_week,51)>OLD.max_per_week
        OR coalesce(NEW.max_active_orders,51)>OLD.max_active_orders)
    EXECUTE FUNCTION listing_opened();

CREATE FUNCTION booking_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    stamp BIGINT := floor(extract(epoch FROM statement_timestamp()));
BEGIN
    IF NEW.status='accepted' AND (TG_OP='INSERT' OR OLD.status='pending') THEN
        DELETE FROM public.waitlist WHERE coach=NEW.coach_id AND player=NEW.player_id;
    END IF;
    IF TG_OP='INSERT' THEN RETURN NULL; END IF;
    IF NEW.status='expired' AND OLD.status='accepted' AND OLD.slot>stamp THEN
        DELETE FROM public.reserved_slots WHERE request_id=OLD.id AND slot=OLD.slot;
    END IF;
    IF OLD.paid_request AND OLD.status='pending' AND NEW.status IN ('declined','cancelled','expired') THEN
        -- retry_at queues the provider void for after commit. No pending
        -- authorisation ever has a capture lease.
        UPDATE public.payments SET status='voided',updated=stamp,retry_at=stamp
            WHERE request_id=NEW.id AND mode='approve_first' AND status='authorised';
        -- Losing a race doesn't open another time.
        IF OLD.slot IS NOT NULL AND EXISTS (SELECT 1 FROM public.reserved_slots
            WHERE account_id=OLD.coach_id AND during && int8range(OLD.slot,OLD.slot+3600))
        THEN RETURN NULL; END IF;
    END IF;
    IF NEW.coach_id=OLD.coach_id AND (
        (OLD.status IN ('pending','accepted') AND NEW.status IN ('declined','cancelled','expired'))
        OR (OLD.status='accepted' AND OLD.slot IS NOT NULL AND NEW.slot IS NULL)
        OR (OLD.status='accepted' AND OLD.slot IS NULL AND (NEW.slot IS NOT NULL OR NEW.status='completed'))
    ) THEN
        PERFORM public.notify_waitlist(NEW.coach_id,stamp);
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION booking_changed() FROM PUBLIC;
CREATE TRIGGER booking_changed AFTER INSERT OR UPDATE OF status,slot ON coach_requests
    FOR EACH ROW EXECUTE FUNCTION booking_changed();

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
        (OLD.status='disputed' AND NEW.status IN ('captured','refunded','partly_refunded'))
    ) THEN RAISE EXCEPTION 'Illegal payment transition'; END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION close_market_account(uid TEXT, session_digest BYTEA, verified_hash TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    tag TEXT;
    anon TEXT := gen_random_uuid()::text;
    closed BIGINT := floor(extract(epoch FROM clock_timestamp()));
BEGIN
    SELECT u.username_key INTO tag
    FROM public.account_users u JOIN public.account_sessions s ON s.account_id=u.id
    WHERE u.id=uid AND u.password_hash=verified_hash
      AND s.token_hash=session_digest AND s.expires_at>closed
    FOR UPDATE OF u, s;
    IF NOT FOUND THEN RETURN false; END IF;

    DELETE FROM public.deleted_usernames WHERE name_hash IN
        (SELECT name_hash FROM public.deleted_usernames WHERE release_at<=closed
         ORDER BY release_at LIMIT 32 FOR UPDATE SKIP LOCKED);
    INSERT INTO public.deleted_usernames(name_hash,release_at)
        VALUES (sha256(convert_to(tag,'UTF8')),closed + 90 * 86400)
        ON CONFLICT (name_hash) DO UPDATE SET release_at=EXCLUDED.release_at;
    DELETE FROM public.account_login_failures WHERE username_key=tag;

    DELETE FROM public.waitlist WHERE player=uid OR coach=uid;
    DELETE FROM public.notices WHERE account=uid OR coach=uid;

    -- Distinct replacements preserve report uniqueness when both parties close.
    INSERT INTO public.account_users(id,username)
        SELECT anon,'Deleted account'
        WHERE EXISTS (SELECT 1 FROM public.coach_requests WHERE coach_id=uid OR player_id=uid)
           OR EXISTS (SELECT 1 FROM public.reports WHERE reporter=uid OR target=uid);
    UPDATE public.coach_requests SET
        recording=NULL, feedback=NULL, deliveries='[]', proposal=NULL, proposed_by_seller=NULL,
        review_pending=review_pending AND (coach_id<>uid OR EXISTS (
            SELECT 1 FROM public.player_reviews WHERE request_id=coach_requests.id)),
        title=CASE WHEN coach_id=uid THEN NULL ELSE title END,
        coach_id=CASE WHEN coach_id=uid THEN anon ELSE coach_id END,
        player_id=CASE WHEN player_id=uid THEN anon ELSE player_id END,
        status=CASE WHEN status='pending' OR (status='accepted' AND (offer_kind IS NOT NULL OR slot>closed))
                    THEN 'cancelled' ELSE status END
        WHERE coach_id=uid OR player_id=uid;
    DELETE FROM public.reserved_slots s USING public.coach_requests r
        WHERE s.request_id=r.id AND (r.coach_id=anon OR r.player_id=anon) AND r.status='cancelled';
    UPDATE public.session_messages SET sender=anon, body='[Message removed]' WHERE sender=uid;
    -- Ratings stay in the coach's average. The written comment goes.
    UPDATE public.reviews SET player=anon, text='' WHERE player=uid;
    UPDATE public.player_reviews SET text='',
        seller=CASE WHEN seller=uid THEN anon ELSE seller END,
        player=CASE WHEN player=uid THEN anon ELSE player END
        WHERE seller=uid OR player=uid;
    UPDATE public.account_users SET (player_review_count,player_rating_sum)=(
        SELECT player_review_count,player_rating_sum FROM public.account_users WHERE id=uid)
        WHERE id=anon;

    UPDATE public.reports SET note=NULL,
        response=CASE WHEN target=uid THEN NULL ELSE response END,
        reporter=CASE WHEN reporter=uid THEN anon ELSE reporter END,
        target=CASE WHEN target=uid THEN anon ELSE target END
        WHERE reporter=uid OR target=uid;

    PERFORM set_config('aegis.closing_party',uid || ':' || anon,true);
    UPDATE public.payments SET
        player=CASE WHEN player=uid THEN anon ELSE player END,
        coach=CASE WHEN coach=uid THEN anon ELSE coach END
        WHERE player=uid OR coach=uid;
    UPDATE public.transfers SET coach=anon WHERE coach=uid;
    PERFORM set_config('aegis.closing_party','',true);
    DELETE FROM public.payout_accounts WHERE account_id=uid;

    -- Cascades revoke sessions and remove listing, blocks, usage and personal
    -- holds. Staff membership cascades. Verification and audit references become NULL.
    DELETE FROM public.account_users WHERE id=uid;

    -- Refresh open chats on commit, bounded like the session list.
    PERFORM pg_notify('aegis_chat',id) FROM public.coach_requests
        WHERE (coach_id=anon OR player_id=anon) AND status IN ('accepted','cancelled')
        ORDER BY slot DESC LIMIT 200;
    RETURN true;
END;
$$;
