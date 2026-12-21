-- Financial records survive account closure and booking retention. Keep them
-- for at least eight years. Only event deduplication keys age out in purge.
CREATE TABLE payout_accounts (
    account_id TEXT PRIMARY KEY REFERENCES account_users(id),
    provider TEXT NOT NULL CHECK (provider IN ('razorpay','cashfree')),
    provider_account TEXT NOT NULL UNIQUE,
    kyc TEXT NOT NULL CHECK (kyc IN ('created','pending','active','rejected','suspended')),
    updated BIGINT NOT NULL
);

CREATE TABLE payments (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    request_id TEXT REFERENCES coach_requests(id) ON DELETE SET NULL,
    player TEXT NOT NULL,
    coach TEXT NOT NULL CHECK (coach<>player),
    title TEXT NOT NULL,
    game TEXT NOT NULL,
    slot BIGINT,
    units_total INT NOT NULL CHECK (units_total BETWEEN 1 AND 20),
    provider TEXT NOT NULL CHECK (provider IN ('razorpay','cashfree')),
    provider_order TEXT NOT NULL UNIQUE,
    provider_payment TEXT UNIQUE,
    mode TEXT NOT NULL CHECK (mode IN ('instant','approve_first')),
    total BIGINT NOT NULL CHECK (total>=0),
    price BIGINT NOT NULL CHECK (price>=0),
    player_fee BIGINT NOT NULL CHECK (player_fee>=0),
    seller_fee BIGINT NOT NULL CHECK (seller_fee>=0),
    coach_share BIGINT NOT NULL CHECK (coach_share>=0),
    aegis_fee BIGINT NOT NULL CHECK (aegis_fee>=0),
    gst_in_fee BIGINT NOT NULL CHECK (gst_in_fee BETWEEN 0 AND aegis_fee),
    status TEXT NOT NULL CHECK (status IN ('created','authorised','captured','voided',
        'failed','refunded','partly_refunded','disputed')),
    refunded BIGINT NOT NULL DEFAULT 0 CHECK (refunded BETWEEN 0 AND total),
    created BIGINT NOT NULL,
    updated BIGINT NOT NULL,
    CONSTRAINT payment_split CHECK (coach_share + aegis_fee = total),
    CHECK (price + player_fee = total),
    CHECK (seller_fee + player_fee = aegis_fee)
);
CREATE INDEX payments_request ON payments(request_id);
CREATE INDEX payments_player ON payments(player,id);
CREATE INDEX payments_coach ON payments(coach,id);

CREATE TABLE transfers (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    payment_id TEXT NOT NULL REFERENCES payments(id),
    coach TEXT NOT NULL,
    amount BIGINT NOT NULL CHECK (amount>0),
    provider_transfer TEXT UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('pending','held','released','reversed','partly_reversed')),
    reversed BIGINT NOT NULL DEFAULT 0 CHECK (reversed BETWEEN 0 AND amount),
    release_after BIGINT NOT NULL,
    created BIGINT NOT NULL,
    updated BIGINT NOT NULL
);
CREATE INDEX transfers_payment ON transfers(payment_id);
CREATE INDEX transfers_coach ON transfers(coach);
CREATE INDEX transfers_due ON transfers(release_after) WHERE status='held';

CREATE TABLE refunds (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    payment_id TEXT NOT NULL REFERENCES payments(id),
    amount BIGINT NOT NULL CHECK (amount>0),
    reason TEXT NOT NULL CHECK (reason IN ('player_cancel_early','player_cancel_late',
        'coach_cancel','report_upheld','slot_gone','partly_delivered','staff')),
    provider_refund TEXT UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('pending','processed','failed')),
    created_by TEXT,
    created BIGINT NOT NULL,
    updated BIGINT NOT NULL
);
CREATE INDEX refunds_payment ON refunds(payment_id,id);

CREATE TABLE payment_events (
    provider TEXT NOT NULL CHECK (provider IN ('razorpay','cashfree')),
    event_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    received_at BIGINT NOT NULL,
    processed_at BIGINT,
    PRIMARY KEY(provider,event_id)
);
CREATE INDEX payment_events_age ON payment_events(received_at);

CREATE TABLE fee_invoice_counters (
    fy TEXT PRIMARY KEY,
    last_seq INT NOT NULL CHECK (last_seq>0)
);

CREATE TABLE fee_invoices (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id),
    fy TEXT NOT NULL CHECK (fy ~ '^[0-9]{4}-[0-9]{2}$'),
    seq INT NOT NULL CHECK (seq>0),
    number TEXT NOT NULL UNIQUE,
    fee BIGINT NOT NULL CHECK (fee>=0),
    gst BIGINT NOT NULL CHECK (gst BETWEEN 0 AND fee),
    issued BIGINT NOT NULL,
    UNIQUE(fy,seq)
);

