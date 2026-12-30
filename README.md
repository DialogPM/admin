# Dialog Admin

The operator panel for a [Dialog](https://dialog.pm) server: a desktop app for Windows, macOS
and Linux that shows how your server is doing and lets you moderate it. It works with any
Dialog server you run yourself ([DialogPM/backend](https://github.com/DialogPM/backend)).

What it shows and does:

- accounts and devices: totals, new registrations, how many stay after 7 and 30 days
- calls, the TURN relay and push notifications, and how people rated their calls
- storage: what attachments take up, per account and in total
- server health: version, uptime, backups, the recent log
- moderation: reports, bans, usernames, notices to all users
- server settings that can change without a restart (registration open or closed, limits)

What it can never show: messages, who talks to whom, group members, contacts or IP addresses.
The server does not have them, so neither does the panel. Dialog stays end-to-end encrypted.

## Why a desktop app and not a web page

There is no admin password on the server and no login page on the internet to attack. The app
creates an Ed25519 key on your computer and signs every request with it; the server only
knows the public key. The private key is stored encrypted with your password (Argon2id +
AES-256-GCM), never leaves the app and is never shown.

## Install

Download the installer for your system from the
[latest release](https://github.com/DialogPM/admin/releases/latest):

| System | File |
|---|---|
| Windows | `Dialog-Admin-windows-x64-setup.exe` |
| macOS (Apple silicon and Intel) | `Dialog-Admin-macos-universal.dmg` |
| Linux | `Dialog-Admin-linux-x86_64.AppImage`, or the `.deb` / `.rpm` |

The Windows and Linux installers are not code-signed, so Windows asks once whether to run
the installer ("More info", then "Run anyway").

## Connect it to your server

1. Open the app. It starts on the official Dialog server: press **Change**, choose "Another
   server" and enter the address of yours (`https://chat.example.org`). Then choose a
   password. The app creates the key and shows its **public key**.
2. On the server, add that public key to `.env` and restart the server:

   ```
   CHATAPP_ADMIN_PUBLIC_KEYS=<the public key>
   ```

   Several keys (one per admin or computer) are separated by commas. Removing a key and
   restarting takes its access away. While the variable is empty, every `/v1/admin/...`
   address of the server answers 404, as if it did not exist.
3. Back in the app, continue. From now on it asks for the password when it starts.

The server can be changed on the unlock screen and in the app's settings, and the address
you entered stays saved. The same key works with every server that lists its public key.

## Updates

The Windows setup program, the AppImage and the macOS app look for a newer release when they
start and every few hours. A newer version shows a banner; nothing is downloaded or installed
until you press "Install and restart", and an update is accepted only when it carries the
publisher's signature. The `.msi`, `.deb` and `.rpm` packages are updated by hand, from the
release page.

## The API

Everything the app shows comes from the server's admin API, described in
[docs/ADMIN-API.md](docs/ADMIN-API.md) (the code is in `server-rs/src/admin/` of the server).
You can use it from tools of your own with the same signed requests.

## Build it yourself

Needs Node 22 with pnpm, Rust, and the
[system packages of Tauri 2](https://tauri.app/start/prerequisites/).

```
pnpm install
pnpm tauri build        # installers in target/release/bundle/
pnpm dev:mock           # the interface in a browser, with made-up data and no server
```

### On an Android phone

The panel also fits a phone's screen, and the same code builds as an Android app. There is no
Android file in the releases yet: build it yourself, with the Android SDK and NDK installed
and a JDK 21 as `JAVA_HOME`.

```
pnpm tauri android build --apk --target aarch64            # release package, unsigned
pnpm tauri android build --debug --apk --target aarch64    # installs as it is, for trying out
```

The packages are in `src-tauri/gen/android/app/build/outputs/`. A release package has to be
signed before a phone installs it: put a `keystore.properties` with `keyAlias`, `password` and
`storeFile` in `src-tauri/gen/android/` and the build signs it. The admin key is kept as on a
computer: sealed with your password, in the app's private storage, and left out of backups.
The Android app does not update itself.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md); a first pull request asks you to sign the [CLA](CLA.md).

## License

AGPL-3.0-only, see [LICENSE](LICENSE). Offered as it is; requests are welcome as issues and
are answered as time allows.
