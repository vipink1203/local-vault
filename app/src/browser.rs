//! The link to the browser extension. The browser starts this same program as a small helper,
//! and the helper passes messages to the running app over a private socket in the vault's folder.
use serde_json::{json, Value};
use std::hash::{Hash, Hasher};
use std::fs;
use std::io::{self, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::{fs::PermissionsExt, net::{UnixListener, UnixStream}};
use std::path::{Path, PathBuf};
use std::sync::{atomic::{AtomicBool, Ordering}, Mutex};
use std::time::{Duration, Instant};
use vault_core::{Error, Result};

const NAME: &str = "app.localvault.mac";
/// Follows from the public key in extension/manifest.source.json.
const ORIGIN: &str = "chrome-extension://pmgmegegggfhmbaombmchgpfoaphpjam/";
/// The most a browser takes from a helper in one message.
const MOST: usize = 1024 * 1024;
/// How long the helper gives the app for a lookup. Shorter than the limit in extension/bridge.js, so the helper's reason arrives first.
const ANSWER: Duration = Duration::from_secs(4);

/// Asked from macOS, not from HOME, so whoever starts this app cannot point it at another vault.
fn home() -> PathBuf {
    use std::os::unix::ffi::OsStrExt;
    // SAFETY: getpwuid returns null or a record that stays valid until the next call, and the path is copied at once.
    let dir = unsafe { let p = libc::getpwuid(libc::getuid()); if p.is_null() { None } else { Some(std::ffi::OsStr::from_bytes(std::ffi::CStr::from_ptr((*p).pw_dir).to_bytes()).to_owned()) } };
    PathBuf::from(dir.unwrap_or_default()).join("Library/Application Support")
}
/// Test builds keep to the folder they were given.
fn test_dir() -> Option<PathBuf> { if cfg!(debug_assertions) { std::env::var_os("VAULT_DIR").map(PathBuf::from) } else { None } }
pub fn data_dir() -> PathBuf { test_dir().map_or_else(|| home().join(NAME), |d| d.join("data")) }
fn socket() -> PathBuf { data_dir().join("browser.sock") }

fn read(r: &mut impl Read) -> Option<Value> {
    let mut n = [0; 4];
    r.read_exact(&mut n).ok()?;
    let n = u32::from_ne_bytes(n) as usize;
    if n > MOST { return None; }
    let mut b = zeroize::Zeroizing::new(vec![0; n]);
    r.read_exact(&mut b).ok()?;
    serde_json::from_slice(&b).ok()
}
fn write(w: &mut impl Write, v: &Value) -> io::Result<()> {
    let b = zeroize::Zeroizing::new(serde_json::to_vec(v)?);
    w.write_all(&(b.len() as u32).to_ne_bytes())?;
    w.write_all(&b)?;
    w.flush()
}

/* ---------- started by the browser ---------- */

pub fn started_by_browser() -> bool { std::env::args().nth(1).is_some_and(|a| a.starts_with("chrome-extension://")) }
pub fn relay() {
    if std::env::args().nth(1).as_deref() != Some(ORIGIN) { return; }
    let (mut i, mut o) = (io::stdin().lock(), io::stdout().lock());
    while let Some(m) = read(&mut i) {
        let answer = if m["cmd"] == "open" { open_app(); json!({ "ok": null }) } else { pass_on(&m) };
        if write(&mut o, &answer).is_err() { return; }
    }
}
/// Hands one message to the app. A saved login carries a typed password, so who is listening is checked first.
fn pass_on(m: &Value) -> Value {
    let no = |code: &str, message: &str| json!({ "err": { "code": code, "message": message } });
    let Ok(mut s) = UnixStream::connect(socket()) else { return no("closed", "Vault is not open.") };
    if !crate::mac::peer_same(s.as_raw_fd()) { return no("invalid", "The program that answered is not this copy of Vault, so nothing was sent. Quit Vault, open it again, then try once more."); }
    // Every answer is quick, so silence means Vault is stuck.
    let (_, _, asked) = (s.set_write_timeout(Some(ANSWER)), s.set_read_timeout(Some(ANSWER)), Instant::now());
    write(&mut s, m).ok().and_then(|_| read(&mut s)).unwrap_or_else(|| if asked.elapsed() >= ANSWER { no("slow", "Vault did not answer.") } else { no("closed", "Vault is not open.") })
}
fn open_app() {
    let app = std::env::current_exe().ok().and_then(|p| p.ancestors().find(|a| a.extension().is_some_and(|e| e == "app")).map(Path::to_path_buf));
    if let Some(a) = app { let _ = std::process::Command::new("/usr/bin/open").arg(a).status(); }
}

/* ---------- inside the app ---------- */

static ON: AtomicBool = AtomicBool::new(false);
static TURN: Mutex<()> = Mutex::new(());

/// Starts or stops listening. `answer` gets each message from a caller that passed the check.
pub fn listen(on: bool, answer: impl Fn(Value) -> Value + Send + Sync + Clone + 'static) -> Result<()> {
    let _one = TURN.lock().unwrap_or_else(|p| p.into_inner());
    if ON.swap(on, Ordering::SeqCst) == on { return Ok(()); }
    let at = socket();
    if !on {
        // Wakes the listener so it can stop.
        let _ = UnixStream::connect(&at);
        let _ = fs::remove_file(&at);
        return Ok(());
    }
    let _ = fs::remove_file(&at);
    let l = UnixListener::bind(&at).and_then(|l| { fs::set_permissions(&at, fs::Permissions::from_mode(0o600))?; Ok(l) }).inspect_err(|_| ON.store(false, Ordering::SeqCst))?;
    std::thread::spawn(move || for s in l.incoming() {
        if !ON.load(Ordering::SeqCst) { break; }
        let (Ok(mut s), answer) = (s, answer.clone()) else { continue };
        std::thread::spawn(move || {
            let _ = s.set_read_timeout(Some(Duration::from_secs(10)));
            if !crate::mac::peer_ok(s.as_raw_fd()) { return; }
            if let Some(m) = read(&mut s) { let _ = write(&mut s, &answer(m)); }
        });
    });
    Ok(())
}

/// The folders where installed browsers look for helpers.
fn browsers() -> Vec<PathBuf> {
    let all = match test_dir() { Some(d) => vec![d.join("chromium")], None => ["Google/Chrome", "BraveSoftware/Brave-Browser", "Microsoft Edge"].iter().map(|b| home().join(b)).collect() };
    all.into_iter().filter(|b| b.is_dir()).collect()
}
/// Tells the browsers where this app is, or takes that away again. Touches only our own file.
pub fn register(on: bool) -> Result<()> {
    let m = json!({ "name": NAME, "description": "Vault", "path": std::env::current_exe()?, "type": "stdio", "allowed_origins": [ORIGIN] });
    for b in browsers() {
        let f = b.join("NativeMessagingHosts").join(format!("{NAME}.json"));
        if on { fs::create_dir_all(f.parent().expect("has a parent"))?; fs::write(&f, format!("{m:#}"))?; } else if f.exists() { fs::remove_file(&f)?; }
    }
    // The browser runs the extension from this copy, so keep it in step with the app.
    if on && folder().is_dir() { unpack()?; }
    Ok(())
}

fn folder() -> PathBuf { data_dir().join("Vault extension") }
/// Puts the whole extension together. The source folder alone lacks the files shared with the app, so its manifest
/// has a name no browser accepts, and only this folder can be loaded.
/// The manifest gets a name for this exact set of files. The popup compares it with the one the browser loaded, and
/// offers to update when they differ. It is written last, so an update is never offered half done.
fn unpack() -> Result<()> {
    macro_rules! files { ($($n:literal: $p:literal),* $(,)?) => { [$(($n, &include_bytes!(concat!("../../", $p))[..])),*] } }
    fs::create_dir_all(folder())?;
    let files = files! {
        "manifest.json": "extension/manifest.source.json", "popup.html": "extension/popup.html", "boot.js": "extension/boot.js", "popup.js": "extension/popup.js", "popup.css": "extension/popup.css", "watch.js": "extension/watch.js", "page.js": "extension/page.js", "worker.js": "extension/worker.js", "bridge.js": "extension/bridge.js",
        "icon-32.png": "extension/icon-32.png", "icon-128.png": "extension/icon-128.png",
        "style.css": "app/ui/style.css", "state.js": "app/ui/state.js", "icons.js": "app/ui/icons.js", "logos.js": "app/ui/logos.js",
    };
    let put = |name: &str, bytes: &[u8]| { let f = folder().join(name); if fs::read(&f).ok().as_deref() != Some(bytes) { fs::write(f, bytes) } else { Ok(()) } };
    let mut h = std::hash::DefaultHasher::new();
    files.hash(&mut h);
    let mut m: Value = serde_json::from_slice(files[0].1).expect("the manifest is part of the app");
    m["version_name"] = json!(format!("{} ({:06x})", m["version"].as_str().unwrap_or_default(), h.finish() >> 40));
    for (name, bytes) in &files[1..] { put(name, bytes)?; }
    put("manifest.json", format!("{m:#}").as_bytes())?;
    Ok(())
}
pub fn show_folder() -> Result<()> {
    unpack()?;
    if test_dir().is_some() { return Ok(()); }
    std::process::Command::new("/usr/bin/open").arg("-R").arg(folder()).status().map(|_| ()).map_err(|_| Error::invalid("The folder could not be shown."))
}
