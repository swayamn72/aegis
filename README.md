# Aegis

A game-neutral onboarding prototype for players, coaches and pros. Pick a goal, play style and usual time, then choose a player tag and one of four Aegi mascots. Saved profiles can be edited.

## Web

Use stable Rust with Cargo (tested with Rust 1.95). From the repository root, run `cargo run` and open [Aegis on localhost](http://127.0.0.1:4173). The Rust server serves the files in `web/` and handles `GET` and `PUT` at `/api/profile`. A browser cookie identifies a local JSON file in `.aegis/`.

Run `cargo test` to check profile validation and HTTP behavior. Run `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` before submitting changes.

## Android and iOS

Use Node.js 22 and npm. Run `npm ci` at the repository root, then `npm run sync` after changing web assets or Capacitor plugins. The native apps share the web screens and use Capacitor Preferences for local profiles. They work offline.

- **Android** — Install Android Studio, JDK 21 and Android SDK 36. Run `npm run android` to sync and open the project. For a debug APK on Windows, set `ANDROID_HOME`, run `npm run sync`, then run `.\gradlew.bat assembleDebug` from `android/`. The output is `android/app/build/outputs/apk/debug/app-debug.apk`.
- **iOS** — On a Mac with Xcode 26, run `npm run ios`. Select the App scheme and an iPhone simulator, then press Run. Swift Package Manager resolves the native dependencies. A physical device requires a signing team.

## Data and scope

Profiles are local to each browser or mobile app installation. A tag is a display name. Accounts, cross-device sync, matchmaking and paid bookings are future work. No game selection is required during setup.
