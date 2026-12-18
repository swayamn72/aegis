CREATE TABLE reports (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reporter TEXT NOT NULL REFERENCES account_users(id),
    target TEXT NOT NULL REFERENCES account_users(id),
    request_id TEXT REFERENCES coach_requests(id),
    reason TEXT NOT NULL CHECK (reason IN ('harassment', 'scam_or_payment', 'inappropriate', 'no_show', 'other')),
    note TEXT CHECK (char_length(note) <= 500),
    created BIGINT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    CHECK (reporter <> target)
);
-- Profile reports have no request and must also deduplicate.
CREATE UNIQUE INDEX reports_once ON reports (reporter, target, request_id) NULLS NOT DISTINCT
    WHERE status = 'open';
CREATE INDEX reports_open ON reports (created DESC, id DESC) WHERE status = 'open';

CREATE TABLE blocks (
    blocker TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    blocked TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    created BIGINT NOT NULL,
    PRIMARY KEY (blocker, blocked),
    CHECK (blocker <> blocked)
);
CREATE INDEX blocks_incoming ON blocks (blocked, blocker);
