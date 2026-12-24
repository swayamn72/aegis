-- Twelve Aegi to choose from. The app checks the name, so new ones need no migration.
ALTER TABLE player_profiles DROP CONSTRAINT player_profiles_mascot_check;
ALTER TABLE player_profiles ADD CONSTRAINT player_profiles_mascot_check CHECK (mascot ~ '^[a-z]{3,10}$');

-- One public profile photo per account. The id changes with every upload, so a photo can be
-- cached for good and an old link stops working once it is replaced or removed.
CREATE TABLE account_photos (
    account_id TEXT PRIMARY KEY REFERENCES account_users(id) ON DELETE CASCADE,
    id TEXT NOT NULL UNIQUE,
    image BYTEA NOT NULL CHECK (octet_length(image) BETWEEN 100 AND 300000),
    created BIGINT NOT NULL
);

-- Codes sent by email work once and expire. Saved recovery codes have no expiry.
ALTER TABLE account_recovery_codes ADD COLUMN expires BIGINT;

-- The first player to book a time gets it. Requests already waiting keep their old rule.
ALTER TABLE coach_profiles DROP CONSTRAINT coach_profiles_booking_mode_check;
UPDATE coach_profiles SET booking_mode='instant' WHERE booking_mode<>'instant';
ALTER TABLE coach_profiles ADD CONSTRAINT coach_profiles_booking_mode_check CHECK (booking_mode='instant');
