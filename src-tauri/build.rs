mod google_client;
fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/login_item.m");
        println!("cargo:rerun-if-changed=src/authenticator/qr_scanner.m");
        cc::Build::new()
            .file("src/login_item.m")
            .file("src/authenticator/qr_scanner.m")
            .flag("-fobjc-arc")
            .compile("jump_station_login_item");
        println!("cargo:rustc-link-lib=framework=ServiceManagement");
        for framework in [
            "Foundation",
            "AppKit",
            "AVFoundation",
            "CoreMedia",
            "Vision",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    google_client::prepare();
    tauri_build::build()
}
