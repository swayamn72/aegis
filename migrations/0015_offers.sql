-- One public profile, independent pro approval. Existing rejections stay hidden.
ALTER TABLE coach_profiles DROP CONSTRAINT coach_profiles_check,
    DROP CONSTRAINT coach_profiles_slots_check,
    ADD CHECK (cardinality(slots) <= 12),
    ADD COLUMN pro_status TEXT NOT NULL DEFAULT 'none'
        CHECK (pro_status IN ('none','pending','approved','rejected')),
    ADD COLUMN proof TEXT CHECK (length(proof) BETWEEN 1 AND 1000);
UPDATE coach_profiles SET status='approved' WHERE status='pending';
-- The app writes proof only. Even a direct profile insert starts without a badge.
CREATE FUNCTION submit_pro_proof() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.pro_status := CASE WHEN NEW.proof IS NULL THEN 'none' ELSE 'pending' END;
    RETURN NEW;
END;
$$;
CREATE TRIGGER pro_submission BEFORE INSERT OR UPDATE OF proof ON coach_profiles
    FOR EACH ROW EXECUTE FUNCTION submit_pro_proof();

CREATE INDEX seller_tag ON coach_profiles(username);
CREATE INDEX pro_queue ON coach_profiles(updated) WHERE pro_status='pending';
CREATE INDEX seller_rating ON coach_profiles
    ((coalesce(rating_sum*1000000/nullif(review_count,0),0)) DESC, account_id DESC)
    WHERE status='approved';

CREATE TABLE offers (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    seller TEXT NOT NULL REFERENCES coach_profiles(account_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('session','weekly_plan','monthly_plan','gameplay_review','match_pack')),
    title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 60),
    game TEXT NOT NULL REFERENCES games(slug),
    format TEXT NOT NULL CHECK (format IN ('solo','duo','squad','team')),
    units INT NOT NULL CHECK (units BETWEEN 1 AND 20),
    price BIGINT NOT NULL,
    -- Preserve even out-of-range historical quotes without changing anyone's price.
    legacy_price BIGINT,
    CHECK (price BETWEEN 50 AND 50000 OR (legacy_price IS NOT NULL AND price=legacy_price)),
    focus TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(focus)<=6 AND
        focus <@ ARRAY['aim','positioning','game_sense','communication','mindset','vod_review']),
    description TEXT NOT NULL DEFAULT '' CHECK (length(description)<=400),
    valid_days INT NOT NULL CHECK (valid_days BETWEEN 7 AND 90),
    turnaround_days INT CHECK (turnaround_days BETWEEN 1 AND 14),
    CHECK ((kind='gameplay_review')=(turnaround_days IS NOT NULL)),
    active BOOLEAN NOT NULL DEFAULT true,
    deleted BOOLEAN NOT NULL DEFAULT false CHECK (NOT deleted OR NOT active),
    revision INT NOT NULL DEFAULT 1,
    updated BIGINT NOT NULL
);
CREATE INDEX seller_offers ON offers(seller,id);
CREATE INDEX seller_inventory ON offers(seller,id) WHERE NOT deleted;
CREATE INDEX offer_prices ON offers(seller,price,id) WHERE active;
CREATE INDEX offer_by_price ON offers ((-price) DESC,seller DESC,id) WHERE active;
CREATE INDEX offer_filters ON offers(game,kind,format,price,seller) WHERE active;
CREATE INDEX offer_cleanup ON offers(updated) WHERE NOT active;

-- Revocation must also free capacity, without giving operators offer editing rights.
CREATE FUNCTION pause_pro_offers() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    UPDATE public.offers SET active=false, revision=revision+1,
        updated=floor(extract(epoch FROM statement_timestamp()))
        WHERE seller=NEW.account_id AND kind='match_pack' AND active;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION pause_pro_offers() FROM PUBLIC;
CREATE TRIGGER pro_revoked AFTER UPDATE OF pro_status ON coach_profiles
    FOR EACH ROW WHEN (OLD.pro_status='approved' AND NEW.pro_status<>'approved')
    EXECUTE FUNCTION pause_pro_offers();

