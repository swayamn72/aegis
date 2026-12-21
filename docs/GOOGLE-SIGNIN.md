# Google sign-in

Off by default. Players and coaches can create an account with Google, link Google to
an existing account, and confirm account deletion or new recovery codes with Google.

## Turning it on (owner)

1. In [Google Cloud Console](https://console.cloud.google.com/) create a project for Aegis.
2. Set up the OAuth consent screen (Google Auth Platform): external audience, app name,
   support email, and links to the hosted home, privacy and terms pages. Aegis asks only
   for the `openid` scope.
3. Create an OAuth client of type **Web application**. Use this one client for the website
   and the phone apps, because the server completes the sign-in for both.
4. Add the authorised redirect URI `https://<your domain>/auth/google/callback`.
   For testing on this computer also add `http://localhost:4173/auth/google/callback`.
5. Set these on the server. Never commit the secret.

| Variable | Value |
|---|---|
| `AEGIS_GOOGLE` | `on` (`off` is the default; `fake` is for local tests and needs `AEGIS_LOCAL_HTTP=1`) |
| `AEGIS_GOOGLE_CLIENT_ID` | the client ID ending in `.apps.googleusercontent.com` |
| `AEGIS_GOOGLE_CLIENT_SECRET` | the client secret |
| `AEGIS_PUBLIC_URL` | the site origin, for example `https://aegis.example`, no trailing slash |

For a local test with real Google, set `AEGIS_PUBLIC_URL=http://localhost:4173` with
`AEGIS_LOCAL_HTTP=1` and open the site at `http://localhost:4173`, not `127.0.0.1`.
Apply migration 0024 and rerun `scripts/db-roles.sql` before switching it on.

## How it works

- The server runs the OpenID Connect code flow with PKCE, state and nonce. No Google script
  loads in the page, so the content policy is unchanged.
- The tab or app that starts keeps a secret (`binding`). The callback gives a one-time
  ticket to whichever browser finished with Google. Completing needs both. Attempts last 10 minutes.
- Aegis stores a SHA-256 of Google's account ID. No email address, name or picture.
- A first sign-in still asks for a username, 18+ date of birth and the terms, and issues
  recovery codes. The account has no usable password until a recovery code sets one.
- Accounts are never matched automatically. Linking needs a signed-in session and the password.
- A recovery reset removes a linked Google account, unless the account was created with Google.
- A Google confirmation replaces the password for 10 minutes, on that session only.

## Phone apps

Google blocks sign-in inside app web views. The app opens the system browser and returns
through `app.aegis.play://google`. This needs a hosted server (`AEGIS_API_URL`) and has
not been tested on a device yet. Before an App Store release, check Apple's guideline 4.8:
apps with a third-party login must usually offer an equivalent private option, such as
Sign in with Apple.

## Checks

`scripts/check-market.ps1 -Test google` covers sign-up, sign-in, the app return, linking,
recovery, suspension, confirmation and deletion with a local stand-in for Google.
