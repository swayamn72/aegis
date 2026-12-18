-- Accounts, opaque login sessions and per-username login throttling.
-- Times are epoch seconds. sqlx runs this file inside a transaction.

CREATE TABLE account_users (
    id TEXT PRIMARY KEY CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    username TEXT NOT NULL CHECK (username ~ '^[A-Za-z0-9_]{3,20}$'),
    username_key TEXT NOT NULL UNIQUE CHECK (username_key = lower(username)),
    password_hash TEXT NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
    created_at BIGINT NOT NULL,
    verified BOOLEAN NOT NULL DEFAULT FALSE
);

-- Only the SHA-256 of each token is stored.
CREATE TABLE account_sessions (
    token_hash BYTEA PRIMARY KEY CHECK (octet_length(token_hash) = 32),
    account_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
);

CREATE INDEX account_sessions_expiry ON account_sessions (expires_at);
CREATE INDEX account_sessions_account ON account_sessions (account_id);

-- Rows exist for known and unknown usernames alike so lockouts do not reveal
-- which accounts exist; stale rows are pruned through updated_at.
CREATE TABLE account_login_failures (
    username_key TEXT PRIMARY KEY,
    failures INTEGER NOT NULL CHECK (failures >= 0),
    locked_until BIGINT NOT NULL DEFAULT 0,
    updated_at BIGINT NOT NULL
);

CREATE INDEX account_login_failures_updated ON account_login_failures (updated_at);