INSERT INTO offers(seller,kind,title,game,format,units,price,legacy_price,valid_days,updated)
SELECT p.account_id,'session',initcap(f)||' session',
       coalesce((SELECT slug FROM games WHERE slug=p.game OR lower(name)=lower(p.game)
                 ORDER BY (slug=p.game) DESC,slug LIMIT 1),'other'),
       f,1,cost,cost,30,p.updated
FROM coach_profiles p CROSS JOIN LATERAL (VALUES ('solo',p.solo),('team',p.team)) v(f,cost)
WHERE cost>0;

ALTER TABLE coach_requests DROP CONSTRAINT coach_requests_kind_check,
    DROP CONSTRAINT coach_requests_status_check,
    ALTER COLUMN slot DROP NOT NULL,
    ADD CHECK (kind IN ('solo','duo','squad','team')),
    ADD CHECK (status IN ('pending','accepted','declined','cancelled','completed','expired')),
    ADD COLUMN offer_id TEXT REFERENCES offers(id) ON DELETE SET NULL,
    ADD COLUMN offer_kind TEXT CHECK (offer_kind IN ('session','weekly_plan','monthly_plan','gameplay_review','match_pack')),
    ADD COLUMN title TEXT,
    ADD COLUMN game TEXT,
    ADD COLUMN units_total INT NOT NULL DEFAULT 1 CHECK (units_total BETWEEN 1 AND 20),
    ADD COLUMN units_done INT NOT NULL DEFAULT 0 CHECK (units_done BETWEEN 0 AND units_total),
    ADD COLUMN player_fee BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN seller_fee BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN valid_days INT NOT NULL DEFAULT 30,
    ADD COLUMN turnaround_days INT,
    ADD COLUMN expires BIGINT,
    ADD COLUMN completed_at BIGINT,
    ADD COLUMN proposal BIGINT,
    ADD COLUMN proposed_by_seller BOOLEAN,
    ADD COLUMN player_done BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN seller_done BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN recording TEXT,
    ADD COLUMN due BIGINT,
    ADD COLUMN feedback TEXT CHECK (length(feedback) BETWEEN 1 AND 4000),
    ADD COLUMN deliveries JSONB NOT NULL DEFAULT '[]',
    ADD COLUMN revision INT NOT NULL DEFAULT 1;
CREATE INDEX order_offer ON coach_requests(offer_id);
CREATE INDEX pending_bookings ON coach_requests(player_id) WHERE status='pending';
CREATE INDEX order_expiry ON coach_requests(expires,id) WHERE status='accepted';
CREATE INDEX seller_expiry ON coach_requests(coach_id,expires,id) WHERE status='accepted';
CREATE INDEX player_expiry ON coach_requests(player_id,expires,id) WHERE status='accepted';
CREATE INDEX seller_orders ON coach_requests(coach_id,created DESC,id DESC);
CREATE INDEX player_orders ON coach_requests(player_id,created DESC,id DESC);
CREATE INDEX order_history ON coach_requests((coalesce(completed_at,expires,slot,created)),id);
-- Completed hours still exclude overlaps, even when both confirm at the start.
ALTER TABLE reserved_slots DROP CONSTRAINT reserved_slots_pkey,
    ADD PRIMARY KEY(request_id,account_id,slot);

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
    UPDATE public.reports SET note=NULL,
        reporter=CASE WHEN reporter=uid THEN anon ELSE reporter END,
        target=CASE WHEN target=uid THEN anon ELSE target END
        WHERE reporter=uid OR target=uid;

    -- Cascades revoke sessions and remove listing, blocks, usage and personal
    -- holds. Verification events lose their account reference.
    DELETE FROM public.account_users WHERE id=uid;

    -- Refresh open chats on commit, bounded like the session list.
    PERFORM pg_notify('aegis_chat',id) FROM public.coach_requests
        WHERE (coach_id=anon OR player_id=anon) AND status IN ('accepted','cancelled')
        ORDER BY slot DESC LIMIT 200;
    RETURN true;
END;
$$;
