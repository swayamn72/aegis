-- psql -X -v ON_ERROR_STOP=1 after seed-load.sql.
BEGIN;
DO $$
BEGIN
    IF current_database() NOT LIKE 'aegis\_check\_%' THEN
        RAISE EXCEPTION 'Expected an isolated aegis_check_ database';
    END IF;
END $$;

-- PostgreSQL expands the view into each query. Match src/coaches.rs::directory_query.
SELECT floor(extract(epoch FROM now()))::bigint AS stamp
\gset
CREATE TEMP VIEW load_directory AS
SELECT p.account_id AS id, p.username AS tag, u.verified, p.game, p.language,
       p.specialty, p.bio, p.achievement, p.solo, p.team, a.slots, p.updated
FROM coach_profiles p JOIN account_users u ON u.id = p.account_id
CROSS JOIN LATERAL (
    SELECT array_agg(s ORDER BY s) AS slots FROM unnest(p.slots) AS s
    WHERE s > :stamp::bigint AND NOT EXISTS (
        SELECT 1 FROM reserved_slots r WHERE r.account_id = p.account_id
        AND r.during && int8range(s, s + 3600)
    )
) a WHERE p.status = 'approved' AND a.slots IS NOT NULL;

-- Fetch one extra row for next.
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM load_directory ORDER BY updated DESC, id DESC LIMIT 25;

EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM load_directory WHERE game = 'Valorant'
ORDER BY updated DESC, id DESC LIMIT 25;

EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM load_directory WHERE game = 'Valorant' AND language = 'English'
ORDER BY updated DESC, id DESC LIMIT 25;

-- Capture the last row of page four outside the measured plan.
SELECT updated, id FROM load_directory ORDER BY updated DESC, id DESC OFFSET 95 LIMIT 1
\gset

EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM load_directory WHERE (updated, id) < (:updated::bigint, :'id')
ORDER BY updated DESC, id DESC LIMIT 25;
ROLLBACK;