-- Serialize retries for one payment first. The upsert locks just this FY's
-- counter until commit. Unlike a sequence, an aborted allocation rolls back.
CREATE FUNCTION issue_fee_invoice(payment_id TEXT, "now" BIGINT)
RETURNS public.fee_invoices LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    invoice public.fee_invoices;
    charge public.payments;
    first_year INT;
    financial_year TEXT;
    next_seq INT;
BEGIN
    SELECT * INTO STRICT charge FROM public.payments WHERE id=$1 FOR NO KEY UPDATE;
    SELECT * INTO invoice FROM public.fee_invoices i WHERE i.payment_id=$1;
    IF FOUND THEN RETURN invoice; END IF;

    first_year := extract(year FROM (to_timestamp($2) AT TIME ZONE 'Asia/Kolkata') - interval '3 months');
    financial_year := first_year::text || '-' || right((first_year+1)::text,2);
    INSERT INTO public.fee_invoice_counters AS c(fy,last_seq) VALUES(financial_year,1)
        ON CONFLICT (fy) DO UPDATE SET last_seq=c.last_seq+1 RETURNING last_seq INTO next_seq;
    INSERT INTO public.fee_invoices(payment_id,fy,seq,number,fee,gst,issued)
        VALUES ($1,financial_year,next_seq,
            'AEG/' || financial_year || '/' || lpad(next_seq::text,greatest(6,length(next_seq::text)),'0'),
            charge.aegis_fee,charge.gst_in_fee,$2)
        RETURNING * INTO invoice;
    RETURN invoice;
END;
$$;
REVOKE ALL ON FUNCTION issue_fee_invoice(TEXT,BIGINT) FROM PUBLIC;

-- Even a mistaken table-level privilege must not allow deleting ledger rows.
CREATE FUNCTION guard_ledger_delete() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid=TG_RELID) THEN
        RAISE EXCEPTION 'Only the ledger owner may delete rows';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER payout_accounts_delete BEFORE DELETE ON payout_accounts
    FOR EACH ROW EXECUTE FUNCTION guard_ledger_delete();
CREATE TRIGGER payments_delete BEFORE DELETE ON payments
    FOR EACH ROW EXECUTE FUNCTION guard_ledger_delete();
CREATE TRIGGER transfers_delete BEFORE DELETE ON transfers
    FOR EACH ROW EXECUTE FUNCTION guard_ledger_delete();
CREATE TRIGGER refunds_delete BEFORE DELETE ON refunds
    FOR EACH ROW EXECUTE FUNCTION guard_ledger_delete();
CREATE TRIGGER invoices_delete BEFORE DELETE ON fee_invoices
    FOR EACH ROW EXECUTE FUNCTION guard_ledger_delete();
CREATE TRIGGER counters_delete BEFORE DELETE ON fee_invoice_counters
    FOR EACH ROW EXECUTE FUNCTION guard_ledger_delete();

