-- Used live-chat ticket nonces, shared by every instance so a ticket opens one
-- socket in total. Rows matter for 30 s only, so the table is UNLOGGED: no WAL
-- cost per connection. A crash or failover empties it, which reopens replay
-- only for tickets issued in the last 30 s.
CREATE UNLOGGED TABLE live_tickets (
    nonce UUID PRIMARY KEY,
    expires BIGINT NOT NULL
);
CREATE INDEX live_tickets_expiry ON live_tickets (expires);
