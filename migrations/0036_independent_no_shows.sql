-- Public no-show counts need a decision by an identified staff member who was
-- not part of the booking. Only a signed-in staff decision sets this. Operator
-- commands have no attributable reviewer and leave it false.
ALTER TABLE reports ADD COLUMN independently_reviewed BOOLEAN NOT NULL DEFAULT false;

-- Accept earlier decisions only with matching audit evidence. The report's
-- decision time and its audit row came from the same statement. Operator rows and
-- closed staff accounts have no staff_id, so those decisions stay uncounted.
UPDATE reports r SET independently_reviewed=true
    FROM coach_requests b
    WHERE b.id=r.request_id AND b.coach_id=r.target AND b.player_id=r.reporter
      AND r.reason='no_show' AND r.status='resolved' AND r.outcome='upheld'
      AND EXISTS (SELECT 1 FROM staff_actions a
          WHERE a.action='resolve' AND a.target_id=r.target AND a.at=r.resolved_at
            AND a.staff_id IS NOT NULL AND a.staff_id NOT IN (r.reporter,r.target)
            AND (a.detail='Report #' || r.id || ' upheld'
              OR starts_with(a.detail,'Report #' || r.id || ' upheld · ')));
