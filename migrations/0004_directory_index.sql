-- Equality filters precede the two descending seek keys.
CREATE INDEX coach_profiles_page ON coach_profiles (updated DESC, account_id DESC)
    WHERE status = 'approved';
CREATE INDEX coach_profiles_game_page ON coach_profiles (game, updated DESC, account_id DESC)
    WHERE status = 'approved';
CREATE INDEX coach_profiles_language_page ON coach_profiles (language, updated DESC, account_id DESC)
    WHERE status = 'approved';
CREATE INDEX coach_profiles_game_language_page ON coach_profiles (game, language, updated DESC, account_id DESC)
    WHERE status = 'approved';

-- The unfiltered index also covers the original updated-only ordering.
DROP INDEX IF EXISTS coach_profiles_directory;
