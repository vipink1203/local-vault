use rusqlite::Connection;
use vault_core::{crypto::Cost, item::Item, store::{Open, Store}, Error};

const PW: &str = "cedar-lantern-orbit-plum-gravel";
const RK: &str = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
struct T { _d: tempfile::TempDir, p: std::path::PathBuf }
fn new() -> (T, Open) {
    let d = tempfile::tempdir().unwrap();
    let p = d.path().join("vault.db");
    let o = Store::create(&p, PW, RK, Cost::TEST).unwrap();
    (T { _d: d, p }, o)
}
fn item(n: &str) -> Item {
    let mut i = Item::default();
    (i.name, i.user, i.pw, i.url) = (n.into(), "sam-user".into(), format!("secret-{n}"), "https://site.example".into());
    i
}
fn open(t: &T) -> Open { Store::open(&t.p).unwrap().unlock_master(PW).map_err(|e| e.1).unwrap() }

#[test]
fn opens_with_password_or_recovery_key_only() {
    let (t, mut o) = new();
    let id = o.put(vec![(None, item("alpha"))]).unwrap().remove(0);
    drop(o);
    let s = Store::open(&t.p).unwrap();
    let (s, e) = s.unlock_master("wrong").err().unwrap();
    assert!(matches!(e, Error::WrongKey));
    let (s, _) = s.unlock_recovery(&RK.replace('Z', "Y")).err().unwrap();
    let s = s.unlock_recovery(RK).map_err(|e| e.1).unwrap().lock();
    let o = s.unlock_master(PW).map_err(|e| e.1).unwrap();
    assert!(o.get(&id).unwrap().pw == "secret-alpha" && o.health == Default::default());
}

#[test]
fn nothing_readable_is_on_disk() {
    let (t, mut o) = new();
    let id = o.put(vec![(None, item("alpha"))]).unwrap().remove(0);
    o.remove(&[id]).unwrap();
    o.put(vec![(None, item("beta"))]).unwrap();
    drop(o);
    let raw = std::fs::read(&t.p).unwrap();
    for word in ["alpha", "beta", "secret", "sam-user", "site.example", PW, RK] {
        assert!(!raw.windows(word.len()).any(|w| w.eq_ignore_ascii_case(word.as_bytes())), "{word} is readable in the file");
    }
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(std::fs::metadata(&t.p).unwrap().permissions().mode() & 0o777, 0o600);
}

#[test]
fn outside_changes_are_noticed() {
    let (t, mut o) = new();
    let ids = o.put(vec![(None, item("a")), (None, item("b")), (None, item("c"))]).unwrap();
    drop(o);
    let sql = |q: &str| { Connection::open(&t.p).unwrap().execute_batch(q).unwrap() };
    let old: Vec<u8> = Connection::open(&t.p).unwrap().query_row("SELECT data FROM items WHERE id=?1", [&ids[0]], |r| r.get(0)).unwrap();

    // An older copy of one item put back in place.
    let mut o = open(&t);
    let mut a = o.get(&ids[0]).unwrap();
    a.set_password("new-one", 5);
    o.put(vec![(Some(ids[0].clone()), a)]).unwrap();
    drop(o);
    assert!(!open(&t).health.changed_outside);
    Connection::open(&t.p).unwrap().execute("UPDATE items SET data=?1 WHERE id=?2", rusqlite::params![old, ids[0]]).unwrap();
    let mut o = open(&t);
    assert!(o.health.changed_outside && o.health.unreadable == 0);
    o.reseal().unwrap();
    drop(o);
    assert!(!open(&t).health.changed_outside);

    // Two items swapped: each is bound to its own id, so neither opens.
    sql(&format!("UPDATE items SET data=(SELECT data FROM items WHERE id='{}') WHERE id='{}'", ids[1], ids[2]));
    let o = open(&t);
    assert!(o.health.changed_outside && o.health.unreadable == 1 && o.items().unwrap().len() == 2);
    drop(o);
    sql(&format!("DELETE FROM items WHERE id='{}'", ids[2]));
    assert!(open(&t).health.changed_outside);
}

