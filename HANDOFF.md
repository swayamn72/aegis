# Aegis engineering handoff

## Session 4 ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· 20 December 2026

- Owner picked home layout **E** in the bright Sky City + Aegi style (replaces quiet-mobile as the approved look). Home replaces the Today tab; planner stays on Home.
- **Adults only (18+)** for marketplace accounts (DPDP Act/Rules 2025: under 18 = child). Sign-up takes a date of birth; only `adult_confirmed_at` is stored. Existing accounts confirm once. Lawyer review needed before public launch.
- **Teammate matching** (migration 0011, src/teammates.rs, web/teammates.*): opt-in cards, operator-editable game list (`aegis games|game-add|game-hide|game-show`), scored matches (ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â°ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¤20, indexed), 5 invites/day, silent declines, chat after acceptance, tag reports limited to players met through matching, purge + export + closure covered. Squad tab deferred; Play with a pro still "coming soon".
- Verified: cargo/node unit tests, check-market (teammates, market, account-delete, purge, live-multi), drill-roles, market-ui, market-ui-safety, screenshots in previews/ui-flow (home-*, age-*, team-*).
- Teammates part 2 (migration 0012): profiles with up to 3 achievements and validated Instagram/YouTube/Twitch/X links, recruitment posts (team needs player / player needs team; 2 active, 14 days), tabs Players | Posts | Requests | Chats with unread markers. Training follows the signed-in account (migration 0013); account screens restyled. Booking races now return 409.
- Session 5: recovery codes + phone refresh tokens (0014); seller offers, pro approval (CLI pro-approve/pro-reject), multi-unit orders with both-side confirmation, fees 5%/15% stored per order (0015). Coaching lists without approval. Polish to do: collapsible directory filters, game display names instead of slugs, player order navigation.
- Redesign (Dec 21): charcoal design system in web/tokens.css + sprite icons; player journey (shell, onboarding, home, week, homework, Ask Aegi) and marketplace (discovery, profile, booking, booking-sent, seller tabs, chat, teammates, account) rebuilt on it. Profile menu opens marketplace via mountMarket start values account/bookings/logout. Streaks/XP proposed only (docs/PROGRESSION.md). Screens: previews/redesign/.
- Staff page (Dec 21, migration 0016): staff table granted only by CLI (aegis staff-add|staff-remove|staff), web staff page (Overview, Pro applications, Reports, Accounts, Log) via profile menu; every staff write checks staff membership in the same SQL statement and writes staff_actions in the same statement; native clients and foreign Origins refused. Account suspension deletes sessions/refresh tokens, pauses offers, cancels pending requests and hides the account everywhere. Demo data: scripts/seed-demo.ps1.
- Trust (Dec 21, migration 0017): two-way blind reviews (14-day window, revealed when both written or window closes; counters move only on reveal, exactly once), booking problem reports (no_show/late/conditions_not_met/behaviour/other, until 3 days after the order ends, one open per order, reported side can respond once), staff outcomes upheld/dismissed, public 'N sessions completed' and upheld no-shows (180 days).
- Legal (Dec 21, migration 0018): web/terms|privacy|rules|refunds|grievance.html + legal.css, linked from sign-up and the profile menu, bundled for mobile. Register requires acceptTerms:true and stores terms_version (accounts::TERMS_VERSION) and terms_accepted_at; export includes them. Contact/grievance email swayamsn123@gmail.com. Grievance officer Swayam Nakte, jurisdiction Mumbai. TODO before public launch: hosting provider name, lawyer review; bump TERMS_VERSION and re-ask existing users when terms change.
- Session 6 (Dec 21) added payments round 1 with migration 0019, fee and refund maths, ledger export, a fake provider and Razorpay signature checks. `AEGIS_PAYMENTS` defaults to `off`, `test` validates credentials and `live` is refused. Provider HTTP, checkout, payouts and UI are still to come.
- Session 7 (Dec 21) built payments round 2 in migration 0020 with instant checkout, staff-assisted payout setup, held transfers and receipts. Payments default off. Run the checkout fixture and role drill after applying the app grants, then verify the fake flow in two browsers. Live remains disabled.
- Session 8 (Dec 21) built payments round 3 in migration 0021 with coach approval, India-time limits, waitlists and notices. Apply the role grants, run booking-rules, checkout, offers, purge and the role drill, then check both booking modes in two browsers. Payments still default off.
- Session 9 (Dec 21) built payments round 4 in migration 0022 with refunds, release, strikes, disputes and the staff Payments tab. Apply the grants in docs/PAYMENTS.md, run refunds and the role drill, check participant and staff screens, and reconcile existing Route timers before sandbox testing. Live remains disabled.
- Session 10 (Dec 22) built payments round 5 in migration 0023 with earnings, receipts, reconciliation and monthly CSV. Apply the grants in docs/PAYMENTS.md, run records and the role drill, check the screens and follow docs/PAYMENTS-TESTMODE.md. Live remains disabled.
- Session 11 (Dec 22) added booking and message alerts in migration 0025 (src/push.rs, web/push.js, web/sw.js, mobile/push.js). Off by default; keys and limits are in docs/NOTIFICATIONS.md. Not yet tested on a real phone.
- Tooling note: if check-market has to start the dev cluster, the call never returns (PostgreSQL holds the output pipe), and stopping it kills PostgreSQL. Start the cluster first and separately.

