//! The vault file. One random key encrypts every item; that key is stored only in sealed form,
//! once for the master password and once for the recovery key.
use crate::crypto::{self, Cost, Key};
use crate::item::Item;
use crate::{Error, Result};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

const FORMAT: &[u8] = b"local-vault 1";
pub type Id = String;

#[derive(Serialize, Deserialize)]
struct Slot { cost: Option<Cost>, salt: [u8; 16], sealed: Vec<u8> }

/// `v` 0 is from before the key slots were covered. The two notices stay in the seal until the person has
/// answered them, so an ordinary save cannot make them go away unseen.
#[derive(Serialize, Deserialize)]
struct Seal { rev: u64, digest: [u8; 32], #[serde(default)] v: u8, #[serde(default)] changed: bool, #[serde(default)] older: bool }

#[derive(Default, Debug, PartialEq, Clone, Copy)]
pub struct Health {
    /// Something other than this app added, removed or replaced data.
    pub changed_outside: bool,
    /// The whole file was swapped for an earlier copy of itself.
    pub older: bool,
    pub unreadable: usize,
}

pub struct Store { db: Connection, path: PathBuf, id: [u8; 16] }

/// A store together with its key. Dropping it wipes the key.
pub struct Open { pub store: Store, key: Key, pub health: Health, seen: Option<PathBuf> }

fn connect(path: &Path, create: bool) -> Result<Connection> {
    let mut flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    if create { flags |= OpenFlags::SQLITE_OPEN_CREATE }
    let db = Connection::open_with_flags(path, flags)?;
    // secure_delete overwrites removed rows; exclusive locking keeps a second copy of the app out.
    db.execute_batch("PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF;")?;
    Ok(db)
}
fn private(path: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    Ok(std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?)
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let db = connect(path, false)?;
        let get = |k: &str| -> Result<Option<Vec<u8>>> { Ok(db.query_row("SELECT v FROM meta WHERE k=?1", [k], |r| r.get(0)).optional()?) };
        let format = get("format").map_err(|e| match e { Error::Storage(m) if m.contains("no such table") => Error::Damaged, e => e })?;
        if format.as_deref() != Some(FORMAT) { return Err(Error::Damaged); }
        let id = get("id")?.and_then(|v| v.try_into().ok()).ok_or(Error::Damaged)?;
        Ok(Store { db, path: path.into(), id })
    }

    /// Builds the vault under a temporary name first, so a crash cannot leave half a vault behind.
    pub fn create(path: &Path, password: &str, recovery: &str, cost: Cost) -> Result<Open> {
        if path.exists() { return Err(Error::invalid("There is already a vault here.")); }
        let tmp = path.with_extension("new");
        let _ = std::fs::remove_file(&tmp);
        {
            let db = connect(&tmp, true)?;
            private(&tmp)?;
            db.execute_batch("CREATE TABLE meta(k TEXT PRIMARY KEY, v BLOB NOT NULL) WITHOUT ROWID; CREATE TABLE items(id TEXT PRIMARY KEY, data BLOB NOT NULL) WITHOUT ROWID;")?;
            let store = Store { db, path: tmp.clone(), id: crypto::random() };
            store.put_meta("format", FORMAT)?;
            store.put_meta("id", &store.id)?;
            let mut open = Open { store, key: Key::random(), health: Health::default(), seen: None };
            open.set_master(password, cost)?;
            open.set_recovery(recovery)?;
        }
        std::fs::rename(&tmp, path)?;
        Store::open(path)?.unlock_master(password).map_err(|(_, e)| e)
    }

