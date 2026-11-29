mod google_client;
fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/login_item.m");
        cc::Build::new()
            .file("src/login_item.m")
            .flag("-fobjc-arc")
            .compile("jump_station_login_item");
        println!("cargo:rustc-link-lib=framework=ServiceManagement");
        println!("cargo:rustc-link-lib=framework=Foundation");
    }
    google_client::prepare();
    tauri_build::build()
}
