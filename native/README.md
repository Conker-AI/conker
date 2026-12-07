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
   and no way past a certificate error. Android's web view cancels such a page load by itself.
   WebView2 on Windows would show a warning page with "Advanced" and a link that loads the site
   anyway, so the app cancels the load there (`src-tauri/src/windows_certificates.rs`).
2. **One origin, checked twice.** The window only shows the Connect page and the saved server's
   origin. Before a page loads, the guard decides (`src-tauri/src/navigation.rs`): every other
   link opens in the system browser, other schemes (`javascript:`, `file:`, `data:`, `intent:`
   and so on) are dropped, and an address the app cannot read at all is refused. That last part
   needs one changed line in Tauri's runtime, kept in `vendor/` (see `vendor/README.md`).
   After a page starts or finishes loading, and when its title changes, the app looks at where
   the window really is; if that is not the server it takes the window back to the Connect page
   (`recheck` in `src-tauri/src/lib.rs`). The second check does not depend on the first.
   The guard is asked about whole-page navigations only. Frames inside a page and form posts are
   held by the server's own Content-Security-Policy (`frame-src 'none'`, `form-action 'self'`),
   not by the shell.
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
6. **The microphone is for the saved server's own page.** On Android the app looks at which
   frame is asking and passes the request on only when its origin is the saved server
   (`ServerOnlyChromeClient.kt`); any other page, framed or not, is refused before Android is
   asked. On Windows a request is refused unless the window is on the saved server, and then
   WebView2 asks you. Camera and location are not available on Android.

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

This is a release build: the web view's developer tools are off (Tauri turns them on only in
debug builds or with its `devtools` feature, which this project does not use). The exe needs
the WebView2 runtime, which Windows 11 has. `cargo tauri build` without `--no-bundle` also makes
an installer (it downloads NSIS the first time).

**Android APK for your own phone.** Set the three paths for the command only; the values below
are the usual places on Windows:

```sh
export JAVA_HOME="C:\Program Files\Android\Android Studio\jbr"
export ANDROID_HOME="$LOCALAPPDATA\Android\Sdk"
export NDK_HOME="$ANDROID_HOME\ndk\<version>"
ORG_GRADLE_PROJECT_conkerLocalDebugKey=true cargo tauri android build --apk --target aarch64
# gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk
```

This is the release variant: not debuggable, web view debugging off, no extra permissions.
`conkerLocalDebugKey` signs it with the Android debug key that the Android tools keep on the
build machine (`~/.android/debug.keystore`). **Local personal builds only:** that key's password
is public knowledge, so the signature says nothing about who built the APK. Do not publish or
pass on an APK signed this way. Without the property the APK comes out unsigned and Android
will not install it; a real signing key is a later step. No key or password is in this
repository.

`--target aarch64` is every current phone; add `--target x86_64` for an emulator. Without
`--target` the APK carries all four processor types and is four times the size.

Do not put a `--debug` build on a phone you sign in on. A debug build can be inspected from a
computer over USB: the web view's debugger is open and the app's data, cookies included, can be
copied out.

`src-tauri/gen/android` is the Android Studio project Tauri generated. It is committed because
the manifest, Gradle and Kotlin changes in it (no backup, no plain http, microphone only for the
server's page, the two build switches) are part of the app.

`vendor/tauri-runtime-wry` is Tauri's runtime with one line changed; `vendor/README.md` says
which line, why, and when to drop the copy.

## Install the APK

Copy the APK to the phone and open it, or with the phone connected by USB:
`adb install -r app-universal-release.apk`. Android asks once to allow installing from that
source. An APK signed with one key cannot be updated by one signed with another: uninstall
first when the key changes (for example when a real signing key arrives).

## Test double

To try the shell on an emulator without a real server, `test-double/serve.py` is a stand-in that
speaks plain http on this machine. A normal build refuses it, so build with the `test-double`
feature, which additionally accepts `http://` to `127.0.0.1`, `10.0.2.2` and `localhost` and
nothing else. It does not compile in a release build, and it must never be handed to anyone.
On Android it installs as its own app, "Conker TEST" (`io.github.conkerai.conker.testdouble`),
so it cannot be mistaken for the real one or replace it.

```sh
python ../test-double/serve.py 8791
ORG_GRADLE_PROJECT_conkerTestDouble=true cargo tauri android build --apk --debug --target x86_64 --features test-double
adb reverse tcp:8791 tcp:8791
# in the app, connect to http://localhost:8791
```

The double's page shows whether an app command from a server page was refused (it must be), and
has things to try: a link to another site, two links whose addresses the app cannot read (the
window must stay where it is), a framed page from another origin that asks for the microphone
(it must be refused), a file picker, a download and a microphone button. The page reports
results back to the double, so its log shows them. `serve.py --stall` passes the check and then
never answers, to see the Connect page give up after 15 seconds. On Windows,
`cargo build --features test-double` and connect to `http://127.0.0.1:8791`;
`serve.py 8791 --self-drive` makes the page open a "new window" by itself, which must load in
the same window, and then follow an unreadable link, which must not load.

## Known gaps

- **Links that open a new window, on Android.** A link with `target="_blank"` does nothing in
  the Android app: it neither loads nor opens the browser (seen on an emulator, web view 153).
  Conker's answers use such links for other sites. Plain links to other sites open the browser;
  `window.open` to the server's own pages loads in the app.
- **Changing a server that works.** "Change server" only shows when the saved server can't be
  reached. Otherwise clear the app's storage (Android) or delete `server.txt` (Windows).
- **A page that fails after connecting, on Android.** If the server stops answering while you
  are in the app, the web view shows its own error page, which has no Retry. Close the app and
  open it again.
- **Downloads on Android.** The Android web view has no download handler, so saving a file from
  Conker does nothing there (checked on an emulator). Choosing a file to upload works.
- **Voice and camera.** The microphone works for the server's page (Android asks first); voice
  typing still depends on what the web view itself supports. The camera is not requested.
- **Notifications.** No push or system notifications; installing the web app from a browser has
  those, the shell does not yet.
- **Sign-ins that leave your server** (an account you connect on another site) open in the
  system browser and do not come back into the app.
- **A refused page on Windows may still be requested.** WebView2 can send the request for a
  page before the app's "no" reaches it. The page is never shown and its scripts never run, but
  the other site sees one request. On Android nothing is sent.
- **A server on home Wi-Fi without Tailscale, on Android 17.** Android 17 blocks an app from
  reaching addresses on the local network until the owner allows it, and the release build does
  not declare that permission. Through Tailscale this does not apply (a VPN is not the local
  network). Not tried on a device.
- **Private certificate authorities.** The server check trusts the public web roots only, so a
  server whose certificate comes from your own CA is refused even if the device trusts it.
  Tailscale's https certificates work.
- **Releases.** There is no real signing key, store listing or installer in CI. Both builds
  above are made by hand, and the APK is signed with a local debug key.
