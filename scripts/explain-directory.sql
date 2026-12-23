-- psql -X -v ON_ERROR_STOP=1 after seed-load.sql.
BEGIN;
DO $$
BEGIN
    IF current_database() NOT LIKE 'aegis\_check\_%' THEN
        RAISE EXCEPTION 'Expected an isolated aegis_check_ database';
    END IF;
END $$;

-- Match src/coaches.rs::directory_query for a signed-out visitor. Update both together.
SELECT floor(extract(epoch FROM now()))::bigint - 180 * 86400 AS since
\gset
\set card 'p.account_id AS id,p.username AS tag,u.verified,p.game,p.language,p.specialty,p.bio,p.achievement,p.pro_status=\'approved\' AS pro,o.price,o.game AS offer_game,o.units,p.review_count,p.rating_sum,p.units_completed,(SELECT count(DISTINCT n.request_id) FROM reports n JOIN coach_requests b ON b.id=n.request_id AND b.coach_id=n.target AND b.player_id=n.reporter WHERE n.target=p.account_id AND n.reason=\'no_show\' AND n.outcome=\'upheld\' AND n.independently_reviewed AND n.resolved_at>=' :since ') AS no_shows'
\set source 'FROM coach_profiles p JOIN account_users u ON u.id=p.account_id AND u.suspended_at IS NULL'
\set cheapest 'FROM offers f JOIN games g ON g.slug=f.game AND g.active WHERE f.seller=p.account_id AND f.active AND f.kind<>\'match_pack\''

-- Fetch one extra row for next.
EXPLAIN (ANALYZE, BUFFERS)
SELECT :card,p.updated :source
CROSS JOIN LATERAL (SELECT f.price,f.game,f.units :cheapest ORDER BY f.price,f.id LIMIT 1) o
WHERE p.status='approved' ORDER BY p.updated DESC,p.account_id DESC LIMIT 25;

EXPLAIN (ANALYZE, BUFFERS)
SELECT :card,p.updated :source
CROSS JOIN LATERAL (SELECT f.price,f.game,f.units :cheapest AND f.game='valorant' ORDER BY f.price,f.id LIMIT 1) o
WHERE p.status='approved' ORDER BY p.updated DESC,p.account_id DESC LIMIT 25;

EXPLAIN (ANALYZE, BUFFERS)
SELECT :card,p.updated :source
CROSS JOIN LATERAL (SELECT f.price,f.game,f.units :cheapest AND f.game='valorant' ORDER BY f.price,f.id LIMIT 1) o
WHERE p.status='approved' AND p.language='English' ORDER BY p.updated DESC,p.account_id DESC LIMIT 25;

EXPLAIN (ANALYZE, BUFFERS)
SELECT :card,-o.price AS updated :source
JOIN offers o ON o.seller=p.account_id WHERE p.status='approved' AND o.active
AND o.id=(SELECT f.id :cheapest ORDER BY f.price,f.id LIMIT 1)
ORDER BY -o.price DESC,o.seller DESC LIMIT 25;

-- Capture the last row of page four outside the measured plan.
SELECT updated,account_id AS id FROM coach_profiles WHERE status='approved'
ORDER BY updated DESC,account_id DESC OFFSET 95 LIMIT 1
\gset

EXPLAIN (ANALYZE, BUFFERS)
SELECT :card,p.updated :source
CROSS JOIN LATERAL (SELECT f.price,f.game,f.units :cheapest ORDER BY f.price,f.id LIMIT 1) o
WHERE p.status='approved' AND (p.updated,p.account_id)<(:updated::bigint,:'id')
ORDER BY p.updated DESC,p.account_id DESC LIMIT 25;
ROLLBACK;
