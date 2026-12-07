fn main() {
    // Listing the commands puts them behind the permission system: only a window that
    // capabilities/connect.json names, showing the page shipped in the app, may call them.
    // Without this list every page the window loads could, the server's pages included.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "saved_server",
            "connect",
            "forget_server",
        ])),
    )
    .expect("failed to run the Tauri build script");
}
