-- Coach directory, session requests and per-person reservations.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE coach_profiles (
    account_id TEXT PRIMARY KEY REFERENCES account_users(id) ON DELETE CASCADE,
    username TEXT NOT NULL,
    game TEXT NOT NULL CHECK (char_length(game) BETWEEN 1 AND 40),
    language TEXT NOT NULL CHECK (char_length(language) BETWEEN 1 AND 40),
    specialty TEXT NOT NULL CHECK (char_length(specialty) BETWEEN 1 AND 60),
    bio TEXT NOT NULL CHECK (char_length(bio) BETWEEN 1 AND 400),
    achievement TEXT NOT NULL CHECK (char_length(achievement) BETWEEN 1 AND 160),
    evidence TEXT NOT NULL CHECK (char_length(evidence) BETWEEN 1 AND 300),
    -- 0 means the session type is not offered.
    solo BIGINT NOT NULL CHECK (solo BETWEEN 0 AND 100000),
    team BIGINT NOT NULL CHECK (team BETWEEN 0 AND 100000),
    slots BIGINT[] NOT NULL CHECK (cardinality(slots) BETWEEN 1 AND 12),
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    updated BIGINT NOT NULL,
    CHECK (solo > 0 OR team > 0)
);
CREATE INDEX coach_profiles_directory ON coach_profiles (updated DESC) WHERE status = 'approved';
CREATE INDEX coach_profiles_review ON coach_profiles (username) WHERE status = 'pending';

CREATE TABLE coach_requests (
    id TEXT PRIMARY KEY,
    coach_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    slot BIGINT NOT NULL CHECK (slot % 60 = 0),
    kind TEXT NOT NULL CHECK (kind IN ('solo', 'team')),
    price BIGINT NOT NULL CHECK (price BETWEEN 1 AND 100000),
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')),
    created BIGINT NOT NULL,
    CHECK (coach_id <> player_id)
);
CREATE INDEX coach_requests_coach ON coach_requests (coach_id, slot DESC);
CREATE INDEX coach_requests_player ON coach_requests (player_id, slot DESC);

-- One row per participant of a pending or accepted request. The exclusion
-- constraint stops any person holding two overlapping hours, whether they
-- are coaching or playing in either one.
CREATE TABLE reserved_slots (
    account_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL REFERENCES coach_requests(id) ON DELETE CASCADE,
    slot BIGINT NOT NULL,
    during INT8RANGE GENERATED ALWAYS AS (int8range(slot, slot + 3600)) STORED,
    PRIMARY KEY (request_id, account_id),
    EXCLUDE USING gist (account_id WITH =, during WITH &&)
);
