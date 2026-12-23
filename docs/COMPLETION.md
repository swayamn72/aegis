# Aegis completion checklist

<!-- payments-work-start -->
## Payment integration · 23 December 2026

Owner requested local payment completion with most implementation delegated to Claude Opus and explicitly authorized commit and push to GitHub. This supersedes earlier Git holds. Keep payments off by default, refuse live mode, no deployment or public invitations. Razorpay test credentials are absent from the session. No real provider run or money movement.

**Paused at the owner's request.** This is a development checkpoint, not a release. The payment notes here supersede earlier instructions to restart Screens 28–39, earlier Git holds, and the old paid backlog. The previously uncommitted Carbon work for Screens 01–39 is included with the payment changes because the new code depends on it. Preserve the parent previews and the original screen22 seed on port 4186. Work on disposable local databases only.

**First unfinished check.** The final restricted-role drill failed in tests/purge.mjs:154 when the operator ran `aegis resolve 2` and got “Service temporarily unavailable.” Creation, migration, permission-denial checks, marketplace and account closure passed. The disposable cluster was removed. Check the new cross-environment report-resolution predicate in src/staff.rs against the column permissions for aegis_operator in scripts/db-roles.sql. It reads payments.request_id and payments.checkout_env. Confirm with the PostgreSQL error before choosing a least-privilege fix. Do not drop the environment guard or broaden all ledger permissions. Rebuild with `cargo build --offline --locked --target-dir target/matching25`, rerun `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/drill-roles.ps1 -BuildFolder matching25` with AEGIS_UI_CHANNEL=msedge. Verify all remaining role suites and backup/restore. Do not run other suites on 4198 concurrently. The payments suite also starts a simulator on 4197.

**What changed.** Five scoped Claude Opus assignments implemented most of checkout, receipts, payouts, earnings, dispute/recovery tools, per-unit settlement, feedback delivery, cross-date reconciliation (±5 days), Razorpay adapter checks and tests. Opus then hit its 5-hour limit on review. Codex integrated, added player history in Account, consent version 2026-12-23, issuer snapshots, transfer verification, mode isolation, API and Edge journeys. Migration 0039 quarantines existing unscoped payout accounts as legacy. Reverify in the intended environment. Apply updated grants. No historical payouts corrected. Existing offer minimum ₹50 and 5% player / 15% seller fees remain provisional. Staff-assisted onboarding only. Never collect bank or KYC documents in Aegis.

**Evidence.** 159 Node tests and 166 Rust tests passed, one Rust test ignored. Mobile build and strict Clippy passed. On isolated databases, checkout (after fixing a fixture rate limit), payments, refunds, records, booking-rules and payment-ui passed. Edge tested seller verification, staff approval, checkout, held earnings, simulated dispute and refund, receipt, history, reconciliation and CSV download at 320×720, 390×844, 740×360 and 1440×900. The 16 initial PNGs and logs are in ../previews/Aegis-Carbon/payments-0039/ outside Git. The last staff report filter, layout and capture changes were built but still need the complete rerun. Regenerate screenshots with AEGIS_UI_SHOTS pointing to a fresh folder. The initial fixed dock overlays part of the long seller captures. Verify the updated capture code, payment history and free-mode flows.

**Before declaring the local work complete.** Rerun `scripts/check-market.ps1 -BuildFolder matching25 -Test <name>` sequentially for the six payment suites plus account, coach-dashboard, booking-ui, gameplay-delivery, staff-ui and support-decisions. Check operator CSV parity and no-overwrite, configured test invoice and receipt fallback, partial cancellation and review decisions, mixed-environment reporting and recovery. Repeat Node, Cargo, formatting, Clippy, mobile asset comparison and Git checks. Update docs/PAYMENTS.md and docs/PAYMENTS-TESTMODE.md for 0039. Decide outstanding fee, tax, policy and provider terms with owner before paid release. Real Razorpay test keys, Route activation and an authorized HTTPS webhook are external dependencies. No live mode, deployment, spending, or invitations.

<!-- payments-work-end -->

<!-- carbon-batch-start -->
## Carbon 28–39 · Verified locally · 23 December 2026

The owner authorized the full AEGIS_SCREENS_28_39_PROMPT.txt batch without per-screen stops. Screens 01–39 are implemented locally. This checkpoint supersedes earlier restart instructions. Keep the entire checkout, parent previews and screen22 seed on 4186. No Git writes, deployment, public invitations or spending.

Access was restored after Claude initially returned ECONNREFUSED and automatic approval rejected the elevated find-teammates run and a read-only Claude review because sandbox escalation was disabled. Claude Opus completed four isolated implementation and test assignments spanning 28–39, two visual reviews covering all 24 preliminary Edge captures, and two follow-up booking refinements. Codex reviewed the diffs, integrated the scoped changes and ran verification locally. No live payments or hosted in-app AI.

**Scope.** Local main at 7507c7c has 152 pending paths including 82 untracked. Preserve this checkout and the 188 files under the parent previews/Aegis-Carbon folder. The 12 new concept PNGs and exact prompts match their original sources. The 24 implementation PNGs were saved separately and verified by hash. All 48 image and prompt links in implemented/28-39-review.html resolve. Long booking forms were captured full page.