## Current checkpoint ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· 19 December 2026

Onboarding was published at 2cc37c7. The follow-up checkpoint adds the Aegi companion and an integrated marketplace preview. Use git status and git log to identify the current checkout. The local companion is usable. This is a development build, with the remaining public-launch work below.

The owner moved on to the next task and chose **PostgreSQL for a public launch**, efficient on a small budget. This supersedes SQLite. Use a single Rust service, small bounded async SQLx pool, migrations, indexed reads, database-level booking collision prevention and bounded password hashing. Keep infrastructure cost low. Local development uses an isolated cluster via scripts/local-postgres.ps1. No public deployment or live billing was requested. iOS builds are manual, per owner request.

### Account and coaching scope

One account supports both buying and offering coaching. Guests may browse after onboarding. A new coach chooses Offer my skills. An existing player should be able to open Become a coach with the same account. Collect game, specialty, languages, evidence, experience, prices for solo and team and availability. Preview, submit for manual approval, then public listing. Future work includes multiple games per listing and a draft across app restarts.

Keep **Aegis Verified** separate from permission to list. Only an operator can verify or revoke a known player or coach after identity and credential checks. Never expose a self-verification field. Show the badge on appropriate player and coach surfaces. Prices shown are per one-hour session in INR. Select a real available time, reserve against both participants, let the coach accept or decline, and allow private messages only after acceptance. No card or payment data belongs in chat. No fabricated listings or reviews.

The likely future checkout is provider-backed with a quote, accepted slot, verified payment webhook, fulfillment, reporting window, dispute/refund handling, commission and payout. The example 15% was illustrative. Provider acceptance and mobile billing rules for solo, group and asynchronous services still need validation. A proposed coach workspace includes Today, Calendar, Players and Earnings. These are roadmap items.

### Files and integration contracts

- src/accounts.rs and migrations/0001_accounts.sql implement password hashing, login, expiry and logout. src/coaches.rs and 0002_coaches.sql implement the application, directory, request and decision logic. PostgreSQL needs btree_gist for the exclusion constraint. 0003_sessions.sql adds messages, operator verification log and device data tables.
- src/market.rs handles POST /api/market with a JSON action and top-level fields. Actions are register, login, logout, me, browse, apply, mine, request, respond, ticket, messages and post. Web uses HttpOnly session cookies. The native API uses a bearer token over HTTPS. CLI-only operations are pending, approve TAG, reject TAG, verify TAG and unverify TAG. Run from the source root with DATABASE_URL pointing to the intended environment. No public admin route.
- src/live.rs handles /api/live. Request a one-use ticket for the accepted session, send the token in the first WebSocket frame, then use ready and refresh to fetch authorized messages. Last 100 are displayed. Refresh signals fan out across instances through PostgreSQL LISTEN/NOTIFY. Tickets are single-use across instances: each redeemed nonce is claimed in the UNLOGGED live_tickets table (migration 0009) and expired rows are swept every 60 s. A database crash empties that table, which only reopens replay for tickets from the last 30 s.
- web/coaches.js exports mountDirectory. web/coach-tools.js exports mountApplication and mountRequests. web/session-chat.js exports mountSessionChat and returns a cleanup function. web/market.js lazy-loads the screens and styles when the player opens Coaches. Native marketplace access requires an HTTPS AEGIS_API_URL during sync. Test as described in README.

