-- Optional marketplace preferences, visible only to their owner. Kept apart from training
-- onboarding (player_devices) and the public player_cards.
-- games is an ordered list of {slug, rank}. The app checks both against its catalog, and
-- titles are hidden rather than deleted, so a saved slug always has a games row.
-- Closing an account deletes its account_users row, and the cascade removes this one.
CREATE TABLE player_profiles (
    account_id TEXT PRIMARY KEY REFERENCES account_users(id) ON DELETE CASCADE,
    mascot TEXT NOT NULL CHECK (mascot IN ('play','yellow','orange','red')),
    games JSONB NOT NULL CHECK (jsonb_typeof(games) = 'array' AND jsonb_array_length(games) <= 10)
);
