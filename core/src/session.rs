//! Everything the window can ask for. The window gets names and dates freely,
//! but a password only when the person asks to see or edit that one item.
use crate::checks::{self, Known};
use crate::crypto::{hash, random, Cost, Key};
use crate::item::{Item, Kind};
use crate::store::{Id, Open, Store};
use crate::{generate, import, totp, Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

mod assist;
pub use assist::{free_soon, online_check, Filled, Target};

type Secret = Zeroizing<String>;
const DAY: i64 = 86_400_000;
/// Seconds to wait after each wrong try when there is no fingerprint to fall back to.
const WAITS: [i64; 7] = [0, 0, 30, 60, 300, 900, 3600];
const FREE_TRIES: u32 = 3;
const KEEP_BACKUPS: usize = 30;

pub enum Pick { Import, Backup }

/// The parts that belong to the Mac. Tests use a stand-in.
pub trait Platform: Send {
    fn now(&self) -> i64;
    /// Changes every time the Mac starts.
    fn boot(&self) -> String;
    fn touch_available(&self) -> bool;
    fn touch_seal(&self, key: &Key, vault: &[u8; 16]) -> Result<Vec<u8>>;
    /// WrongKey means the fingerprints on this Mac changed. Cancelled means the person backed out.
    fn touch_open(&self, blob: &[u8], vault: &[u8; 16]) -> Result<Key>;
    fn copy(&self, text: &str, clear_after: u64);
    fn open_url(&self, url: &str);
    fn pick(&self, what: Pick) -> Option<PathBuf>;
    fn print(&self);
    fn backups(&self) -> PathBuf;
    /// Turns filling in other apps and the browser extension on or off.
    fn helpers(&self, fill: bool, browser: bool) -> Result<()>;
    /// Whether macOS lets this app fill other apps, and asking for it.
    fn may_fill(&self) -> bool;
    fn ask_fill(&self);
    /// Shows the folder the browser loads the extension from.
    fn show_extension(&self) -> Result<()>;
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
/// `lock_after` is in idle minutes. 0 keeps the vault open until the Mac sleeps or locks, or Vault quits.
pub struct Prefs { pub lock_after: i64, pub clip: u64, pub touch: bool, pub sleep: bool, pub backup: String, pub online: bool, pub fill: bool, pub browser: bool }
impl Default for Prefs {
    fn default() -> Self { Prefs { lock_after: 0, clip: 30, touch: false, sleep: true, backup: "Daily".into(), online: false, fill: false, browser: false } }
}

/// Readable while locked, so it holds nothing secret.
#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(default)]
struct Guard { fails: u32, last: i64, until: i64, boot: String }
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Backed { at: i64, error: Option<String> }
/// Needed before the vault is open, so the shortcut and the browser can ask for an unlock.
#[derive(Serialize, Deserialize, Default, PartialEq, Clone, Copy)]
#[serde(default)]
struct Helpers { fill: bool, browser: bool }

#[derive(Deserialize)]
#[serde(default)]
#[derive(Default)]
pub struct Draft {
    id: Option<Id>, #[serde(rename = "type")] kind: Kind, name: String, folder: String, user: String, pw: Secret, url: String, totp: Secret,
    notes: Secret, holder: String, number: Secret, expiry: String, cvv: Secret, pin: Secret,
}
#[derive(Deserialize)]
pub struct Row { n: usize, both: bool }

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum Request {
    Status, Active, Lock,
    SetupBegin { password: Secret }, SetupFinish { last: String }, Print,
    Unlock { password: Secret }, UnlockRecovery { key: Secret }, UnlockTouch,
    List, Detail { id: Id }, Reveal { id: Id, field: String }, Copy { id: Id, field: String }, Code { id: Id },
    Edit { id: Id }, Save { item: Draft }, Fav { id: Id }, Delete { id: Id }, Restore { id: Id }, Purge { id: Id },
    Strength { password: Secret, #[serde(default)] master: bool }, Generate { options: generate::Options }, Imitates { site: String }, Open { id: Id },
    SetPrefs { prefs: Prefs }, NoticeOk, AskFill, ShowExtension,
    ChangeBegin { id: Id, #[serde(default)] fresh: bool, #[serde(default)] plain: bool }, ChangeOpen { id: Id }, ChangeDone { id: Id }, ChangeCancel { id: Id },
    LeaveInfo { id: Id }, LeaveOpen { id: Id }, LeaveMail { to: String, subject: String, body: String }, LeaveAsked { id: Id, on: bool },
    OpenReal { site: String },
    ImportPick, ImportRun { rows: Vec<Row> }, ImportDelete, ImportCancel,
    BackupNow, RestorePick, RestoreRun { password: Secret },
    ChangeMaster { current: Secret, new: Secret }, SetMaster { new: Secret }, MasterFinish { last: String },
    RecoveryBegin { password: Secret }, RecoveryFinish { last: String },
}

enum State { None, Locked(Store), Open(Open) }
struct Import { path: PathBuf, items: Vec<Item>, matches: Vec<Option<Id>>, deleted: bool }
#[derive(Clone, Copy)]
struct Risk { weak: bool, leaked: bool }

pub struct Session {
    dir: PathBuf, mac: Box<dyn Platform>, cost: Cost, state: State, prefs: Prefs,
    setup: Option<(Secret, Secret)>, new_recovery: Option<(Secret, Secret)>, change_master: Option<(Secret, Secret)>, import: Option<Import>, restore: Option<PathBuf>,
    must_set_master: bool, why: &'static str, active: i64, wrong_tries: Option<(u32, i64)>,
    salt: [u8; 32], risks: HashMap<[u8; 32], Risk>, problem: Option<String>, recent: Vec<Id>,
}

fn last4(key: &str) -> &str { &key[key.len() - 4..] }
fn same_last4(typed: &str, key: &str) -> bool { typed.trim().eq_ignore_ascii_case(last4(key)) }
fn groups(key: &str) -> Vec<&str> { (0..8).map(|n| &key[n * 4..n * 4 + 4]).collect() }

impl Session {
    pub fn new(dir: &Path, mac: Box<dyn Platform>, cost: Cost) -> Result<Self> {
        use std::os::unix::fs::PermissionsExt;
        std::fs::create_dir_all(dir)?;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
        let mut s = Session {
            dir: dir.into(), mac, cost, state: State::None, prefs: Prefs::default(), setup: None, new_recovery: None, change_master: None, import: None, restore: None,
            must_set_master: false, why: "", active: 0, wrong_tries: None, salt: random(), risks: HashMap::new(), problem: None, recent: vec![],
        };
        if s.file().exists() {
            match Store::open(&s.file()) { Ok(v) => s.state = State::Locked(v), Err(e) => s.problem = Some(e.to_string()) }
            let h: Helpers = s.store().map(|v| v.open_record("helpers")).unwrap_or_default();
            if h != Helpers::default() { let _ = s.mac.helpers(h.fill, h.browser); }
        }
        Ok(s)
    }
    fn file(&self) -> PathBuf { self.dir.join("vault.db") }
    fn touch_file(&self) -> PathBuf { self.dir.join("touch.key") }
    /// Remembers the newest version of the vault this app has seen.
    fn seen_file(&self) -> PathBuf { self.dir.join("vault.seen") }
    fn store(&self) -> Option<&Store> { match &self.state { State::None => None, State::Locked(s) => Some(s), State::Open(o) => Some(&o.store) } }
    fn open(&self) -> Result<&Open> { match &self.state { State::Open(o) => Ok(o), _ => Err(Error::Locked) } }
    fn open_mut(&mut self) -> Result<&mut Open> { match &mut self.state { State::Open(o) => Ok(o), _ => Err(Error::Locked) } }
    fn guard(&self) -> Guard { self.store().map(|s| s.open_record("guard")).unwrap_or_default() }

    /// Touch ID works only after the master password was used once since the Mac started.
    fn touch_ready(&self) -> bool { self.touch_file().exists() && self.mac.touch_available() && self.guard().boot == self.mac.boot() }
    fn wait(&self, g: &Guard) -> u64 {
        let most = WAITS[(g.fails as usize).clamp(1, WAITS.len()) - 1] * 1000;
        // Capped, so moving the clock back cannot lock the owner out for longer.
        // Saturating, because `until` comes from the file and an extreme value must not panic.
        (g.until.saturating_sub(self.mac.now()).clamp(0, most) as u64).div_ceil(1000)
    }

    /// Call about once a second. True when this locked the vault.
    pub fn tick(&mut self) -> bool {
        if !self.is_open() { return false; }
        if self.prefs.lock_after > 0 && self.mac.now() - self.active >= self.prefs.lock_after * 60_000 { self.lock("idle"); return true; }
        let every = match &*self.prefs.backup { "Daily" => DAY, "Weekly" => 7 * DAY, _ => return false };
        let last: Backed = self.store().map(|s| s.open_record("backup")).unwrap_or_default();
        // A failed backup is tried again after an hour, not every second.
        // Saturating, because `at` comes from the file and an extreme value must not panic the timer.
        let due = last.at.saturating_add(if last.error.is_some() { DAY / 24 } else { every });
        if self.mac.now() >= due { let _ = self.back_up(); }
        false
    }
    /// The Mac is going to sleep or its screen was locked. True when this locked the vault.
    pub fn asleep(&mut self) -> bool { let go = self.is_open() && self.prefs.sleep; if go { self.lock("sleep") } go }
    pub fn is_open(&self) -> bool { matches!(self.state, State::Open(_)) }
    pub fn lock(&mut self, why: &'static str) {
        self.state = match std::mem::replace(&mut self.state, State::None) { State::Open(o) => State::Locked(o.lock()), s => s };
        (self.import, self.new_recovery, self.change_master, self.restore, self.wrong_tries) = (None, None, None, None, None);
        self.risks.clear();
        self.must_set_master = false;
        self.why = why;
    }

    fn unlock(&mut self, how: impl FnOnce(Store) -> std::result::Result<Open, (Store, Error)>, master: bool) -> Result<()> {
        let store = match std::mem::replace(&mut self.state, State::None) { State::Locked(s) => s, s => { self.state = s; return Err(Error::Locked) } };
        match how(store) {
            Err((s, e)) => { self.state = State::Locked(s); Err(e) }
            Ok(o) => {
                self.state = State::Open(o);
                self.opened(master)
            }
        }
    }
    fn opened(&mut self, master: bool) -> Result<()> {
        let (now, boot) = (self.mac.now(), self.mac.boot());
        let g = self.guard();
        if g.fails >= FREE_TRIES { self.wrong_tries = Some((g.fails, g.last)) }
        self.active = now;
        let seen = self.seen_file();
        let o = self.open_mut()?;
        // Before anything is saved, because every save moves the count on. A full disk must not keep the owner out.
        let _ = o.watch(&seen);
        o.store.put_open_record("guard", &Guard { boot: if master { boot } else { g.boot }, ..Default::default() })?;
        let old: Vec<Id> = o.items()?.iter().filter(|(_, i)| i.deleted.is_some_and(|d| now - d > 30 * DAY)).map(|(id, _)| id.clone()).collect();
        o.remove(&old)?;
        self.prefs = self.open()?.settings();
        let _ = self.helpers();
        if master && self.prefs.touch && !self.touch_file().exists() { let _ = self.touch_on(); }
        Ok(())
    }
    fn touch_on(&mut self) -> Result<()> {
        if !self.mac.touch_available() { return Err(Error::invalid("Touch ID is not ready on this Mac. Check it in System Settings.")); }
        let o = self.open()?;
        let blob = self.mac.touch_seal(o.key(), o.store.id())?;
        let tmp = self.touch_file().with_extension("new");
        std::fs::write(&tmp, blob)?;
        std::fs::set_permissions(&tmp, std::os::unix::fs::PermissionsExt::from_mode(0o600))?;
        Ok(std::fs::rename(tmp, self.touch_file())?)
    }
    /// Makes the Mac side match the settings. Skipped when nothing changed.
    fn helpers(&self) -> Result<()> {
        let (o, h) = (self.open()?, Helpers { fill: self.prefs.fill, browser: self.prefs.browser });
        if o.store.open_record::<Helpers>("helpers") == h { return Ok(()); }
        self.mac.helpers(h.fill, h.browser)?;
        o.store.put_open_record("helpers", &h)
    }
    fn touch_off(&self) { let _ = std::fs::remove_file(self.touch_file()); }

    fn try_password(&mut self, pw: &str) -> Result<()> {
        let mut g = self.guard();
        if g.fails >= FREE_TRIES && self.touch_ready() { return Err(Error::PasswordOff); }
        // With Touch ID on there are no waits until the password is switched off.
        match self.wait(&g) { 0 => {} s => return Err(Error::Wait(s)) }
        // Counted before the check, so closing the app halfway does not give a free try.
        let before = g.clone();
        g.fails = g.fails.saturating_add(1);
        g.last = self.mac.now();
        g.until = g.last.saturating_add(WAITS[(g.fails as usize).min(WAITS.len()) - 1] * 1000);
        let State::Locked(store) = &self.state else { return Err(Error::Locked) };
        store.put_open_record("guard", &g)?;
        let done = self.unlock(|s| s.unlock_master(pw).map_err(|(s, e)| {
            // Only a wrong password counts, not a Mac that is short of memory.
            if !matches!(e, Error::WrongKey) { let _ = s.put_open_record("guard", &before); }
            (s, e)
        }), true);
        if done.is_ok() {
            // This last try was the right one.
            self.wrong_tries = (before.fails >= FREE_TRIES).then_some((before.fails, before.last));
        }
        done
    }

    fn copy(&mut self, id: &str, field: &str) -> Result<()> {
        let i = self.open()?.get(id)?;
        let code;
        let text = if field == "code" { code = Zeroizing::new(totp::code(&i.totp, self.mac.now() as u64 / 1000)?.0); Some(&**code) } else { i.secret(field) };
        self.mac.copy(text.ok_or_else(|| Error::invalid("There is nothing to copy."))?, self.prefs.clip);
        self.used(id);
        Ok(())
    }
    fn risk(&mut self, pw: &str) -> Risk {
        let at = hash(&[&self.salt, pw.as_bytes()]);
        *self.risks.entry(at).or_insert_with(|| { let s = checks::strength(pw); Risk { weak: s.low, leaked: s.leaked } })
    }
    fn risky(&mut self, i: &Item) -> bool { !i.pw.is_empty() && { let r = self.risk(&i.pw); r.weak || r.leaked || i.leaks > 0 } }
    fn list(&mut self) -> Result<Value> {
        let items = self.open()?.items()?;
        let mut use_of: HashMap<&str, Vec<&Id>> = HashMap::new();
        for (id, i) in items.iter().filter(|(_, i)| i.kind == Kind::Login && !i.pw.is_empty() && i.deleted.is_none()) { use_of.entry(&i.pw).or_default().push(id) }
        let hosts: Vec<String> = items.iter().filter(|(_, i)| i.deleted.is_none()).map(|(_, i)| checks::host(&i.url)).collect();
        let known = Known::new(hosts.iter().map(|h| &**h));
        let rows: Vec<Value> = items.iter().map(|(id, i)| {
            let r = if i.kind == Kind::Login && !i.pw.is_empty() { self.risk(&i.pw) } else { Risk { weak: false, leaked: false } };
            let reused: Vec<&&Id> = use_of.get(&*i.pw).map(|v| v.iter().filter(|x| **x != id).collect()).unwrap_or_default();
            json!({ "id": id, "type": i.kind, "name": i.name, "folder": i.folder, "fav": i.fav, "user": i.user, "site": checks::host(&i.url), "totp": !i.totp.is_empty(),
                "last4": i.number.chars().rev().filter(|c| !c.is_whitespace()).take(4).collect::<Vec<_>>().into_iter().rev().collect::<String>(),
                "weak": r.weak, "breached": r.leaked || i.leaks > 0, "leaks": i.leaks, "checked": i.checked, "changing": !i.next.is_empty(), "asked": i.asked, "reused": reused, "fake": (i.kind == Kind::Login).then(|| known.imitated(&i.url)).flatten(),
                "created": i.created, "changed": i.changed, "deleted": i.deleted })
        }).collect();
        Ok(json!(rows))
    }

    fn back_up(&mut self) -> Result<()> {
        let now = self.mac.now();
        let dir = self.mac.backups();
        let made = (|| {
            let o = self.open()?;
            std::fs::create_dir_all(&dir)?;
            o.backup(&dir.join(format!("Vault {}.vault", o.store.stamp(now)?)))
        })();
        let last: Backed = self.open()?.store.open_record("backup");
        let rec = match &made { Ok(_) => Backed { at: now, error: None }, Err(e) => Backed { at: if last.error.is_some() { now } else { now.max(last.at) }, error: Some(e.to_string()) } };
        self.open()?.store.put_open_record("backup", &rec)?;
        made?;
        // Only files with exactly our own name pattern are ever cleaned up.
        let ours = |n: &str| n.len() == 29 && n.starts_with("Vault ") && n.ends_with(".vault") && n[6..23].bytes().all(|b| b.is_ascii_digit() || b == b'-' || b == b' ');
        let mut all: Vec<PathBuf> = std::fs::read_dir(&dir)?.flatten().map(|e| e.path()).filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.is_ascii() && ours(n))).collect();
        all.sort();
        for p in all.iter().rev().skip(KEEP_BACKUPS) { let _ = std::fs::remove_file(p); }
        Ok(())
    }

    /// Reads a file the person chose or dropped. Nothing is saved yet.
    pub fn import_file(&mut self, path: PathBuf) -> Result<Value> {
        self.open()?;
        if std::fs::metadata(&path)?.len() > 64 << 20 { return Err(Error::invalid("That file is too large to be a LastPass export.")); }
        let bytes = Zeroizing::new(std::fs::read(&path)?);
        let items = import::read(&bytes, self.mac.now())?;
        let mine = self.open()?.items()?;
        let hosts: Vec<String> = mine.iter().filter(|(_, i)| i.deleted.is_none()).map(|(_, i)| checks::host(&i.url)).collect();
        let known = Known::new(hosts.iter().map(|h| &**h));
        // Without a website, the entry's own address and name tell it apart, so two apps are never merged.
        let place = |i: &Item| match checks::place(&i.url) { p if p.is_empty() => format!("{}\n{}", i.url, i.name), p => p };
        let mut by: HashMap<(String, &str), &(Id, Item)> = HashMap::new();
        for m in mine.iter().filter(|(_, i)| i.kind == Kind::Login && i.deleted.is_none()) { by.insert((place(&m.1), &m.1.user), m); }
        let mut matches = vec![];
        let rows: Vec<Value> = items.iter().map(|i| {
            let site = checks::host(&i.url);
            let m = (i.kind == Kind::Login).then(|| by.get(&(place(i), &*i.user))).flatten();
            let twin = i.kind != Kind::Login && mine.iter().any(|(_, x)| x.kind == i.kind && x.deleted.is_none() && x.name == i.name && x.number == i.number && x.notes == i.notes);
            let fake = known.imitated(&i.url);
            matches.push(m.map(|m| m.0.clone()));
            let state = match m {
                Some(m) if m.1.pw == i.pw => "same",
                Some(_) if i.pw.is_empty() => "same",
                Some(_) => "differs",
                None if twin => "same",
                None if i.kind == Kind::Login && i.pw.is_empty() => "empty",
                None if fake.is_some() => "fake",
                None => "new",
            };
            json!({ "name": i.name, "type": i.kind, "user": i.user, "folder": i.folder, "site": site, "state": state, "match": m.is_some() || twin, "fake": fake })
        }).collect();
        let converted = items.iter().filter(|i| !i.history.is_empty()).count();
        let file = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        self.import = Some(Import { path, items, matches, deleted: false });
        Ok(json!({ "file": file, "rows": rows, "converted": converted }))
    }
    fn import_run(&mut self, rows: Vec<Row>) -> Result<Value> {
        let now = self.mac.now();
        let m = self.import.take().ok_or_else(|| Error::invalid("Choose the export file again."))?;
        let mut put = vec![];
        for r in &rows {
            let Some(new) = m.items.get(r.n) else { continue };
            match &m.matches[r.n] {
                Some(id) if !r.both => {
                    let mut old = self.open()?.get(id)?;
                    old.set_password(&new.pw, now);
                    if old.totp.is_empty() { old.totp = new.totp.clone() }
                    if old.notes.is_empty() { old.notes = new.notes.clone() }
                    put.push((Some(id.clone()), old));
                }
                _ => put.push((None, new.clone())),
            }
        }
        let saved = self.open_mut()?.put(put);
        self.import = Some(m);
        Ok(json!(saved?.len()))
    }

    fn restore_run(&mut self, pw: &str) -> Result<()> {
        let from = self.restore.clone().ok_or_else(|| Error::invalid("Choose the backup again."))?;
        let tmp = self.dir.join("vault.restore");
        let _ = std::fs::remove_file(&tmp);
        std::fs::copy(&from, &tmp)?;
        // Proved to open before the current vault is touched. Dropped again so the file can be moved.
        let stamp = match Store::open(&tmp).and_then(|s| s.unlock_master(pw).map_err(|(_, e)| e)).and_then(|o| o.store.stamp(self.mac.now())) {
            Ok(s) => s,
            Err(e) => { let _ = std::fs::remove_file(&tmp); return Err(e); }
        };
        // Whatever is here now is kept, even when it is damaged.
        self.state = State::None;
        if self.file().exists() { std::fs::rename(self.file(), self.dir.join(format!("before restore {stamp}.vault")))?; }
        std::fs::rename(&tmp, self.file())?;
        self.touch_off();
        let s = Store::open(&self.file())?;
        s.put_open_record("guard", &Guard::default())?;
        self.state = State::Locked(s);
        self.restore = None;
        self.problem = None;
        let seen = self.seen_file();
        self.unlock(|s| { let mut o = s.unlock_master(pw)?; let _ = o.trust(&seen); Ok(o) }, true)
    }

    fn save(&mut self, d: Draft) -> Result<Value> {
        let now = self.mac.now();
        if d.name.trim().is_empty() { return Err(Error::invalid("Give this item a name so you can find it.")); }
        if !d.totp.trim().is_empty() { totp::check(&d.totp)?; }
        let mut i = match &d.id { Some(id) => self.open()?.get(id)?, None => { let mut i = Item::default(); i.kind = d.kind; i.created = now; i } };
        let was = d.id.is_some() && i.kind == Kind::Login && self.risky(&i);
        i.set_password(&d.pw, now);
        i.name = d.name.trim().into();
        i.folder = d.folder.trim().into();
        i.user = d.user;
        i.url = d.url.trim().into();
        i.totp = d.totp.trim().into();
        i.notes = d.notes.to_string();
        i.holder = d.holder;
        i.number = d.number.to_string();
        i.expiry = d.expiry;
        i.cvv = d.cvv.to_string();
        i.pin = d.pin.to_string();
        i.changed = now;
        let fixed = was && !self.risky(&i);
        let id = self.open_mut()?.put(vec![(d.id, i)])?.remove(0);
        Ok(json!({ "id": id, "fixed": fixed }))
    }
    fn change(&mut self, id: Id, f: impl FnOnce(&mut Item)) -> Result<Value> {
        let o = self.open_mut()?;
        let mut i = o.get(&id)?;
        f(&mut i);
        o.put(vec![(Some(id), i)])?;
        Ok(Value::Null)
    }

    fn status(&self) -> Value {
        let g = self.guard();
        let ready = self.touch_ready();
        let b: Backed = self.store().map(|s| s.open_record("backup")).unwrap_or_default();
        let health = self.open().map(|o| o.health).unwrap_or_default();
        json!({
            "state": match self.state { State::None => "none", State::Locked(_) => "locked", State::Open(_) => "open" },
            "problem": self.problem, "why": self.why, "touch": ready, "touchPossible": self.mac.touch_available(), "mayFill": self.mac.may_fill(),
            "off": ready && g.fails >= FREE_TRIES, "wait": if ready { 0 } else { self.wait(&g) }, "fails": g.fails,
            "prefs": self.prefs, "mustSetMaster": self.must_set_master, "wrongTries": self.wrong_tries.map(|(n, at)| json!({ "n": n, "at": at })),
            "changedOutside": health.changed_outside, "older": health.older, "unreadable": health.unreadable,
            "backup": { "at": b.at, "error": b.error, "folder": self.mac.backups().file_name().map(|n| n.to_string_lossy().into_owned()) },
        })
    }

    pub fn call(&mut self, r: Request) -> Result<Value> {
        // After the recovery key was used, a new master password comes before anything else.
        if self.must_set_master && !matches!(r, Request::Status | Request::Active | Request::Lock | Request::SetMaster { .. } | Request::MasterFinish { .. } | Request::Strength { .. }) {
            return Err(Error::invalid("Choose a new master password first."));
        }
        if !matches!(r, Request::Status | Request::Code { .. }) { self.active = self.mac.now() }
        let ok = Ok(Value::Null);
        match r {
            Request::Status => Ok(self.status()),
            Request::Active => ok,
            Request::Lock => { self.lock("you"); ok }
            Request::SetupBegin { password } => {
                if !matches!(self.state, State::None) || self.problem.is_some() { return Err(Error::invalid("There is already a vault on this Mac.")); }
                master_ok(&password)?;
                let key = Zeroizing::new(generate::recovery_key());
                let shown = json!(groups(&key));
                self.setup = Some((password, key));
                Ok(shown)
            }
            Request::SetupFinish { last } => {
                let (pw, key) = self.setup.as_ref().ok_or_else(|| Error::invalid("Start again from the first step."))?;
                if !same_last4(&last, key) { return Err(Error::invalid("That does not match the last four characters of the key.")); }
                let mut o = Store::create(&self.file(), pw, key, self.cost)?;
                o.trust(&self.seen_file())?;
                self.state = State::Open(o);
                self.setup = None;
                self.touch_off();
                self.opened(true)?;
                if self.mac.touch_available() && self.touch_on().is_ok() { self.prefs.touch = true }
                let p = self.prefs.clone();
                self.open_mut()?.set_settings(&p)?;
                ok
            }
            Request::Print => { self.mac.print(); ok }
            Request::Unlock { password } => { self.try_password(&password)?; ok }
            Request::UnlockRecovery { key } => {
                let k = Zeroizing::new(generate::read_recovery_key(&key).ok_or_else(|| Error::invalid("A recovery key has 32 letters and numbers."))?);
                self.unlock(|s| s.unlock_recovery(&k), false).map_err(|e| if matches!(e, Error::WrongKey) { Error::invalid("That is not the recovery key for this vault.") } else { e })?;
                self.must_set_master = true;
                ok
            }
            Request::UnlockTouch => {
                if !self.touch_ready() { return Err(Error::invalid("Enter your master password first.")); }
                let blob = std::fs::read(self.touch_file())?;
                let id = *self.store().ok_or(Error::Locked)?.id();
                match self.mac.touch_open(&blob, &id).and_then(|k| self.unlock(|s| s.unlock_key(k), false)) {
                    Err(Error::WrongKey | Error::Damaged) => { self.touch_off(); Err(Error::invalid("The fingerprints on this Mac changed. Enter your master password.")) }
                    r => r.map(|_| Value::Null),
                }
            }
            Request::List => self.list(),
            Request::Detail { id } => {
                let i = self.open()?.get(&id)?;
                Ok(json!({ "id": id, "page": crate::web::change_page(&checks::host(&i.url)).is_some(), "notes": i.notes, "holder": i.holder, "expiry": i.expiry, "url": i.url, "has": { "pw": !i.pw.is_empty(), "number": !i.number.is_empty(), "cvv": !i.cvv.is_empty(), "pin": !i.pin.is_empty() },
                    "history": i.history.iter().map(|h| h.at).collect::<Vec<_>>() }))
            }
            Request::Reveal { id, field } => Ok(json!(self.open()?.get(&id)?.secret(&field))),
            Request::Copy { id, field } => { self.copy(&id, &field)?; ok }
            Request::Code { id } => {
                let now = self.mac.now() as u64;
                let (code, _, period) = totp::code(&self.open()?.get(&id)?.totp, now / 1000)?;
                Ok(json!({ "code": code, "left": period * 1000 - now % (period * 1000), "period": period * 1000 }))
            }
            Request::Edit { id } => {
                let i = self.open()?.get(&id)?;
                Ok(json!({ "id": id, "type": i.kind, "name": i.name, "folder": i.folder, "user": i.user, "pw": i.pw, "url": i.url, "totp": i.totp, "notes": i.notes, "holder": i.holder, "number": i.number, "expiry": i.expiry, "cvv": i.cvv, "pin": i.pin }))
            }
            Request::Save { item } => self.save(item),
            Request::Fav { id } => self.change(id, |i| i.fav = !i.fav),
            Request::Delete { id } => { let now = self.mac.now(); self.change(id, |i| i.deleted = Some(now)) }
            Request::Restore { id } => self.change(id, |i| i.deleted = None),
            Request::Purge { id } => {
                // Only from Recently deleted, never straight from the list.
                if self.open()?.get(&id)?.deleted.is_none() { return Err(Error::invalid("Delete the item first.")); }
                self.open_mut()?.remove(&[id])?;
                ok
            }
            Request::Strength { password, master } => { let s = checks::strength(&password); Ok(json!({ "v": s.v, "label": s.label, "low": s.low || master && !checks::good_master(&password) })) }
            Request::Generate { options } => Ok(suggestion(options)),
            Request::Imitates { site } => {
                let hosts: Vec<String> = self.open()?.items()?.iter().map(|(_, i)| checks::host(&i.url)).collect();
                Ok(json!(Known::new(hosts.iter().map(|h| &**h)).imitated(&site)))
            }
            Request::Open { id } => { let u = web_address(&self.open()?.get(&id)?.url)?; self.mac.open_url(&u); ok }
            Request::SetPrefs { prefs } => {
                let p = Prefs { lock_after: prefs.lock_after.clamp(0, 60), clip: prefs.clip.min(600), ..prefs };
                self.open()?;
                if p.touch && !self.touch_file().exists() { self.touch_on()? } else if !p.touch { self.touch_off() }
                self.open_mut()?.set_settings(&p)?;
                let old = std::mem::replace(&mut self.prefs, p);
                if let Err(e) = self.helpers() { self.open_mut()?.set_settings(&old)?; self.prefs = old; return Err(e); }
                if self.prefs.fill && !old.fill && !self.mac.may_fill() { self.mac.ask_fill() }
                ok
            }
            Request::AskFill => { self.mac.ask_fill(); ok }
            Request::ShowExtension => { self.open()?; self.mac.show_extension()?; ok }
            Request::ChangeBegin { id, fresh, plain } => self.change_begin(id, fresh, plain),
            Request::ChangeOpen { id } => self.change_open(&id),
            Request::ChangeDone { id } => self.change_done(id),
            Request::ChangeCancel { id } => self.change(id, |i| i.next.clear()),
            Request::LeaveInfo { id } => self.leave_info(&id),
            Request::LeaveOpen { id } => { self.leave_open(&id)?; ok }
            Request::LeaveMail { to, subject, body } => { self.leave_mail(&to, &subject, &body)?; ok }
            Request::LeaveAsked { id, on } => { let now = self.mac.now(); self.change(id, |i| i.asked = on.then_some(now)) }
            Request::OpenReal { site } => { self.open()?; self.mac.open_url(&web_address(&checks::host(&site))?); ok }
            Request::NoticeOk => {
                self.wrong_tries = None;
                let h = self.open()?.health;
                if h.changed_outside || h.older { self.open_mut()?.reseal()? }
                ok
            }
            Request::ImportPick => match self.mac.pick(Pick::Import) { Some(p) => self.import_file(p), None => Err(Error::Cancelled) },
            Request::ImportRun { rows } => self.import_run(rows),
            Request::ImportDelete => {
                let m = self.import.as_mut().ok_or(Error::Cancelled)?;
                if !m.deleted { std::fs::remove_file(&m.path)?; m.deleted = true }
                ok
            }
            Request::ImportCancel => { self.import = None; ok }
            Request::BackupNow => { self.back_up()?; ok }
            Request::RestorePick => {
                if matches!(self.state, State::Locked(_)) { return Err(Error::Locked); }
                let p = self.mac.pick(Pick::Backup).ok_or(Error::Cancelled)?;
                let name = p.file_name().map(|n| n.to_string_lossy().into_owned());
                self.restore = Some(p);
                Ok(json!(name))
            }
            Request::RestoreRun { password } => {
                if matches!(self.state, State::Locked(_)) { return Err(Error::Locked); }
                self.restore_run(&password).map_err(|e| if matches!(e, Error::WrongKey) { Error::invalid("That password does not open this backup.") } else { e })?;
                ok
            }
            Request::ChangeMaster { current, new } => { self.check_current(&current)?; self.begin_master(&new) }
            Request::SetMaster { new } => { if !self.must_set_master { return Err(Error::Locked); } self.begin_master(&new) }
            Request::MasterFinish { last } => self.finish_master(&last),
            Request::RecoveryBegin { password } => {
                self.check_current(&password)?;
                let key = Zeroizing::new(generate::recovery_key());
                let shown = json!(groups(&key));
                // The master password is kept until the new key is confirmed, so the whole vault can be re-keyed then.
                self.new_recovery = Some((password, key));
                Ok(shown)
            }
            Request::RecoveryFinish { last } => {
                let (pw, key) = self.new_recovery.clone().ok_or(Error::Cancelled)?;
                if !same_last4(&last, &key) { return Err(Error::invalid("That does not match the last four characters of the key.")); }
                let cost = self.cost;
                self.open_mut()?.rekey(&pw, cost, &key)?;
                self.new_recovery = None;
                if self.prefs.touch { let _ = self.touch_on(); }
                ok
            }
        }
    }
    fn check_current(&self, pw: &str) -> Result<()> {
        self.open()?.store.check_master(pw).map_err(|e| if matches!(e, Error::WrongKey) { Error::invalid("That is not your current master password.") } else { e })
    }
    /// First step of changing the master password: makes the new recovery key the change will issue and
    /// keeps it with the new password until it is confirmed. Changing the password makes a brand-new vault
    /// key, which retires the old recovery key too, so a fresh one has to be issued. Returns the key to show.
    fn begin_master(&mut self, new: &str) -> Result<Value> {
        master_ok(new)?;
        self.open()?;
        let key = Zeroizing::new(generate::recovery_key());
        let shown = json!(groups(&key));
        self.change_master = Some((Zeroizing::new(new.to_string()), key));
        Ok(shown)
    }
    /// Second step: re-keys the whole vault under the new master password and the new recovery key, so no
    /// older copy of the file opens with the old ones.
    fn finish_master(&mut self, last: &str) -> Result<Value> {
        let (new, key) = self.change_master.clone().ok_or(Error::Cancelled)?;
        if !same_last4(last, &key) { return Err(Error::invalid("That does not match the last four characters of the key.")); }
        let (cost, boot) = (self.cost, self.mac.boot());
        self.open_mut()?.rekey(&new, cost, &key)?;
        self.open()?.store.put_open_record("guard", &Guard { boot, ..Default::default() })?;
        self.change_master = None;
        self.must_set_master = false;
        // The Touch ID key sealed the old vault key, so replace it with one for the new key, or drop a stale one.
        if self.prefs.touch { let _ = self.touch_on(); } else { self.touch_off(); }
        Ok(Value::Null)
    }
}

fn master_ok(pw: &str) -> Result<()> {
    if checks::good_master(pw) { Ok(()) } else { Err(Error::invalid("Choose a stronger password. Try five or more random words.")) }
}
/// Only ordinary web addresses are ever opened, never files or other apps.
fn suggestion(o: generate::Options) -> Value { let p = generate::password(o); let s = checks::strength(&p); json!({ "value": p, "v": s.v, "label": s.label, "low": s.low }) }
fn web_address(site: &str) -> Result<String> {
    let s = site.trim();
    let u = url::Url::parse(&if s.contains("://") { s.to_string() } else { format!("https://{s}") }).ok();
    u.filter(|u| matches!(u.scheme(), "https" | "http") && u.host_str().is_some()).map(|u| u.to_string()).ok_or_else(|| Error::invalid("This is not a web address."))
}