### Continuation checklist

1. Test complete manual registration, coaching form preview, listing review, request, accept and chat through two visible browser profiles. The automated marketplace test creates accounts, applications and requests via HTTP and checks the directory, badge and accepted chat through the browser. Expand browser coverage to form submission, decline and abuse cases.
2. Test device permissions, delivery and cancellation with an actual phone. Test authenticated native marketplace calls with an owner-authorized TLS endpoint. Native tokens currently stay in memory. Account recovery, durable secure mobile sign-in, moderation, report/block and proof review tooling need design before public launch. Do not treat local tags or homework codes as signed identities.
3. Before exposure, provision TLS and a least-privilege database role, test backups and restoration, set request and signup rate limits at the gateway, review privacy and retention, exercise real query plans and load tests with representative data. The directory currently returns at most 200 bookable listings, with client-side filters. Add server pagination before larger catalogs. The optional paid model still needs a key, a spending policy and an explicit live smoke test. Avoid paid calls unless authorized.
4. Confirm coach-first marketplace designs with the owner before expanding checkout. Do not trigger iOS CI during routine development. Keep private screenshots, credentials and application data out of git.

### Session 2 checkpoint ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· 19 December 2026 (orchestrated, Astra workers)

Work is split between Claude (orchestrator: review, real-database verification, merge, push) and Astra workers (Codex CLI, model gpt-6.3-astra, run as `codex exec -m gpt-6.3-astra -c model_reasoning_effort=high -c approval_policy=never -s workspace-write -C <worktree> - < brief.md`), each in its own git worktree at ../wt-<task> on branch astra/<task>. Workers never receive database credentials, never commit or push. Briefs live in the session scratchpad; recreate from this list if lost.

Merged and verified on main:
- tests/market-ui.mjs drives coach and player in two separate browser contexts through the real UI: form validation, preview, submit, hidden until approved, private evidence, verify/unverify, request, accept, decline, chat both ways, HTML shown as text, declined/outsider access 403, sign-out. Run with AEGIS_UI_BASE, AEGIS_UI_ADMIN (command running aegis.exe against the same disposable DB), optional AEGIS_UI_HEADED=1 AEGIS_UI_CHANNEL=chrome AEGIS_UI_SHOTS. Note: a requested time disappears from the directory; signed-out `me` returns null (guest), not 401.
- Directory keyset pagination + server filters (game, language, kind, budget), page 24/max 50, migration 0004 partial indexes, Load more UI.
- Live chat across instances: PostgreSQL LISTEN/NOTIFY fan-out (one listener connection per instance) and HMAC-signed 30 s tickets. Set the same AEGIS_TICKET_SECRET on every instance.
- In-process rate limits (src/limits.rs): register 5/h per IP, login 10/15 min per IP and username, writes 60/min, all API calls 1200/min per IP, new guest profiles 60/h; an IPv6 /64 counts as one address; 429 + Retry-After; X-Forwarded-For only with AEGIS_TRUST_PROXY=1. Counters are per instance.
- docs/LAUNCH.md runbook (Caddy TLS, single small VM, cost estimates to verify), scripts/db-roles.sql, backup-db.ps1, restore-db.ps1 (not yet exercised against a real cluster).

Verified: cargo fmt/clippy clean, 44 Rust tests, 51 JS tests, scripts/check-market.ps1 and the two-profile UI flow on disposable databases. Directory read benchmark in check-market dropped to 126 req/s p95 110 ms, measured while four worker builds were compiling; re-measure idle and with scripts/load-test.ps1 before drawing conclusions.