    fn meta(&self, k: &str) -> Result<Option<Vec<u8>>> {
        Ok(self.db.query_row("SELECT v FROM meta WHERE k=?1", [k], |r| r.get(0)).optional()?)
    }
    fn put_meta(&self, k: &str, v: &[u8]) -> Result<()> {
        self.db.execute("INSERT INTO meta(k,v) VALUES(?1,?2) ON CONFLICT(k) DO UPDATE SET v=?2", params![k, v])?;
        Ok(())
    }
    /// Small records that must be readable while locked, such as the count of wrong tries. Never secret.
    pub fn open_record<T: DeserializeOwned + Default>(&self, k: &str) -> T {
        self.meta(k).ok().flatten().and_then(|v| serde_json::from_slice(&v).ok()).unwrap_or_default()
    }
    pub fn put_open_record<T: Serialize>(&self, k: &str, v: &T) -> Result<()> {
        self.put_meta(k, &serde_json::to_vec(v).expect("plain data"))
    }

    /// Local date and time for file names, such as "2026-12-29 091204".
    pub fn stamp(&self, ms: i64) -> Result<String> {
        Ok(self.db.query_row("SELECT strftime('%Y-%m-%d %H%M%S', ?1 / 1000, 'unixepoch', 'localtime')", [ms], |r| r.get(0))?)
    }
    pub fn id(&self) -> &[u8; 16] { &self.id }
    pub fn path(&self) -> &Path { &self.path }
    /// Ties every sealed value to this vault and to its place in it, so values cannot be moved around.
    fn label(&self, what: &str) -> Vec<u8> { [FORMAT, &self.id, what.as_bytes()].join(&0) }
    fn slot(&self, name: &str) -> Result<Slot> {
        serde_json::from_slice(&self.meta(name)?.ok_or(Error::Damaged)?).map_err(|_| Error::Damaged)
    }

    fn try_key(&self, name: &str, make: impl FnOnce(&Slot) -> Result<Key>) -> Result<Key> {
        let s = self.slot(name)?;
        Key::from_slice(&crypto::open(&make(&s)?, &self.label(name), &s.sealed)?)
    }
    /// On failure the store comes back, still locked, so the person can try again.
    pub fn unlock_master(self, password: &str) -> std::result::Result<Open, (Store, Error)> {
        let k = self.try_key("master", |s| crypto::key_from_password(password, &s.salt, s.cost.ok_or(Error::Damaged)?));
        self.finish(k)
    }
    pub fn unlock_recovery(self, key: &str) -> std::result::Result<Open, (Store, Error)> {
        let k = self.try_key("recovery", |s| Ok(crypto::key_from_random(key.as_bytes(), &s.salt)));
        self.finish(k)
    }
    /// For a key that Touch ID released.
    pub fn unlock_key(self, key: Key) -> std::result::Result<Open, (Store, Error)> { self.finish(Ok(key)) }

    fn finish(self, key: Result<Key>) -> std::result::Result<Open, (Store, Error)> {
        let key = match key { Ok(k) => k, Err(e) => return Err((self, e)) };
        let mut o = Open { store: self, key, health: Health::default(), seen: None };
        match o.examine() {
            Ok(h) => { o.health = h; Ok(o) }
            Err(e) => Err((o.store, e)),
        }
    }
    pub fn check_master(&self, password: &str) -> Result<()> {
        self.try_key("master", |s| crypto::key_from_password(password, &s.salt, s.cost.ok_or(Error::Damaged)?)).map(|_| ())
    }
}

impl Open {
    pub fn key(&self) -> &Key { &self.key }
    pub fn lock(self) -> Store { self.store }

