fn main() {
    test_double_is_asked_for_twice_or_not_at_all();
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

/// The emulator test double is two switches: the `test-double` feature here (the app accepts
/// plain http to this machine) and the Gradle property `conkerTestDouble` (Android lets plain
/// http through, and the app gets its own package name and the label "Conker TEST"). An Android
/// build with only one of them would be a test app that looks like the real one, or the other
/// way round, so it does not build. The property reaches this script only as an environment
/// variable, which is how the README sets it; gen/android/app/build.gradle.kts refuses the
/// property when it is given any other way, so this check cannot be walked around from there.
fn test_double_is_asked_for_twice_or_not_at_all() {
    const PROPERTY: &str = "ORG_GRADLE_PROJECT_conkerTestDouble";
    println!("cargo:rerun-if-env-changed={PROPERTY}");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("android") {
        return;
    }
    let feature = std::env::var_os("CARGO_FEATURE_TEST_DOUBLE").is_some();
    let property = std::env::var(PROPERTY).as_deref() == Ok("true");
    assert!(
        feature == property,
        "the Android test double needs both switches or neither: `--features test-double` is {}, {PROPERTY}=true is {} (native/README.md, \"Test double\")",
        if feature { "on" } else { "off" },
        if property { "set" } else { "not set" },
    );
}
