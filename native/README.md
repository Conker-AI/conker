# Conker native shell

One [Tauri 2](https://tauri.app) project that builds an Android APK and a Windows app. It is a
window onto your own Conker server, not a second copy of Conker: the app ships one small page
(Connect) and then shows the dashboard your server serves, so the interface is always your
server's version.

## How it works

- **First launch.** The Connect page asks for the server address. The app accepts https only,
  reduces what you typed to `https://host[:port]`, and checks that a Conker server answers there
  (`GET /health` is 200 and `/manifest.webmanifest` has `"name": "Conker"`). Then it saves the
  address and loads it.
- **Later launches.** It checks the saved server and loads it. If it can't be reached you get
  "Can't reach your server. Is Tailscale on?" with Retry and Change server.
- No address is built in. The only thing the app stores is that one address
  (`server.txt` in the app's own folder).

## Security rules

These are the reason the shell exists as it does. Change one only with a test that shows why.

1. **https only.** No plain http (Android: `usesCleartextTraffic` is false in debug builds too)
   and no way to skip a certificate error.
2. **One origin.** The window only loads the Connect page and the saved server's origin. Every
   other link opens in the system browser; other schemes (`javascript:`, `file:`, `data:`,
   `intent:` and so on) are dropped. `src-tauri/src/navigation.rs`.
3. **No commands for server pages.** The three app commands (`saved_server`, `connect`,
   `forget_server`) are listed in `build.rs`, which puts them behind Tauri's permission system,
   and `capabilities/connect.json` grants them to the local page only. There is no `remote`
   block, and none may be added.
4. **Only the address is stored.** No passwords, no tokens. Signing in happens between the web
   view and your server, as in a browser. Android: `allowBackup` is false and nothing is copied
   to the cloud or to a new phone.
5. **The address is checked in Rust** (`src-tauri/src/address.rs`): scheme, host, port, no
   `user:password@`, and path, query and fragment are dropped. The saved file goes through the
   same check every time it is read.

## Build

You need Rust, the Tauri CLI and, for Android, Android Studio (SDK, NDK and its bundled JDK).

```sh
cargo install tauri-cli --version "^2" --locked
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
cd native/src-tauri
```

**Checks** (CI runs these on every change under `native/`):

```sh
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

**Windows app:**

```sh
cargo tauri build --no-bundle        # target/release/Conker.exe
```

The exe needs the WebView2 runtime, which Windows 11 has. `cargo tauri build` without
`--no-bundle` also makes an installer (it downloads NSIS the first time).

**Android APK** (debug-signed, for your own phone). Set the three paths for the command only;
the values below are the usual places on Windows:

```sh
export JAVA_HOME="C:\Program Files\Android\Android Studio\jbr"
export ANDROID_HOME="$LOCALAPPDATA\Android\Sdk"
export NDK_HOME="$ANDROID_HOME\ndk\<version>"
cargo tauri android build --apk --debug --target aarch64
# gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

`--target aarch64` is every current phone; add `--target x86_64` for an emulator. Without
`--target` the APK carries all four processor types and is four times the size.

`src-tauri/gen/android` is the Android Studio project Tauri generated. It is committed because
the manifest and Gradle changes in it (no backup, no plain http, microphone permission) are part
of the app.

## Install the APK

Copy the APK to the phone and open it, or with the phone connected by USB:
`adb install -r app-universal-debug.apk`. Android asks once to allow installing from that
source. A debug-signed APK cannot be updated by a release-signed one later: uninstall first.

## Test double

To try the shell on an emulator without a real server, `test-double/serve.py` is a stand-in that
speaks plain http on this machine. A normal build refuses it, so build with the `test-double`
feature, which additionally accepts `http://` to `127.0.0.1`, `10.0.2.2` and `localhost` and
nothing else. It does not compile in a release build, and it must never be handed to anyone.

```sh
python ../test-double/serve.py 8765
ORG_GRADLE_PROJECT_conkerTestDouble=true cargo tauri android build --apk --debug --target x86_64 --features test-double
# in the app, connect to http://10.0.2.2:8765
```

The double's page shows whether an app command from a server page was refused (it must be), and
has a link to another site, a file picker, a download and a microphone button to try. It also
reports the command result back to the double, so the double's log shows it. The microphone
needs a secure page: run `adb reverse tcp:8765 tcp:8765` and connect to `http://localhost:8765`
instead. On Windows, `cargo build --features test-double` and connect to `http://127.0.0.1:8765`;
`serve.py 8765 --self-drive` also makes the page open a "new window" by itself, which must load
in the same window.

## Known gaps

- **Changing a server that works.** "Change server" only shows when the saved server can't be
  reached. Otherwise clear the app's storage (Android) or delete `server.txt` (Windows).
- **Downloads on Android.** The Android web view has no download handler, so saving a file from
  Conker does nothing there (checked on an emulator). Choosing a file to upload works.
- **Camera.** Not requested on Android. The microphone is (Android asks first); voice typing
  still depends on what the web view itself supports.
- **Notifications.** No push or system notifications; installing the web app from a browser has
  those, the shell does not yet.
- **Sign-ins that leave your server** (an account you connect on another site) open in the
  system browser and do not come back into the app.
- **A server on home Wi-Fi without Tailscale, on Android 17.** Android 17 blocks an app from
  reaching addresses on the local network until the owner allows it. The app does not ask.
  Debug builds can be allowed by hand in the app's permissions; a release build will need the
  permission declared and a prompt. Through Tailscale this does not apply (a VPN is not the
  local network). Not tried on a device.
- **Private certificate authorities.** The server check trusts the public web roots only, so a
  server whose certificate comes from your own CA is refused even if the device trusts it.
  Tailscale's https certificates work.
- **Releases.** There is no signing key, release build or store listing yet, and no installer
  in CI. Both builds above are made by hand.
