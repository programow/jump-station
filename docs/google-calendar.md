# Building with Google Calendar

Jump Station opens the system browser for Google sign-in. Each user chooses their own Google accounts. The native app requests read-only access to events and the calendar list, then saves each refresh token in the OS credential store under `com.programow.jumpstation.google-calendar`. Disconnecting removes that account’s saved token from this app. Personal tokens and connected-account lists are never bundled.

## Maintainer setup

Provision the Google **Desktop app** OAuth client JSON from Jump Station’s production project (`jumpstation-517023`) on the build machine before compiling. Place it at `~/.config/jump-station/google-oauth-client.json` with owner-only permissions, or set `JUMP_STATION_GOOGLE_OAUTH_CLIENT_FILE` to the absolute path of a protected copy. In CI, write the private build secret to a temporary file and point that variable at it. Never commit the download.

Cargo embeds the desktop client ID and desktop client secret in the native executable so people installing the app can sign in directly. Installed apps cannot keep embedded credentials confidential. The browser flow uses PKCE, a random state, and an ephemeral loopback callback. The frontend receives account names and agenda data. Google’s OAuth project controls consent-screen branding, test-user access, and publishing status.

Release builds require the configured desktop client. Development builds can run other features without it and show a configuration error if Calendar sign-in is attempted.

## Moving from Maestro

Versions through 0.1.6 used the Maestro OAuth client. After upgrading, reconnect each existing calendar account once in Settings to authorize the Jump Station client. New connections use offline access so the app can refresh credentials. The project uses an external production audience. Until Google approves the sensitive event-reading scope, Google may show an unverified-app warning and enforce its unverified-user cap. Workspace administrators can also restrict access.
