# Aegis

A game-neutral training companion and coaching marketplace preview. Pick a goal, play style, usual time, tag and mascot. Today opens your personalized schedule. My week shows progress. Homework accepts coach codes. Ask Aegi offers three conversations per local day with up to six replies each. Open Coaches to browse or sign in.

## Web

Use stable Rust with Cargo (tested with Rust 1.95). For the full preview on Windows with PostgreSQL 18 installed, run the following from the repository root in PowerShell.

```powershell
. .\scripts\local-postgres.ps1
cargo run --locked
```

Open [Aegis on localhost](http://127.0.0.1:4173). The helper starts an isolated development cluster on port 55483. Other environments can supply DATABASE_URL to a separate PostgreSQL database with btree_gist available. SQLx migrates on startup by default, but [production releases](docs/LAUNCH.md#roles-and-releases) should run `aegis migrate` as owner and set `AEGIS_AUTO_MIGRATE=0` for the server and admin CLI to check the schema without DDL. AEGIS_LOCAL_HTTP=1 is for loopback HTTP only. Use secure cookies and TLS outside local development. Without DATABASE_URL the local training preview uses files in .aegis and the marketplace is unavailable.

Run `cargo test --locked`, `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings`. Use Node 22 and `npm ci`, then `npm test`. For browser checks install the test browser with `npx playwright install chromium --only-shell` and run `npm run test:web` against the local server. On Windows after cargo build, `powershell.exe -NoProfile -File .\scripts\check-market.ps1` uses a disposable database in the isolated cluster.

Marketplace limits use fixed windows per server process and reset on restart. Set positive integers for registration attempts per IP (`AEGIS_REGISTER_PER_HOUR=5`), login attempts including failures per IP and per username (`AEGIS_LOGIN_PER_15_MIN=10`), and combined apply, request, respond and post actions per IP and per session (`AEGIS_WRITES_PER_MIN=60`). These are the defaults. HTTP 429 includes `Retry-After` in seconds. The socket peer supplies the IP unless `AEGIS_TRUST_PROXY=1`. Enable this only behind a trusted proxy that alone can reach the server and appends the client IP as the rightmost `X-Forwarded-For` entry.

## Android and iOS

Use Node.js 22 and npm. Run `npm ci` at the repository root, then `npm run sync` after changing web assets or Capacitor plugins. The native apps share the web screens and use Capacitor Preferences for local profiles. They work offline.

- **Android** — Install Android Studio, JDK 21 and Android SDK 36. Run `npm run android` to sync and open the project. For a debug APK on Windows, set `ANDROID_HOME`, run `npm run sync`, then run `.\gradlew.bat assembleDebug` from `android/`. The output is `android/app/build/outputs/apk/debug/app-debug.apk`.
- **iOS** — On a Mac with Xcode 26, run `npm run ios`. Select the App scheme and an iPhone simulator, then press Run. Swift Package Manager resolves the native dependencies. A physical device requires a signing team.

## Data and scope

Training records are per browser or installation. The marketplace account is separate and supports both player and coach roles. Set AEGIS_API_URL to the HTTPS origin of the Rust server before syncing a connected mobile build. Without it, mobile runs offline training only. Native sign-in tokens last in memory until app restart. Web reminders need an open tab. Native reminders depend on OS permission and scheduling.

The local intent classifier handles practice questions and proposes schedule changes. For optional Claude replies set ANTHROPIC_API_KEY on the server only, sign in when using PostgreSQL, and opt in under Ask Aegi. AEGIS_CLAUDE_MODEL overrides the model. AEGIS_DAILY_CALLS caps total cloud attempts per UTC day (default 100). Do not put credentials in the web bundle.

See [HANDOFF.md](HANDOFF.md) for operator review, verification, privacy boundaries and limitations. There is no live payment processing.