Wave 2, merged and verified (50 Rust, 57 JS tests, check-market, two-profile UI flow; idle directory benchmark 669 req/s p95 25.5 ms):
- Report and block (migration 0005, src/reports.rs, needs PostgreSQL 15+ for NULLS NOT DISTINCT). Actions report/block/unblock/blocks; blocks hide listings both ways, stop new requests and messages. Operator CLI: `aegis reports`, `aegis resolve ID`. UI in session chat and coach detail. Not yet covered by a real-DB browser test.
- `aegis migrate`; with AEGIS_AUTO_MIGRATE=0 the server only verifies _sqlx_migrations (versions + checksums) and refuses to start on mismatch. AEGIS_DB_POOL (default 6, 1-32), AEGIS_DB_ACQUIRE_TIMEOUT_SECS (default 4).
- Coach application drafts persist on device (web/storage.js + mobile/storage.js), approved coaches can edit times (resubmitting returns the listing to review, the UI warns).
- scripts/load-test.ps1 + seed-load.sql (~1,500 coaches) + explain-directory.sql + tests/load.mjs. Run in session 3, results below.

### Session 3 checkpoint ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· 19 December 2026

Wave 3 merged and verified on real databases:
- Reviews (migration 0006): the booking player can rate an accepted session once, from the end of its hour through day 30. Aggregates are updated in the same statement. Cards show the average, detail lists the latest ten. Not reviewable once the coach has closed their account.
- Account export and deletion (migration 0007, `export`, `delete_account`): deletion re-checks the password, then the SECURITY DEFINER `close_market_account` function revokes sessions, removes the listing, cancels pending and future accepted requests, releases holds, moves shared history to a fresh "Deleted account" row, replaces sent messages with "[Message removed]", keeps a closing player's ratings without the comment, drops a closing coach's reviews with the listing and holds the tag for 90 days. Export includes reviews written.
- tests/market-ui-safety.mjs (drafts, report/resolve, block/unblock, signup 429) and tests/account-delete.mjs (`scripts/check-market.ps1 -Test account-delete`).
- `*.sql text eol=lf` in .gitattributes. Windows checkouts had CRLF migrations, which changes SQLx checksums versus a Linux build.
- scripts/db-roles.sql now grants what reports, blocks, reviews and account closure need. Without that, those features fail as aegis_app.

Verified: fmt, clippy, 60 Rust and 57 JS tests, check-market, market-ui, market-ui-safety, account-delete, live-multi, purge.
- `scripts/drill-roles.ps1` (new) passed: throwaway cluster on 55490, db-roles bootstrap, server refuses an unmigrated schema, migrate as aegis_owner, grants pass, 11 privilege-boundary checks, market and account-delete flows as aegis_app with CLI as aegis_operator, backup-db.ps1, restore-db.ps1 (repeat name refused), identical counts, exclusion constraint present. Runs under Windows PowerShell 5.1.
- `check-market.ps1 -Test live-multi` passed: two instances, one DB, shared AEGIS_TICKET_SECRET, cross-instance tickets and LISTEN/NOTIFY fan-out both ways. Cross-instance replay of a used ticket was the known gap; fixed on 20 December 2026 with the shared live_tickets nonce table, and live-multi now fails if the other instance accepts a used ticket.
- Load test, release build, idle, ~1,500 coaches, concurrency 10, zero errors: first page 508 req/s p95 28 ms, filtered 748/23 ms, paging 822/18 ms, me 2,140/7 ms, mixed 1,260/12 ms. All directory plans are index scans, 1-5 ms execution.

Testing notes: `pg_ctl start` from a piped shell keeps the pipe open (the shell waits forever) and dies with 0xC0000142 when that console is killed. Start the dev cluster detached (`Start-Process pg_ctl ... -WindowStyle Hidden`) and redirect test output to files.

Retention, merged and verified:
- `aegis purge [--dry-run]` (src/retention.rs, migration 0008) enforces the LAUNCH.md retention table in batches of at most 1,000 rows with SKIP LOCKED. Open reports keep their request and chat. Reviews keep only the request row. Migration 0008 stamps rejection and resolution times, ties reviews to the coach account (a purged rejected reapplication keeps ratings, a trigger restores aggregates) and adds purge indexes.
- Runs as a new cron-only role `aegis_retention`. The worker first gave these rights to `aegis_operator`. The drill caught staff gaining DELETE on chat, accounts and reports, so they moved to the new role.
- tests/purge.mjs (`check-market.ps1 -Test purge`) and the drill (now 18 boundary checks, three flows) pass. Dry-run counts equal real counts, and a second run is empty.

