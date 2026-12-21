-- Record which version of the Terms and Privacy notice each account agreed to at sign-up.
-- Accounts created before this migration keep NULL until they accept a version.
ALTER TABLE account_users
    ADD COLUMN terms_version TEXT CHECK (char_length(terms_version) <= 20),
    ADD COLUMN terms_accepted_at BIGINT;
