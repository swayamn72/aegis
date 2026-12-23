-- Run after migrations. Keep the guard and all writes in one transaction.
BEGIN;
DO $$
BEGIN
    IF current_database() NOT LIKE 'aegis\_check\_%' THEN
        RAISE EXCEPTION 'Expected an isolated aegis_check_ database';
    END IF;
    IF EXISTS (SELECT FROM account_users)
       OR EXISTS (SELECT FROM account_login_failures)
       OR EXISTS (SELECT FROM player_devices)
       OR EXISTS (SELECT FROM ai_usage) THEN
        RAISE EXCEPTION 'Load seed requires an empty database';
    END IF;
END $$;

CREATE TEMP TABLE load_users ON COMMIT DROP AS
SELECT n, md5('load_user_' || n)::uuid::text AS id,
       CASE WHEN n <= 1500 THEN 'load_coach_' ELSE 'load_player_' END
           || lpad(n::text, 4, '0') AS tag,
       floor(extract(epoch FROM now()))::bigint AS stamp
FROM generate_series(1, 5000) AS n;

-- Deliberately invalid PHC string with the prefix required by 0001.
INSERT INTO account_users (id, username, username_key, password_hash, created_at, verified)
SELECT id, tag, tag, '$argon2id$invalid-load-marker', stamp - (30 + n % 180) * 86400, n % 13 = 0
FROM load_users;

-- Cycle languages independently of game. Tie update times to exercise the second seek key.
INSERT INTO coach_profiles
    (account_id, username, game, language, specialty, bio, achievement, evidence,
     solo, team, slots, status, updated)
SELECT id, tag,
       (ARRAY['Valorant', 'Counter-Strike 2', 'Dota 2', 'League of Legends', 'Rocket League',
              'Overwatch 2', 'Fortnite', 'Apex Legends', 'Rainbow Six Siege', 'PUBG',
              'BGMI', 'Free Fire', 'Tekken 8', 'Street Fighter 6', 'StarCraft II',
              'Mobile Legends', 'Teamfight Tactics', 'EA Sports FC', 'Clash Royale', 'Hearthstone'])
           [1 + (n - 1) % 20],
       (ARRAY['English', 'Hindi', 'Tamil', 'Bengali', 'Spanish', 'French', 'Korean', 'Japanese'])
           [1 + (n - 1) / 20 % 8],
       (ARRAY['Replay analysis', 'Decision making', 'Team communication'])[1 + n % 3],
       'Synthetic profile for ' || tag || '. Bring a recent replay for review, drills and a practice plan.',
       'Load test finalist ' || n, 'Synthetic evidence ' || n,
       CASE WHEN n % 7 = 0 THEN 0 ELSE 300 + n % 19 * 100 END,
       CASE WHEN n % 11 = 0 AND n % 7 <> 0 THEN 0 ELSE 700 + n % 23 * 150 END,
       ARRAY(SELECT (stamp / 86400 + d) * 86400 + (16 + n % 15) * 1800
             FROM generate_series(1, 4 + n % 9) AS d ORDER BY d),
       'approved', stamp - (n - 1) / 5 * 3600
FROM load_users WHERE n <= 1500;

-- The directory lists offers, not profiles. Give every coach two, VALORANT for every 20th.
INSERT INTO offers (id, seller, kind, title, game, format, units, price, focus, valid_days, updated)
SELECT md5('load_offer_' || c.n || '_' || k)::uuid::text, c.id,
       CASE k WHEN 0 THEN 'session' ELSE 'weekly_plan' END, 'Load offer ' || c.n || ' ' || k,
       CASE (c.n - 1) % 20 WHEN 0 THEN 'valorant' ELSE g.slugs[1 + c.n % cardinality(g.slugs)] END,
       CASE k WHEN 0 THEN 'solo' ELSE 'team' END, 1 + k * 3, 300 + c.n % 19 * 100 + k * 500,
       ARRAY['aim'], 30, c.stamp
FROM load_users c CROSS JOIN generate_series(0, 1) AS k
CROSS JOIN (SELECT array_agg(slug ORDER BY slug) AS slugs FROM games WHERE active) g
WHERE c.n <= 1500;

-- Each pair appears once. Declined requests release both participants.
INSERT INTO coach_requests (id, coach_id, player_id, slot, kind, price, status, created)
SELECT md5('load_request_' || c.n)::uuid::text, c.id, u.id, p.slots[1],
       CASE WHEN p.solo = 0 THEN 'team' ELSE 'solo' END,
       coalesce(nullif(p.solo, 0), p.team),
       (ARRAY['accepted', 'pending', 'declined', 'accepted', 'pending'])[1 + c.n / 3 % 5],
       c.stamp - c.n
FROM load_users c JOIN coach_profiles p ON p.account_id = c.id
JOIN load_users u ON u.n = c.n + 1500
WHERE c.n % 3 = 0;

INSERT INTO reserved_slots (account_id, request_id, slot)
SELECT participant, r.id, r.slot
FROM coach_requests r CROSS JOIN LATERAL unnest(ARRAY[r.coach_id, r.player_id]) AS participant
WHERE r.status IN ('pending', 'accepted');

ANALYZE account_users;
ANALYZE coach_profiles;
ANALYZE offers;
ANALYZE coach_requests;
ANALYZE reserved_slots;
COMMIT;