    /// Covers the items, the settings and both ways in, so a broken recovery key is noticed before it is needed.
    fn digest(&self, v: u8) -> Result<[u8; 32]> {
        let mut parts: Vec<Vec<u8>> = vec![];
        let keys = if v == 0 { "'settings'" } else { "'settings', 'master', 'recovery'" };
        let mut q = self.store.db.prepare(&format!("SELECT k, v FROM meta WHERE k IN ({keys}) UNION ALL SELECT 'item ' || id, data FROM items ORDER BY 1"))?;
        let mut r = q.query([])?;
        while let Some(r) = r.next()? {
            parts.push(r.get::<_, String>(0)?.into_bytes());
            parts.push(crypto::hash(&[&r.get::<_, Vec<u8>>(1)?]).to_vec());
        }
        Ok(crypto::hash(&parts.iter().map(|p| &p[..]).collect::<Vec<_>>()))
    }
    /// The seal proves the key is right, then the digest shows whether anything was changed behind our back.
    fn examine(&self) -> Result<Health> {
        let seal = self.seal()?.ok_or(Error::Damaged)?;
        let unreadable = self.raw()?.iter().filter(|(_, i)| i.is_none()).count();
        Ok(Health { changed_outside: seal.changed || seal.digest != self.digest(seal.v)?, older: seal.older, unreadable })
    }
    fn seal(&self) -> Result<Option<Seal>> {
        self.store.meta("seal")?.map(|raw| serde_json::from_slice(&crypto::open(&self.key, &self.store.label("seal"), &raw)?).map_err(|_| Error::Damaged)).transpose()
    }
    fn put_seal(&self, rev: u64) -> Result<()> {
        let s = Seal { rev, digest: self.digest(1)?, v: 1, changed: self.health.changed_outside, older: self.health.older };
        self.store.put_meta("seal", &crypto::seal(&self.key, &self.store.label("seal"), &serde_json::to_vec(&s).expect("plain data")))
    }

    /// Starts comparing this file with a note kept beside it of the newest version seen. A file older than its
    /// note, or without the note it should have, is an earlier copy put back. Someone who puts back both
    /// together is not noticed: nothing on the Mac is out of reach of a program running as its owner.
    pub fn watch(&mut self, note: &Path) -> Result<()> {
        let s = self.seal()?.ok_or(Error::Damaged)?;
        let older = match std::fs::read(note) {
            Ok(b) => crypto::open(&self.key, &self.store.label("seen"), &b).ok().and_then(|n| serde_json::from_slice::<u64>(&n).ok()).is_none_or(|n| n > s.rev),
            // A vault from before notes were kept has none yet.
            Err(_) => s.v > 0,
        };
        self.seen = Some(note.into());
        self.health.older |= older;
        if older || s.v == 0 { self.write(|_| Ok(())) } else { self.note(s.rev); Ok(()) }
    }
    /// Takes the file as the newest version, for a new vault or a backup the person restored.
    pub fn trust(&mut self, note: &Path) -> Result<()> {
        self.seen = Some(note.into());
        self.reseal()
    }
    /// Written after the change is saved, so a crash in between leaves a note that is behind, which is harmless.
    fn note(&self, rev: u64) {
        let Some(p) = &self.seen else { return };
        let tmp = p.with_extension("seen-new");
        let _ = (|| {
            use std::io::Write;
            let mut f = std::fs::File::create(&tmp)?;
            f.write_all(&crypto::seal(&self.key, &self.store.label("seen"), rev.to_string().as_bytes()))?;
            f.sync_all()?;
            private(&tmp)?;
            Ok::<_, Error>(std::fs::rename(&tmp, p)?)
        })();
    }
    /// Every change goes through here: all of it is saved together with a fresh seal, or none of it is.
    fn write<T>(&mut self, f: impl FnOnce(&Self) -> Result<T>) -> Result<T> {
        self.store.db.execute_batch("BEGIN IMMEDIATE")?;
        let done = (|| {
            let out = f(self)?;
            let rev = self.seal()?.map_or(0, |s| s.rev) + 1;
            self.put_seal(rev)?;
            self.store.db.execute_batch("COMMIT")?;
            Ok((out, rev))
        })();
        match done {
            Ok((out, rev)) => { self.note(rev); Ok(out) }
            Err(e) => { let _ = self.store.db.execute_batch("ROLLBACK"); Err(e) }
        }
    }
    /// Accepts the vault as it is now after an outside change.
    pub fn reseal(&mut self) -> Result<()> {
        let was = self.health;
        self.health = Health { unreadable: was.unreadable, ..Default::default() };
        self.write(|_| Ok(())).inspect_err(|_| self.health = was)
    }

