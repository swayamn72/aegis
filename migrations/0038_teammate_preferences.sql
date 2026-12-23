-- Optional matching preferences. NULL means no selection, including pre-0038 cards.
ALTER TABLE player_cards
    ADD COLUMN preferred_role TEXT CHECK (preferred_role IN ('entry','support','flex','shotcaller')),
    ADD COLUMN play_language TEXT CHECK (char_length(play_language) BETWEEN 1 AND 40),
    ADD COLUMN server_region TEXT CHECK (char_length(server_region) BETWEEN 1 AND 40);
