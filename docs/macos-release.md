# macOS distribution

The **macOS release** workflow builds one DMG for Apple silicon and Intel. It verifies the Developer ID signature and stapled notarization ticket on both Jump Station.app and the disk image before uploading the installer.

## GitHub configuration

In **Settings → Environments → macos-release**, add the following environment secrets. The environment accepts the `main` branch and `v*` tags. Restrict who can change release workflows and create release tags. A required environment reviewer can approve access to signing credentials before a job runs.

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | Base64-encoded Developer ID Application .p12 export, including the private key |
| `APPLE_CERTIFICATE_PASSWORD` | Password used to export that .p12 |
| `APPLE_SIGNING_IDENTITY` | Full certificate name, including the Developer ID Application prefix and team ID |
| `APPLE_API_KEY_CONTENT` | Base64-encoded contents of the App Store Connect team API .p8 key |
| `APPLE_API_KEY_ID` | ID of that API key |
| `APPLE_API_ISSUER` | Issuer ID for that team API key |
| `TAURI_SIGNING_PRIVATE_KEY` | Jump Station’s Tauri updater private key, paired with the public key embedded in tauri.conf.json |
| `GOOGLE_DESKTOP_OAUTH_JSON` | The original desktop client JSON, as JSON text |

The Google secret supplies the build input described in [Calendar setup](google-calendar.md). A distributed desktop OAuth client is recoverable from the binary. Each user authorizes their own Google accounts. Apple signing material is confined to the signing step and excluded from the installer and workflow artifact.

## In-app updates

The release workflow publishes the universal `.app.tar.gz`, its Tauri signature, and `update.json` alongside the installer. The manifest is attached last. Both Mac architectures use the same signed archive. Jump Station checks the latest release at startup and offers **Install & restart** on Home and in Settings. Settings also has a manual check. Versions distributed before the updater was added need one manual installation.

Keep a backup of the updater private key outside the repository. Existing installations verify each update using the public key bundled with their version.

## Build and download

Run **Actions → macOS release → Run workflow** on `main`, or use:

```sh
gh workflow run release.yml --ref main --repo programow/jump-station
gh run list --workflow release.yml --repo programow/jump-station
gh run download RUN_ID --name Jump-Station-macOS-universal --repo programow/jump-station
```

Each successful run keeps its DMG under **Artifacts → Jump-Station-macOS-universal** for 14 days. Downloading a workflow artifact requires a GitHub login and read access to the repository.

To offer a public download on the Releases page, publish a GitHub Release for a tag such as `v0.1.0` at a commit on `main`. The tag must match the version in `src-tauri/tauri.conf.json`. The workflow attaches the same verified DMG to that release. A public repository’s release asset can be downloaded without a GitHub account. A private repository’s release assets require repository access.

After changing signing credentials, run a manual build first. The signing step reports the missing secret name or the failed verification command. For a rejected DMG, use the submission ID with Apple’s notarytool to retrieve the notarization log.