    fn raw(&self) -> Result<Vec<(Id, Option<Item>)>> {
        let mut q = self.store.db.prepare("SELECT id, data FROM items ORDER BY id")?;
        let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?;
        rows.map(|r| { let (id, d) = r?; let i = self.decode(&id, &d).ok(); Ok((id, i)) }).collect()
    }
    fn decode(&self, id: &str, data: &[u8]) -> Result<Item> {
        serde_json::from_slice(&crypto::open(&self.key, &self.store.label(&format!("item {id}")), data)?).map_err(|_| Error::Damaged)
    }
    fn encode(&self, id: &str, item: &Item) -> Vec<u8> {
        // Reserved up front so the buffer does not grow and leave copies of itself behind.
        let mut buf = Zeroizing::new(Vec::with_capacity(4096 + item.notes.len() * 2 + item.history.len() * 256));
        serde_json::to_writer(&mut *buf, item).expect("plain data");
        crypto::seal(&self.key, &self.store.label(&format!("item {id}")), &buf)
    }
    /// Decrypts everything. Callers take what they need and drop the rest at once.
    pub fn items(&self) -> Result<Vec<(Id, Item)>> { Ok(self.raw()?.into_iter().filter_map(|(id, i)| Some((id, i?))).collect()) }
    pub fn get(&self, id: &str) -> Result<Item> {
        let d: Option<Vec<u8>> = self.store.db.query_row("SELECT data FROM items WHERE id=?1", [id], |r| r.get(0)).optional()?;
        self.decode(id, &d.ok_or_else(|| Error::invalid("That item is no longer in the vault."))?)
    }
    /// Saves items together. An item without an id is new. Returns the ids.
    pub fn put(&mut self, items: Vec<(Option<Id>, Item)>) -> Result<Vec<Id>> {
        self.write(|o| items.iter().map(|(id, item)| {
            let id = id.clone().unwrap_or_else(|| crypto::random::<16>().iter().map(|b| format!("{b:02x}")).collect());
            o.store.db.execute("INSERT INTO items(id,data) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET data=?2", params![id, o.encode(&id, item)])?;
            Ok(id)
        }).collect())
    }
    pub fn remove(&mut self, ids: &[Id]) -> Result<()> {
        if ids.is_empty() { return Ok(()); }
        self.write(|o| { for id in ids { o.store.db.execute("DELETE FROM items WHERE id=?1", [id])?; } Ok(()) })
    }
    pub fn settings<T: DeserializeOwned + Default>(&self) -> T {
        self.store.meta("settings").ok().flatten().and_then(|v| crypto::open(&self.key, &self.store.label("settings"), &v).ok())
            .and_then(|v| serde_json::from_slice(&v).ok()).unwrap_or_default()
    }
    pub fn set_settings<T: Serialize>(&mut self, v: &T) -> Result<()> {
        let v = serde_json::to_vec(v).expect("plain data");
        self.write(|o| o.store.put_meta("settings", &crypto::seal(&o.key, &o.store.label("settings"), &v)))
    }

    fn put_slot(&self, name: &str, cost: Option<Cost>, salt: [u8; 16], with: Key) -> Result<()> {
        let s = Slot { cost, salt, sealed: crypto::seal(&with, &self.store.label(name), self.key.bytes()) };
        self.store.put_open_record(name, &s)
    }
    pub fn set_master(&mut self, password: &str, cost: Cost) -> Result<()> {
        let salt = crypto::random();
        let with = crypto::key_from_password(password, &salt, cost)?;
        self.write(|o| o.put_slot("master", Some(cost), salt, with))
    }
    pub fn set_recovery(&mut self, key: &str) -> Result<()> {
        let salt = crypto::random();
        self.write(|o| o.put_slot("recovery", None, salt, crypto::key_from_random(key.as_bytes(), &salt)))
    }

