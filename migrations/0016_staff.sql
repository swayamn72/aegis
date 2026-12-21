CREATE TABLE staff (
    account_id TEXT PRIMARY KEY REFERENCES account_users(id) ON DELETE CASCADE,
    added_at BIGINT NOT NULL
);

CREATE TABLE staff_actions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    staff_id TEXT REFERENCES account_users(id) ON DELETE SET NULL,
    staff_name TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN (
        'staff-add','staff-remove','pro-approve','pro-reject','verify','unverify',
        'approve','reject','resolve','suspend','unsuspend','game-add','game-hide','game-show'
    )),
    target_id TEXT REFERENCES account_users(id) ON DELETE SET NULL,
    target_name TEXT,
    detail TEXT CHECK (char_length(detail)<=500),
    at BIGINT NOT NULL
);
CREATE INDEX staff_recent ON staff_actions(at DESC,id DESC);
CREATE INDEX staff_actor ON staff_actions(staff_id,id);
CREATE INDEX staff_target ON staff_actions(target_id,at DESC,id DESC);
CREATE INDEX report_target_recent ON reports(target,created DESC,id DESC);
CREATE INDEX report_source_recent ON reports(reporter,created DESC,id DESC);
CREATE INDEX report_target_open ON reports(target) WHERE status='open';

ALTER TABLE account_users ADD COLUMN suspended_at BIGINT,
    ADD COLUMN suspended_reason TEXT CHECK (char_length(suspended_reason)<=200);
CREATE INDEX suspended_accounts ON account_users(suspended_at) WHERE suspended_at IS NOT NULL;
CREATE INDEX account_signups ON account_users(created_at);
CREATE INDEX account_prefix ON account_users(username_key COLLATE "C");
CREATE INDEX pending_seller ON coach_requests(coach_id) WHERE status='pending';

-- Profile and offer edits move updated. Preserve queue position independently.
ALTER TABLE coach_profiles ADD COLUMN pro_applied_at BIGINT;
UPDATE coach_profiles SET pro_applied_at=updated WHERE pro_status='pending';
CREATE INDEX pro_applications ON coach_profiles(pro_applied_at,account_id) WHERE pro_status='pending';
CREATE OR REPLACE FUNCTION submit_pro_proof() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.pro_status := CASE WHEN NEW.proof IS NULL THEN 'none' ELSE 'pending' END;
    NEW.pro_applied_at := CASE WHEN NEW.proof IS NOT NULL
        THEN floor(extract(epoch FROM statement_timestamp())) END;
    RETURN NEW;
END;
$$;

-- A second digest can explain a rejected refresh after the credentials are
-- destroyed. No session, family or usable refresh material is retained.
CREATE TABLE suspended_refresh (
    fingerprint BYTEA PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    expires BIGINT NOT NULL
);
CREATE INDEX suspended_refresh_user ON suspended_refresh(account_id);
CREATE INDEX suspended_refresh_expiry ON suspended_refresh(expires);

CREATE FUNCTION enforce_suspension() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.suspended_at IS NULL THEN
        DELETE FROM public.suspended_refresh WHERE account_id=NEW.id;
        RETURN NULL;
    END IF;
    -- staff-add locks this same account. Recheck in a fresh snapshot after a wait.
    IF EXISTS (SELECT 1 FROM public.staff WHERE account_id=NEW.id) THEN
        RAISE EXCEPTION 'Cannot suspend staff' USING ERRCODE='P0403';
    END IF;
    INSERT INTO public.suspended_refresh(fingerprint,account_id,expires)
        SELECT sha256(token_hash),account_id,expires FROM public.account_refresh_tokens
        WHERE account_id=NEW.id AND revoked IS NULL AND expires>NEW.suspended_at;
    DELETE FROM public.account_sessions WHERE account_id=NEW.id;
    DELETE FROM public.account_refresh_tokens WHERE account_id=NEW.id;
    UPDATE public.offers SET active=false, revision=revision+1, updated=NEW.suspended_at
        WHERE seller=NEW.id AND active;
    WITH cancelled AS (
        UPDATE public.coach_requests SET status='cancelled', revision=revision+1
        WHERE status='pending' AND (coach_id=NEW.id OR player_id=NEW.id)
        RETURNING id
    )
    DELETE FROM public.reserved_slots s USING cancelled c WHERE s.request_id=c.id;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION enforce_suspension() FROM PUBLIC;
CREATE TRIGGER suspension AFTER UPDATE OF suspended_at ON account_users
    FOR EACH ROW WHEN ((OLD.suspended_at IS NULL) <> (NEW.suspended_at IS NULL))
    EXECUTE FUNCTION enforce_suspension();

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
    UPDATE public.reports SET note=NULL,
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
