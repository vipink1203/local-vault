//! The real Mac behind the core's Platform trait. The Swift side is in native/Mac.swift.
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use vault_core::{crypto::Key, session::{Pick, Platform, Target}, Error, Result};
use zeroize::Zeroizing;

extern "C" {
    fn mac_touch_available() -> bool;
    fn mac_touch_seal(key: *const u8, vault: *const u8, out: *mut u8, cap: isize) -> isize;
    fn mac_touch_open(blob: *const u8, len: isize, vault: *const u8, out: *mut u8) -> i32;
    fn mac_copy(text: *const u8, len: isize, seconds: isize);
    fn mac_clear_copied();
    fn mac_watch_sleep(call: extern "C" fn());
    fn mac_range(first5: *const u8, out: *mut u8, cap: isize) -> isize;
    fn mac_may_fill() -> bool;
    fn mac_ask_fill();
    fn mac_shortcut(on: bool, call: extern "C" fn());
    fn mac_target(out: *mut u8, cap: isize) -> isize;
    fn mac_fill(user: *const u8, un: isize, pw: *const u8, pn: isize, code: *const u8, cn: isize) -> i32;
    fn mac_panel_make(web: *mut std::ffi::c_void);
    fn mac_panel_show(height: f64);
    fn mac_panel_hide();
    fn mac_peer_ok(fd: i32) -> bool;
    fn mac_peer_same(fd: i32) -> bool;
}

pub struct Mac(pub AppHandle);

impl Platform for Mac {
    fn now(&self) -> i64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64) }
    fn boot(&self) -> String {
        let (mut buf, mut len) = ([0u8; 64], 64usize);
        // SAFETY: the name ends in NUL and len is the true size of buf.
        let rc = unsafe { libc::sysctlbyname(c"kern.bootsessionuuid".as_ptr(), buf.as_mut_ptr().cast(), &mut len, std::ptr::null_mut(), 0) };
        // If macOS will not say, never match, so the master password is asked for.
        if rc != 0 { return format!("unknown {}", self.now()); }
        String::from_utf8_lossy(&buf[..len.saturating_sub(1)]).into_owned()
    }
    // SAFETY for all calls below: every pointer is valid for the length passed with it, and Swift copies what it keeps.
    fn touch_available(&self) -> bool { unsafe { mac_touch_available() } }
    fn touch_seal(&self, key: &Key, vault: &[u8; 16]) -> Result<Vec<u8>> {
        let mut out = vec![0u8; 8192];
        let n = unsafe { mac_touch_seal(key.bytes().as_ptr(), vault.as_ptr(), out.as_mut_ptr(), out.len() as isize) };
        if n <= 0 { return Err(Error::invalid("Touch ID could not be turned on.")); }
        out.truncate(n as usize);
        Ok(out)
    }
    fn touch_open(&self, blob: &[u8], vault: &[u8; 16]) -> Result<Key> {
        let mut out = Zeroizing::new([0u8; 32]);
        match unsafe { mac_touch_open(blob.as_ptr(), blob.len() as isize, vault.as_ptr(), out.as_mut_ptr()) } {
            0 => Key::from_slice(&out[..]),
            1 => Err(Error::Cancelled),
            2 => Err(Error::WrongKey),
            4 => Err(Error::invalid("Bring the Vault window to the front, then use your fingerprint.")),
            _ => Err(Error::invalid("Touch ID is not ready. Lock your Mac, unlock it with your Mac password, then try again.")),
        }
    }
    fn copy(&self, text: &str, clear_after: u64) { unsafe { mac_copy(text.as_ptr(), text.len() as isize, clear_after as isize) } }
    fn open_url(&self, url: &str) { let _ = std::process::Command::new("/usr/bin/open").arg(url).spawn().map(|mut c| c.wait()); }
    fn pick(&self, what: Pick) -> Option<PathBuf> {
        let d = self.0.dialog().file();
        let d = match what {
            Pick::Import => d.set_title("Choose the LastPass export file").add_filter("CSV file", &["csv"]),
            Pick::Backup => d.set_title("Choose a vault backup").add_filter("Vault backup", &["vault"]).set_directory(self.backups()),
        };
        d.blocking_pick_file()?.into_path().ok()
    }
    fn print(&self) { if let Some(w) = self.0.get_webview_window("main") { let _ = w.print(); } }
    fn helpers(&self, fill: bool, browser: bool) -> Result<()> {
        crate::browser::register(browser)?;
        let v = self.0.clone();
        crate::browser::listen(browser, move |m| crate::from_browser(&v, m))?;
        crate::fill::set(&self.0, fill);
        crate::STAY.store(fill || browser, std::sync::atomic::Ordering::SeqCst);
        Ok(())
    }
    fn may_fill(&self) -> bool { unsafe { mac_may_fill() } }
    fn ask_fill(&self) { unsafe { mac_ask_fill() } }
    fn show_extension(&self) -> Result<()> { crate::browser::show_folder() }
    fn backups(&self) -> PathBuf {
        #[cfg(debug_assertions)]
        if let Ok(d) = std::env::var("VAULT_DIR") { return PathBuf::from(d).join("Vault Backups"); }
        self.0.path().document_dir().unwrap_or_default().join("Vault Backups") }
}

/// One lookup at Have I Been Pwned.
pub fn range(first5: &str) -> Result<String> {
    if first5.len() != 5 { return Err(Error::Cancelled); }
    let mut out = vec![0u8; 1 << 20];
    let n = unsafe { mac_range(first5.as_ptr(), out.as_mut_ptr(), out.len() as isize) };
    if n < 0 { return Err(Error::invalid("Have I Been Pwned could not be reached.")); }
    out.truncate(n as usize);
    String::from_utf8(out).map_err(|_| Error::invalid("Have I Been Pwned sent something unexpected."))
}
pub fn shortcut(on: bool, call: extern "C" fn()) { unsafe { mac_shortcut(on, call) } }
pub fn target() -> Option<Target> {
    let mut out = vec![0u8; 1 << 16];
    let n = unsafe { mac_target(out.as_mut_ptr(), out.len() as isize) };
    serde_json::from_slice(out.get(..usize::try_from(n).ok()?)?).ok()
}
pub fn fill(user: &str, pw: &str, code: &str) -> Result<()> {
    crate::fill::why(unsafe { mac_fill(user.as_ptr(), user.len() as isize, pw.as_ptr(), pw.len() as isize, code.as_ptr(), code.len() as isize) })
}
pub fn panel_make(web: *mut std::ffi::c_void) { unsafe { mac_panel_make(web) } }
pub fn panel_show(height: f64) { unsafe { mac_panel_show(height) } }
pub fn panel_hide() { unsafe { mac_panel_hide() } }
pub fn peer_ok(fd: i32) -> bool { unsafe { mac_peer_ok(fd) } }
pub fn peer_same(fd: i32) -> bool { unsafe { mac_peer_same(fd) } }
pub fn clear_copied() { unsafe { mac_clear_copied() } }
pub fn watch_sleep(call: extern "C" fn()) { unsafe { mac_watch_sleep(call) } }
