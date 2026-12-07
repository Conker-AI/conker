# Vendored code

## tauri-runtime-wry 2.13.0

A copy of the crate as published on crates.io (Tauri repository commit `fa3ee9f3`, path
`crates/tauri-runtime-wry`), with its two licence files. It is licensed Apache-2.0 OR MIT, as
upstream. `src-tauri/Cargo.toml` swaps it in with `[patch.crates-io]`.

**What differs: one line.** In `src/lib.rs`, where the app's navigation handler is wired up:

```diff
     webview_builder = webview_builder.with_navigation_handler(move |url| {
       url
         .parse()
         .map(|url| navigation_handler(&url))
-        .unwrap_or(true)
+        .unwrap_or(false) // Conker: upstream has `true` here. See native/vendor/README.md.
     });
```

Left out of the copy, unchanged otherwise: `Cargo.lock`, `Cargo.toml.orig`, `.cargo-ok` and
`.cargo_vcs_info.json`, which cargo does not read for a path dependency.

**Why.** The web view hands the handler the address as text and the runtime turns it into a
`url::Url` first. When that fails, upstream answers "allow" without asking the app. A web view
accepts some addresses that the `url` crate rejects (for example `https://xn--a.example/`, a
name that is not valid punycode, or `https://a%20b.example/`), so a link to one of those loaded
inside the app window, past the rule that the window only shows the saved server. With the
change, an address the runtime cannot read is refused. The shell cannot do this from outside:
its handler is never called for these addresses.

**Checks that keep it honest.** `the_patched_runtime_is_the_one_in_use` (`src-tauri/src/tests.rs`)
fails if `Cargo.lock` takes this crate from the registry again or if the line above changes back,
and `tauri` is pinned to `=2.13.0` so an update cannot quietly ask for a newer runtime. The
shell also checks where the window is after every page load (`recheck` in `lib.rs`), which
does not depend on this copy.

**When to drop it.** When a released `tauri-runtime-wry` refuses unreadable addresses itself:
delete this folder, the `[patch.crates-io]` block and the pin, and replace the test above with
one for the new behaviour. As of 2.13.0 and the `dev` branch on 2026-12-07 upstream still allows.

To check the copy against upstream:
`diff -r ~/.cargo/registry/src/*/tauri-runtime-wry-2.13.0 native/vendor/tauri-runtime-wry`.

Files here are upstream's and are exempt from this repository's 600-line limit and formatting.