Next: refresh preview screenshots, then owner decisions: marketplace home layout (previews/Aegis-home.html), account recovery, durable mobile sign-in, moderation tooling beyond the CLI, checkout.

### Verified checkpoint (previous session)

32 Rust tests, 49 JavaScript tests, formatting, Clippy and the Aegi browser flow passed. Headless Chromium denied system notifications, so the browser test simulates notification permission. PostgreSQL 18 migrations and scripts/check-market.ps1 passed on an isolated database. It checked manual listing approval, independent badge grant/revocation, collision on a slot, outsider rejection, accepted chat, live refresh, saved messages, login and logout. One debug run on localhost with one approved listing measured 659 directory reads per second and 36 ms p95 over 200 requests at concurrency 10. This small warm run cannot predict production capacity. Android debug build passed. A Pixel emulator tested onboarding, task progress and a 20-minute Aegi change before marketplace integration. The iOS project synced. Its new build was deferred by request.

Read [README](README.md) for entry points. Check the current branch, worktree and latest commits before continuing. The first milestone is game-neutral onboarding. The second is a daily training companion named Aegi. See [verification](#verification) before release.

## Product boundaries

Players choose a goal, pace, time, tag and mascot. A single profile can cover multiple games. Keep game selection in future discovery. Preserve the approved dark navy background, quiet lilac accents and user-selected Aegi. Keep all seven companion features usable without a paid account. Natural-language model changes need player confirmation. Ask for notification permission only after explicit opt-in.

Future priorities include reviews tied to fulfilled bookings, commission and payouts, reporting with dispute resolution, teammate discovery with messaging, hiring pro players by day or match, and clip reviews that pause for the player's decision before revealing coach feedback. Team playbooks were deferred.

## Code map

- `web/app.js` manages profile setup and editing. `web/dashboard.js` coordinates the companion UI. `web/training.js` owns state transitions, daily rollover and weekly progress. `web/planner.js` builds the schedule in local time.
- `web/chat.js` manages threads and suggestions. `web/assistant.js` handles offline intent recognition. `src/claude.rs` is the optional hosted model adapter. `src/training.rs` owns training records and relay limits.
- `web/homework.js` validates portable assignment codes. These carry readable data and self-reported coach tags. Never treat them as proof of coach identity or authority.
- `web/storage.js` and `web/reminders.js` have native counterparts under `mobile/`. The mobile build substitutes those adapters at bundle time. Keep shared module names in the static asset allowlist and mobile copy list together. Never edit generated files under dist or native public asset folders directly.
- Mobile Preferences and web browser-specific server files are separate stores. No cross-device sync yet. Avoid committing local profiles, chat content, private keys, or APKs.

- `src/google.rs` owns Google sign-in (off by default, migration 0024). See `docs/GOOGLE-SIGNIN.md`. Device testing of the phone return link waits for a hosted server.

## Verification

Run `cargo fmt --check`, `cargo test --locked`, `cargo clippy --locked --all-targets -- -D warnings`, `npm test` and `npm run sync`. Build Android with the Gradle wrapper. Review the iOS simulator workflow on GitHub. It compiles unsigned, without device testing.

1. Finish onboarding, select a mascot, edit a profile, reload and confirm isolation in another browser.
2. Change start, length, focus and weekly target. Complete and undo training. Check local midnight and Monday rollover.
3. Start three chats, continue a prior one, try a fourth and reload. Test plan suggestions, offline mode and provider failure.
4. Verify reminders are off by default. Test denial, enable, time change and disable.
5. Use the coaching goal to make an assignment. Import into a second profile, inspect the preview, reject a duplicate, mark done and reopen.
6. Check phone and desktop widths, keyboard access, native Back and local persistence. Do not test a live commercial model without a configured key and a usage budget.
