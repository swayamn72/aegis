-- Store only SHA-256 digests. Times are epoch seconds.
CREATE TABLE account_recovery_codes (
    account_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    code_hash BYTEA NOT NULL CHECK (octet_length(code_hash) = 32),
    created BIGINT NOT NULL,
    used_at BIGINT,
    PRIMARY KEY (account_id, code_hash)
);

CREATE TABLE account_refresh_tokens (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text CHECK (id = id::uuid::text),
    account_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    family TEXT NOT NULL,
    token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    created BIGINT NOT NULL,
    last_used BIGINT NOT NULL,
    expires BIGINT NOT NULL,
    revoked BIGINT,
    label TEXT NOT NULL CHECK (length(label) <= 40)
);
-- A rotation preserves family creation time and retires the old digest for replay detection.
CREATE UNIQUE INDEX refresh_current ON account_refresh_tokens (account_id, family) WHERE revoked IS NULL;
CREATE INDEX refresh_devices ON account_refresh_tokens (account_id, last_used DESC) WHERE revoked IS NULL;
CREATE INDEX refresh_account ON account_refresh_tokens (account_id);
CREATE INDEX refresh_purge ON account_refresh_tokens ((least(expires, revoked)));

ALTER TABLE account_sessions ADD COLUMN family TEXT;
CREATE UNIQUE INDEX session_device ON account_sessions (account_id, family) WHERE family IS NOT NULL;

-- Recovery issues a new session only after this trigger has removed all old credentials.
CREATE FUNCTION reset_account_sessions() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    DELETE FROM public.account_sessions WHERE account_id=NEW.id;
    DELETE FROM public.account_refresh_tokens WHERE account_id=NEW.id;
    RETURN NEW;
END;
$$;
CREATE TRIGGER password_reset AFTER UPDATE OF password_hash ON account_users
    FOR EACH ROW WHEN (OLD.password_hash IS DISTINCT FROM NEW.password_hash)
    EXECUTE FUNCTION reset_account_sessions();

