ALTER TABLE team_posts
    DROP CONSTRAINT team_posts_note_check,
    ADD CONSTRAINT team_posts_note_check CHECK (char_length(note) <= 2000),
    ADD COLUMN headline TEXT NOT NULL DEFAULT '' CHECK (char_length(headline) <= 100),
    ADD COLUMN schedule TEXT NOT NULL DEFAULT '' CHECK (char_length(schedule) <= 80);
