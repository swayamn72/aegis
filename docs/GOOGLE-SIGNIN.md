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
   For the Carbon preview register `http://localhost:4188/auth/google/callback` exactly.
   The default server uses port 4173, which needs its own redirect URI if you use it.
5. Set these on the server. Never commit the secret.

| Variable | Value |
|---|---|
| `AEGIS_GOOGLE` | `on` (`off` is the default; `fake` is for local tests and needs `AEGIS_LOCAL_HTTP=1`) |
| `AEGIS_GOOGLE_CLIENT_ID` | the client ID ending in `.apps.googleusercontent.com` |
| `AEGIS_GOOGLE_CLIENT_SECRET` | the client secret |
| `AEGIS_PUBLIC_URL` | the site origin, for example `https://aegis.example`, no trailing slash |

## Local Carbon preview

In Google Auth Platform, add your test account under Audience if you are testing with
an external audience. Download the Web application client JSON and save it privately
outside the repository, for example in `%LOCALAPPDATA%\Aegis\google-client.json`.
Keep the file and the secret out of chat, version control and the browser bundle.

After building with `cargo build --locked`, use the following commands from the Aegis
folder. The first checks the client type and registered callback locally. Stop the old
preview before running the second. The script uses the seeded development database
and keeps payments off. If several previews exist, specify `-DatabaseName`.

```powershell
.\scripts\start-carbon.ps1 -GoogleClientFile "$env:LOCALAPPDATA\Aegis\google-client.json" -CheckOnly
.\scripts\start-carbon.ps1 -GoogleClientFile "$env:LOCALAPPDATA\Aegis\google-client.json"
```

Open [Sign in](http://localhost:4188/#signin) in your normal browser. Keep using
`localhost` throughout. The tab needs access to the same session storage after
the redirect. Only the `openid` scope is requested. Existing players should sign
in with their password first and link Google in Account to keep the same profile.

For general setup see [Google's consent screen guide](https://developers.google.com/workspace/guides/configure-oauth-consent)
and [web server OAuth guide](https://developers.google.com/identity/protocols/oauth2/web-server).
For a role-separated deployment, run the current migrations and reapply the grants
pass in `scripts/db-roles.sql`.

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
