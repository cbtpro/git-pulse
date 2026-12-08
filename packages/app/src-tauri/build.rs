fn main() {
    tauri_build::build();

    // NDK r27 defaults to 4 KB. Android's 16 KB devices require both LOAD
    // alignment and RELRO padding; keep these flags scoped to Android builds.
    if std::env::var("CARGO_CFG_TARGET_OS").ok().as_deref() == Some("android") {
        println!("cargo:rustc-link-arg=-Wl,-z,max-page-size=16384");
        println!("cargo:rustc-link-arg=-Wl,-z,common-page-size=16384");
    }
}
