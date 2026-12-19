-- Keep the inner joins used by participant history and operator review.
-- Anonymous rows have fresh IDs, no login key, password or creation date.
ALTER TABLE account_users
    ALTER COLUMN username_key DROP NOT NULL,
    ALTER COLUMN password_hash DROP NOT NULL,
    ALTER COLUMN created_at DROP NOT NULL,
    DROP CONSTRAINT account_users_username_check,
    ADD CHECK (
        (username ~ '^[A-Za-z0-9_]{3,20}$' AND username_key IS NOT NULL
            AND password_hash IS NOT NULL AND created_at IS NOT NULL)
        OR (username = 'Deleted account' AND username_key IS NULL
            AND password_hash IS NULL AND created_at IS NULL AND NOT verified)
    );

-- No link from a reserved name to participant or moderation records.
CREATE TABLE deleted_usernames (
    name_hash BYTEA PRIMARY KEY CHECK (octet_length(name_hash) = 32),
    release_at BIGINT NOT NULL
);
CREATE INDEX deleted_usernames_expiry ON deleted_usernames (release_at);

ALTER TABLE coach_requests DROP CONSTRAINT coach_requests_status_check,
    ADD CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled'));
ALTER TABLE verification_log
    ALTER COLUMN account_id DROP NOT NULL,
    DROP CONSTRAINT verification_log_account_id_fkey,
    ADD FOREIGN KEY (account_id) REFERENCES account_users(id) ON DELETE SET NULL;

-- Also exclude late writes by an AI request authenticated before closure.
ALTER TABLE ai_usage ADD COLUMN account_id TEXT
    GENERATED ALWAYS AS (NULLIF(actor, 'global')) STORED REFERENCES account_users(id) ON DELETE CASCADE;
CREATE INDEX usage_by_account ON ai_usage (account_id);

CREATE INDEX verification_by_account ON verification_log (account_id);
CREATE INDEX reports_by_target ON reports (target);
CREATE INDEX reports_by_reporter ON reports (reporter, id);
CREATE INDEX messages_export ON session_messages (sender, seq);
CREATE INDEX requests_export_coach ON coach_requests (coach_id, id);
CREATE INDEX requests_export_player ON coach_requests (player_id, id);
CREATE INDEX reviews_export ON reviews (player, request_id);

-- A closed coach's listing takes its reviews with it.
ALTER TABLE reviews DROP CONSTRAINT reviews_coach_fkey,
    ADD FOREIGN KEY (coach) REFERENCES coach_profiles(account_id) ON DELETE CASCADE;

-- Keep cross-account updates and erasure out of the app role's table grants.
-- Recheck the verified hash and session after Argon2, then hold the account
-- lock against new referencing rows until all shared history has moved.
CREATE FUNCTION close_market_account(uid TEXT, session_digest BYTEA, verified_hash TEXT)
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
        coach_id=CASE WHEN coach_id=uid THEN anon ELSE coach_id END,
        player_id=CASE WHEN player_id=uid THEN anon ELSE player_id END,
        status=CASE WHEN status='pending' OR (status='accepted' AND slot>closed)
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
    -- holds. Verification events lose their account reference.
    DELETE FROM public.account_users WHERE id=uid;

    -- Refresh open chats on commit, bounded like the session list.
    PERFORM pg_notify('aegis_chat',id) FROM public.coach_requests
        WHERE (coach_id=anon OR player_id=anon) AND status IN ('accepted','cancelled')
        ORDER BY slot DESC LIMIT 200;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION close_market_account(TEXT, BYTEA, TEXT) FROM PUBLIC;

-- Local installs run as the migration owner. See scripts/db-roles.sql for production.
DO $$
BEGIN
    IF current_user='aegis_owner' AND to_regrole('aegis_app') IS NOT NULL THEN
        GRANT EXECUTE ON FUNCTION close_market_account(TEXT, BYTEA, TEXT) TO aegis_app;
        GRANT SELECT (created_at) ON account_users TO aegis_app;
        GRANT SELECT (created) ON coach_requests TO aegis_app;
        GRANT SELECT ON deleted_usernames, reports, blocks TO aegis_app;
    END IF;
END;
$$;
