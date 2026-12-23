# Aegis launch runbook

**Planning only. No public deployment has been made.** Rehearse privately with synthetic data first.

## Smallest useful setup

Start with one Linux VM (1–2 vCPU, 2 GB RAM), Caddy, one release binary and one PostgreSQL 18 database. Live chat tickets and notifications are process-local. Measure before adding replicas.

Monthly USD estimates only. Verify region, IPv4, tax, storage, traffic, snapshots and restore charges before ordering.

| Option | Estimate | Trade-off |
| --- | --- | --- |
| PostgreSQL on the VM | $6–15 VM + $1–5 off-site backups | Lowest cost. One failure takes out both services. Own patching, disk and recovery. |
| Managed PostgreSQL | $5–12 VM + $15–40 database + $1–5 exports | Less database maintenance. Check private networking, connection limits, point-in-time recovery, role controls and `btree_gist` support. |

## Service and TLS

- Patch the host. Restrict SSH to operators with keys. Expose only TCP 80/443 to the public. Bind PostgreSQL to loopback or a private network restricted to the service and operators. Require SCRAM. For remote connections use `sslmode=verify-full` with the provider CA and matching hostname.
- Run `aegis` under systemd as an unprivileged user with restart on failure. Set the working directory to the release containing the matching `web/`. Keep code and assets read-only. Pre-create a private writable `.aegis/` for startup. Inject secrets from a restricted service environment file outside the release. Never put them in arguments, logs, git or client builds.
- Point DNS at the VM, replace the example hostname below and persist Caddy's certificate storage. Caddy handles automatic HTTPS, HTTP redirects and WebSocket upgrades.

```caddyfile
coach.example.com {
    encode zstd gzip
    header Strict-Transport-Security "max-age=31536000"
    reverse_proxy 127.0.0.1:4173
}
```

- Set `AEGIS_TRUST_PROXY=1` behind this proxy, or every visitor shares one limit. Aegis itself limits each address (a whole IPv6 /64 counts once): `AEGIS_REQUESTS_PER_MIN` 1200 API calls, `AEGIS_WRITES_PER_MIN` 60, `AEGIS_LOGIN_PER_15_MIN` 10, `AEGIS_REGISTER_PER_HOUR` 5 and `AEGIS_GUESTS_PER_HOUR` 60 new guest profiles. Indian mobile networks put many people behind one IPv4 address, so publish an AAAA record and raise the sign-up and sign-in limits (start at 30) if real people get refused.
- The proxy itself has no rate limits. For larger attacks add a gateway or tested module with bounded per-IP and global limits on requests, concurrent sockets, upgrades and body sizes. Cover `POST /api/market` including registration and login (JSON actions share a route). Test 429s and allow legitimate training saves up to 512 KiB. Trust forwarding headers only from known proxies.
- Check the redirect, certificate chain, renewal and `wss://coach.example.com/api/live` with your hostname. Expect `Secure; HttpOnly; SameSite=Strict; Path=/api` on `aegis_session` (30 days) and `aegis_local` (365 days). Keep native bearer tokens on HTTPS only.

### Rust environment

| Variable | Launch setting |
| --- | --- |
| `DATABASE_URL` | Use the restricted app login for the service. Required for `aegis migrate` and when auto-migration is off. Only local development with auto-migration enabled can fall back to files without it. |
| `AEGIS_AUTO_MIGRATE` | Set `0` for both server and admin CLI to verify migration history read-only. Default `1` applies migrations at startup. Other values fail startup. Explicit `aegis migrate` ignores this switch. |
| `AEGIS_PORT` | Loopback only, default 4173. Match Caddy. |
| `AEGIS_GOOGLE` | Optional. `on` enables Google sign-in; see [setup](GOOGLE-SIGNIN.md). |
| `AEGIS_PUSH` | Optional. `on` enables booking and message alerts; see [setup](NOTIFICATIONS.md). |
| `AEGIS_LOCAL_HTTP` | Leave unset. `1` disables secure cookies and enables local file import. |
| `AEGIS_DB_POOL` | Start at 4 on a shared VM. Default 6, clamped to 1–32 per process. Idle 120 s, statements 5 s. Leave connections and RAM for PostgreSQL, maintenance, CLI, dumps and two concurrent password hashes. |
| `AEGIS_DB_ACQUIRE_TIMEOUT_SECS` | Pool acquisition timeout in seconds. Default 4, clamped to 1–60. |
| `ANTHROPIC_API_KEY` | Leave unset. Require consent, provider review and an approved spend limit before enabling hosted replies. |
| `AEGIS_CLAUDE_MODEL` | Optional override, default `claude-haiku-5-5`. |
| `AEGIS_DAILY_CALLS` | Set 0 while disabled. Default 100 attempts per UTC day across users, including failures. |