-- Account closure runs as the owner and supplies precisely one old/new pair.
-- A caller setting the same transaction-local variable lacks the owner check.
CREATE FUNCTION closing_party(ledger OID, previous TEXT, replacement TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
    SELECT current_user = (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid=ledger)
       AND current_setting('aegis.closing_party',true) IS NOT DISTINCT FROM (previous || ':' || replacement)
$$;

CREATE FUNCTION guard_payment() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.refunded<>0 THEN RAISE EXCEPTION 'Payment must start without refunds'; END IF;
        RETURN NEW;
    END IF;
    IF (NEW.id,NEW.title,NEW.game,NEW.slot,NEW.units_total,NEW.provider,NEW.provider_order,
        NEW.mode,NEW.total,NEW.price,NEW.player_fee,NEW.seller_fee,NEW.coach_share,NEW.aegis_fee,
        NEW.gst_in_fee,NEW.created) IS DISTINCT FROM
       (OLD.id,OLD.title,OLD.game,OLD.slot,OLD.units_total,OLD.provider,OLD.provider_order,
        OLD.mode,OLD.total,OLD.price,OLD.player_fee,OLD.seller_fee,OLD.coach_share,OLD.aegis_fee,
        OLD.gst_in_fee,OLD.created)
       OR (NEW.player<>OLD.player AND NOT public.closing_party(TG_RELID,OLD.player,NEW.player))
       OR (NEW.coach<>OLD.coach AND NOT public.closing_party(TG_RELID,OLD.coach,NEW.coach))
       -- Only the FK's nested ON DELETE SET NULL may detach a booking.
       OR (NEW.request_id IS DISTINCT FROM OLD.request_id AND
           (NEW.request_id IS NOT NULL OR pg_trigger_depth()=1)) THEN
        RAISE EXCEPTION 'Immutable payment fields';
    END IF;
    IF NEW.refunded<>OLD.refunded AND pg_trigger_depth()=1 THEN
        RAISE EXCEPTION 'Refund total is maintained by refunds';
    END IF;
    IF NEW.status<>OLD.status AND NOT (
        (OLD.status='created' AND NEW.status IN ('authorised','failed','voided')) OR
        (OLD.status='authorised' AND NEW.status IN ('captured','voided','failed')) OR
        (OLD.status IN ('captured','partly_refunded') AND NEW.status IN ('refunded','partly_refunded','disputed')) OR
        (OLD.status='disputed' AND NEW.status IN ('captured','refunded','partly_refunded'))
    ) THEN RAISE EXCEPTION 'Illegal payment transition'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER payments_guard BEFORE INSERT OR UPDATE ON payments
    FOR EACH ROW EXECUTE FUNCTION guard_payment();

CREATE FUNCTION guard_transfer() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF (NEW.id,NEW.payment_id,NEW.amount,NEW.release_after,NEW.created) IS DISTINCT FROM
       (OLD.id,OLD.payment_id,OLD.amount,OLD.release_after,OLD.created)
       OR (NEW.coach<>OLD.coach AND NOT public.closing_party(TG_RELID,OLD.coach,NEW.coach))
       OR NEW.reversed<OLD.reversed THEN
        RAISE EXCEPTION 'Immutable transfer fields';
    END IF;
    IF NEW.status<>OLD.status AND NOT (
        (OLD.status='pending' AND NEW.status='held') OR
        (OLD.status IN ('held','partly_reversed') AND NEW.status IN ('released','reversed','partly_reversed'))
    ) THEN RAISE EXCEPTION 'Illegal transfer transition'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER transfers_guard BEFORE UPDATE ON transfers
    FOR EACH ROW EXECUTE FUNCTION guard_transfer();

CREATE FUNCTION guard_refund() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF (NEW.id,NEW.payment_id,NEW.amount,NEW.reason,NEW.created_by,NEW.created) IS DISTINCT FROM
       (OLD.id,OLD.payment_id,OLD.amount,OLD.reason,OLD.created_by,OLD.created) THEN
        RAISE EXCEPTION 'Immutable refund fields';
    END IF;
    IF NEW.status<>OLD.status AND OLD.status<>'pending' THEN
        RAISE EXCEPTION 'Illegal refund transition';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER refunds_guard BEFORE UPDATE ON refunds
    FOR EACH ROW EXECUTE FUNCTION guard_refund();

-- Pending refunds reserve balance. UPDATE takes the payment row lock and
-- applies the delta to the latest value after waiting for concurrent writers.
-- Use AFTER so INSERT ... ON CONFLICT DO NOTHING never reserves funds.
CREATE FUNCTION account_refund() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    delta BIGINT := 0;
    target TEXT;
BEGIN
    IF TG_OP<>'INSERT' THEN
        target := OLD.payment_id;
        IF OLD.status<>'failed' THEN delta := -OLD.amount; END IF;
    END IF;
    IF TG_OP<>'DELETE' THEN
        target := NEW.payment_id;
        IF NEW.status<>'failed' THEN delta := delta+NEW.amount; END IF;
    END IF;
    IF delta<>0 THEN
        UPDATE public.payments SET refunded=refunded+delta
            WHERE id=target AND delta<=total-refunded;
        IF NOT FOUND THEN RAISE EXCEPTION 'Refund exceeds payment total'; END IF;
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION account_refund() FROM PUBLIC;
CREATE TRIGGER refund_balance AFTER INSERT OR UPDATE OR DELETE ON refunds
    FOR EACH ROW EXECUTE FUNCTION account_refund();

CREATE FUNCTION guard_fee_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Immutable fee invoice';
END;
$$;
CREATE TRIGGER invoices_guard BEFORE UPDATE ON fee_invoices
    FOR EACH ROW EXECUTE FUNCTION guard_fee_invoice();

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

    PERFORM set_config('aegis.closing_party',uid || ':' || anon,true);
    UPDATE public.payments SET
        player=CASE WHEN player=uid THEN anon ELSE player END,
        coach=CASE WHEN coach=uid THEN anon ELSE coach END
        WHERE player=uid OR coach=uid;
    UPDATE public.transfers SET coach=anon WHERE coach=uid;
    PERFORM set_config('aegis.closing_party','',true);
    DELETE FROM public.payout_accounts WHERE account_id=uid;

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
