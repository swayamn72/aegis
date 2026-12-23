-- Older onboarding records have no trustworthy environment. Keep them for
-- audit, but require a new, explicit verification in each enabled environment.
ALTER TABLE payout_accounts
    ADD COLUMN checkout_env TEXT NOT NULL DEFAULT 'legacy'
        CHECK (checkout_env IN ('legacy','fake','test')),
    DROP CONSTRAINT payout_accounts_pkey,
    DROP CONSTRAINT payout_accounts_provider_account_key,
    ADD PRIMARY KEY (account_id,checkout_env),
    ADD UNIQUE (checkout_env,provider_account);
ALTER TABLE payout_accounts ALTER COLUMN checkout_env SET DEFAULT 'fake';
CREATE INDEX payout_env_queue ON payout_accounts(checkout_env,updated,account_id);

-- Retain the fact of delivery when account closure redacts the feedback.
UPDATE coach_requests SET seller_done=true
    WHERE offer_kind='gameplay_review' AND feedback IS NOT NULL AND status<>'completed'
        AND NOT seller_done;

-- Persist the accepted checkout version and the issuer shown when the order
-- was created. Historical rows must not inherit a later business identity.
ALTER TABLE payments ADD COLUMN checkout_terms TEXT,
    ADD COLUMN invoice_issuer JSONB CHECK (jsonb_typeof(invoice_issuer)='object');
CREATE INDEX player_payment_history ON payments(player,checkout_env,created DESC,id DESC)
    WHERE status<>'created' OR capture_review;
CREATE FUNCTION guard_checkout_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (OLD.checkout_terms,OLD.invoice_issuer) IS DISTINCT FROM (NEW.checkout_terms,NEW.invoice_issuer) THEN
        RAISE EXCEPTION 'Immutable checkout context';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER protect_checkout_context BEFORE UPDATE OF checkout_terms,invoice_issuer ON payments
    FOR EACH ROW EXECUTE FUNCTION guard_checkout_context();
