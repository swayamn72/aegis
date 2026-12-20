-- One shared training record per account. Unlinked browser records expire as before.
ALTER TABLE player_devices
  ADD COLUMN account_id TEXT UNIQUE REFERENCES account_users(id) ON DELETE SET NULL;
