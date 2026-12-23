-- Optional email sign-in name for password accounts. Aegis keeps only a domain-separated
-- SHA-256 of the lowercase address, never the address itself. It is unverified: it proves
-- nothing about who owns the inbox and never links a Google account.
-- Kept apart from account_users so no account query can return the digest.
-- Closing an account deletes its account_users row, so the cascade frees the address in the
-- same transaction. "Deleted account" placeholders are new rows and never have one.
CREATE TABLE account_emails (
    email_hash BYTEA PRIMARY KEY CHECK (octet_length(email_hash) = 32),
    account_id TEXT NOT NULL UNIQUE REFERENCES account_users(id) ON DELETE CASCADE
);
