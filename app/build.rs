use std::{env, path::PathBuf, process::Command};

fn run(c: &mut Command) -> String {
    let o = c.output().expect("Apple's command line tools are needed: xcode-select --install");
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    String::from_utf8(o.stdout).unwrap().trim().to_string()
}
fn main() {
    println!("cargo:rerun-if-changed=native");
    let out = PathBuf::from(env::var("OUT_DIR").unwrap());
    let arch = if env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "aarch64" { "arm64" } else { "x86_64" };
    let flags: &[&str] = if env::var("PROFILE").unwrap() == "debug" { &["-D", "DEBUG"] } else { &[] };
    run(Command::new("swiftc").args(flags).args(["-O", "-wmo", "-parse-as-library", "-emit-library", "-static", "-module-name", "MacParts", "-target", &format!("{arch}-apple-macosx13.0"), "native/Mac.swift", "native/Fill.swift", "-o"]).arg(out.join("libmacparts.a")));
    let sdk = run(Command::new("xcrun").args(["--show-sdk-path"]));
    let swiftc = PathBuf::from(run(Command::new("xcrun").args(["-f", "swiftc"])));
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-search=native={sdk}/usr/lib/swift");
    println!("cargo:rustc-link-search=native={}", swiftc.parent().unwrap().join("../lib/swift/macosx").display());
    println!("cargo:rustc-link-lib=static=macparts");
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    println!("cargo:rustc-link-lib=framework=WebKit");
    tauri_build::build();
}
