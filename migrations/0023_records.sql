-- The time of a capture, transfer or individual reversal cannot be recovered
-- from updated after another transition. Keep a seekable index of money events.
CREATE TABLE money_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    env TEXT NOT NULL,
    at BIGINT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('payment','transfer','refund','payout','reversal')),
    payment_id TEXT NOT NULL REFERENCES payments(id),
    source TEXT NOT NULL,
    amount BIGINT NOT NULL CHECK (amount>=0),
    status TEXT NOT NULL
);
CREATE INDEX event_export ON money_events(env,at,id) WHERE kind<>'transfer';
CREATE INDEX event_recon ON money_events(env,at,id) WHERE kind IN ('payment','refund','transfer');
CREATE INDEX event_payment ON money_events(payment_id);

-- Earlier transfers only have the last update and cumulative reversal.
INSERT INTO money_events(env,at,kind,payment_id,source,amount,status)
    SELECT p.checkout_env,coalesce(i.issued,p.created),'payment',p.id,p.id,p.total,'captured'
    FROM payments p LEFT JOIN fee_invoices i ON i.payment_id=p.id
    WHERE p.checkout_env IS NOT NULL AND p.status IN ('captured','disputed','refunded','partly_refunded')
    UNION ALL
    SELECT p.checkout_env,f.updated,'refund',p.id,f.id,f.amount,'processed'
    FROM refunds f JOIN payments p ON p.id=f.payment_id
    WHERE p.checkout_env IS NOT NULL AND f.status='processed'
    UNION ALL
    SELECT p.checkout_env,e.at,e.kind,p.id,t.id,e.amount,e.status
    FROM transfers t JOIN payments p ON p.id=t.payment_id
    CROSS JOIN LATERAL (VALUES
        (t.created,'transfer',t.amount,'held',t.provider_transfer IS NOT NULL),
        (t.updated,'reversal',t.reversed,CASE WHEN t.reversed=t.amount THEN 'reversed' ELSE 'partly_reversed' END,t.reversed>0),
        (t.updated,'payout',t.amount-t.reversed,'released',t.status='released')
    ) e(at,kind,amount,status,include_row)
    WHERE p.checkout_env IS NOT NULL AND e.include_row;

-- Limit the operator to export columns. Resolve usernames at read time so
-- closure and later placeholder cleanup never leave copies in this index.
CREATE VIEW payment_export AS
    SELECT e.id,e.env,e.at,e.kind,e.payment_id,e.amount,e.status,i.number,p.title,
           coalesce(a.username,'deleted user') AS player,coalesce(b.username,'deleted user') AS coach,
           p.price,p.player_fee,p.seller_fee,p.coach_share,coalesce(i.fee,p.aegis_fee) AS fee,
           coalesce(i.gst,p.gst_in_fee) AS gst
    FROM money_events e JOIN payments p ON p.id=e.payment_id
    LEFT JOIN fee_invoices i ON i.payment_id=p.id
    LEFT JOIN account_users a ON a.id=p.player AND a.username_key IS NOT NULL
    LEFT JOIN account_users b ON b.id=p.coach AND b.username_key IS NOT NULL
    WHERE e.kind<>'transfer';

CREATE FUNCTION record_money() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    environment TEXT;
    prior BIGINT := 0;
BEGIN
    IF TG_TABLE_NAME='payments' THEN
        IF NEW.checkout_env IS NOT NULL AND NEW.status='captured'
           AND (TG_OP='INSERT' OR OLD.status='authorised') THEN
            INSERT INTO public.money_events(env,at,kind,payment_id,source,amount,status)
                VALUES(NEW.checkout_env,NEW.updated,'payment',NEW.id,NEW.id,NEW.total,'captured');
        END IF;
        RETURN NEW;
    END IF;
    SELECT checkout_env INTO environment FROM public.payments WHERE id=NEW.payment_id;
    IF environment IS NULL THEN RETURN NEW; END IF;
    IF TG_TABLE_NAME='refunds' THEN
        IF NEW.status='processed' AND (TG_OP='INSERT' OR OLD.status<>'processed') THEN
            INSERT INTO public.money_events(env,at,kind,payment_id,source,amount,status)
                VALUES(environment,NEW.updated,'refund',NEW.payment_id,NEW.id,NEW.amount,'processed');
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.provider_transfer IS NOT NULL AND (TG_OP='INSERT' OR OLD.provider_transfer IS NULL) THEN
        INSERT INTO public.money_events(env,at,kind,payment_id,source,amount,status)
            VALUES(environment,NEW.updated,'transfer',NEW.payment_id,NEW.id,NEW.amount,'held');
    END IF;
    IF TG_OP='UPDATE' THEN prior := OLD.reversed; END IF;
    IF NEW.reversed>prior THEN
        INSERT INTO public.money_events(env,at,kind,payment_id,source,amount,status)
            VALUES(environment,NEW.updated,'reversal',NEW.payment_id,NEW.id,NEW.reversed-prior,
                CASE WHEN NEW.reversed=NEW.amount THEN 'reversed' ELSE 'partly_reversed' END);
    END IF;
    IF NEW.status='released' AND (TG_OP='INSERT' OR OLD.status<>'released') THEN
        INSERT INTO public.money_events(env,at,kind,payment_id,source,amount,status)
            VALUES(environment,NEW.updated,'payout',NEW.payment_id,NEW.id,NEW.amount-NEW.reversed,'released');
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION record_money() FROM PUBLIC;
CREATE TRIGGER capture_record AFTER INSERT OR UPDATE OF status ON payments
    FOR EACH ROW EXECUTE FUNCTION record_money();
