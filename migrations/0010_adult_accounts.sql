-- Keep only the UTC confirmation time in Unix seconds. Never store the birth date.
ALTER TABLE account_users ADD COLUMN adult_confirmed_at BIGINT;
