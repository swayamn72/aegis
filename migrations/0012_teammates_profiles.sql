ALTER TABLE player_cards
    ADD achievements TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(achievements) <= 3
        AND array_lower(achievements,1) = 1 AND array_position(achievements,NULL) IS NULL
        AND '' <> ALL(achievements)
        AND greatest(char_length(achievements[1]),char_length(achievements[2]),char_length(achievements[3])) <= 60
        AND array_to_string(achievements,'') !~ '[[:cntrl:]\u2028\u2029]'),
    ADD links JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(links) = 'object'
        AND links - ARRAY['instagram','youtube','twitch','x'] = '{}'::jsonb);

CREATE TABLE team_posts (
    id TEXT PRIMARY KEY CHECK (id = id::uuid::text),
    author TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('need_player','need_team')),
    game TEXT NOT NULL REFERENCES games(slug),
    roles TEXT[] NOT NULL CHECK (cardinality(roles) BETWEEN 1 AND 4
        AND roles <@ ARRAY['entry','support','flex','shotcaller']),
    rank_band TEXT NOT NULL CHECK (rank_band IN ('new','mid','high','top')),
    times SMALLINT NOT NULL CHECK (times BETWEEN 1 AND 15),
    note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 280),
    created BIGINT NOT NULL,
    expires BIGINT NOT NULL
);
CREATE INDEX team_board ON team_posts (kind, game, created DESC, id DESC);
CREATE INDEX team_post_limit ON team_posts (author, expires DESC);
CREATE INDEX team_post_export ON team_posts (author, id);
CREATE INDEX team_post_purge ON team_posts (expires);

-- Like team_write_limit, count in a fresh snapshot after serializing inserts.
CREATE FUNCTION team_post_limit() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_NAME), hashtext(NEW.author));
    IF (SELECT count(*) FROM (SELECT 1 FROM public.team_posts
        WHERE author=NEW.author AND expires > NEW.created LIMIT 2) active) >= 2
    THEN RAISE EXCEPTION 'Post limit' USING ERRCODE='P0429'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER team_post_limit BEFORE INSERT ON team_posts
    FOR EACH ROW EXECUTE FUNCTION team_post_limit();

ALTER TABLE team_invites
    ADD post TEXT REFERENCES team_posts(id) ON DELETE SET NULL,
    ADD sender_read BIGINT NOT NULL DEFAULT 0,
    ADD recipient_read BIGINT NOT NULL DEFAULT 0,
    ADD last_at BIGINT,
    ADD last_seq BIGINT NOT NULL DEFAULT 0;
CREATE INDEX team_post_invites ON team_invites (post) WHERE post IS NOT NULL;

-- Seek the newest conversations before reading previews, even for old accounts.
UPDATE team_invites i SET (last_at,last_seq) = (
    SELECT sent_at,seq FROM team_messages WHERE invite=i.id ORDER BY seq DESC LIMIT 1)
WHERE status='accepted' AND EXISTS (SELECT 1 FROM team_messages WHERE invite=i.id);
CREATE INDEX team_chat_sent ON team_invites
    (sender, (coalesce(last_at,decided)) DESC, last_seq DESC, id DESC) WHERE status='accepted';
CREATE INDEX team_chat_received ON team_invites
    (recipient, (coalesce(last_at,decided)) DESC, last_seq DESC, id DESC) WHERE status='accepted';
