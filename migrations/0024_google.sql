-- Google sign-in. Aegis keeps only a SHA-256 of Google's stable account id ("sub"):
-- no email, name or picture. Accounts created through Google get an unusable random
-- password hash, so the existing CHECK and deletion function keep working unchanged.
CREATE TABLE account_google (
    account_id TEXT PRIMARY KEY REFERENCES account_users(id) ON DELETE CASCADE,
    sub_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(sub_hash) = 32),
    linked_at BIGINT NOT NULL,
    -- True until the owner sets a password with a recovery code.
    password_unset BOOLEAN NOT NULL DEFAULT false
);

-- One row per sign-in attempt, valid for 10 minutes. The browser or app that started
-- the attempt holds a secret binding; the ticket only reaches whoever completed the
-- Google step. Finishing needs both, so a forwarded link cannot sign anyone in.
CREATE TABLE google_logins (
    state_hash BYTEA PRIMARY KEY CHECK (octet_length(state_hash) = 32),
    binding_hash BYTEA NOT NULL CHECK (octet_length(binding_hash) = 32),
    verifier TEXT NOT NULL CHECK (length(verifier) BETWEEN 43 AND 128),
    nonce TEXT NOT NULL CHECK (length(nonce) BETWEEN 16 AND 128),
    purpose TEXT NOT NULL CHECK (purpose IN ('signin', 'link', 'confirm')),
    account_id TEXT REFERENCES account_users(id) ON DELETE CASCADE,
    session_hash BYTEA CHECK (octet_length(session_hash) = 32),
    native BOOLEAN NOT NULL,
    ticket_hash BYTEA UNIQUE CHECK (octet_length(ticket_hash) = 32),
    sub_hash BYTEA CHECK (octet_length(sub_hash) = 32),
    created BIGINT NOT NULL,
    expires BIGINT NOT NULL,
    CHECK ((purpose = 'signin') = (account_id IS NULL AND session_hash IS NULL))
);
CREATE INDEX google_logins_expiry ON google_logins (expires);

-- A fresh Google confirmation stands in for the password on this session only.
ALTER TABLE account_sessions ADD COLUMN google_confirmed_at BIGINT;