    /// Makes a brand-new vault key, re-encrypts everything with it, and re-wraps both slots in one
    /// transaction. Afterwards no older copy of this file opens with the old master password or the
    /// old recovery key, so both must be supplied. Readable items only; an already-unreadable item
    /// keeps its old bytes and stays unreadable, as it was.
    pub fn rekey(&mut self, password: &str, cost: Cost, recovery: &str) -> Result<()> {
        let items = self.items()?;
        let settings = match self.store.meta("settings")? {
            Some(v) => Some(Zeroizing::new(crypto::open(&self.key, &self.store.label("settings"), &v)?)),
            None => None,
        };
        // Read the running count with the current key before the key is replaced.
        let rev = self.seal()?.map_or(0, |s| s.rev) + 1;
        // Started first, so a failure here leaves the current key in place.
        self.store.db.execute_batch("BEGIN IMMEDIATE")?;
        let old = std::mem::replace(&mut self.key, Key::random());
        let done = (|| {
            for (id, item) in &items {
                self.store.db.execute("UPDATE items SET data=?2 WHERE id=?1", params![id, self.encode(id, item)])?;
            }
            if let Some(bytes) = &settings {
                self.store.put_meta("settings", &crypto::seal(&self.key, &self.store.label("settings"), bytes))?;
            }
            let msalt = crypto::random();
            self.put_slot("master", Some(cost), msalt, crypto::key_from_password(password, &msalt, cost)?)?;
            let rsalt = crypto::random();
            self.put_slot("recovery", None, rsalt, crypto::key_from_random(recovery.as_bytes(), &rsalt))?;
            self.put_seal(rev)?;
            self.store.db.execute_batch("COMMIT")?;
            Ok(())
        })();
        if done.is_err() { let _ = self.store.db.execute_batch("ROLLBACK"); self.key = old; } else { self.note(rev); }
        done
    }

    /// Writes a complete encrypted copy, then opens that copy with the current key to prove it works.
    pub fn backup(&self, to: &Path) -> Result<usize> {
        let tmp = to.with_extension("part");
        let _ = std::fs::remove_file(&tmp);
        let name = tmp.to_str().ok_or_else(|| Error::invalid("That folder name cannot be used."))?;
        self.store.db.execute("VACUUM INTO ?1", [name])?;
        private(&tmp)?;
        let copy = Store::open(&tmp)?.unlock_key(Key::from_slice(self.key.bytes())?).map_err(|(_, e)| e)?;
        let n = copy.items()?.len();
        if copy.health != self.health || n != self.items()?.len() { return Err(Error::Storage("The backup did not match the vault.".into())); }
        drop(copy);
        std::fs::File::open(&tmp)?.sync_all()?;
        std::fs::rename(&tmp, to)?;
        Ok(n)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_vault_from_before_the_wider_seal_opens_without_a_false_notice() {
        let d = tempfile::tempdir().unwrap();
        let (p, note) = (d.path().join("vault.db"), d.path().join("vault.seen"));
        let o = Store::create(&p, "pw", "rk", Cost::TEST).unwrap();
        // The seal exactly as earlier versions wrote it.
        let old = serde_json::to_vec(&serde_json::json!({ "rev": 7, "digest": o.digest(0).unwrap() })).unwrap();
        o.store.put_meta("seal", &crypto::seal(&o.key, &o.store.label("seal"), &old)).unwrap();
        drop(o);
        let open = || { let mut o = Store::open(&p).unwrap().unlock_master("pw").map_err(|e| e.1).unwrap(); o.watch(&note).unwrap(); o };
        let o = open();
        assert!(o.health == Health::default() && o.seal().unwrap().is_some_and(|s| s.v == 1 && s.rev == 8) && note.exists());
        drop(o);
        assert_eq!(open().health, Health::default());
    }
}
