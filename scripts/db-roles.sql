-- psql 15+, dedicated database only. See docs/LAUNCH.md for the two passes.
-- Bootstrap once as database admin. Run migrations as aegis_owner between passes.
\set ON_ERROR_STOP on
\set ECHO none
\set VERBOSITY terse
\if :{?grants_only}
\else
  \set grants_only off
\endif

BEGIN;
\if :grants_only
  SET LOCAL ROLE aegis_owner;
  SET LOCAL search_path = public;

  -- Registration cannot set verified. Only the operator can change it.
  GRANT SELECT (id, username, username_key, password_hash, verified, created_at, adult_confirmed_at,
                terms_version, terms_accepted_at),
        INSERT (id, username, username_key, password_hash, created_at, adult_confirmed_at,
                terms_version, terms_accepted_at),
        UPDATE (adult_confirmed_at)
    ON account_users TO aegis_app;
  GRANT SELECT, INSERT, DELETE ON account_sessions TO aegis_app;
  GRANT SELECT, INSERT, UPDATE (failures, locked_until, updated_at), DELETE
    ON account_login_failures TO aegis_app;

  -- Reapplication sets status back to pending. Grants cannot constrain its value.
  GRANT SELECT, INSERT, UPDATE (username, game, language, specialty, bio, achievement,
        evidence, solo, team, slots, status, updated, review_count, rating_sum) ON coach_profiles TO aegis_app;
  GRANT SELECT (id, coach_id, player_id, slot, kind, price, status, created), INSERT, UPDATE (status)
    ON coach_requests TO aegis_app;
  GRANT SELECT (account_id, request_id, during), INSERT (account_id, request_id, slot), DELETE
    ON reserved_slots TO aegis_app;
  GRANT SELECT, INSERT (room, sender, body, sent_at) ON session_messages TO aegis_app;
  GRANT USAGE ON SEQUENCE session_messages_seq_seq TO aegis_app;

  GRANT SELECT (id, profile, training, revision), INSERT (id, profile),
        UPDATE (profile, training, revision, updated_at) ON player_devices TO aegis_app;
  GRANT SELECT, INSERT, UPDATE (day, calls, threads) ON ai_usage TO aegis_app;

  -- 0005-0007. Account closure runs as the owner through one locked function.
  GRANT SELECT, INSERT (reporter, target, request_id, reason, note, created) ON reports TO aegis_app;
  GRANT SELECT, INSERT, DELETE ON blocks TO aegis_app;
  GRANT SELECT, INSERT ON reviews TO aegis_app;
  GRANT SELECT ON deleted_usernames TO aegis_app;
  GRANT EXECUTE ON FUNCTION close_market_account(TEXT, BYTEA, TEXT) TO aegis_app;
  -- 0009. Instances claim ticket nonces and sweep expired ones.
  GRANT SELECT (expires), INSERT, DELETE ON live_tickets TO aegis_app;
  -- 0011. Teammate matching. The write-limit trigger runs as the caller.
  GRANT SELECT ON games TO aegis_app;
  GRANT SELECT, INSERT, UPDATE (game, role, rank_band, times, vibe, voice, mascot, visible, updated)
    ON player_cards TO aegis_app;
  GRANT SELECT, INSERT, UPDATE (status, decided) ON team_invites TO aegis_app;
  GRANT SELECT, INSERT (invite, sender, body, sent_at) ON team_messages TO aegis_app;
  GRANT USAGE ON SEQUENCE team_messages_seq_seq TO aegis_app;
  -- 0014. Recovery codes, phone refresh tokens and password reset.
  GRANT UPDATE (password_hash) ON account_users TO aegis_app;
  GRANT SELECT, INSERT, UPDATE (used_at), DELETE ON account_recovery_codes TO aegis_app;
  GRANT SELECT, INSERT, UPDATE (revoked), DELETE ON account_refresh_tokens TO aegis_app;
  -- 0015. Seller offers, pro applications and multi-unit orders.
  GRANT SELECT,
    INSERT (id, seller, kind, title, game, format, units, price, focus, description, valid_days, turnaround_days, active, updated),
    UPDATE (kind, title, game, format, units, price, focus, description, valid_days, turnaround_days, active, deleted, revision, updated)
    ON offers TO aegis_app;
  GRANT UPDATE (proof) ON coach_profiles TO aegis_app;
  GRANT SELECT, UPDATE (slot, expires, units_done, proposal, proposed_by_seller, player_done, seller_done,
    recording, due, feedback, completed_at, revision, deliveries) ON coach_requests TO aegis_app;
  GRANT SELECT (slot) ON reserved_slots TO aegis_app;
  -- 0016. Staff page. Every staff statement also checks the staff table in SQL.
  GRANT SELECT ON staff TO aegis_app;
  GRANT SELECT, INSERT ON staff_actions TO aegis_app;
  GRANT SELECT (suspended_at, suspended_reason), UPDATE (verified, suspended_at, suspended_reason)
    ON account_users TO aegis_app;
  GRANT UPDATE (pro_status) ON coach_profiles TO aegis_app;
  GRANT UPDATE (status) ON reports TO aegis_app;
  GRANT INSERT (account_id, verified) ON verification_log TO aegis_app;
  GRANT SELECT (fingerprint, expires) ON suspended_refresh TO aegis_app;
  -- 0017. Two-way blind reviews, booking problem reports and reliability.
  GRANT SELECT (player_review_count, player_rating_sum, archived_units),
    UPDATE (player_review_count, player_rating_sum) ON account_users TO aegis_app;
  GRANT UPDATE (units_completed) ON coach_profiles TO aegis_app;
  GRANT UPDATE (review_pending) ON coach_requests TO aegis_app;
  GRANT SELECT, INSERT ON player_reviews TO aegis_app;
  GRANT UPDATE (revealed_at) ON reviews, player_reviews TO aegis_app;
  GRANT INSERT (problem), UPDATE (response, responded_at, outcome) ON reports TO aegis_app;
  -- 0019. Payments ledger: the app reads its own rows for export; writes come in later rounds.
  GRANT SELECT (id, request_id, player, coach, title, total, price, player_fee, seller_fee,
    coach_share, aegis_fee, gst_in_fee, refunded, status, created, updated) ON payments TO aegis_app;
  GRANT SELECT (id, payment_id, amount, reason, status, created, updated) ON refunds TO aegis_app;
  -- 0020. Checkout, held transfers, staff-assisted payouts and receipts.
  GRANT SELECT, INSERT (account_id, provider, kyc, updated, checkout_env),
    UPDATE (provider_account, kyc, updated) ON payout_accounts TO aegis_app;
  GRANT SELECT, INSERT (id, player, coach, title, game, slot, units_total, provider, provider_order,
    mode, total, price, player_fee, seller_fee, coach_share, aegis_fee, gst_in_fee, status, created,
    updated, checkout_env, offer_id, offer_revision, destination, capture_minutes, checkout_terms, invoice_issuer),
    UPDATE (request_id, provider_payment, status, updated, authorised_at, retry_at, slot_lost,
    capture_review) ON payments TO aegis_app;
  GRANT SELECT (id, status, release_after), INSERT (payment_id, coach, amount, status, release_after,
    created, updated), UPDATE (provider_transfer, status, updated) ON transfers TO aegis_app;
  GRANT INSERT, SELECT (provider, event_id) ON payment_events TO aegis_app;
  GRANT SELECT (payment_id, number) ON fee_invoices TO aegis_app;
  GRANT EXECUTE ON FUNCTION issue_fee_invoice(TEXT, BIGINT) TO aegis_app;
  -- 0021. Approve-first requests, capacity limits, waitlists and notices.
  GRANT UPDATE (booking_mode, max_per_day, max_per_week, max_active_orders) ON coach_profiles TO aegis_app;
  GRANT UPDATE (capacity_loss) ON payments TO aegis_app;
  GRANT SELECT, INSERT (coach, player, joined, expires), DELETE ON waitlist TO aegis_app;
  GRANT SELECT, UPDATE (seen) ON notices TO aegis_app;
  -- 0022. Refunds, payout release, strikes, refund review and disputes.
  GRANT UPDATE (settle_at, lease_until, reversing, failures, failed_step, needs_recovery, reverse_due,
    decision, report_decision, closure) ON payments TO aegis_app;
  GRANT SELECT (payment_id, amount, reversed, provider_transfer), UPDATE (reversed) ON transfers TO aegis_app;
  GRANT SELECT (provider_refund, denied, cancel_player),
    INSERT (payment_id, amount, reverse_amount, reason, status, cancel_player, created, updated),
    UPDATE (status, provider_refund, updated, created_by, denied) ON refunds TO aegis_app;
  GRANT SELECT, INSERT (payment_id, provider_dispute, amount, reason, status, respond_by, created, updated),
    UPDATE (status, respond_by, updated) ON disputes TO aegis_app;
  GRANT INSERT (coach, request_id, reason, created) ON coach_strikes TO aegis_app;
  GRANT SELECT ON coach_review TO aegis_app;
  GRANT UPDATE (refund_choice) ON reports TO aegis_app;
  -- 0023. Coach earnings, receipts, reconciliation and the monthly export.
  GRANT SELECT (coach, checkout_env, created, updated) ON transfers TO aegis_app;
  GRANT SELECT (issued, fee, gst) ON fee_invoices TO aegis_app;
  GRANT SELECT ON earnings_totals, money_events TO aegis_app;
  GRANT SELECT ON payment_export TO aegis_app, aegis_operator;
  GRANT SELECT, INSERT (env, day, status, checked_at, counts, scheduled, attempt),
    UPDATE (status, checked_at, counts, scheduled, attempt) ON recon_runs TO aegis_app;
  GRANT SELECT, INSERT ON recon_items TO aegis_app;
  -- 0024. Google sign-in: only a hash of Google's account id, and short-lived attempts.
  GRANT SELECT, INSERT (account_id, sub_hash, linked_at, password_unset),
    UPDATE (password_unset), DELETE ON account_google TO aegis_app;
  GRANT SELECT, INSERT (state_hash, binding_hash, verifier, nonce, purpose, account_id, session_hash,
    native, created, expires), UPDATE (ticket_hash, sub_hash, expires), DELETE ON google_logins TO aegis_app;
  GRANT UPDATE (google_confirmed_at) ON account_sessions TO aegis_app;
  -- 0025. Alerts. Triggers queue them; the app reads, schedules reminders, sends and clears.
  GRANT SELECT, INSERT (account_id, platform, token, p256dh, auth, session_hash, family, created, updated),
    UPDATE (account_id, platform, p256dh, auth, session_hash, family, updated), DELETE ON push_devices TO aegis_app;
  GRANT SELECT, INSERT (account_id, kind, ref, slot, created, due),
    UPDATE (slot, created, due, pending, attempts, sent_at), DELETE ON push_queue TO aegis_app;
  -- 0029. Email sign-in names, digests only. Rows are set at sign-up and leave with the account.
  GRANT SELECT, INSERT ON account_emails TO aegis_app;
  -- 0030. Private marketplace preferences. Rows leave only with the account.
  GRANT SELECT, INSERT, UPDATE (mascot, games) ON player_profiles TO aegis_app;
  -- 0040. Public profile photos.
  GRANT SELECT, INSERT, UPDATE (id, image, created), DELETE ON account_photos TO aegis_app;
  -- 0036. Only signed-in staff decisions mark a no-show as independently reviewed.
  GRANT UPDATE (independently_reviewed) ON reports TO aegis_app;
  -- 0012. Profiles, recruitment posts and chat read markers.
  GRANT UPDATE (achievements, links) ON player_cards TO aegis_app;
  -- 0038. Optional matching preferences are owned by the card holder.
  GRANT UPDATE (preferred_role, play_language, server_region) ON player_cards TO aegis_app;
  GRANT SELECT, INSERT, UPDATE (expires) ON team_posts TO aegis_app;
  GRANT UPDATE (sender_read, recipient_read, last_at, last_seq) ON team_invites TO aegis_app;
  -- 0013. Training records follow the signed-in account.
  GRANT SELECT (account_id, updated_at), INSERT (account_id, training, revision, updated_at),
    UPDATE (id, account_id) ON player_devices TO aegis_app;
  GRANT SELECT, INSERT (slug, name), UPDATE (active) ON games TO aegis_operator;

  GRANT SELECT, UPDATE (status) ON coach_profiles TO aegis_operator;
  GRANT SELECT (id, username, username_key), UPDATE (verified) ON account_users TO aegis_operator;
  GRANT UPDATE (pro_status) ON coach_profiles TO aegis_operator;
  GRANT SELECT, UPDATE (status) ON reports TO aegis_operator;
  GRANT INSERT (account_id, verified) ON verification_log TO aegis_operator;
  -- 0016. Staff membership is granted only from the CLI.
  GRANT SELECT, INSERT, DELETE ON staff TO aegis_operator;
  GRANT INSERT ON staff_actions TO aegis_operator;
  GRANT SELECT (suspended_at) ON account_users TO aegis_operator;
  GRANT UPDATE (outcome) ON reports TO aegis_operator;
  -- 0039. The CLI's resolve refuses reports from another payment environment.
  -- Only the booking link and environment are readable, never people or amounts.
  GRANT SELECT (request_id, checkout_env) ON payments TO aegis_operator;

  -- Daily purge runs as aegis_retention, a cron-only role. Staff logins keep
  -- aegis_operator, which cannot delete chat, accounts or reports.
  -- FOR UPDATE needs UPDATE on one column per locked table: use inert columns.
  GRANT SELECT (id, at), UPDATE (at), DELETE ON staff_actions TO aegis_retention;
  GRANT SELECT (fingerprint, expires), UPDATE (expires), DELETE ON suspended_refresh TO aegis_retention;
  GRANT SELECT (player_review_count, player_rating_sum, archived_units),
    UPDATE (player_review_count, player_rating_sum, archived_units) ON account_users TO aegis_retention;
  GRANT SELECT (review_pending, review_deadline, units_done), UPDATE (review_pending) ON coach_requests TO aegis_retention;
  GRANT SELECT (rating, revealed_at), UPDATE (revealed_at) ON reviews TO aegis_retention;
  GRANT SELECT (request_id, seller, player, rating, revealed_at), UPDATE (revealed_at) ON player_reviews TO aegis_retention;
  GRANT SELECT, UPDATE (processed_at), DELETE ON payment_events TO aegis_retention;
  GRANT SELECT, UPDATE (expires), DELETE ON waitlist TO aegis_retention;
  GRANT SELECT (id, created), UPDATE (created), DELETE ON notices TO aegis_retention;
  GRANT SELECT (id, created), UPDATE (created), DELETE ON push_queue TO aegis_retention;
  GRANT SELECT (id, updated), UPDATE (updated), DELETE ON push_devices TO aegis_retention;
  GRANT SELECT ON unsettled_bookings TO aegis_retention;
  GRANT SELECT (id, created), UPDATE (created), DELETE ON coach_strikes TO aegis_retention;
  GRANT SELECT (id, checked_at), UPDATE (checked_at), DELETE ON recon_runs TO aegis_retention;
  GRANT SELECT (state_hash, expires), UPDATE (expires), DELETE ON google_logins TO aegis_retention;
  GRANT SELECT (review_count, rating_sum), UPDATE (review_count, rating_sum) ON coach_profiles TO aegis_retention;
  GRANT SELECT (id, username, username_key), UPDATE (created_at), DELETE ON account_users TO aegis_retention;
  GRANT SELECT (account_id, status, updated), UPDATE (updated), DELETE ON coach_profiles TO aegis_retention;
  GRANT SELECT, UPDATE (resolved_at), DELETE ON reports TO aegis_retention;
  GRANT SELECT (token_hash, account_id, expires_at), UPDATE (expires_at), DELETE
    ON account_sessions TO aegis_retention;
  GRANT SELECT (username_key, updated_at, locked_until), UPDATE (updated_at), DELETE
    ON account_login_failures TO aegis_retention;
  GRANT SELECT (name_hash, release_at), UPDATE (release_at), DELETE
    ON deleted_usernames TO aegis_retention;
  GRANT SELECT (id, slot, coach_id, player_id), UPDATE (created), DELETE
    ON coach_requests TO aegis_retention;
  GRANT SELECT (request_id, account_id), UPDATE (slot), DELETE ON reserved_slots TO aegis_retention;
  GRANT SELECT (seq, room, sender), UPDATE (sent_at), DELETE ON session_messages TO aegis_retention;
  GRANT SELECT (request_id, player, coach) ON reviews TO aegis_retention;
  GRANT SELECT (blocker, blocked) ON blocks TO aegis_retention;
  GRANT SELECT, UPDATE (changed_at), DELETE ON verification_log TO aegis_retention;
  GRANT SELECT (actor, day, account_id), UPDATE (day), DELETE ON ai_usage TO aegis_retention;
  GRANT SELECT (id, updated_at), UPDATE (updated_at), DELETE ON player_devices TO aegis_retention;
  GRANT SELECT (id, status, created, decided), UPDATE (decided), DELETE ON team_invites TO aegis_retention;
  GRANT SELECT (seq, invite, sent_at), UPDATE (sent_at), DELETE ON team_messages TO aegis_retention;
  GRANT SELECT (id, expires), UPDATE (expires), DELETE ON team_posts TO aegis_retention;
  GRANT SELECT (id, expires, revoked), UPDATE (expires), DELETE ON account_refresh_tokens TO aegis_retention;
  GRANT SELECT (id, seller, active, updated), UPDATE (updated), DELETE ON offers TO aegis_retention;
  GRANT SELECT (created, status, expires, completed_at, offer_id), UPDATE (status) ON coach_requests TO aegis_retention;
  GRANT SELECT (slot) ON reserved_slots TO aegis_retention;
\else
  -- Supply app_password privately as a psql variable or via the bootstrap environment.
  \if :{?app_password}
  \else
    \getenv app_password AEGIS_APP_PASSWORD
  \endif
  SET LOCAL password_encryption = 'scram-sha-256';
  CREATE ROLE aegis_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  CREATE ROLE aegis_operator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  CREATE ROLE aegis_retention NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  CREATE ROLE aegis_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT
    NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';
  \unset app_password

  -- Install once per database as database owner/superuser before migration 0002.
  CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
  REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;
  REVOKE ALL ON SCHEMA public FROM PUBLIC;
  ALTER SCHEMA public OWNER TO aegis_owner;
  GRANT CONNECT ON DATABASE :"DBNAME" TO aegis_owner, aegis_operator, aegis_retention, aegis_app;
  GRANT USAGE ON SCHEMA public TO aegis_operator, aegis_retention, aegis_app;
  ALTER DATABASE :"DBNAME" SET search_path = public;
\endif
COMMIT;
