# Opal Dashboard setup

## 1. GitHub Pages
In the Opal repository, open **Settings → Pages** and choose **Deploy from a branch**, branch `main`, folder `/docs`. Save.

The dashboard URL will be `https://peepo-peepy.github.io/Opal/`.

## 2. Dashboard API on Altare
The dashboard API runs inside the existing Opal Node process. It uses a short-lived one-time OAuth exchange ticket and a signed browser session token, so it does not depend on third-party cookies. Set these environment variables in Altare:

- `CLIENT_SECRET`: Discord application's OAuth2 client secret.
- `DASHBOARD_ORIGIN`: `https://peepo-peepy.github.io` (origin only; no trailing slash or repository path).\n- `DASHBOARD_URL`: `https://peepo-peepy.github.io/Opal/` (full GitHub Pages site URL, including `/Opal/`).
- `DASHBOARD_REDIRECT_URI`: `https://YOUR-ALTARE-APP-DOMAIN/api/auth/callback`.
- `DASHBOARD_SESSION_SECRET`: a long random secret (at least 32 random characters).
- `PORT`: use the port required by Altare, if it does not inject one.

Keep `DISCORD_TOKEN` and `CLIENT_SECRET` private. Never put them in the dashboard folder or GitHub Pages.

## 3. Discord OAuth2
In Discord Developer Portal → your Opal application → OAuth2, add the exact value of `DASHBOARD_REDIRECT_URI` to **Redirects**. The dashboard login requests only `identify` and `guilds`; it does not need a bot token in the browser.

## 4. API URL
Edit `docs/config.js` and replace `https://YOUR-ALTARE-APP-DOMAIN` with the public HTTPS base URL of the Opal service on Altare. Do not include a trailing slash.

## 5. Permissions and data
Users only see servers where Opal is installed and where their Discord account has Manage Server, Administrator, or server-owner access. The API checks that permission again for each settings/roles request. Prefix settings are stored in `database/server-settings.json` on the Altare host; make sure the host keeps the app's files between restarts.

The roles page is read-only in this first version. The prefix setting is stored per server; existing prefix command handlers must read this settings file to apply prefixes to message commands.
