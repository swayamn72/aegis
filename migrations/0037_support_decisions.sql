-- Link each resolution to its report, so staff reads can hide cases that involve
-- the reader. Purging a report clears the link and never waits for the audit row.
-- Table-level grants on staff_actions already cover both columns.
ALTER TABLE staff_actions
    ADD COLUMN report_id BIGINT REFERENCES reports(id) ON DELETE SET NULL,
    ADD COLUMN public_reason TEXT,
    ADD CONSTRAINT staff_actions_report_link CHECK (report_id IS NULL OR action='resolve'),
    -- The only wording an affected player can see. The private note stays in detail.
    ADD CONSTRAINT staff_actions_public_reason CHECK (public_reason IS NULL
        OR (action='pro-reject' AND public_reason IN ('proof','profile','conduct','other'))
        OR (action='reject' AND public_reason IN ('profile','conduct','other'))
        OR (action='resolve' AND public_reason IN ('booking','conduct','insufficient','other')));
CREATE INDEX staff_action_report ON staff_actions(report_id) WHERE report_id IS NOT NULL;

-- Link earlier decisions only when the audited number, outcome, time and target all
-- match and no other audit row names the report. The rest stay hidden from staff.
WITH audited AS (
    SELECT id, report, count(*) OVER (PARTITION BY report) AS entries
    FROM (SELECT id, substring(detail FROM '^Report #([1-9][0-9]{0,17}) ')::bigint AS report
          FROM staff_actions WHERE action='resolve') named
)
UPDATE staff_actions a SET report_id=r.id
    FROM audited x JOIN reports r ON r.id=x.report
    WHERE a.id=x.id AND x.entries=1
      AND a.target_id=r.target AND a.at=r.resolved_at AND r.status='resolved'
      AND r.outcome IN ('upheld','dismissed')
      AND (a.detail='Report #' || r.id || ' ' || r.outcome
        OR starts_with(a.detail,'Report #' || r.id || ' ' || r.outcome || ' · '));