`AEGIS_API_URL` is a mobile build setting only.

## Roles and releases

Keep DDL and owner credentials in the release job. Use the same freshly built binary for migration, service and operator commands. It embeds the migrations and their SQLx checksums.

1. Use a fresh dedicated database and unused role names. With psql 15+ as cluster admin run `psql -X -f scripts/db-roles.sql` against that database. Supply the nonempty `app_password` psql variable privately or inject `AEGIS_APP_PASSWORD` only for bootstrap. Prefer a precomputed SCRAM verifier. Prevent statement logging of secrets. The script restricts PUBLIC access and installs `btree_gist` once as database owner/superuser.
2. Grant `aegis_owner` to a separate trusted release login and `aegis_operator` to the CLI login. Give each login CONNECT to this database. Never grant either role to `aegis_app`. Restrict access to other databases via host authentication rules.
3. For each release, back up first. In the release job only, supply the release login via `DATABASE_URL` with `options=-crole%3Daegis_owner`. Confirm `current_user` is `aegis_owner` and `current_schema()` is `public` on an equivalent connection. Run `aegis migrate` and stop the release on failure.
4. Run `psql -X -v grants_only=on -f scripts/db-roles.sql` as admin or release login. The script omits migration metadata. As `aegis_owner`, also run `GRANT SELECT (version, success, checksum) ON public._sqlx_migrations TO aegis_app, aegis_operator, aegis_retention;` after migration and after restores. Review grants and explicitly revoke obsolete rights on each schema change.
5. Set `AEGIS_AUTO_MIGRATE=0` for both runtime logins. Start `aegis` as `aegis_app`. Run `aegis pending` and other admin commands using the CLI login with `options=-crole%3Daegis_operator`. Both paths refuse missing, unreadable, failed or mismatched migration history. Check the release, grants and migration job before retrying.
6. On staging test refusal against an older schema, then prove both logins work after migration. Exercise registration through accepted chat, profile/training writes, collision rejection and CLI decisions. Confirm neither role can create tables (including temporary ones), modify migration history or assume the owner role. Confirm ordinary sessions cannot change badges or write the verification log, and the app cannot add staff or edit audit rows. Test moderation through both the CLI and the web app.

After 0016 and the grants pass, use the operator login to run `aegis staff-add TAG`, check `aegis staff` and revoke with `aegis staff-remove TAG`. Confirm the tag with the owner first. For more than 100 entries, use `aegis staff LAST_TAG` to continue. Members open Staff from the browser profile menu. Audit rows retain names and notes for two years, including after account closure.

Web staff must give a reason for every account, listing, Pro or report decision. The note is visible in staff history. Keep private proof and personal details out of it. A different staff member must decide a reviewer’s own status and any report they filed or received. If nobody independent is available, leave the decision pending. The separate operator CLI records the actor as `cli` and has no signed-in reviewer identity. Use the web workflow for individually attributed reviews. Check both paths on a disposable database with [staff](../tests/staff.mjs) and [staff-conflicts](../tests/staff-conflicts.mjs).

## Backup and recovery

Use PowerShell 7 (`pwsh`) and matching PostgreSQL client tools. Use private `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE` and a mode 0600 `PGPASSFILE` per job. For remote jobs set `PGSSLMODE=verify-full` and `PGSSLROOTCERT`. Use one host per job. Use simple lowercase database names. Keep roles, grants, service configuration and recovery keys separately secured. A database dump omits cluster roles and local files.

- Nightly at 02:00 UTC run a systemd timer with umask 0077, a dedicated directory per cluster and a read-only backup login with CONNECT, schema USAGE and SELECT on all application tables, migration metadata and sequences. Include new objects on release. Keep seven successful local dumps. Copy each completed dump encrypted to independent storage with a 30-day expiry. Alert on any failed step. Target at most 24 hours of loss. Use WAL archiving or managed point-in-time recovery if that is too much.

```sh
pwsh -NoProfile -File scripts/backup-db.ps1 -Directory /var/backups/aegis -Keep 7
```

- Before launch, monthly and after schema changes, retrieve and decrypt a trusted off-site copy on an isolated cluster. Provide `btree_gist` files, the NOLOGIN `aegis_owner` role and a restore login with CREATEDB, access to `postgres` and permission to assume that role. Switch the job's PG settings to the drill host. Use a fresh target each time.

