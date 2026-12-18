# Google, Twitch and Kick setup

This guide is for the operator of [fanfold.antihype.best](https://fanfold.antihype.best/). Creators can [sign up](http://127.0.0.1:4320/#account) or [preview a CSV](partnerships.md#preview-a-csv) without creating a developer app.

Set up any of [Google and YouTube](#google-and-youtube), [Twitch](#twitch) or [Kick](#kick), then [enable the provider](#enable-the-provider). Sign-in and channel statistics require separate consent. A creator can sign in with one provider and import a private report from another.

## Before you start

Use **Fanfold** as the display name where available. Enter the [homepage](https://fanfold.antihype.best/) and [privacy policy](https://fanfold.antihype.best/privacy) in each console.

| Field | Production value |
| --- | --- |
| Homepage | `https://fanfold.antihype.best/` |
| Privacy policy | `https://fanfold.antihype.best/privacy` |
| Google authorized domain | `antihype.best` |

Enter the real operator name and a monitored support email in the provider forms. Verify the [public contact](https://fanfold.antihype.best/privacy#operator) before requesting review. The server shows a missing-contact notice until the operator supplies an address. Complete any required provider review before launching.

**Copy each callback into the provider console.** Use the exact HTTPS URL including its path, without a trailing slash. Each sign-in callback also handles registration and linking an existing account.

## Google and YouTube

1. [Create a Google Cloud project](https://console.cloud.google.com/projectcreate) or select one. Keep that project selected. If a link opens the project picker, select your project and find the named page under **Google Auth Platform**.
2. Open [Branding](https://console.cloud.google.com/auth/branding). Choose **Get started** if prompted. Enter the app name, user support email and developer contact. For a public service choose **External**. Add `antihype.best` under **Authorized domains**, then the homepage and privacy links above. A project owner or editor can [verify domain ownership](https://search.google.com/search-console) for [Google review](https://support.google.com/cloud/answer/13464321).
3. In [Audience](https://console.cloud.google.com/auth/audience), add the Google accounts testing YouTube imports under **Test users → Add users**.
4. For reports, check the [YouTube developer policies](https://developers.google.com/youtube/terms/developer-policies), then enable [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) and [YouTube Analytics API](https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com).
5. In [Data Access](https://console.cloud.google.com/auth/scopes), choose **Add or remove scopes**. Use `openid` for [Google sign-in](https://developers.google.com/identity/openid-connect/openid-connect). The separate [YouTube report](https://developers.google.com/youtube/analytics/reference/reports/query) requests `https://www.googleapis.com/auth/youtube.readonly` and `https://www.googleapis.com/auth/yt-analytics.readonly`.
6. Go to [Clients](https://console.cloud.google.com/auth/clients) → **Create client → Web application**. Under **Authorized redirect URIs**, use **Add URI** twice. Leave JavaScript origins blank for this server flow.

**Google sign-in**

```text
https://fanfold.antihype.best/api/oauth/google/callback
```

**YouTube statistics**

```text
https://fanfold.antihype.best/api/partners/stats/youtube/callback
```

Choose **Create**. Save the client ID and secret securely. See Google’s [consent setup](https://developers.google.com/workspace/guides/configure-oauth-consent), [web client guide](https://developers.google.com/identity/protocols/oauth2/web-server) and [sensitive scope review](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification).

## Twitch

Verify your email and enable two-factor authentication in [Security and Privacy](https://www.twitch.tv/settings/security). [Register a Twitch application](https://dev.twitch.tv/console/apps/create). Pick a unique name, a category matching your service and **Confidential** as the client type. Under **OAuth Redirect URLs**, click **Add** after each entry.

**Twitch sign-in**

```text
https://fanfold.antihype.best/api/oauth/twitch/callback
```

**Twitch statistics**

```text
https://fanfold.antihype.best/api/partners/stats/twitch/callback
```

Choose **Create**. Open [Applications](https://dev.twitch.tv/console/apps) → **Manage**. Copy the client ID and select **New Secret** once. Generating another secret invalidates the previous one. See [Twitch registration](https://dev.twitch.tv/docs/authentication/register-app/).

Check the [Twitch Developer Services Agreement](https://legal.twitch.com/en/legal/developer-agreement/) before enabling reports. Fanfold uses the [authorization code flow](https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/) without extra scopes. Sign-in uses the [Twitch account ID](https://dev.twitch.tv/docs/authentication/validate-tokens/). Reports can use the [follower total](https://dev.twitch.tv/docs/api/reference/channels/#get-channel-followers) without requesting follower identities.

## Kick

Enable two-factor authentication in [Kick Security](https://kick.com/settings/security). Review the [developer terms](https://dev.kick.com/terms-of-service), open [Developer settings](https://kick.com/settings/developer) and create an app. Add the app name, description and **one shared redirect URL**.

```text
https://fanfold.antihype.best/api/oauth/kick/callback
```

Save the client ID and secret. Fanfold requests `user:read` for sign-in and `channel:read` separately for a [channel report](https://docs.kick.com/apis/channels). See Kick’s [app setup](https://github.com/KickEngineering/KickDevDocs/blob/main/getting-started/kick-apps-setup.md) and [OAuth flow with PKCE](https://docs.kick.com/getting-started/generating-tokens-oauth2-flow).

## Enable the provider

On the server, run this from the project root as the deployment user. It creates a private settings file outside the repository and leaves an existing file intact.

```sh
sh live/tools/enable-oauth.sh --init
```

Edit `$HOME/.config/fanfold/oauth.env` with file mode `600`. Supply a public contact email and at least one complete client ID and secret pair. Leave unused pairs empty. Use one unquoted value per line. Keep secrets out of chat, Git, screenshots and browser code.

```dotenv
FANFOLD_CONTACT_EMAIL=
FANFOLD_GOOGLE_CLIENT_ID=
FANFOLD_GOOGLE_CLIENT_SECRET=
FANFOLD_TWITCH_CLIENT_ID=
FANFOLD_TWITCH_CLIENT_SECRET=
FANFOLD_KICK_CLIENT_ID=
FANFOLD_KICK_CLIENT_SECRET=
```

The script sets `FANFOLD_PUBLIC_ORIGIN=https://fanfold.antihype.best` automatically. HTTPS Compose passes it to the app as `FANFOLD_ORIGIN`. Keep the file limited to the seven settings above.

**Exclude callback query strings from proxy and access logs.** They can contain authorization codes. Check the file locally on the server before applying it.

```sh
sh live/tools/enable-oauth.sh --check
```

After the check passes, apply the settings to the web service. This step can restart the web container.

```sh
sh live/tools/enable-oauth.sh
```

## Check sign-in and reports

1. For a new [account](http://127.0.0.1:4320/#account), enter a display name and handle, then choose **Sign up with** your provider. For an existing account, sign in first and open [My profile](http://127.0.0.1:4320/#partners/list) → **Sign-in methods → Link**. Matching email addresses never merge accounts.
2. [Sign in](http://127.0.0.1:4320/#account/login) again in another browser profile. Verify the handle. Keep another working sign-in method before unlinking a provider.
3. Under [Channel statistics](http://127.0.0.1:4320/#partners/list/stats), test import, refresh and deletion with your own channel. Check [what Fanfold keeps and how to revoke access](partnerships.md#connect-platform-statistics).

If a provider rejects the redirect, compare its registered URL with the matching callback above. If Google sign-in succeeds but reports fail, check the project’s two YouTube APIs, scopes and test users.