**Verification.** Microsoft Edge 159 passed all twelve journeys at 320×720, 390×844, 740×360 and 1440×900. The two-column desktop booking layout also passed at 1024×768. The index and each saved image opened in Edge. Ran 37 distinct disposable suites sequentially on 4198 using matching25 and migration 0038. All passed on the final runs. All 151 JavaScript tests, the mobile build, byte comparisons of 74 shared assets, four native bundles, staff exclusion and git diff --check passed.

**Code.** All 12 interfaces implemented in web/{teammates,session-chat,coach-tools,account,staff}.{js,css}, web/{index.html,market.js,my-bookings.css,dashboard.js,home.css}. Added tests/{carbon-layout,gameplay-delivery}.mjs and extended teammate-profile, find-teammates, market-ui-safety, match-complete, account, support-ui, staff-ui, signin-ui, browser, coach-tools.test.js and staff.test.js. No Rust changes. All twelve concepts and prompts saved. Source and tests include the Opus fixes for sheet context, in-flight actions, report drafts, validation, offline retry, blocked access and slow Training saves.

Next action — No open 28–39 task. The first separate release check is physical Android testing against an authorized HTTPS endpoint. See the nine launch checks in Aegis/docs/COMPLETION.md. Keep production, payments, hosted in-app AI and public invitations disabled.

| Screen | Journey | Implementation | Verification | Captures |
|---|---|---|---|---|
| 28 | Connect | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/28-Connect-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/28-Connect-desktop.png) |
| 29 | Session delivery | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/29-Session-delivery-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/29-Session-delivery-desktop.png) |
| 30 | Gameplay review | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/30-Gameplay-review-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/30-Gameplay-review-desktop.png) |
| 31 | Coach feedback | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/31-Coach-feedback-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/31-Coach-feedback-desktop.png) |
| 32 | Ratings and reviews | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/32-Ratings-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/32-Ratings-desktop.png) |
| 33 | Report and block | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/33-Report-and-block-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/33-Report-and-block-desktop.png) |
| 34 | Booking problem | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/34-Booking-problem-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/34-Booking-problem-desktop.png) |
| 35 | Security and privacy | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/35-Security-and-privacy-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/35-Security-and-privacy-desktop.png) |
| 36 | Notifications | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/36-Notifications-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/36-Notifications-desktop.png) |
| 37 | Help and appeals | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/37-Help-and-appeals-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/37-Help-and-appeals-desktop.png) |
| 38 | Staff dashboard | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/38-Staff-dashboard-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/38-Staff-dashboard-desktop.png) |
| 39 | Training | Implemented | Edge + API passed | [Mobile](../../previews/Aegis-Carbon/implemented/39-Training-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/39-Training-desktop.png) |

<!-- carbon-batch-end -->

**23 December 2026 · Local free beta · Screens 01–39 implemented**

