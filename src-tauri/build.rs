mod google_client;
fn main() {
    google_client::prepare();
    tauri_build::build()
}
