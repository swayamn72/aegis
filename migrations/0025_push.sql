-- Alerts for phones and browsers while Aegis is closed.
-- A device belongs to one sign-in: web rows carry the session digest, phone rows the
-- refresh token family. Nothing is sent once that sign-in ends.
CREATE TABLE push_devices (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    account_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('web','android','ios')),
    token TEXT NOT NULL UNIQUE CHECK (length(token) BETWEEN 16 AND 1024),
    p256dh TEXT,
    auth TEXT,
    session_hash BYTEA CHECK (octet_length(session_hash) = 32),
    family TEXT,
    created BIGINT NOT NULL,
    updated BIGINT NOT NULL,
    CHECK ((platform = 'web') = (p256dh IS NOT NULL AND auth IS NOT NULL)),
    CHECK ((session_hash IS NULL) <> (family IS NULL))
);
CREATE INDEX push_account ON push_devices (account_id, updated DESC);
CREATE INDEX push_stale ON push_devices (updated);

-- One row per account, kind and subject. It holds ids only: the wording is built when
-- it is sent. No foreign key, so queueing never waits for an account row lock.
CREATE TABLE push_queue (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    ref TEXT NOT NULL,
    slot BIGINT,
    created BIGINT NOT NULL,
    due BIGINT NOT NULL,
    pending BOOLEAN NOT NULL DEFAULT true,
    sent_at BIGINT,
    attempts INT NOT NULL DEFAULT 0,
    UNIQUE (account_id, kind, ref)
);
CREATE INDEX push_due ON push_queue (due) WHERE pending;
CREATE INDEX push_cleanup ON push_queue (created);
-- The hourly reminder scan.
CREATE INDEX push_soon ON coach_requests (slot) WHERE status = 'accepted';

-- Triggers queue in the same transaction as the change, whichever code path made it.
-- The person who made the change (aegis.actor) isn't told about it.
CREATE FUNCTION push_add(who TEXT, what TEXT, subject TEXT) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
    INSERT INTO public.push_queue AS q (account_id,kind,ref,created,due)
        SELECT who,what,subject,stamp,stamp + CASE WHEN what IN ('message','team_message') THEN 3 ELSE 0 END
        FROM (SELECT floor(extract(epoch FROM statement_timestamp()))::bigint) t(stamp)
        WHERE who IS DISTINCT FROM nullif(current_setting('aegis.actor',true),'')
          AND EXISTS (SELECT 1 FROM public.push_devices WHERE account_id=who)
    ON CONFLICT (account_id,kind,ref) DO UPDATE SET pending=true, attempts=0, created=excluded.created,
        -- A busy chat alerts at most once a minute.
        due=CASE WHEN q.kind IN ('message','team_message')
            THEN greatest(excluded.due,coalesce(q.sent_at,0)+60) ELSE excluded.due END
$$;
REVOKE ALL ON FUNCTION push_add(TEXT,TEXT,TEXT) FROM PUBLIC;

CREATE FUNCTION push_booking() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.status='pending' THEN
            PERFORM public.push_add(NEW.coach_id,'request',NEW.id);
        ELSIF NEW.status='accepted' THEN
            PERFORM public.push_add(NEW.coach_id,'booked',NEW.id);
            PERFORM public.push_add(NEW.player_id,'accepted',NEW.id);
        END IF;
    ELSIF NEW.status<>OLD.status THEN
        IF NEW.status IN ('accepted','declined') THEN
            PERFORM public.push_add(NEW.player_id,NEW.status,NEW.id);
        ELSIF NEW.status='cancelled' THEN
            PERFORM public.push_add(NEW.coach_id,'cancelled',NEW.id);
            PERFORM public.push_add(NEW.player_id,'cancelled',NEW.id);
        END IF;
    ELSIF NEW.status='accepted' THEN
        IF NEW.proposal IS NOT NULL AND NEW.proposal IS DISTINCT FROM OLD.proposal THEN
            PERFORM public.push_add(CASE WHEN NEW.proposed_by_seller THEN NEW.player_id ELSE NEW.coach_id END,
                'proposal',NEW.id);
        END IF;
        IF OLD.slot IS NULL AND NEW.slot IS NOT NULL THEN
            PERFORM public.push_add(NEW.coach_id,'scheduled',NEW.id);
            PERFORM public.push_add(NEW.player_id,'scheduled',NEW.id);
        ELSIF OLD.slot IS NOT NULL AND NEW.slot IS NULL AND NEW.units_done=OLD.units_done THEN
            PERFORM public.push_add(NEW.coach_id,'unscheduled',NEW.id);
            PERFORM public.push_add(NEW.player_id,'unscheduled',NEW.id);
        END IF;
        IF OLD.recording IS NULL AND NEW.recording IS NOT NULL THEN
            PERFORM public.push_add(NEW.coach_id,'recording',NEW.id);
        END IF;
        IF OLD.feedback IS NULL AND NEW.feedback IS NOT NULL THEN
            PERFORM public.push_add(NEW.player_id,'feedback',NEW.id);
        END IF;
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION push_booking() FROM PUBLIC;
CREATE TRIGGER push_booking AFTER INSERT OR UPDATE OF status,slot,proposal,recording,feedback ON coach_requests
    FOR EACH ROW EXECUTE FUNCTION push_booking();

CREATE FUNCTION push_message() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_TABLE_NAME='session_messages' THEN
        PERFORM public.push_add(CASE WHEN coach_id=NEW.sender THEN player_id ELSE coach_id END,'message',id)
            FROM public.coach_requests WHERE id=NEW.room;
    ELSE
        PERFORM public.push_add(CASE WHEN sender=NEW.sender THEN recipient ELSE sender END,'team_message',id)
            FROM public.team_invites WHERE id=NEW.invite;
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION push_message() FROM PUBLIC;
CREATE TRIGGER push_message AFTER INSERT ON session_messages FOR EACH ROW EXECUTE FUNCTION push_message();
CREATE TRIGGER push_message AFTER INSERT ON team_messages FOR EACH ROW EXECUTE FUNCTION push_message();

-- Declined invites stay silent, as they do in the app.
CREATE FUNCTION push_invite() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        PERFORM public.push_add(NEW.recipient,'team_request',NEW.id);
    ELSIF NEW.status='accepted' AND OLD.status='pending' THEN
        PERFORM public.push_add(NEW.sender,'team_accepted',NEW.id);
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION push_invite() FROM PUBLIC;
CREATE TRIGGER push_invite AFTER INSERT OR UPDATE OF status ON team_invites
    FOR EACH ROW EXECUTE FUNCTION push_invite();

CREATE FUNCTION push_notice() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM public.push_add(NEW.account,NEW.kind,NEW.coach);
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION push_notice() FROM PUBLIC;
CREATE TRIGGER push_notice AFTER INSERT ON notices FOR EACH ROW EXECUTE FUNCTION push_notice();