Open the [implementation gallery](../../previews/Aegis-Carbon/implemented/28-39-review.html) or [screen inventory](COVERAGE.md#carbon-screens). The [nine launch checks](#9-free-beta-launch-checks) remain separate.

**Screen 27 · Teammate profile · Implemented and verified locally.**

[Mobile concept](../../previews/Aegis-Carbon/27-Teammate-profile.png) · [Exact prompt](../../previews/Aegis-Carbon/27-Teammate-profile-prompt.txt)

Implementation · [mobile](../../previews/Aegis-Carbon/implemented/27-Teammate-profile-mobile.png) · [desktop](../../previews/Aegis-Carbon/implemented/27-Teammate-profile-desktop.png)

The owner approved the saved design and requested substantial Claude involvement. Three local Claude Opus workers implemented the profile logic in web/teammates.js, responsive layout in web/teammates.css and new Edge journey in tests/teammate-profile.mjs. Each worked on a separate scoped copy. Claude also reviewed the integrated logic and real screenshots. Codex coordinated, integrated and verified the work, added the microphone icon in web/index.html, fixed issues and extended tests/recruitment.mjs, tests/find-teammates.mjs and tests/tryout-applications.mjs.

Open Recruit → Find teammates → View profile. Tryout author names and eligible Inbox cards or chat avatars open the same screen. Mobile follows the approved concept. From 900 px up, identity and compatibility appear on the left and play style, achievements, links and actions on the right. The illustrated 95% is the server result for the disposable @Zoya and @Raven accounts. No sample player data is hardcoded.

The profile reads team_profile and refreshes the viewer’s card, requests and chats. From recommendations, a fresh team_matches result supplies the seven-factor score, shared times and expandable breakdown when the game and card details still match. Full play times remain separate. Private matching preferences stay off the profile. Achievements are self-reported and links use the existing allowlist. Keep chat gated by acceptance, generic unavailable responses, report and block, and the distinction between applying and inviting.

The decorative background now stays within its frame. The layout test allows the shared wordmark to crop transparent margins. Focused keyboard controls stay above the dock. A request arriving after list load now shows Review request on opening the profile. A private tryout requires a visible card before inviting. Tests cover both the prompt and the eligible action. Back dismisses a sheet before returning to the caller and restores filters, keyboard focus and the selected expanded post across pages.

The dedicated Edge journey passed at 320×720, 390×844, 740×360 and 1440×900. Both final PNGs were inspected, verified by SHA-256 and opened in Microsoft Edge with confirmed titles at 780×1688 and 2880×1800. All 149 Node tests, the mobile build, 74 byte comparisons and git diff --check passed.

All 17 disposable suites passed with the existing matching25 backend and migration 0038. They were teammate-profile, edit-player-card, find-teammates, account, my-tryouts, new-tryout, recruitment, teammates, match-scoring, player-profile, entry-controls, entry-routes, explore, inbox-activity, teammate-chat, apply-for-tryout and tryout-applications. Coverage includes a simulated game change between profile and score reads, returning to an expanded second-page tryout using a real server cursor with a shortened first page, plus opening an accepted chat from the profile and returning to Inbox. For a rerun set AEGIS_UI_CHANNEL to msedge and use .\scripts\check-market.ps1 -BuildFolder matching25 -Test teammate-profile. Use one suite at a time on 4198 and a fresh temporary AEGIS_UI_SHOTS directory for new captures.

All 148 starting paths remain, plus tests/teammate-profile.mjs. All 137 prior previews were preserved. No Rust or schema change for this screen. Tests used disposable data and Edge viewports with simulated app Back. No physical devices, live services, payment, deployment or Git writes. Keep the screen22 seed on 4186 untouched.

**Next action.** Follow the owner’s selected workflow. An explicitly invoked batch proceeds through Screen 39 without per-screen approval pauses. A single-screen request stops after the concept for approval. Screen 27 needs no rerun.

**Screen 26 · Edit player card · Implemented and verified locally.**

[Approved concept](../../previews/Aegis-Carbon/26-Edit-player-card.png) · [Exact prompt](../../previews/Aegis-Carbon/26-Edit-player-card-prompt.txt)

Implementation · [mobile](../../previews/Aegis-Carbon/implemented/26-Edit-player-card-mobile.png) · [desktop](../../previews/Aegis-Carbon/implemented/26-Edit-player-card-desktop.png)

The owner approved the saved concept with “ok go on”. Codex implemented Screen 26 independently without Claude. Open it from Recruit → Find teammates → Edit card, My tryouts, Account → Player card, or “Show your player card to apply” on a private tryout. Saving a visible card there returns to the filtered board without applying. The same form creates a hidden card for first-time players. Mobile summarizes the selected preferences. At 900 px and wider, the desktop layout uses two columns with preferences expanded on entry.

The editor in web/teammates.js and web/teammates.css uses team_card_get, matchingOptions and team_card_save. Game, role, rank band, vibe, play times, voice, card mascot, desired role, language, region, achievements, links and visibility persist on the player card. Private profile and Training remain separate. The seven-factor scoring rules are unchanged. This screen reuses the existing Rust backend, schema and art.

The marketplace in web/app.js now lets an active editor handle Back before returning to Explore. During testing, Back had bypassed the discard prompt and the dock covered keyboard focus on narrow screens. The editor now protects unsaved changes and scrolls obscured keyboard controls into view without moving Save during a pointer click. A failed save keeps the draft for retry.

Added tests/edit-player-card.mjs and updated tests/account.mjs, tests/my-tryouts.mjs and tests/find-teammates.mjs for the new controls. The dedicated Edge journey passed at 320×720, 390×844, 740×360 and 1440×900. It checks persisted mobile and desktop changes, all four mascots, preference clearing, hidden creation, unavailable games, validation, failed requests, keyboard access, browser Back, simulated app Back, alerts and return navigation. Both implementation captures were visually inspected, matched by SHA-256 and opened in Microsoft Edge with confirmed titles.

All 16 disposable suites passed with matching25 and migration 0038 on 4198, one at a time with AEGIS_UI_CHANNEL=msedge. The suites were edit-player-card, find-teammates, account, my-tryouts, new-tryout, recruitment, teammates, match-scoring, player-profile, entry-controls, entry-routes, explore, inbox-activity, teammate-chat, apply-for-tryout and tryout-applications. Rerun the editor with .\scripts\check-market.ps1 -BuildFolder matching25 -Test edit-player-card. Use a fresh temporary AEGIS_UI_SHOTS directory when capturing.

All 149 Node tests, the mobile build, byte comparison of all 74 bundled files and git diff --check passed. All 147 starting Git paths remain, plus tests/edit-player-card.mjs. All 133 prior preview files are unchanged. Browser checks used disposable accounts and responsive viewports. Physical devices and live services remain untested. No Rust changes or rebuild for this screen. The screen22 seed on 4186 was left alone. No deployment, live payments or Git writes.

**Screen 25 · Matching upgrade · Implemented and verified locally.**

The owner approved the seven-factor matching upgrade following Screen 25. Codex implemented it independently without Claude. On Recruit → Find teammates, Edit card accepts an optional teammate role, team language and server region. Select a percentage to inspect its seven point totals. Same language and Same server region filters appear when the corresponding preference is set. They narrow the returned top 20 without changing scores.

[Mobile](../../previews/Aegis-Carbon/implemented/25-Matching-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/25-Matching-desktop.png) · [Score breakdown](../../previews/Aegis-Carbon/implemented/25-Score-breakdown.png) · [Player preferences](../../previews/Aegis-Carbon/implemented/25-Matching-preferences.png)

Use -BuildFolder matching25 for the current backend. The entry binary stops at migration 0037. Apply 0038 as owner and rerun scripts/db-roles.sql in grants-only mode before using a restricted application role. Existing cards start with no new selections. The 2026-12-23 Terms and Privacy version applies to new signups. Earlier acceptance records are unchanged.

All 22 distinct disposable suites passed across this upgrade. The offline build, formatting, Clippy with warnings denied, 152 Rust tests with one ignored, 149 Node tests, mobile build, 74 asset comparisons and git diff --check passed. Edge covered 320 × 720, 390 × 844, 740 × 360 and 1440 × 900. An isolated cluster passed the populated 0037 to 0038 upgrade, repeat migration, permission checks and backup restoration.

Local checks used disposable accounts and simulated providers. No physical devices, live delivery, live payments or deployment were used. The original screen22 seed on 4186 and all 127 prior previews were preserved.

**Screen 25 · Find teammates · Original implementation before the matching upgrade.** [Approved concept](../../previews/Aegis-Carbon/25-Find-teammates.png) · [Exact prompt](../../previews/Aegis-Carbon/25-Find-teammates-prompt.txt)

The owner approved the saved design for both layouts. Codex implemented it independently without Claude. Recruit → Find teammates displays the real player card, visibility control and ranked players. Filters for role, rank band, shared time, vibe and voice narrow the API’s first 20 recommendations for the same game. The server supplies the order, scores and reasons. Desktop places the card and filters beside two columns of results when space permits.

Passed 17 disposable suites, 148 Node tests, the mobile build, all 74 asset comparisons and git diff --check. Checked 320 × 720, 390 × 844, 740 × 360 and 1440 × 900 in Microsoft Edge.

[Mobile · 780 × 1688](../../previews/Aegis-Carbon/implemented/25-Find-teammates-mobile.png) · [Desktop · 2880 × 1800](../../previews/Aegis-Carbon/implemented/25-Find-teammates-desktop.png). Inspected both 2× captures, matched their SHA-256 hashes to the Edge runs and confirmed both window titles in Edge.

**Entry checkpoint.** Recruitment alerts and return paths are complete locally. New and legacy teammate request links open Inbox → Incoming. New acceptance and message alerts open Chats. Booking alerts still open Bookings. At two active posts, Post a tryout from Explore opens My tryouts with the close option. Training’s Explore control now opens public Explore. The Inbox dot covers pending requests and unread teammate chats. Passed 14 disposable suites, all 147 Node tests and 151 Rust tests with one ignored. The offline build, formatting, Clippy, mobile bundle, asset comparisons and git diff --check passed. The new Edge journeys ran at 390 × 844 and 1440 × 900. Notification providers were simulated. No physical device, live delivery, deployment or live payment was used. [Evidence and limitations](COVERAGE.md#follow-up-verification).

**Support checkpoint.** Support and evidence privacy are complete locally for free beta. Staff who are a report party cannot see it in staff queues, counts, account history or the log. Account → Help & policies → Decisions and appeals shows a fixed reason and matching reference without notes, proof or participant names. A booking problem reaches both parties. A general report reaches only its author. Appeals go to the Grievance Officer by email. All 17 disposable suites passed, including the updated Staff and Account flows in Edge at 320, 390 and 1440 px. Node passed 144 tests. Rust passed 151 with one ignored. Formatting, Clippy, mobile and offline Rust builds, git diff --check and the isolated 0036 → 0037 upgrade passed. See [evidence and limits](COVERAGE.md#follow-up-verification).

The core journeys work locally. Players can discover sellers, request bookings, chat, finish a pack, review it and arrange another time after missing a free session. They can post tryouts, apply, respond and chat privately after acceptance. Some account, seller and moderation tasks still depend on older interfaces. Paid settlement and real-device delivery remain unverified.

**Earlier beta checks.** Free booking eligibility is fixed and verified on disposable data. A block, hidden profile or lost Pro approval now closes the affected pending free requests. The concurrency check and upgrade from 0034 to 0035 passed.

**Earlier screens.** [Screen 24 · Find a Coach](../../previews/Aegis-Carbon/24-Find-a-coach.png) is implemented on mobile and desktop. Its [Edge journey](../tests/coach-directory.mjs) passed at all four widths, including returning from sign-in with filters intact. [Screen 23 · Coach Details](../web/pro-profile.js) passed its [Edge journey](../tests/coach-details.mjs) twice at all four widths. The first nine audit findings have fixes and passing targeted checks. [Screen 22 · Verification](../web/account.js) is implemented on mobile and desktop. Its separate account badge and Pro review states follow the [approved concept](../../previews/Aegis-Carbon/22-Verification.png). The [screen inventory](COVERAGE.md#carbon-screens) links both widths. Live payments and public deployment remain disabled.

[Implementation and test inventory](COVERAGE.md) · [Current handoff](../HANDOFF.md) · [Original plan](../../IMPLEMENTATION_PLAN.md) · [Launch notes](LAUNCH.md) · [Payment rules](PAYMENTS.md)

## How to read this audit

This snapshot includes the local changes beyond `7507c7c`. A checked item means the stated behavior was seen in local tests or the linked implementation. Open items give the remaining acceptance check. **Reproduced** means a disposable run demonstrated the behavior. **Source review** means the code suggests a gap that needs a test. A **decision** is a proposal for the owner, with no approval implied.

**Screen 24 checks.** The owner approved both layouts. Checked 320, 390, 740 landscape and 1440 px in Edge. Inspected and opened the saved captures in Edge · [mobile](../../previews/Aegis-Carbon/implemented/24-Find-a-coach-mobile.png) · [desktop](../../previews/Aegis-Carbon/implemented/24-Find-a-coach-desktop.png). The mobile build, 141 Node tests, 12 distinct disposable suites, offline Rust build, formatting and Clippy with warnings denied passed. Rust tests had 146 passes and one ignored. See [coverage](COVERAGE.md#follow-up-verification) for individual suites and limitations.

**Screen 23 checks.** The mobile build, 139 Node tests, nine disposable suites, formatting and Clippy passed. Rust had 146 passes and one ignored. Codex checked the final [mobile](../../previews/Aegis-Carbon/implemented/23-Coach-details-mobile.png) and [desktop](../../previews/Aegis-Carbon/implemented/23-Coach-details-desktop.png) captures and confirmed both in Edge. See [scope and limitations](COVERAGE.md#follow-up-verification).

**Verification** — Screen 22 passed all 130 Node tests, 15 disposable suites, the mobile build, Rust formatting, Clippy and the offline build. Rust tests had 146 passes and one ignored. The [inventory](COVERAGE.md) maps each screen, 97 marketplace actions, other HTTP and WebSocket routes, 37 migrations and 49 application tables to supporting evidence. All 34 integration and browser suites passed after the earlier fixes. Screens 16 and 17 added [Account](../tests/account.mjs) and [dashboard](../tests/coach-dashboard.mjs) checks. See [follow-up verification](COVERAGE.md#follow-up-verification) for the actual runs and limitations. No physical phone, provider sandbox or public release was tested.

## What is working locally

- [x] **Accounts.** Adult confirmation, username or email login with a password, recovery codes, device controls, private player profile, blocks, export and deletion. Google sign-in has local simulation coverage.
- [x] **Explore and selling.** Game and offer discovery, Pro profile, ordinary coach directory, immediate seller publication, separate Pro approval and verification, offers and seller availability. The calendar supports up to 900 starts across 90 days.
- [x] **Booking.** Free requests, acceptance, decline, waitlist and notices, My bookings, private session chat, proposals, confirmations, recording links and written feedback. A five-match pack allows no review after matches 1–4 and one blind review per side after match 5. Keep this invariant for every pack size.
- [x] **Recruitment.** Both post types, up to two active posts, 14-day expiry, full 2,000-character multiline text, signed-in visibility, explicit public opt-in and card visibility. My tryouts supports closing and retry. Inbox supports requests, silent declines and private chat after acceptance, with report and block controls.
- [x] **Operations.** Report and problem handling, replies, staff queues, verification, suspension, history, retention and multi-instance chat have local support. Paid checkout, receipts, earnings, refund, dispute and reconciliation code exists with simulated coverage.
- [x] **Training and packaging.** The separate Training area has planning, homework codes, reminders and sync. Responsive web and the mobile asset build work. A connected native release still needs an HTTPS API origin and device testing.

## First fixes in the free beta

### Resolved and verified locally on disposable data

| Priority | Original issue | Result |
|---|---|---|
| 1 | After the booked time neither party could reschedule a free session. | [Either can propose](../src/offers.rs#L615) after the booked hour. Only the other person can accept. A conflict or decline keeps the original booking. Acceptance clears just that slot’s confirmations without advancing pack progress. [Mobile](../../previews/Aegis-Carbon/implemented/07-Missed-session-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/07-Missed-session-desktop.png) |
| 2 | Free requests could stay pending after the start and occupy the five-request limit. | [Free expiry](../src/offers.rs#L455) uses the earlier of the start time and 24 hours after creation. Tested timed and untimed orders, direct responses, capacity, released holds and unattended cleanup. The separate rule for accepted orders is unchanged. |
| 3 | Saving an unchanged orange player card turned it blue. | The [editor](../web/teammates.js#L179) keeps the card’s chosen mascot, previews an explicit selection and leaves the private profile untouched. New cards start blue. [Mobile](../../previews/Aegis-Carbon/implemented/Player-card-mascot-mobile.png) · [Desktop](../../previews/Aegis-Carbon/implemented/Player-card-mascot-desktop.png) |
| 4 | A hidden Home action and an invalid weekly-plan payment fixture broke two tests. | [market](../tests/market.mjs#L96) follows the visible Back path. [refunds](../tests/refunds.mjs#L114) leaves the checkout time empty for a weekly plan. Both suites passed with their original outcome assertions. |
| 5 | A seller could still accept a free request after the buyer blocked them. The screen24 build returned HTTP 200. | The [acceptance guard](../src/offers.rs) and [migration 0035](../migrations/0035_free_booking_eligibility.sql) stop stale acceptance. A block in either direction, a hidden profile or revoked Pro approval cancels affected pending free requests and releases their holds in the same transaction. Revoked approval affects match packs only. A block also clears the pair’s waitlist entries. Active orders and quoted terms remain. Covered by the [eligibility test](../tests/booking-eligibility.mjs). |
| 6 | Staff could decide their own status and resolve their own reports. | [Staff decisions](../src/staff.rs) require an independent reviewer and an audit reason. [Staff tools](../web/staff.js) explain reviewer conflicts. The [disposable suite](../tests/staff-conflicts.mjs) checks both parties, both outcomes and concurrent decisions. The [Staff Edge test](../tests/staff-ui.mjs) passed at 320, 390 and 1440 px. Operator CLI actions remain separately attributed to cli. |
| 7 | An unlinked report or a buyer-side complaint increased a seller’s public no-show count. Duplicate reports also inflated it. | The [shared count](../src/coaches.rs) requires a buyer report on that seller’s booking, independently upheld within 180 days. Each booking counts once. [Migration 0036](../migrations/0036_independent_no_shows.sql) checks historical decisions against audit evidence. [API](../tests/reliability.mjs) and [Edge](../tests/reliability-ui.mjs) checked both public views. |
| 8 | Staff who were parties could still see case details. Players lacked a private reason and appeal reference. | [Staff reads](../src/staff.rs) omit conflicts, including counts and the log. The [Account panel](../web/account.js) shares only fixed explanations and references. [Privacy](../tests/support-privacy.mjs), [decision API](../tests/support-decisions.mjs) and [Edge](../tests/support-ui.mjs) passed. |
| 9 | Team alerts opened the board, a full tryout list stranded new posts and Training returned to the directory. The shared Inbox control lacked an activity hint. | [Routes](../tests/entry-routes.mjs), [controls](../tests/entry-controls.mjs), [activity](../tests/inbox-activity.mjs) and [worker](../tests/alert-navigation.test.js) checks passed. [Fake push delivery](../tests/push.mjs) verified the new destinations. |

### Source review before inviting users

- [x] **Support.** The [grievance page](../web/grievance.html) covers appeals with or without a reference, including public counts. The [privacy page](../web/privacy.html) describes evidence and chat access. The [procedure](LAUNCH.md#appeals-and-individual-content-review) assigns independent review, acknowledgement within 24 hours, a 15-day resolution aim and escalation for individual content. Confirm staffing and rehearse manual corrections before invitations.
- [x] **Entry and return paths.** Dashboard chat returns to the selected booking, page and filter. Edge verified recruitment links, password sign-in return, the two-post limit, Training → Explore, activity indicators, Back, keyboard and offline retry at phone and desktop widths. [Routing](../web/app.js) · [Notifications](NOTIFICATIONS.md#where-an-alert-opens). Device delivery remains a separate check.

## Frontend work after the fixes

**Screen 16 · Account** — the owner approved the [mobile concept](../../previews/Aegis-Carbon/16-Account.png) after reviewing it in Edge. Keep its [prompt](../../previews/Aegis-Carbon/16-Account-prompt.txt). Profile opens [Account](../web/account.js), with separate private preferences and player card visibility, seller tools, device alerts, security, data and policies. [The settings workflows](../web/market.js) preserve recovery, devices, Google, blocks, export and deletion. Only authorized web staff have a staff entry.

- [x] Implement Screen 16 after approval and test mobile and desktop in Edge. Keep the same one-concept approval step for each subsequent screen.
- [x] Implement [Screen 17 · Coach / Pro dashboard](../../previews/Aegis-Carbon/17-Coach-dashboard.png) after approval. Account, the directory and bookings use the approved role labels. A published profile and a verified account do not grant Pro status. Both roles use the same overview and underlying workflows.
- [x] Passed the [dashboard browser check](../tests/coach-dashboard.mjs) for the selected incoming request and filter after chat, first opening after a full day, retry and partial counts. Refreshed and opened all four captures in Edge.
- [x] Implement [Screen 18 · Booking requests](../tests/booking-requests.mjs) for mobile and desktop. Verified pending and active entry, player ratings, decisions, retry, empty states, local session times, response deadlines, recording reviews and chat return. Both [captures](COVERAGE.md#carbon-screens) were inspected and opened in Edge.
- [x] Implement [Screen 19 · Manage offers](../tests/manage-offers.mjs) from both dashboards. Verified add, edit, pause, resume, confirmed deletion, retries, pagination, the active limit and Pro access. Both [captures](COVERAGE.md#carbon-screens) were inspected and launched in Edge. Window visibility could not be confirmed.
- [x] Implement [Screen 20 · Availability](../tests/availability.mjs) for approved profiles. Tested week and month changes, local drafts, add, edit, removal, failed saves and retries. Multi-day ranges, clearing all times and retained bookings passed through the booking and Pro profile journeys. Inspected the [mobile and desktop captures](COVERAGE.md#carbon-screens) and launched both in Edge. Could not verify the visible windows.
- [x] Implement [Screen 21 · Coach profile / Pro profile editor](../tests/profile-editor.mjs) on mobile and desktop. Check character counts, draft recovery, availability changes, preview and retry, account changes, hidden profiles and [concurrent publication](../tests/profile-publish.mjs).
- [x] Implement [Screen 22 · Verification](../tests/verification.mjs) on mobile and desktop. Keep the staff-controlled badge separate from the Pro application. Check pending and rejected states, retry, account changes, hidden profiles and [proof privacy](../tests/verification-api.mjs). Preserve the [wording follow-up](COVERAGE.md#follow-up-verification) for release.
- [x] Select Screen 23 Coach Details for the public page players open from Find a coach. Reviewed [entry points](COVERAGE.md#other-working-surfaces-and-gaps), the role split and the booking transition.
- [x] Obtain approval of [Screen 23 Coach Details](../../previews/Aegis-Carbon/23-Coach-details.png) for mobile and desktop. Keep the [prompt](../../previews/Aegis-Carbon/23-Coach-details-prompt.txt).
- [x] Implement both Coach Details layouts and verify 320, 390, 740 and 1440 px with disposable data.
- [x] Rerun after keyboard and styling changes. Verify and open both final implementation captures in Edge.
- [x] Select Screen 24 Find a Coach for the directory reached via See all in Explore.
- [x] Prepare and open the [Screen 24 mobile concept](../../previews/Aegis-Carbon/24-Find-a-coach.png) in Edge. Verify the PNG and [exact prompt](../../previews/Aegis-Carbon/24-Find-a-coach-prompt.txt).
- [x] Obtain approval of the directory design, including the proposed “Free during beta” label.
- [x] Implement the approved directory on mobile and desktop. Check 320, 390, 740 and 1440 px and open both real captures in Edge.
- [x] Prepare one [Find teammates mobile concept](../../previews/Aegis-Carbon/25-Find-teammates.png), save its [prompt](../../previews/Aegis-Carbon/25-Find-teammates-prompt.txt) and open it in Edge.
- [x] Prepare the [complete handoff](../../AEGIS_SCREEN_25_PROMPT.txt) for direct work without Claude. The owner’s implementation prompt gives the go-ahead for the existing design.
- [x] Implement [Find teammates](../tests/find-teammates.mjs) for mobile and desktop. Verify missing, hidden and unavailable cards, empty results, filters, retries, keyboard, Back, invitations, blocking and accepted chat. Open both real captures in Edge.
- [x] Verify [seven-factor matching](../tests/match-scoring.mjs), optional preferences, interactive score details, filtering, consent version, legacy cards and the restricted database role. See [coverage](COVERAGE.md#screen-25--matching-upgrade).
- [x] Prepare the [Edit player card concept](../../previews/Aegis-Carbon/26-Edit-player-card.png), save its [prompt](../../previews/Aegis-Carbon/26-Edit-player-card-prompt.txt) and open it in Edge.
- [x] Implement the approved [Edit player card](../tests/edit-player-card.mjs) form for mobile and desktop. Verify saving, visibility, private profile separation, matching preferences, error recovery and Back. Inspect and open both real captures in Edge.
- [x] Prepare one [Teammate profile concept](../../previews/Aegis-Carbon/27-Teammate-profile.png), verify its [prompt](../../previews/Aegis-Carbon/27-Teammate-profile-prompt.txt), review with Claude and open in Edge.
- [x] Implement the approved [Teammate profile](../tests/teammate-profile.mjs) on mobile and desktop. Verify recommendations, privacy, invitation states, tryout and Inbox entry points, safety, navigation and both real captures in Edge.
- [x] Complete the [Screens 28–39 batch](../../AEGIS_SCREENS_28_39_PROMPT.txt) in one continuous run. See the checklist at the top of this document.
- [x] Recheck affected earlier flows, including invitations and tryouts, private chat, missed sessions, full-pack review eligibility, entry navigation, profile editing and sign-in.

## Proposed roadmap after Screen 27

The 12 proposed improvements are now implemented. The review index links the concept and prompt separately from both real captures for each item. Training remains a private area with its existing entry points. Hosted AI, paid flows and booking-linked homework were outside this batch.

### 9 free-beta launch checks

These checks are separate from the nine resolved defects. The proposed design list does not establish a launch requirement. Track actual evidence against [operations and integrations](#operations-and-integrations) and the [launch runbook](LAUNCH.md).

1. Test Android on a physical device against an authorized HTTPS API.
2. Test iOS on a physical device, including restart, native return and offline behavior.
3. Verify real Google sign-in, recovery from cancellation and return to the original task.
4. Verify real push delivery, permissions, routing, opt-out and logout.
5. Prepare authorized hosting, HTTPS, game and service restrictions, migrations and least-privilege access.
6. Rehearse backup restoration, retention, rollback and recovery of active obligations.
7. Check representative load, monitoring, alerts and incident response.
8. Confirm pilot scope, privacy and grievance procedures, staff coverage, appeals and manual corrections.
9. Run the final release checks across browsers, user roles and devices. Record failures and retests before deciding whether to invite people.

### 9 paid work areas and 6 optional decisions

Keep paid access disabled. The nine planning areas are provider sandbox integration, seller onboarding and KYC, checkout and confirmation, earnings and payouts, refunds and cancellations, disputes, history and invoices, settlement and reconciliation, and pricing, commissions and policy. Existing code has simulated coverage. Follow the [paid release checks](#paid-release-remains-disabled), especially the risk of paying out before every unit is delivered and the treatment of feedback already delivered.

The six optional ideas discussed were Pause & Pick, private gameplay uploads, booking-linked homework and drills, recurring coaching subscriptions, richer player search and hosted AI assistance through Ask Aegi. These require separate decisions. The existing matching filters, Training homework and local assistant remain available. Other ideas in the original plan remain subject to [scope decisions](#what-remains-from-the-original-plan).

## Paid release remains disabled

[Server configuration](../src/payments/mod.rs#L57) defaults to off and rejects live mode. Local fake tests and a test adapter leave real settlement unverified. Keep the current rule that starting checkout reserves nothing. The first verified payment authorization claims a timed slot. Approval mode holds that claim pending the seller decision. Rejection, withdrawal before acceptance or expiry clears it without an Aegis fee.

1. [ ] **Prevent early settlement.** Offer creation accepted a three-unit `session` in a disposable test. [Offer validation](../src/offers.rs#L150) allows 1–20 units. [Checkout](../src/payments/checkout.rs#L712) sets release from the timed slot plus one hour and three days. [Settlement](../src/payments/refunds.rs#L327) uses the partial-delivery branch only for untimed orders. This is a source-based payout risk. Decide whether a session must have one unit or settle against all delivered units. Test just one delivered unit and a missed later one, including existing offers. No payout was attempted.
2. [ ] **Distinguish delivered feedback from an unused review.** [Paid cancellation](../src/offers.rs#L804) precedes the recording-review branch. The [refund checks](../src/payments/refunds.rs#L187) do not visibly account for feedback delivered before confirmation. Decide treatment of silence, overdue work, seller fault, suspension and disputes. Test each boundary and its receipt.
3. [ ] **Align rules.** [Offer code](../src/offers.rs#L150) accepts ₹50 while [the payment notes](PAYMENTS.md#L95) say ₹100 minimum. Reconcile price, displayed 5% player and 15% seller fees, capture window versus 24-hour approval, late cancellation and policy text. Version the terms and demonstrate returning-user consent before paid access.
4. [ ] **Prove recovery.** Verify staff queues respect the payment environment. Distinguish acknowledging an incident from correcting the ledger. Reconcile ambiguous transfers, refunds, reversals, retries and dispute holds against provider references and exports. Test order totals, seller share, invoices and settlement reports.
5. [ ] **Verify dependencies separately with authorization.** [The adapter](../src/payments/razorpay.rs#L259) relies on provider expiry for voids and lacks automated linked-account creation. Verify manual onboarding, payout destination, KYC status changes, held transfer, duplicate and delayed events, sandbox checkout and return at both widths. Confirm business, tax, accounting, policy and support decisions with the owner and qualified reviewers. [Provider test notes](PAYMENTS-TESTMODE.md) · [Outstanding payment work](PAYMENTS.md#L393)

## What remains from the original plan

The [nine acceptance scenarios](../../IMPLEMENTATION_PLAN.md) describe the earlier pilot proposal. The current handoff takes precedence. The last column separates work that still needs proof from ideas that need a scope decision. None of these rows authorizes a new feature.

| Scenario | Current state | Remaining proof or decision |
|---|---|---|
| Identity and approval | Partial. One account can buy, publish coaching and apply for Pro. Verification is separate | Confirm Pro scope across games and changes to approved claims. Decide whether to add verified per-game evidence and scoring, richer region, role and language search, email verification or email-based recovery. |
| Recruitment and privacy | Board, player card fix, Inbox alerts and entry limits tested | Keep trials in accepted chat. Exclude roster management. Shared team files and goals are separate decisions. |
| Booking race | Simulated coverage for claims and collisions | Test duplicate checkout, expiry followed by late authorization and recovery in the provider sandbox, including the user-facing result. |
| Pro play and refunds | Match packs and partial-refund logic exist | Resolve the timed settlement risk. Decide remake, role dispute, early departure, bounded day booking and optional debrief terms. |
| Coaching | Sessions and fixed-unit weekly and monthly plans exist. Group formats use a single buyer | Verify rebooking against a new price while preserving the old agreement. Decide tournament preparation, booking-linked drills, homework and renewal. There is no recurring billing. |
| Pause & Pick | Missing as proposed. Current review uses a participant-only recording link and written feedback. Media access still depends on the host | Decide whether private upload, file checks, storage, expiry, question, answer or skip, delayed reveal, drill and one follow-up belong in the pilot. |
| Money integrity | Simulated and incomplete | Resolve the two delivery risks above. Prove balance and recovery with independent provider evidence. |
| Reviews and support | Whole-pack review, independent decisions and safe player history tested | Rehearse manual appeals, individual removal, corrections and reviewer coverage before invitations. |
| Release controls | Game visibility switches and local scripts exist | Test selective game and service restrictions, continuity of existing orders, least-privilege migration and restored open obligations. |

## Operations and integrations

- [ ] **Devices.** [Mobile build](../mobile/build.js) without a configured API leaves marketplace connectivity unavailable in the native bundle. Test authorized HTTPS builds on Android and iOS, token persistence, restart, remote logout, background and reconnect, keyboard, accessibility, deep links and offline Training. Review credential storage before release.
- [ ] **External services.** [Google](GOOGLE-SIGNIN.md) and [push](NOTIFICATIONS.md) use local substitutes in these suites. Verify native return, permission denial, opt-out, delivery, routing and logout on real devices. Keep hosted Ask Aegi disabled pending consent and spending approval.
- [ ] **Release engineering.** Add repeatable checks for Rust, Node, mobile assets, migrations and both browser sizes. Existing manual iOS workflows do not cover this matrix. Refresh stale startup, migration and environment notes. Rehearse backup restore, retention, rollback, load, alerts, least-privilege roles and incident response in isolation. [Launch checklist](LAUNCH.md#L134) · [Deployment notes](DEPLOY.md)
- [ ] **Pilot readiness.** Confirm permitted games and services, age, privacy and grievance procedures, staffing, provider readiness and game-specific approvals. Define privacy-preserving booking, completion, refund and repeat-use measures without team tracking. Hosting, public invitations, live payments and deployment require separate owner authorization.

## Handoff

Claude CLI reviewed frontend navigation, booking and trust, and payments before hitting its usage limit. Codex completed the local audit, approved fixes, Account, dashboard and Booking requests. After the Screen 18 quota limit, Claude CLI contributed the layouts, test suites, code reviews and visual reviews for Screens 19–22. Claude also contributed Screen 21 and 22 server changes. Codex integrated the changes and ran the checks. Codex completed Screen 25 independently at the owner’s request. See the [latest handoff](../HANDOFF.md) for verification status.
