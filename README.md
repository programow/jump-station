# Jump Station

A keyboard-first macOS overlay for your pull requests, meetings, authenticator codes, local music, soundscapes, and Bluetooth devices.

[Download for macOS](https://github.com/programow/jump-station/releases/latest/download/Jump-Station-macOS-universal.dmg) · [Release notes](https://github.com/programow/jump-station/releases/latest)

## First launch

Drag **Jump Station.app** into Applications and open it once. Jump Station then starts automatically when you sign in to your Mac. On macOS 13 and later you can manage it in **System Settings → General → Login Items**.

Open **Jump Station.app**. First choose the shortcut that shows and hides the overlay. The default is **⌘⇧X**. Click the key combination to record a different one. If another app owns the shortcut, you can choose another or open Jump Station from the menu bar.

Next, setup detects GitHub CLI and the active GitHub login. If needed, **Install GitHub CLI** downloads a checksum-verified copy into the app’s data directory without administrator access. **Sign in to GitHub** opens the CLI’s browser login through Terminal.

Jump Station has one personal workspace. Select the GitHub organizations you want to follow. Selecting an organization opens a searchable list. Check the repositories whose pull requests you want to see, or choose **Follow all repositories** to include current and future repositories. You can change these choices in Settings. They apply to Home, My PRs, and Friends’ PRs, including pinned items. You can also enter an organization name if you're an outside collaborator.

Use **Add Google account** to sign in through your browser. Repeat for additional calendars. Setup can be completed without connecting either service. Revisit **Settings** to change organizations, manage Google accounts, set the refresh interval, or change the global shortcut.

## Import authenticator codes

Choose **Import QR code** in the empty Home widget or at the top right of the **Authenticator** page. On Mac, this opens the camera preview. Hold the QR code in view until it is recognized. For a multi-page Google export, scan each page.

To use screenshots, choose **Import QR image from file…** below the preview and select one or more PNG or JPEG images. This option also works when camera access is denied or no camera is connected.

Both methods process QR codes locally.

- **Google Authenticator exports** can contain several accounts in one QR code. If Google splits the export across several QR codes, save an image of each page and select them together.
- **Standard setup QR codes** from other apps and services work when they contain a time-based (`otpauth://totp`) or counter-based (`otpauth://hotp`) account.

The QR can be tilted or surrounded by other content. Keep all four corners visible. If a scan fails, move closer so the squares are sharp, or change the angle to reduce glare.

Home hides the digits each time you open the overlay or return to Home. Click an account or press Enter on it to copy its code. Use the eye in the widget header to show or hide the digits.

## Keyboard

| Shortcut | Action |
| --- | --- |
| ⌘⇧X | Show or hide Jump Station |
| Tab / Shift+Tab | Next / previous page |
| 1–7 | Open a page directly |
| W / Shift+W on Home | Next / previous widget |
| Arrow keys | Move between items or actions |
| Enter | Activate the focused control |
| Space | Play or pause the current local track, or the selected soundscape when no track is loaded |
| Esc | Hide the overlay |

When you close the overlay on macOS, its Dock icon disappears. Jump Station keeps running in the menu bar, where you can choose **Open Jump Station** or **Quit Jump Station**. Drag the thin strip above the tabs to move the overlay. The next summon restores its position. Music and soundscapes continue when you switch pages or hide the window.

## macOS distribution

Jump Station checks for updates at startup. When Home offers **Install & restart**, select it to apply the signed update. **Settings → Version** shows the installed version. Choose **Check for updates** to check manually, then **Install & restart** when an update is available.

The release workflow produces a signed, notarized DMG for Apple silicon and Intel. See [macOS distribution](docs/macos-release.md) for the build, signing settings, and download instructions.

## Development

Install Bun, Rust, and the Xcode Command Line Tools on macOS. The installed application handles its own runtime dependencies. The build uses its own app bundle ID, data directory, and Keychain entries.

```sh
bun install --frozen-lockfile
bun run tauri:dev
```

For a distributable build, provision the desktop OAuth client and run the bundle command.

```sh
bun run tauri:build --bundles app
```

The application bundle is written to `src-tauri/target/release/bundle/macos/Jump Station.app`. Maintainer instructions for the desktop OAuth client are in [Google Calendar setup](docs/google-calendar.md).

```sh
bun run lint
bun run typecheck
bun run test
cargo test --locked --manifest-path src-tauri/Cargo.toml
```
