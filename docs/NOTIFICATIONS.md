# Notifications

Off by default. When on, players and coaches can get alerts while Aegis is closed: new
requests and bookings, answers, cancellations, time changes, recordings, feedback, messages,
teammate requests, open slots, and a reminder about an hour before a session. Each person
turns them on per device, from the bell on Home, after sending a booking request, or on the
coach requests page. Alerts name the other person but never include message text.

### Where an alert opens

| Event | `open` value | Destination |
|---|---|---|
| New teammate request | `teammates` | Inbox → Incoming |
| Request accepted or teammate message | `team_chats` | Inbox → Chats |
| Booking and other marketplace events | `sessions` | Bookings |

The destination contains no person or conversation ID. Older team alerts all carried `teammates`, so they open Incoming. Recruit still opens the board. Opening a chat list leaves messages unread until the player opens the conversation. The browser worker focuses an existing app tab or opens an app link. Policy pages cannot handle taps.

Explore reads the signed-in account’s activity flag. Recruit uses the lists it already loaded. A dot on Inbox indicates pending requests or unread chats in the visible list. A focused browser receives a refresh signal for team alerts. The dot also refreshes on return to a visible tab. Neither refresh opens a conversation. An offline refresh leaves the last known state in place.

Run `push` through the disposable test harness for local substitutes, `entry-routes` and `entry-controls` in Edge, `inbox-activity` for the flag and `node --test tests/alert-navigation.test.js` for the worker. Test foreground, background and cold starts on authorized devices before release.

## Turning it on (owner)

Apply migration 0025, rerun `scripts/db-roles.sql`, then set `AEGIS_PUSH=on` and at least one
of the services below. Keep every key file outside the repository and readable only by the
service account. The server refuses to start if a key is missing or unreadable.

| Service | Needs | Settings |
|---|---|---|
| Browsers | Nothing paid. Make a key once with `aegis push-key FILE` and back it up; replacing it makes people turn alerts on again. | `AEGIS_PUSH_VAPID_FILE`, `AEGIS_PUSH_CONTACT` (a `mailto:` or `https://` contact for the push services) |
| Android | A free Firebase project | `AEGIS_PUSH_FCM_FILE` (service account JSON) |
| iPhone app | Apple Developer Program | `AEGIS_PUSH_APNS_FILE` (`.p8` key), `AEGIS_PUSH_APNS_KEY_ID`, `AEGIS_PUSH_APNS_TEAM_ID`; add `AEGIS_PUSH_APNS_SANDBOX=1` for builds run from Xcode |

**Android build.** In Firebase add an Android app with the package `app.aegis.play`, save
`google-services.json` as `android/app/google-services.json` (ignored by git), then run
`npm run sync` and build. Without that file the app hides the switch, because asking for a
token would crash it.

**iPhone build.** In Xcode add the Push Notifications capability to the App target. It is not
in the project because a free Apple account cannot sign an app that has it. Without it the
switch shows an error on iPhone if the server has an Apple key.

Browser alerts need HTTPS (or localhost). On iPhone, Safari only offers them after the site is
added to the Home Screen as a web app, which Aegis does not support yet.

## How it works

- Triggers in migration 0025 queue an alert in the same transaction as the change. Only
  accounts with a registered device get rows. The person who made the change is skipped where
  the server names them (`aegis.actor`); otherwise both people in the booking are told.
- One worker per server instance checks every 3 seconds. It claims rows with a lease, checks
  that the booking still applies, and sends. Failures are retried up to 5 times within an hour,
  and only when no device received the alert.
- A device belongs to one sign-in. Signing out, removing a device, a password reset or a
  suspension stops alerts there. Uninstalled apps are forgotten when the service reports them.
- A chat alerts at most once a minute. At most 10 devices per account. Queue rows last a day.
- Browser alerts are encrypted for that browser, and only known push services are contacted.
  Google and Apple can read the short text of alerts to their own phone apps.

## Checks

`scripts/check-market.ps1 -Test push` runs everything against a local stand-in for the three
services with throwaway keys. `cargo test -- --ignored` also contacts Apple with a made-up key
to confirm HTTP/2. Neither proves delivery to a real phone.
