-- One queue entry per order. The deadline follows the actual completion
-- (including corrections); the pending flag is private to the server.
ALTER TABLE coach_requests
    ADD COLUMN review_pending BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN review_deadline BIGINT GENERATED ALWAYS AS (
        CASE WHEN status='completed' THEN completed_at + 14*86400
             WHEN status='accepted' AND offer_kind IS NULL THEN slot + 3600 + 14*86400 END
    ) STORED,
    ADD COLUMN cancelled_at BIGINT;

-- Older cancellations have no timestamp. Only accepted offers had an expiry.
-- Use the last known missed delivery deadline, capped at migration time.
UPDATE coach_requests SET cancelled_at=least(due,expires,floor(extract(epoch FROM now()))::bigint)
    WHERE status='cancelled' AND expires IS NOT NULL;
CREATE FUNCTION stamp_order_cancellation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.cancelled_at := floor(extract(epoch FROM statement_timestamp()));
    RETURN NEW;
END;
$$;
CREATE TRIGGER accepted_cancelled BEFORE UPDATE OF status ON coach_requests
    FOR EACH ROW WHEN (OLD.status='accepted' AND NEW.status='cancelled')
    EXECUTE FUNCTION stamp_order_cancellation();
-- Acceptance can outlive the expiry timestamp until the next lazy sweep.
ALTER TABLE coach_requests ADD COLUMN problem_deadline BIGINT GENERATED ALWAYS AS (
    CASE WHEN status='completed' THEN completed_at
         WHEN status IN ('accepted','expired') THEN expires
         WHEN status='cancelled' THEN cancelled_at END + 3*86400
) STORED;
CREATE INDEX review_queue ON coach_requests(review_deadline,id) WHERE review_pending;

ALTER TABLE reviews ADD COLUMN revealed_at BIGINT;
UPDATE reviews SET revealed_at=created;
DROP INDEX reviews_latest;
CREATE INDEX reviews_latest ON reviews(coach,created DESC,request_id DESC) WHERE revealed_at IS NOT NULL;
CREATE INDEX reviews_received ON reviews(coach,request_id);

CREATE TABLE player_reviews (
    request_id TEXT PRIMARY KEY REFERENCES coach_requests(id),
    seller TEXT NOT NULL REFERENCES account_users(id),
    player TEXT NOT NULL REFERENCES account_users(id),
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    text TEXT NOT NULL DEFAULT '' CHECK (char_length(text)<=600),
    created BIGINT NOT NULL,
    revealed_at BIGINT,
    CHECK (seller<>player)
);
CREATE INDEX player_reviews_written ON player_reviews(seller,request_id);
CREATE INDEX player_reviews_received ON player_reviews(player,request_id);
-- Preserve lifetime unit totals across both order cleanup and listing reapplication.
ALTER TABLE account_users
    ADD COLUMN archived_units BIGINT NOT NULL DEFAULT 0 CHECK (archived_units>=0),
    ADD COLUMN player_review_count BIGINT NOT NULL DEFAULT 0 CHECK (player_review_count>=0),
    ADD COLUMN player_rating_sum BIGINT NOT NULL DEFAULT 0,
    ADD CHECK (player_rating_sum BETWEEN player_review_count AND 5*player_review_count);
ALTER TABLE coach_profiles ADD COLUMN units_completed BIGINT NOT NULL DEFAULT 0 CHECK (units_completed>=0);
UPDATE coach_profiles p SET (review_count,rating_sum)=(
    SELECT count(*),coalesce(sum(rating),0) FROM reviews
    WHERE coach=p.account_id AND revealed_at IS NOT NULL),
    units_completed=(SELECT coalesce(sum(units_done),0) FROM coach_requests WHERE coach_id=p.account_id);

CREATE OR REPLACE FUNCTION restore_listing_ratings() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    UPDATE public.coach_profiles SET (review_count,rating_sum)=(
        SELECT count(*),coalesce(sum(rating),0) FROM public.reviews
        WHERE coach=NEW.account_id AND revealed_at IS NOT NULL),
        units_completed=(SELECT archived_units FROM public.account_users WHERE id=NEW.account_id)
                       +(SELECT coalesce(sum(units_done),0) FROM public.coach_requests
                         WHERE coach_id=NEW.account_id)
    WHERE account_id=NEW.account_id;
    RETURN NULL;
END;
$$;

-- Leave room for the report number and outcome alongside a full 500-character note.
ALTER TABLE staff_actions DROP CONSTRAINT staff_actions_detail_check,
    ADD CHECK (char_length(detail)<=CASE WHEN action='resolve' THEN 550 ELSE 500 END);
ALTER TABLE reports DROP CONSTRAINT reports_reason_check,
    ADD CHECK (reason IN ('harassment','scam_or_payment','inappropriate','no_show','other',
                          'late','conditions_not_met','behaviour')),
    ADD COLUMN problem BOOLEAN NOT NULL DEFAULT false CHECK (NOT problem OR request_id IS NOT NULL),
    ADD COLUMN response TEXT CHECK (char_length(response) BETWEEN 1 AND 500),
    ADD COLUMN responded_at BIGINT,
    ADD COLUMN outcome TEXT CHECK (outcome IS NULL OR (outcome IN ('upheld','dismissed') AND status='resolved'));
-- Existing profile and chat complaints remain private, even for the same order.
CREATE UNIQUE INDEX order_report_open ON reports(reporter,request_id)
    WHERE status='open' AND request_id IS NOT NULL;
CREATE INDEX upheld_no_shows ON reports(target,resolved_at) WHERE reason='no_show' AND outcome='upheld';
CREATE INDEX upheld_reports ON reports(target) WHERE outcome='upheld';
-- The public 180-day window outlasts normal 90-day report retention.
ALTER TABLE reports ADD COLUMN purge_after BIGINT GENERATED ALWAYS AS (
    coalesce(resolved_at,created) + CASE WHEN reason='no_show' AND outcome='upheld'
        THEN 180*86400 ELSE 90*86400 END
) STORED;
DROP INDEX reports_resolved;
CREATE INDEX reports_resolved ON reports(purge_after) WHERE status='resolved';
CREATE INDEX responses_export ON reports(target,id) WHERE responded_at IS NOT NULL;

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
