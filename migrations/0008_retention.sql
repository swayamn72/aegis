-- The operator commands change only status. Start retention at the decision,
-- even if the application or report waited a long time for review.
ALTER TABLE reports ADD COLUMN resolved_at BIGINT;

CREATE FUNCTION stamp_market_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME = 'reports' THEN
        NEW.resolved_at := floor(extract(epoch FROM statement_timestamp()));
    ELSE
        NEW.updated := floor(extract(epoch FROM statement_timestamp()));
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER report_resolved BEFORE UPDATE OF status ON reports
    FOR EACH ROW WHEN (OLD.status <> NEW.status AND NEW.status = 'resolved')
    EXECUTE FUNCTION stamp_market_decision();
CREATE TRIGGER profile_rejected BEFORE UPDATE OF status ON coach_profiles
    FOR EACH ROW WHEN (OLD.status <> NEW.status AND NEW.status = 'rejected')
    EXECUTE FUNCTION stamp_market_decision();

-- Purging a rejected reapplication must not erase past ratings or cascade
-- through unbounded reviews. Coach account closure still removes them.
ALTER TABLE reviews DROP CONSTRAINT reviews_coach_fkey,
    ADD FOREIGN KEY (coach) REFERENCES account_users(id) ON DELETE CASCADE;

CREATE FUNCTION restore_listing_ratings() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    UPDATE public.coach_profiles SET review_count = totals.n, rating_sum = totals.stars
    FROM (SELECT count(*) AS n, sum(rating) AS stars FROM public.reviews
          WHERE coach = NEW.account_id) totals
    WHERE account_id = NEW.account_id AND totals.n > 0;
    RETURN NULL;
END;
$$;
CREATE TRIGGER listing_ratings AFTER INSERT ON coach_profiles
    FOR EACH ROW EXECUTE FUNCTION restore_listing_ratings();

CREATE INDEX profiles_rejected ON coach_profiles (updated) WHERE status = 'rejected';
CREATE INDEX reports_resolved ON reports ((coalesce(resolved_at, created))) WHERE status = 'resolved';
CREATE INDEX reports_by_request ON reports (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX requests_by_slot ON coach_requests (slot, id);
CREATE INDEX verification_by_time ON verification_log (changed_at);
CREATE INDEX account_placeholders ON account_users (id) WHERE username_key IS NULL;
