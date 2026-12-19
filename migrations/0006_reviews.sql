ALTER TABLE coach_profiles
    ADD COLUMN review_count BIGINT NOT NULL DEFAULT 0 CHECK (review_count >= 0),
    ADD COLUMN rating_sum BIGINT NOT NULL DEFAULT 0,
    ADD CHECK (rating_sum BETWEEN review_count AND 5 * review_count);

CREATE TABLE reviews (
    request_id TEXT PRIMARY KEY REFERENCES coach_requests(id),
    coach TEXT NOT NULL REFERENCES coach_profiles(account_id),
    player TEXT NOT NULL REFERENCES account_users(id),
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    text TEXT NOT NULL DEFAULT '' CHECK (char_length(text) <= 600),
    created BIGINT NOT NULL,
    CHECK (coach <> player)
);
CREATE INDEX reviews_latest ON reviews (coach, created DESC, request_id DESC);
