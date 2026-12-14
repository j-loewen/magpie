fn main() {
    // Declaring the commands makes them need a permission: only the connect page has it
    // (capabilities/connect.json), pages from the server have none.
    let commands = tauri_build::AppManifest::new().commands(&["state", "connect"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("failed to run tauri-build");
}