```sh
pwsh -NoProfile -File scripts/restore-db.ps1 -Archive /private/drill.dump -NewDatabase aegis_drill_01
```

- Check exit status. Creation must fail on a repeated name. A failed restore may leave a new database for inspection. The script restores in one transaction as owner, skips original ACLs and checks migrations 1–3, the extension and sample reads.
- Restrict PUBLIC database and schema access again. Restore login roles, CONNECT, schema USAGE and the grants-only pass before application tests. Compare counts and recent records, test booking exclusion and chat access, record recovery time and securely remove the drill copy.
- For recovery, stop writes before reconciling missing changes. Invalidate restored sessions and replay deletions. Test privately, then switch service configuration under operator control. Keep the previous database isolated for rollback.

### Daily purge

After migration 0008 and the grants pass, run `aegis purge --dry-run` as a dedicated cron login granted `aegis_retention` (connect with `options=-crole%3Daegis_retention`) and `AEGIS_AUTO_MIGRATE=0`. Grant that role `SELECT (version, success, checksum)` on `_sqlx_migrations` alongside the other roles. It can delete expired rows but cannot read chat text or evidence, approve listings or change badges. Staff CLI logins keep `aegis_operator`, which cannot delete chat, accounts or reports. `scripts/drill-roles.ps1` checks both boundaries. Check the JSON counts against a staging fixture, run `aegis purge`, then repeat the preview. Expect zero on an idle fixture. The preview counts eligible rows, including placeholders freed by this run. Live counts can differ as writes continue or locks are skipped.

Use a restricted operator crontab on a UTC host. Keep the CLI login in a private shell environment file and the lock in an operator-owned directory. Run daily at 03:20 UTC and monitor exit status. The operator has direct DELETE privileges on the affected tables. Keep this login separate from the service and keep owner credentials out of cron.

```cron
20 3 * * * set -a && . /etc/aegis/retention.env && AEGIS_AUTO_MIGRATE=0 AEGIS_DB_POOL=1 flock -n /var/lib/aegis/purge.lock /opt/aegis/aegis purge >/dev/null
```

Each DELETE covers at most 1,000 rows. Request batches lock up to 500 parents and drain messages and reservations separately. Committed batches survive interruption. Investigate any error and rerun. Locked rows can wait for the next run.

## Privacy and retention

Signed-in users can download marketplace JSON under Account. The export includes account details, their own application and evidence, requests in both roles, messages they sent, reports they filed, outgoing blocks and account AI counters. It excludes authentication secrets, other people's private data and device records. The browser follows `export` pages of up to 128 rows per collection using `next` as `after`. Concurrent changes can appear between pages. Resume a rate-limited download in the same panel. Large exports use numbered JSON files of roughly 16 MiB each. Downloads stay with the user.

