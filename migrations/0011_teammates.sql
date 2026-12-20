CREATE TABLE games (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    active BOOLEAN NOT NULL DEFAULT true,
    sort SMALLINT NOT NULL DEFAULT 0
);
INSERT INTO games (slug, name, sort) VALUES
    ('tactical-fps', 'Tactical FPS', 1), ('battle-royale', 'Battle royale', 2),
    ('moba', 'MOBA', 3), ('fighting', 'Fighting', 4), ('sports', 'Sports', 5),
    ('racing', 'Racing', 6), ('card-battler', 'Card battler', 7), ('other', 'Other', 8);

-- These rows belong only to the original accounts. Closure deletes both sides
-- of a conversation, including the messages written by the surviving player.
CREATE TABLE player_cards (
    account_id TEXT PRIMARY KEY REFERENCES account_users(id) ON DELETE CASCADE,
    game TEXT NOT NULL REFERENCES games(slug),
    role TEXT NOT NULL CHECK (role IN ('entry','support','flex','shotcaller')),
    rank_band TEXT NOT NULL CHECK (rank_band IN ('new','mid','high','top')),
    times SMALLINT NOT NULL CHECK (times BETWEEN 1 AND 15),
    vibe TEXT NOT NULL CHECK (vibe IN ('casual','focused','competitive')),
    voice BOOLEAN NOT NULL,
    mascot TEXT NOT NULL CHECK (mascot IN ('blue','orange','yellow','red')),
    visible BOOLEAN NOT NULL DEFAULT false,
    updated BIGINT NOT NULL
);
CREATE INDEX player_matches ON player_cards (game, rank_band, updated DESC, account_id DESC)
    WHERE visible;

CREATE TABLE team_invites (
    id TEXT PRIMARY KEY CHECK (id = id::uuid::text),
    sender TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    recipient TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 140),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
    created BIGINT NOT NULL,
    decided BIGINT,
    CHECK (sender <> recipient),
    CHECK ((status = 'pending') = (decided IS NULL))
);
CREATE UNIQUE INDEX team_live_pair ON team_invites
    ((least(sender,recipient)), (greatest(sender,recipient))) WHERE status IN ('pending','accepted');
CREATE INDEX team_inbox ON team_invites (recipient, status, created DESC);
CREATE INDEX team_sent ON team_invites (sender, created);
CREATE INDEX team_export_sent ON team_invites (sender, id);
CREATE INDEX team_export_received ON team_invites (recipient, id);
CREATE INDEX team_purge ON team_invites ((coalesce(decided, created + 1209600)))
    WHERE status <> 'accepted';

CREATE TABLE team_messages (
    seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invite TEXT NOT NULL REFERENCES team_invites(id) ON DELETE CASCADE,
    sender TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
    sent_at BIGINT NOT NULL
);
CREATE INDEX team_log ON team_messages (invite, seq DESC);
CREATE INDEX team_rate ON team_messages (sender, sent_at DESC);
CREATE INDEX team_export_chat ON team_messages (sender, seq);
CREATE INDEX team_activity ON team_messages (invite, sent_at DESC);
CREATE INDEX team_age ON team_messages (sent_at);

-- Serialize a sender's concurrent writes across instances. A volatile trigger
-- takes a fresh snapshot for the count AFTER the lock, even when two inserts
-- started together. Keep the app's authorization and insert in one statement.
CREATE FUNCTION team_write_limit() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_NAME), hashtext(NEW.sender));
    IF TG_TABLE_NAME = 'team_invites' THEN
        -- Release the partial unique key on demand. Preserve the original
        -- expiry time for retention even when a retry comes much later.
        UPDATE public.team_invites SET status='declined', decided=created + 1209600
        WHERE least(sender,recipient)=least(NEW.sender,NEW.recipient)
          AND greatest(sender,recipient)=greatest(NEW.sender,NEW.recipient)
          AND status IN ('pending','accepted') AND status='pending'
          AND created < NEW.created - 1209600;
        IF (SELECT count(*) FROM (SELECT 1 FROM public.team_invites
            WHERE sender=NEW.sender AND created > NEW.created - 86400 LIMIT 5) recent) >= 5
        THEN
            IF EXISTS (SELECT 1 FROM public.team_invites
                WHERE least(sender,recipient)=least(NEW.sender,NEW.recipient)
                  AND greatest(sender,recipient)=greatest(NEW.sender,NEW.recipient)
                  AND status IN ('pending','accepted'))
            THEN RAISE unique_violation; END IF;
            RAISE EXCEPTION 'Invite limit' USING ERRCODE='P0429';
        END IF;
    ELSE
        IF (SELECT count(*) FROM (SELECT 1 FROM public.team_messages
            WHERE sender=NEW.sender AND sent_at > NEW.sent_at - 60 LIMIT 40) recent) >= 40
        THEN RAISE EXCEPTION 'Message limit' USING ERRCODE='P0429'; END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER team_invite_limit BEFORE INSERT ON team_invites
    FOR EACH ROW EXECUTE FUNCTION team_write_limit();
CREATE TRIGGER team_message_limit BEFORE INSERT ON team_messages
    FOR EACH ROW EXECUTE FUNCTION team_write_limit();
