CREATE TABLE session_messages (
  seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room TEXT NOT NULL REFERENCES coach_requests(id) ON DELETE CASCADE,
  sender TEXT NOT NULL REFERENCES account_users(id),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  sent_at BIGINT NOT NULL
);
CREATE INDEX messages_latest ON session_messages(room, seq DESC);
CREATE INDEX messages_by_sender ON session_messages(sender, sent_at DESC);

CREATE TABLE verification_log (
  account_id TEXT NOT NULL REFERENCES account_users(id),
  verified BOOLEAN NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE player_devices (
  id TEXT PRIMARY KEY,
  profile JSONB,
  training JSONB,
  revision TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX devices_updated ON player_devices(updated_at);

CREATE TABLE ai_usage (
  actor TEXT PRIMARY KEY,
  day BIGINT NOT NULL,
  calls INTEGER NOT NULL,
  threads JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX usage_by_day ON ai_usage(day);