CREATE TRIGGER refund_record AFTER INSERT OR UPDATE OF status ON refunds
    FOR EACH ROW EXECUTE FUNCTION record_money();
CREATE TRIGGER transfer_record AFTER INSERT OR UPDATE OF status,reversed,provider_transfer ON transfers
    FOR EACH ROW EXECUTE FUNCTION record_money();

-- Group current balances by transfer creation day in India. -1 is the lifetime
-- bucket. A seller read needs at most 91 rows regardless of account age.
ALTER TABLE transfers ADD COLUMN checkout_env TEXT;
UPDATE transfers t SET checkout_env=p.checkout_env FROM payments p WHERE p.id=t.payment_id;
CREATE INDEX earnings_page ON transfers(coach,checkout_env,created DESC,id DESC);

CREATE TABLE earnings_totals (
    coach TEXT NOT NULL,
    env TEXT NOT NULL,
    day BIGINT NOT NULL,
    amount BIGINT NOT NULL,
    paid BIGINT NOT NULL,
    reversed BIGINT NOT NULL,
    PRIMARY KEY(coach,env,day)
);
INSERT INTO earnings_totals
    SELECT coach,checkout_env,d.day,sum(amount),sum(CASE WHEN status='released' THEN amount-reversed ELSE 0 END),sum(reversed)
    FROM transfers CROSS JOIN LATERAL (VALUES (-1),((created+19800)/86400)) d(day)
    WHERE checkout_env IS NOT NULL GROUP BY coach,checkout_env,d.day;

CREATE FUNCTION transfer_env() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    SELECT checkout_env INTO NEW.checkout_env FROM public.payments WHERE id=NEW.payment_id;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION transfer_env() FROM PUBLIC;
CREATE TRIGGER transfer_env BEFORE INSERT ON transfers FOR EACH ROW EXECUTE FUNCTION transfer_env();

CREATE FUNCTION transfer_totals() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    entry public.transfers;
BEGIN
    -- Account closure can also change the coach. Remove the previous
    -- contribution before adding the replacement in the same transaction.
    FOR direction IN -1 .. 1 BY 2 LOOP
        IF direction=-1 THEN
            IF TG_OP='INSERT' THEN CONTINUE; END IF;
            entry := OLD;
        ELSE
            IF TG_OP='DELETE' THEN CONTINUE; END IF;
            entry := NEW;
        END IF;
        IF entry.checkout_env IS NULL THEN CONTINUE; END IF;
        INSERT INTO public.earnings_totals AS t(coach,env,day,amount,paid,reversed)
            SELECT entry.coach,entry.checkout_env,d.day,direction*entry.amount,
                CASE WHEN entry.status='released' THEN direction*(entry.amount-entry.reversed) ELSE 0 END,
                direction*entry.reversed FROM (VALUES (-1),((entry.created+19800)/86400)) d(day)
            ON CONFLICT (coach,env,day) DO UPDATE SET amount=t.amount+excluded.amount,
                paid=t.paid+excluded.paid,reversed=t.reversed+excluded.reversed;
        IF direction=-1 AND (TG_OP='DELETE' OR OLD.coach<>NEW.coach) THEN
            DELETE FROM public.earnings_totals WHERE coach=entry.coach AND env=entry.checkout_env
                AND day IN (-1,(entry.created+19800)/86400) AND amount=0;
        END IF;
    END LOOP;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION transfer_totals() FROM PUBLIC;
CREATE TRIGGER transfer_totals AFTER INSERT OR UPDATE OF coach,status,reversed OR DELETE ON transfers
    FOR EACH ROW EXECUTE FUNCTION transfer_totals();

CREATE TABLE recon_runs (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    env TEXT NOT NULL,
    day DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ok','mismatch','failed')),
    checked_at BIGINT NOT NULL,
    counts JSONB NOT NULL,
    scheduled BOOLEAN NOT NULL,
    attempt TEXT NOT NULL,
    UNIQUE(env,day)
);
CREATE INDEX recon_age ON recon_runs(checked_at,id);
CREATE TABLE recon_items (
    run TEXT NOT NULL REFERENCES recon_runs(id) ON DELETE CASCADE,
    pos INT NOT NULL CHECK (pos BETWEEN 1 AND 5000),
    kind TEXT NOT NULL CHECK (kind IN ('payment','refund','transfer')),
    payment_id TEXT,
    provider_id TEXT,
    ours BIGINT,
    theirs BIGINT,
    note TEXT NOT NULL,
    PRIMARY KEY(run,pos)
);
-- Only replacement of a day's run clears its old details.
CREATE FUNCTION clear_recon_items() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    DELETE FROM public.recon_items WHERE run=NEW.id;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION clear_recon_items() FROM PUBLIC;
CREATE TRIGGER clear_recon_items AFTER UPDATE OF attempt ON recon_runs
    FOR EACH ROW WHEN (OLD.attempt<>NEW.attempt) EXECUTE FUNCTION clear_recon_items();

ALTER TABLE staff_actions DROP CONSTRAINT staff_actions_action_check,
    ADD CHECK (action IN (
        'staff-add','staff-remove','pro-approve','pro-reject','verify','unverify',
        'approve','reject','resolve','suspend','unsuspend','game-add','game-hide','game-show','payout',
        'refund-approve','refund-deny','payment-retry','payment-handled','dispute-chat',
        'payments-export','reconcile'
    ));
