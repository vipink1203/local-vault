//! A pretend Mac: the clock, fingerprint, clipboard and file picker are all under the test's control.
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use vault_core::{crypto::{self, Key}, session::{Pick, Platform, Target}, Error, Result};

#[derive(Default)]
pub struct Mac {
    pub now: i64, pub boot: String, pub touch: bool,
    /// "ok", "cancel" or "changed"
    pub finger: String,
    pub clip: Option<String>, pub clear_after: u64, pub opened: Vec<String>, pub printed: u32, pub pick: Option<PathBuf>, pub backups: PathBuf,
    pub enclave: Option<Key>,
    pub helpers: (bool, bool), pub may_fill: bool, pub asked_fill: u32, pub shown: u32,
    /// Passwords the pretend breach service knows, what it was asked, and whether it can be reached.
    pub leaked: Vec<String>, pub asked: Vec<String>, pub offline: bool,
    pub target: Target,
}
#[derive(Clone)]
pub struct Fake(pub Arc<Mutex<Mac>>);
impl Fake {
    pub fn new(backups: PathBuf) -> Self {
        Fake(Arc::new(Mutex::new(Mac { now: 1_798_550_000_000, boot: "boot-1".into(), touch: true, finger: "ok".into(), backups, ..Default::default() })))
    }
}
impl Fake {
    /// Answers like Have I Been Pwned, padding included.
    pub fn range(&self, first5: &str) -> Result<String> {
        use sha1::{Digest, Sha1};
        let mut m = self.0.lock().unwrap();
        m.asked.push(first5.into());
        if m.offline { return Err(Error::invalid("offline")); }
        let mut out = String::from("00000000000000000000000000000000000:0\r\n");
        for p in &m.leaked { let h: String = Sha1::digest(p.as_bytes()).iter().map(|b| format!("{b:02X}")).collect(); if h.starts_with(first5) { out += &format!("{}:1204\r\n", &h[5..]); } }
        Ok(out)
    }
}
impl Platform for Fake {
    fn helpers(&self, fill: bool, browser: bool) -> Result<()> { self.0.lock().unwrap().helpers = (fill, browser); Ok(()) }
    fn may_fill(&self) -> bool { self.0.lock().unwrap().may_fill }
    fn ask_fill(&self) { self.0.lock().unwrap().asked_fill += 1 }
    fn show_extension(&self) -> Result<()> { self.0.lock().unwrap().shown += 1; Ok(()) }
    fn now(&self) -> i64 { self.0.lock().unwrap().now }
    fn boot(&self) -> String { self.0.lock().unwrap().boot.clone() }
    fn touch_available(&self) -> bool { self.0.lock().unwrap().touch }
    fn touch_seal(&self, key: &Key, vault: &[u8; 16]) -> Result<Vec<u8>> {
        let k = Key::random();
        let out = crypto::seal(&k, vault, key.bytes());
        self.0.lock().unwrap().enclave = Some(k);
        Ok(out)
    }
    fn touch_open(&self, blob: &[u8], vault: &[u8; 16]) -> Result<Key> {
        let m = self.0.lock().unwrap();
        match &*m.finger { "cancel" => Err(Error::Cancelled), "changed" => Err(Error::WrongKey), _ => Key::from_slice(&crypto::open(m.enclave.as_ref().ok_or(Error::WrongKey)?, vault, blob)?) }
    }
    fn copy(&self, text: &str, clear_after: u64) { let mut m = self.0.lock().unwrap(); m.clip = Some(text.into()); m.clear_after = clear_after; }
    fn open_url(&self, url: &str) { self.0.lock().unwrap().opened.push(url.into()) }
    fn pick(&self, _: Pick) -> Option<PathBuf> { self.0.lock().unwrap().pick.clone() }
    fn print(&self) { self.0.lock().unwrap().printed += 1 }
    fn backups(&self) -> PathBuf { self.0.lock().unwrap().backups.clone() }
}