Account deletion requires the current password. The UI also asks users to type DELETE. Closure changes below happen in one transaction. [Daily `aegis purge`](#daily-purge) enforces the database retention periods below. Publish the policy, restrict operator access, document exceptions and test cleanup before launch.

| Stored data | Access and proposed deletion |
| --- | --- |
| Accounts (`account_users`, `deleted_usernames`) | Delete the original row, password and badge at closure. Shared history and reports use a fresh ID labelled “Deleted account” without login details or creation date. Purge placeholders only after all references disappear. A separate SHA-256 digest of the lowercase tag prevents reuse for 90 days. Treat it as sensitive. Purge expired holds daily. Each closure also sweeps up to 32 expired holds. Expired holds allow registration even before cleanup. |
| Sessions and login failures | Revoke every session and clear the username counter at closure. Otherwise token hashes expire after 30 days or are removed on logout. Purge expired sessions and unlocked login counters idle for more than 15 minutes. |
| Email sign-in (`account_emails`) | Store a lookup digest of the lowercase address for password accounts that provided one. Treat this digest as sensitive. Account closure removes it immediately. Email ownership is unverified. Only recovery codes can reset passwords. Google linking is separate. |
| Player profile (`player_profiles`, 0030) | Optional private mascot, games and self-reported ranks. The owner can edit and export them. Saving leaves recruitment cards and posts unchanged. Account closure removes the profile immediately. |
| Recovery and phones (0014) | Show eight single-use codes once at sign-up or replacement. No email recovery. Export only the remaining count and issue time. Password resets clear all sessions and refresh tokens. Native refresh tokens rotate, expire after 60 days idle or 180 days total and revoke the device on replay. Purge digests 30 days after expiry or revocation. Closure deletes both sets immediately. |
| Listings (`coach_profiles`) | Approved directory fields public, evidence private to applicant and review staff. Closure removes the application, evidence and all offered times. Purge rejected applications after 30 days. There is no withdrawn status. The UI tries to clear the current device's coach draft. Other local copies can remain. |
| Requests and reservations | At closure cancel all pending and future accepted requests and release both holds. Keep participant history with a replacement name. Release declined holds immediately. Purge requests and remaining holds 90 days after slot start. An open report preserves both. A review or a retained resolved report keeps only the request row. |
| Messages (`session_messages`) | Participants can read the last 100 messages. At closure replace the sender name with “Deleted account” and their text with “[Message removed]”. The other participant retains their own text and read-only access, including cancelled sessions. Purge 90 days after slot start unless an open report links to the request. Live tickets expire after 30 seconds. |
| Reviews (`reviews`, `player_reviews`) | Both sides have 14 days after completion or a legacy session’s end. Reviews stay private to the author until both submit or time runs out. Reads and daily purge reveal due reviews. Only coach reviews are public. Sellers see the player’s average and count. Keep reviewed orders. Export written and revealed received reviews. Closure removes the closing coach’s listing and its reviews. Other ratings stay under anonymous IDs with comments cleared. |
| Reports and blocks | Remove incoming and outgoing blocks at closure. Retain report reason, status, time, request link and pseudonymous participant references for review. Order problems are accepted until three days after the order ends. The other participant sees the reason and note and may respond once. Export includes responses. Clear notes when either party closes and responses when the responder closes. Purge 90 days after resolution, or 180 days for all upheld no-shows, including those excluded from public counts. Keep open reports and set a review deadline before launch. |
| Device data (`player_devices`) | First sign-in links the browser’s profile, training, homework and companion history to the account and keeps a guest snapshot. Account deletion detaches the linked record. Purge after 365 days without writes or on verified reset. Native Preferences stay on device. |
| Verification log | Operator-only badge changes and timestamps. Unlink the account at closure. Purge events older than 12 calendar months in UTC. |
| Alert devices and queue | Remove at closure, sign-out or when the push service reports the app gone. [Notifications](NOTIFICATIONS.md) lists the purge periods. |
| AI usage | Remove account and thread counters at closure. Purge stored day numbers more than 7 days behind the current UTC day, including the global row only when stale. Review provider retention of opted-in messages and context separately. |

After [migration 0036](../migrations/0036_independent_no_shows.sql), repeat the grants pass in [db-roles.sql](../scripts/db-roles.sql) before traffic. The application needs update access to `reports.independently_reviewed` for web resolutions. The migration recognizes prior decisions with matching report, outcome, timestamp, target and an identified staff reviewer outside the booking. Decisions without that evidence stay out of the public count.

The directory and seller profile count each booking once if its buyer reported the seller for a no-show and an independent web reviewer upheld it within the last 180 days. Both order problems and booking chat reports qualify. Independent reviewers can see retained reports. CLI `resolve ID [upheld|dismissed]` defaults to dismissed. Its decisions lack an individual reviewer and do not add public no-shows. For a report on a paid booking, set `AEGIS_PAYMENTS` to that payment's environment for the command, or it is refused. Check `review_orders` in the purge preview and run `reliability`, `reliability-ui`, `trust` and `purge` on disposable databases.

[Migration 0037](../migrations/0037_support_decisions.sql) links resolutions to retained reports and records an optional shared reason code. Existing table grants cover both columns. Older cases need one unambiguous audit match on number, target, outcome and timestamp. Unlinked resolutions stay out of staff views and player history. Report purge clears the link while the private audit record follows its own two-year limit. A Pro rejection on a published profile does not start the rejected-profile purge clock. Run `support-privacy`, `support-decisions`, `support-ui`, `staff-conflicts` and `staff-ui` on fresh disposable databases.

[Migration 0038](../migrations/0038_teammate_preferences.sql) adds three optional teammate preferences. After migrating as owner, rerun the grants pass above before traffic. The application needs column updates on `player_cards.preferred_role`, `play_language` and `server_region`. Existing cards start with all three unset. Keep older binaries off this schema. Test `match-scoring`, `find-teammates`, `teammates` and `market` on fresh disposable databases. The shared Terms and Privacy version for new registrations is 2026-12-23. Existing acceptance records remain unchanged.

Migration 0008 timestamps new rejections and resolutions. For earlier decisions without timestamps the purge uses the application update time and report creation time. Review those counts before the first run.

Clearing a browser cookie leaves server data behind. Track deletions through backup expiry and reapply them before restoring service. Keep payment data and identity documents out of chat.

Migration 0007 restricts the owner-run `close_market_account` function to the owner and app role. After a restore without privileges, reapply the final `REVOKE` and grant block from 0007 as `aegis_owner` before opening access. Test that the app can export and delete through the API and cannot directly rewrite chat history.

After a restore invalidate refresh tokens too and reapply the 0014 grants. Keep authentication payloads out of logs. Test phone restart and remote sign-out. Only the refresh token persists in sandboxed Capacitor Preferences. Review moving it to Keychain or Keystore before launch.

### Age

Marketplace accounts are for adults aged 18 and over. The server checks the birth date at sign-up or on the next visit for existing accounts. It stores only the confirmation time (`account_users.adult_confirmed_at`, Unix seconds) and discards the birth date. Have a lawyer review the age check and privacy notice before public launch.

## Appeals and individual content review

Before invitations, confirm the [Grievance Officer contact](../web/grievance.html), name a second reviewer, agree on restricted storage and retention for correspondence, and rehearse a handoff. This is a manual process. No email is sent by the Account panel.

1. Acknowledge complaints and appeals within 24 hours and aim to resolve them within 15 days. Triage urgent content immediately using the deadlines on the grievance page. Record intake time, reference if known, scope, reviewer and next update. Keep passwords, recovery codes, proof and third-party details out of correspondence.
2. Verify the requester’s connection to the case before discussing it. A reference alone proves nothing. Match the number in Account → Help & policies → Decisions and appeals to the **Reference** in Staff → Log or account history. The report number is separate. For missing references use the player’s own tag, approximate date and type of decision. Review a disputed public count against eligible bookings without confirming any private complaint.
3. The officer coordinates a reviewer who is neither a party nor the original decision maker. Transfer any conflict immediately. If no independent person is available, escalate to the owner to arrange one, record the delay and update the requester. Never use the operator CLI to bypass recusal. Keep explanations in the shared reason selector. Private notes should record only the facts needed for review.
4. For a specific post, listing, review or message, identify the item by link or ID, surface and time. Review only the reported material and relevant policy. The free-beta queue provides report text, any booking problem reply and limited order details. It does not open either chat. Do not request full conversations. Record the finding and narrowest appropriate remedy. Use an authorized listing action where applicable. For an individual item without a removal control, escalate promptly for an authorized, audited intervention and verify the result. Do not promise removal before checking it.
5. Record the independent finding, action and time. Use existing controls for a permitted restoration or fresh Pro review. Closed reports have no reopen or reversal control. Escalate any necessary correction to the owner, keep the original audit record and verify any effect on public counts. Reply by email with the disposition, safe reason, remaining steps and further grievance route. Do not include staff notes, proof or the other party’s identity.

The bank-dispute flow is separate and disabled in free beta. In paid mode staff can read report notes in Payments and open the last 100 booking messages for an active dispute with an audit entry. Review conflict handling across that flow and its audit records before enabling paid use.

## Monitoring and go/no-go

Cap journal and database logs by size and time (start at 100 MB each, 7 days). Leave access logging off unless redacted. Exclude credentials, cookies, headers, request bodies, SQL parameters, chat, proof and CLI output. Check HTTPS and a database-backed browse request externally. Alert on downtime, 5xx spikes, repeated 429s, certificate expiry within 14 days, pool timeouts, disk above 80%, memory pressure or off-site backup age over 26 hours. Track p95 latency, connections, slow queries and growth.

- [ ] Verify DNS, firewall, TLS renewal, cookies, WebSockets and gateway limits.
- [ ] Test migration and read-only startup checks with least-privilege roles. Examine query plans and load on representative data.
- [ ] Prove off-site recovery, refusal of existing targets, retention cleanup and rollback. Assign an alert responder.
- [ ] Approve privacy, recovery, reporting, blocking, moderation and evidence review procedures. Complete two-browser and authorized device checks from HANDOFF.md. Keep paid calls and billing off.

### Offers (0015)

Coaching goes live on publication. Use `reject TAG` to hide a seller and `approve TAG` to restore them. Inspect private pro proof with `pending`, then use `pro-approve TAG` or `pro-reject TAG`. Verification stays separate. No payments are collected. Check fee snapshots, legacy game mappings and the expiry and offers counts in the purge preview. Purge removes unreferenced inactive offers after 30 days. Order history ages from completion, expiry, slot or creation in that order. Recording links and feedback are private to participants and cleared on closure.