#[test]
fn a_broken_way_in_is_noticed_and_stays_noticed_until_answered() {
    let (t, mut o) = new();
    o.put(vec![(None, item("a"))]).unwrap();
    drop(o);
    // The recovery key is quietly ruined. Without a notice, the owner would find out on the day they need it.
    Connection::open(&t.p).unwrap().execute("UPDATE meta SET v=x'00' WHERE k='recovery'", []).unwrap();
    let mut o = open(&t);
    assert!(o.health.changed_outside && o.health.unreadable == 0);
    // An ordinary save, such as one from the browser, does not make the notice go away.
    o.put(vec![(None, item("b"))]).unwrap();
    drop(o);
    let mut o = open(&t);
    assert!(o.health.changed_outside);
    o.reseal().unwrap();
    drop(o);
    assert_eq!(open(&t).health, Default::default());
}

#[test]
fn changing_the_password_or_recovery_key_retires_the_old_one() {
    let (t, mut o) = new();
    o.put(vec![(None, item("a"))]).unwrap();
    o.set_master("other-lantern-orbit-plum-gravel", Cost::TEST).unwrap();
    o.set_recovery(&"7".repeat(32)).unwrap();
    drop(o);
    let (s, _) = Store::open(&t.p).unwrap().unlock_master(PW).err().unwrap();
    let (s, _) = s.unlock_recovery(RK).err().unwrap();
    let s = s.unlock_recovery(&"7".repeat(32)).map_err(|e| e.1).unwrap().lock();
    assert_eq!(s.unlock_master("other-lantern-orbit-plum-gravel").map_err(|e| e.1).unwrap().items().unwrap().len(), 1);
}

#[test]
fn re_keying_stops_old_copies_and_old_secrets_from_opening_the_current_vault() {
    let (t, mut o) = new();
    o.put(vec![(None, item("before"))]).unwrap();
    drop(o);
    // A copy of the whole file taken before the change: a backup, Time Machine, iCloud.
    let old_copy = t.p.with_file_name("old.vault");
    std::fs::copy(&t.p, &old_copy).unwrap();

    let new_pw = "other-lantern-orbit-plum-gravel";
    let new_rk = "7".repeat(32);
    let mut o = open(&t);
    o.rekey(new_pw, Cost::TEST, &new_rk).unwrap();
    o.put(vec![(None, item("after"))]).unwrap();
    drop(o);

    // The new secrets read everything, including what was added after the change, with no tamper notice.
    let o = Store::open(&t.p).unwrap().unlock_master(new_pw).map_err(|e| e.1).unwrap();
    assert!(o.items().unwrap().len() == 2 && o.health == Default::default());
    drop(o);
    assert_eq!(Store::open(&t.p).unwrap().unlock_recovery(&new_rk).map_err(|e| e.1).unwrap().items().unwrap().len(), 2);

    // The old password and the old recovery key no longer open the current file at all.
    assert!(matches!(Store::open(&t.p).unwrap().unlock_master(PW), Err((_, Error::WrongKey))));
    assert!(matches!(Store::open(&t.p).unwrap().unlock_recovery(RK), Err((_, Error::WrongKey))));

    // Even the vault key lifted from the old copy with the old password does not open the re-keyed file.
    let from_old = Store::open(&old_copy).unwrap().unlock_master(PW).map_err(|e| e.1).unwrap();
    let key = vault_core::crypto::Key::from_slice(from_old.key().bytes()).unwrap();
    assert!(Store::open(&t.p).unwrap().unlock_key(key).is_err(), "the old vault key must not open the re-keyed vault");
}

#[test]
fn backups_open_and_bad_files_do_not() {
    let (t, mut o) = new();
    o.put((0..50).map(|n| (None, item(&format!("n{n}")))).collect()).unwrap();
    let b = t.p.with_file_name("copy.vault");
    assert_eq!(o.backup(&b).unwrap(), 50);
    assert_eq!(Store::open(&b).unwrap().unlock_master(PW).map_err(|e| e.1).unwrap().items().unwrap().len(), 50);
    let junk = t.p.with_file_name("junk.vault");
    std::fs::write(&junk, vec![7u8; 9000]).unwrap();
    assert!(matches!(Store::open(&junk), Err(Error::Damaged)));
    std::fs::write(&junk, b"").unwrap();
    assert!(matches!(Store::open(&junk), Err(Error::Damaged)));
    assert!(Store::open(&t.p).is_err(), "a second copy of the app must not open the same vault");
    assert!(Store::create(&t.p, PW, RK, Cost::TEST).is_err(), "an existing vault is never overwritten");
}
