use serde_json::{json, Value};
use vault_core::{crypto::Cost, session::{online_check, Session, Target}};
use vault_harness::Fake;

const PW: &str = "cedar-lantern-orbit-plum-gravel";
struct T { d: tempfile::TempDir, mac: Fake, s: Option<Session>, key: String }
impl T {
    fn bare() -> T {
        let d = tempfile::tempdir().unwrap();
        let mac = Fake::new(d.path().join("backups"));
        let s = Some(Session::new(&d.path().join("data"), Box::new(mac.clone()), Cost::TEST).unwrap());
        T { d, mac, s, key: String::new() }
    }
    fn new() -> T {
        let mut t = T::bare();
        let k = t.ok(json!({"cmd":"setup_begin","password":PW}));
        t.key = k.as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
        t.ok(json!({"cmd":"setup_finish","last":t.key[28..].to_lowercase()}));
        t
    }
    fn call(&mut self, v: Value) -> Result<Value, (String, String)> { self.s.as_mut().unwrap().call(serde_json::from_value(v).unwrap()).map_err(|e| (e.code().into(), e.to_string())) }
    fn ok(&mut self, v: Value) -> Value { self.call(v.clone()).unwrap_or_else(|e| panic!("{v}: {e:?}")) }
    fn no(&mut self, v: Value) -> String { self.call(v.clone()).err().unwrap_or_else(|| panic!("{v} should fail")).0 }
    fn st(&mut self, k: &str) -> Value { self.ok(json!({"cmd":"status"}))[k].clone() }
    fn forward(&self, s: i64) { self.mac.0.lock().unwrap().now += s * 1000 }
    fn quit(&mut self) { drop(self.s.take()); self.s = Some(Session::new(&self.d.path().join("data"), Box::new(self.mac.clone()), Cost::TEST).unwrap()) }
    fn unlock(&mut self, pw: &str) -> Result<Value, (String, String)> { self.call(json!({"cmd":"unlock","password":pw})) }
    fn add(&mut self, name: &str, pw: &str) -> String { self.ok(json!({"cmd":"save","item":{"type":"login","name":name,"user":"sam","pw":pw,"url":format!("{name}.example")}}))["id"].as_str().unwrap().into() }
}

#[test]
fn locked_means_locked() {
    let mut t = T::new();
    let id = t.add("alpha", "vT9#kqLw2!mZr8Xe");
    t.ok(json!({"cmd":"lock"}));
    for q in [json!({"cmd":"list"}), json!({"cmd":"detail","id":id}), json!({"cmd":"reveal","id":id,"field":"pw"}), json!({"cmd":"copy","id":id,"field":"pw"}), json!({"cmd":"edit","id":id}), json!({"cmd":"backup_now"}), json!({"cmd":"restore_pick"}), json!({"cmd":"restore_run","password":PW}), json!({"cmd":"set_master","new":PW}), json!({"cmd":"recovery_begin","password":PW}), json!({"cmd":"set_prefs","prefs":{"touch":false}})] { assert_eq!(t.no(q.clone()), "locked", "{q}"); }
    assert_eq!(t.no(json!({"cmd":"setup_begin","password":PW})), "invalid");
    assert!(t.mac.0.lock().unwrap().clip.is_none());
}

#[test]
fn the_list_never_carries_secrets() {
    let mut t = T::new();
    t.ok(json!({"cmd":"save","item":{"type":"login","name":"a","pw":"SECRETpw1","totp":"GEZDGNBVGY3TQOJQ","notes":"SECRETnote"}}));
    let id = t.ok(json!({"cmd":"save","item":{"type":"card","name":"c","number":"4111 1111 1111 1234","cvv":"SECRETcvv","pin":"SECRETpin"}}))["id"].clone();
    let l = t.ok(json!({"cmd":"list"})).to_string();
    // Nothing here can turn up by chance in a random id.
    for x in ["SECRET", "GEZDGNBV", "4111 1111", "41111111"] { assert!(!l.contains(x), "{x}"); }
    assert!(l.contains("\"last4\":\"1234\""));
    let d = t.ok(json!({"cmd":"detail","id":id})).to_string();
    assert!(!d.contains("SECRET") && !d.contains("4111 1111") && !d.contains("41111111"));
}

#[test]
fn three_wrong_tries_leave_only_the_fingerprint_or_recovery_key() {
    let mut t = T::new();
    t.ok(json!({"cmd":"lock"}));
    for _ in 0..3 { assert_eq!(t.unlock("nope").unwrap_err().0, "wrong"); }
    assert!(t.st("off") == true && t.st("wait") == 0);
    assert_eq!(t.unlock(PW).unwrap_err().0, "off", "even the right password is refused");
    t.quit();
    assert_eq!(t.unlock(PW).unwrap_err().0, "off", "quitting does not reset the count");
    t.mac.0.lock().unwrap().finger = "cancel".into();
    assert_eq!(t.no(json!({"cmd":"unlock_touch"})), "cancelled");
    t.mac.0.lock().unwrap().finger = "ok".into();
    t.ok(json!({"cmd":"unlock_touch"}));
    assert_eq!(t.st("wrongTries")["n"], 3);
    t.ok(json!({"cmd":"notice_ok"}));
    t.ok(json!({"cmd":"lock"}));
    t.unlock(PW).unwrap();
    assert!(t.st("wrongTries").is_null());
}

#[test]
fn without_a_fingerprint_the_waits_grow() {
    let mut t = T::new();
    t.ok(json!({"cmd":"set_prefs","prefs":{"touch":false}}));
    t.ok(json!({"cmd":"lock"}));
    for (n, w) in [0, 0, 30, 60, 300, 900, 3600, 3600].into_iter().enumerate() {
        assert_eq!(t.unlock("nope").unwrap_err().0, "wrong", "try {n}");
        assert_eq!(t.st("wait"), w, "after try {n}");
        if w > 0 {
            assert_eq!(t.unlock(PW).unwrap_err().0, "wait");
            t.quit();
            t.forward(w - 1);
            assert_eq!(t.st("wait"), 1, "quitting does not shorten the wait");
            t.forward(1);
        }
    }
    t.unlock(PW).unwrap();
    assert_eq!(t.st("wrongTries")["n"], 8);
    t.ok(json!({"cmd":"lock"}));
    for _ in 0..3 { let _ = t.unlock("nope"); }
    t.forward(-900_000);
    assert_eq!(t.st("wait"), 30, "a clock moved back cannot stretch the wait");
}

#[test]
fn a_restart_or_new_fingerprint_needs_the_master_password() {
    let mut t = T::new();
    t.ok(json!({"cmd":"lock"}));
    t.mac.0.lock().unwrap().boot = "boot-2".into();
    assert_eq!(t.st("touch"), false);
    assert_eq!(t.no(json!({"cmd":"unlock_touch"})), "invalid");
    for _ in 0..3 { let _ = t.unlock("nope"); }
    assert!(t.st("off") == false && t.st("wait") == 30);
    t.forward(30);
    t.unlock(PW).unwrap();
    t.ok(json!({"cmd":"lock"}));
    assert_eq!(t.st("touch"), true);
    t.mac.0.lock().unwrap().finger = "changed".into();
    assert_eq!(t.no(json!({"cmd":"unlock_touch"})), "invalid");
    assert_eq!(t.st("touch"), false, "the old fingerprint key is gone");
    t.mac.0.lock().unwrap().finger = "ok".into();
    t.unlock(PW).unwrap();
    t.ok(json!({"cmd":"lock"}));
    t.ok(json!({"cmd":"unlock_touch"}));
}

#[test]
fn the_recovery_key_leads_straight_to_a_new_password() {
    let mut t = T::new();
    t.add("alpha", "x");
    let old_rk = t.key.clone();
    t.ok(json!({"cmd":"lock"}));
    assert_eq!(t.no(json!({"cmd":"unlock_recovery","key":"0".repeat(32)})), "invalid");
    t.ok(json!({"cmd":"unlock_recovery","key":old_rk.clone()}));
    assert_eq!(t.no(json!({"cmd":"list"})), "invalid");
    assert_eq!(t.no(json!({"cmd":"set_master","new":"maple2019"})), "invalid");
    // Setting a new master re-keys the whole vault, so it hands back a fresh recovery key to save.
    let new_rk: String = t.ok(json!({"cmd":"set_master","new":"gravel-plum-orbit-lantern-cedar"})).as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
    assert_eq!(t.no(json!({"cmd":"list"})), "invalid", "not done until the new key is confirmed");
    t.ok(json!({"cmd":"master_finish","last":new_rk[28..].to_lowercase()}));
    assert_eq!(t.ok(json!({"cmd":"list"})).as_array().unwrap().len(), 1);
    assert_eq!(t.no(json!({"cmd":"set_master","new":PW})), "locked", "only right after recovery");
    t.ok(json!({"cmd":"lock"}));
    assert_eq!(t.unlock(PW).unwrap_err().0, "wrong");
    // The old recovery key is retired; the new master and the new recovery key both work.
    assert_eq!(t.no(json!({"cmd":"unlock_recovery","key":old_rk})), "invalid");
    t.ok(json!({"cmd":"unlock_recovery","key":new_rk}));
    t.ok(json!({"cmd":"lock"}));
    t.unlock("gravel-plum-orbit-lantern-cedar").unwrap();
}

#[test]
fn changing_the_master_password_re_keys_and_issues_a_new_recovery_key() {
    let mut t = T::new();
    t.add("alpha", "x");
    let old_rk = t.key.clone();
    // A copy of the file taken before the change must not open afterwards with the old secrets.
    let before = t.d.path().join("before.vault");
    std::fs::copy(t.d.path().join("data/vault.db"), &before).unwrap();

    assert_eq!(t.no(json!({"cmd":"change_master","current":"wrong","new":"maple-syrup-winter-cabin-road"})), "invalid");
    assert_eq!(t.no(json!({"cmd":"change_master","current":PW,"new":"short"})), "invalid");
    let new_rk: String = t.ok(json!({"cmd":"change_master","current":PW,"new":"maple-syrup-winter-cabin-road"})).as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
    // The old password still works until the new recovery key is confirmed.
    assert_eq!(t.no(json!({"cmd":"master_finish","last":"wxyz"})), "invalid");
    assert_eq!(t.ok(json!({"cmd":"list"})).as_array().unwrap().len(), 1);
    t.ok(json!({"cmd":"master_finish","last":new_rk[28..].to_lowercase()}));

    t.ok(json!({"cmd":"lock"}));
    assert_eq!(t.unlock(PW).unwrap_err().0, "wrong", "the old password is retired");
    assert_eq!(t.no(json!({"cmd":"unlock_recovery","key":old_rk})), "invalid", "the old recovery key is retired");
    t.unlock("maple-syrup-winter-cabin-road").unwrap();
    assert_eq!(t.ok(json!({"cmd":"list"})).as_array().unwrap().len(), 1);
    t.ok(json!({"cmd":"lock"}));
    t.ok(json!({"cmd":"unlock_recovery","key":new_rk}));

    // The pre-change copy still opens with the old password, but its key cannot read the re-keyed vault.
    t.s = None; // drop the running session so the live file is no longer held open
    use vault_core::store::Store;
    let from_old = Store::open(&before).unwrap().unlock_master(PW).map_err(|e| e.1).unwrap();
    let key = vault_core::crypto::Key::from_slice(from_old.key().bytes()).unwrap();
    assert!(Store::open(&t.d.path().join("data/vault.db")).unwrap().unlock_key(key).is_err());
}

#[test]
fn a_new_recovery_key_replaces_the_old_one_only_when_confirmed() {
    let mut t = T::new();
    let old = t.key.clone();
    assert_eq!(t.no(json!({"cmd":"recovery_begin","password":"nope"})), "invalid");
    let k: String = t.ok(json!({"cmd":"recovery_begin","password":PW})).as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
    assert_eq!(t.no(json!({"cmd":"recovery_finish","last":"...."})), "invalid");
    t.ok(json!({"cmd":"recovery_finish","last":&k[28..]}));
    t.ok(json!({"cmd":"lock"}));
    assert_eq!(t.no(json!({"cmd":"unlock_recovery","key":old})), "invalid");
    t.ok(json!({"cmd":"unlock_recovery","key":k}));
}

#[test]
fn locks_by_itself() {
    let mut t = T::new();
    // One unlock lasts until the Mac locks, unless the person asks for a limit.
    t.forward(30 * 86400);
    assert!(!t.s.as_mut().unwrap().tick());
    assert!(t.s.as_mut().unwrap().asleep());
    t.unlock(PW).unwrap();
    pref(&mut t, "lock_after", json!(5));
    t.forward(299);
    assert!(!t.s.as_mut().unwrap().tick());
    t.ok(json!({"cmd":"active"}));
    t.forward(299);
    assert!(!t.s.as_mut().unwrap().tick());
    t.forward(1);
    assert!(t.s.as_mut().unwrap().tick() && t.st("why") == "idle");
    t.unlock(PW).unwrap();
    assert!(t.s.as_mut().unwrap().asleep() && t.st("state") == "locked");
}

#[test]
fn edits_keep_history_and_deleted_items_expire() {
    let mut t = T::new();
    let id = t.add("alpha", "maple2019");
    let r = t.ok(json!({"cmd":"save","item":{"id":id,"type":"login","name":"alpha","user":"sam","pw":"vT9#kqLw2!mZr8Xe","url":"alpha.example"}}));
    assert_eq!(r["fixed"], true);
    assert_eq!(t.ok(json!({"cmd":"reveal","id":id,"field":"h0"})), "maple2019");
    assert_eq!(t.no(json!({"cmd":"purge","id":id})), "invalid");
    t.ok(json!({"cmd":"delete","id":id}));
    t.forward(29 * 86400);
    t.ok(json!({"cmd":"lock"}));
    t.unlock(PW).unwrap();
    assert_eq!(t.ok(json!({"cmd":"list"})).as_array().unwrap().len(), 1);
    t.forward(2 * 86400);
    t.ok(json!({"cmd":"lock"}));
    t.unlock(PW).unwrap();
    assert_eq!(t.ok(json!({"cmd":"list"})).as_array().unwrap().len(), 0);
    assert_eq!(t.no(json!({"cmd":"save","item":{"name":" "}})), "invalid");
    assert_eq!(t.no(json!({"cmd":"save","item":{"name":"x","totp":"!!"}})), "invalid");
}

#[test]
fn only_web_addresses_are_opened() {
    let mut t = T::new();
    for bad in ["file:///etc/passwd", "javascript:alert(1)", "smb://x", ""] {
        let id = t.ok(json!({"cmd":"save","item":{"name":"x","url":bad}}))["id"].clone();
        assert_eq!(t.no(json!({"cmd":"open","id":id})), "invalid", "{bad}");
    }
    let id = t.add("alpha", "x");
    t.ok(json!({"cmd":"open","id":id}));
    assert_eq!(t.mac.0.lock().unwrap().opened, ["https://alpha.example/"]);
}

#[test]
fn backup_then_restore() {
    let mut t = T::new();
    t.add("alpha", "x");
    assert!(!t.s.as_mut().unwrap().tick());
    let dir = t.mac.0.lock().unwrap().backups.clone();
    std::fs::write(dir.join("my own file.vault"), "keep").unwrap();
    let first = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).find(|p| p.to_string_lossy().contains("Vault 20")).unwrap();
    t.add("beta", "y");
    for _ in 0..35 { t.forward(1); t.ok(json!({"cmd":"backup_now"})); if !first.exists() { break } }
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 31, "30 backups and the file that is not ours");
    assert!(dir.join("my own file.vault").exists());

    let mut t = T::new();
    t.add("alpha", "x");
    t.ok(json!({"cmd":"backup_now"}));
    let file = std::fs::read_dir(&t.mac.0.lock().unwrap().backups).unwrap().next().unwrap().unwrap().path();
    t.add("beta", "y");
    t.mac.0.lock().unwrap().pick = Some(file.clone());
    t.ok(json!({"cmd":"restore_pick"}));
    assert_eq!(t.no(json!({"cmd":"restore_run","password":"nope"})), "invalid");
    assert_eq!(t.ok(json!({"cmd":"list"})).as_array().unwrap().len(), 2, "a wrong password changes nothing");
    t.ok(json!({"cmd":"restore_run","password":PW}));
    assert_eq!(t.ok(json!({"cmd":"list"})).as_array().unwrap().len(), 1);
    let kept = |t: &T| std::fs::read_dir(t.d.path().join("data")).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("before restore")).count();
    assert_eq!(kept(&t), 1);

    // A damaged vault is reported, kept, and can be replaced from the backup.
    drop(t.s.take());
    std::fs::write(t.d.path().join("data/vault.db"), "junk junk junk").unwrap();
    t.forward(60);
    t.quit();
    assert!(t.st("problem").is_string());
    assert_eq!(t.no(json!({"cmd":"setup_begin","password":PW})), "invalid", "a damaged vault is never silently replaced");
    t.mac.0.lock().unwrap().pick = Some(file);
    t.ok(json!({"cmd":"restore_pick"}));
    t.ok(json!({"cmd":"restore_run","password":PW}));
    assert!(kept(&t) == 2 && t.st("problem").is_null());
}

#[test]
fn import_matches_what_is_already_there() {
    let mut t = T::new();
    t.add("same", "one");
    let id = t.add("differs", "old");
    let f = t.d.path().join("export.csv");
    std::fs::write(&f, "url,username,password,totp,extra,name,grouping,fav\nhttps://same.example/login,sam,one,,,Same,,0\nhttps://differs.example,sam,new,,,Differs,,0\nhttps://new.example,sam,x,,,New,,1\nhttps://paypa1.com,sam,x,,,PayPal,,0\nhttps://empty.example,sam,,,,Empty,,0\n").unwrap();
    t.mac.0.lock().unwrap().pick = Some(f.clone());
    let p = t.ok(json!({"cmd":"import_pick"}));
    let states: Vec<_> = p["rows"].as_array().unwrap().iter().map(|r| r["state"].as_str().unwrap().to_string()).collect();
    assert_eq!(states, ["same", "differs", "new", "fake", "empty"]);
    assert_eq!(t.ok(json!({"cmd":"import_run","rows":[{"n":1,"both":false},{"n":2,"both":false}]})), 2);
    assert_eq!(t.ok(json!({"cmd":"list"})).as_array().unwrap().len(), 3);
    assert_eq!(t.ok(json!({"cmd":"reveal","id":id,"field":"pw"})), "new");
    assert_eq!(t.ok(json!({"cmd":"reveal","id":id,"field":"h0"})), "old");
    assert!(f.exists());
    t.ok(json!({"cmd":"import_delete"}));
    assert!(!f.exists());
}

#[test]
fn a_big_vault_stays_quick() {
    let mut t = T::new();
    let f = t.d.path().join("e.csv");
    let rows: String = (0..2000).map(|n| format!("https://site{n}.example,sam{n},p{n}-kqLw2!mZr8Xe,,note,Site {n},Work,0\n")).collect();
    std::fs::write(&f, format!("url,username,password,totp,extra,name,grouping,fav\n{rows}")).unwrap();
    t.mac.0.lock().unwrap().pick = Some(f);
    t.ok(json!({"cmd":"import_pick"}));
    t.ok(json!({"cmd":"import_run","rows":(0..2000).map(|n| json!({"n":n,"both":false})).collect::<Vec<_>>()}));
    t.ok(json!({"cmd":"list"}));
    let at = std::time::Instant::now();
    assert_eq!(t.ok(json!({"cmd":"list"})).as_array().unwrap().len(), 2000);
    println!("list of 2000: {:?}", at.elapsed());
}

fn login(t: &mut T, name: &str, url: &str, user: &str, pw: &str) -> String { t.ok(json!({"cmd":"save","item":{"type":"login","name":name,"url":url,"user":user,"pw":pw}}))["id"].as_str().unwrap().into() }
fn pref(t: &mut T, k: &str, v: Value) { let mut p = t.st("prefs"); p[k] = v; t.ok(json!({"cmd":"set_prefs","prefs":p})); }
fn row(t: &mut T, id: &str) -> Value { t.ok(json!({"cmd":"list"})).as_array().unwrap().iter().find(|i| i["id"] == id).unwrap().clone() }
fn shown(t: &mut T, id: &str, f: &str) -> Value { t.ok(json!({"cmd":"reveal","id":id,"field":f})) }
fn site(url: &str) -> Target { Target { browser: true, url: Some(url.into()), bundle: "com.google.Chrome".into(), name: "Chrome".into() } }
fn app(bundle: &str, name: &str) -> Target { Target { bundle: bundle.into(), name: name.into(), ..Default::default() } }

#[test]
fn the_breach_check_sends_five_characters_and_only_when_allowed() {
    let mut t = T::new();
    let bad = t.add("alpha", "Kp7$xNf2@tGyWw31");
    let good = t.add("beta", "vT9#kqLw2!mZr8Xe");
    t.ok(json!({"cmd":"save","item":{"type":"note","name":"n","notes":"Kp7$xNf2@tGyWw31"}}));
    t.mac.0.lock().unwrap().leaked = vec!["Kp7$xNf2@tGyWw31".into()];
    let check = |t: &mut T| { let m = std::sync::Mutex::new(t.s.take().unwrap()); let mac = t.mac.clone(); let r = online_check(&m, &|p| mac.range(p)); t.s = Some(m.into_inner().unwrap()); r };
    assert!(check(&mut t).is_err() && t.mac.0.lock().unwrap().asked.is_empty(), "off by default");
    pref(&mut t, "online", json!(true));
    assert_eq!(check(&mut t).unwrap(), json!({"checked":2,"leaked":1}));
    let asked = t.mac.0.lock().unwrap().asked.clone();
    assert!(asked.len() == 2 && asked.iter().all(|a| a.len() == 5 && a.bytes().all(|b| b.is_ascii_hexdigit())), "{asked:?}");
    let r = row(&mut t, &bad);
    assert!(r["breached"] == true && r["leaks"] == 1204 && r["checked"].as_i64() > Some(0));
    assert!(row(&mut t, &good)["breached"] == false);
    t.quit();
    t.unlock(PW).unwrap();
    assert!(row(&mut t, &bad)["breached"] == true, "the result is kept");
    // A new password starts with a clean slate.
    t.ok(json!({"cmd":"change_begin","id":bad}));
    assert_eq!(t.ok(json!({"cmd":"change_done","id":bad}))["fixed"], true);
    assert!(row(&mut t, &bad)["leaks"] == 0 && row(&mut t, &bad)["checked"] == 0);
    t.mac.0.lock().unwrap().offline = true;
    let before = t.ok(json!({"cmd":"list"}));
    assert!(check(&mut t).unwrap_err().to_string().contains("could not be reached"));
    assert_eq!(before, t.ok(json!({"cmd":"list"})));
    t.ok(json!({"cmd":"lock"}));
    assert_eq!(check(&mut t).unwrap_err().code(), "locked");
}

#[test]
fn a_new_password_waits_until_the_site_accepts_it() {
    let mut t = T::new();
    let id = login(&mut t, "Adobe", "https://account.adobe.com/x", "sam", "maple2019");
    t.ok(json!({"cmd":"change_begin","id":id}));
    let next = shown(&mut t, &id, "next");
    assert!(next.as_str().unwrap().len() >= 12 && shown(&mut t, &id, "pw") == "maple2019");
    t.ok(json!({"cmd":"change_begin","id":id}));
    assert_eq!(shown(&mut t, &id, "next"), next, "coming back keeps the same suggestion");
    t.quit();
    t.unlock(PW).unwrap();
    assert!(row(&mut t, &id)["changing"] == true && shown(&mut t, &id, "next") == next, "and so does a restart");
    t.ok(json!({"cmd":"change_begin","id":id,"fresh":true,"plain":true}));
    let plain = shown(&mut t, &id, "next");
    assert!(plain != next && plain.as_str().unwrap().bytes().all(|b| b.is_ascii_alphanumeric()));
    assert_eq!(t.ok(json!({"cmd":"change_open","id":id}))["known"], true);
    assert!(t.mac.0.lock().unwrap().opened.last().unwrap().contains("adobe.com"));
    t.ok(json!({"cmd":"copy","id":id,"field":"next"}));
    assert_eq!(json!(t.mac.0.lock().unwrap().clip), plain);
    t.ok(json!({"cmd":"change_cancel","id":id}));
    assert!(row(&mut t, &id)["changing"] == false && shown(&mut t, &id, "pw") == "maple2019");
    assert_eq!(t.no(json!({"cmd":"change_done","id":id})), "invalid");
    t.ok(json!({"cmd":"change_begin","id":id}));
    let next = shown(&mut t, &id, "next");
    t.ok(json!({"cmd":"change_done","id":id}));
    assert!(shown(&mut t, &id, "pw") == next && shown(&mut t, &id, "h0") == "maple2019", "the old one stays as an earlier password");
}

#[test]
fn a_deletion_request_never_holds_the_password() {
    let mut t = T::new();
    let id = login(&mut t, "Airbnb", "airbnb.com", "sam+1@example.com", "maple2019");
    let l = t.ok(json!({"cmd":"leave_info","id":id}));
    assert!(l["page"] == true && l["body"].as_str().unwrap().contains("sam+1@example.com") && !l.to_string().contains("maple2019"));
    t.ok(json!({"cmd":"leave_open","id":id}));
    assert!(t.mac.0.lock().unwrap().opened.last().unwrap().starts_with("https://"));
    t.ok(json!({"cmd":"leave_mail","to":"privacy@example.com","subject":"A & B","body":"one\ntwo?x=1&cc=evil@example.com"}));
    assert_eq!(t.mac.0.lock().unwrap().opened.last().unwrap(), "mailto:privacy@example.com?subject=A%20%26%20B&body=one%0D%0Atwo%3Fx%3D1%26cc%3Devil%40example.com");
    for to in ["a@b.c?bcc=x@y.z", "not an address", "a@b.c,d@e.f", "a@b.c\nBcc: x"] { assert_eq!(t.no(json!({"cmd":"leave_mail","to":to,"subject":"","body":""})), "invalid", "{to}"); }
    t.ok(json!({"cmd":"leave_asked","id":id,"on":true}));
    assert!(row(&mut t, &id)["asked"].as_i64() > Some(0));
    t.ok(json!({"cmd":"leave_asked","id":id,"on":false}));
    assert!(row(&mut t, &id)["asked"].is_null());
}

#[test]
fn only_the_right_site_or_app_gets_a_login() {
    let mut t = T::new();
    t.mac.0.lock().unwrap().may_fill = true;
    let pp = login(&mut t, "PayPal", "https://www.paypal.com/signin", "sam", "vT9#kqLw2!mZr8Xe");
    let zoom = login(&mut t, "Zoom", "zoom.us", "sam", "Sg7^dNw1!qHc4zz");
    let s = |t: &mut T, x: &Target| t.s.as_mut().unwrap().panel(x);
    let good = s(&mut t, &site("https://login.paypal.com/a?b"));
    assert!(good["kind"] == "match" && good["rows"][0]["id"] == pp.as_str() && !good.to_string().contains("vT9#"));
    for bad in ["https://paypa1.com/signin", "http://paypa1.com"] { let x = s(&mut t, &site(bad)); assert!(x["kind"] == "fake" && x["real"] == "paypal.com", "{x}"); }
    assert_eq!(s(&mut t, &site("https://other.example"))["kind"], "none");
    assert_eq!(s(&mut t, &site("http://paypal.com"))["kind"], "plain");
    assert_eq!(s(&mut t, &site("chrome://settings"))["kind"], "nothing");
    assert_eq!(s(&mut t, &Target { url: None, ..site("") })["kind"], "unknown");
    let fill = |t: &mut T, id: &str, x: &Target| t.s.as_mut().unwrap().fill(id, x, false).map(|f| f.pw.to_string()).map_err(|e| e.to_string());
    assert_eq!(fill(&mut t, &pp, &site("https://paypal.com")).unwrap(), "vT9#kqLw2!mZr8Xe");
    for bad in ["https://paypa1.com", "http://paypal.com", "https://paypal.com.evil.example", "https://evil.example/paypal.com", "https://paypal.com@evil.example", "file:///paypal.com", ""] { assert!(fill(&mut t, &pp, &site(bad)).is_err(), "{bad}"); }
    // An app that was never used before is suggested or picked, then remembered.
    let z = app("us.zoom.xos", "zoom.us");
    let x = s(&mut t, &z);
    assert!(x["kind"] == "match" && x["rows"][0]["first"] == true && x["rows"][0]["id"] == zoom.as_str());
    let other = app("com.acme.Tool", "Tool");
    assert!(s(&mut t, &other)["kind"] == "choose" && s(&mut t, &other)["rows"].as_array().unwrap().len() == 2);
    fill(&mut t, &zoom, &other).unwrap();
    let x = s(&mut t, &other);
    assert!(x["kind"] == "match" && x["rows"].as_array().unwrap().len() == 1 && x["rows"][0]["first"] == false);
    t.ok(json!({"cmd":"lock"}));
    assert_eq!(s(&mut t, &other), json!({"kind":"locked"}));
    assert_eq!(fill(&mut t, &zoom, &other).unwrap_err(), vault_core::Error::Locked.to_string());
    t.mac.0.lock().unwrap().may_fill = false;
    assert_eq!(s(&mut t, &other)["kind"], "permission");
}

#[test]
fn the_browser_extension_gets_little_and_only_when_on() {
    let mut t = T::new();
    let gh = login(&mut t, "GitHub", "github.com", "sam", "n4T!cYw7#sKpE9vQ2z");
    let b = |t: &mut T, v: Value| t.s.as_mut().unwrap().browser(v);
    let find = json!({"cmd":"find","url":"https://github.com/login"});
    assert_eq!(b(&mut t, find.clone())["err"]["code"], "invalid");
    pref(&mut t, "browser", json!(true));
    assert_eq!(t.mac.0.lock().unwrap().helpers, (false, true));
    let r = b(&mut t, find.clone());
    assert!(r["ok"]["rows"][0]["id"] == gh.as_str() && !r.to_string().contains("n4T!"));
    assert_eq!(b(&mut t, json!({"cmd":"fill","url":"https://github.com/login","id":gh}))["ok"]["pw"], "n4T!cYw7#sKpE9vQ2z");
    assert!(b(&mut t, json!({"cmd":"fill","url":"https://evil.example","id":gh})).get("ok").is_none());
    assert_eq!(b(&mut t, json!({"cmd":"fill","url":"http://github.com/login","id":gh}))["err"]["code"], "invalid", "nothing goes to an unencrypted page");
    for q in [json!({"cmd":"list"}), json!({"cmd":"reveal","id":gh,"field":"pw"}), json!({"cmd":"backup_now"}), json!(null)] { assert!(b(&mut t, q.clone()).get("ok").is_none(), "{q}"); }
    // Saving: a new login, then a changed password for the same username.
    let save = |pw: &str| json!({"cmd":"save","url":"https://app.shop.example/signup","user":"sam","pw":pw});
    assert_eq!(b(&mut t, save("first-Pass-1"))["ok"], json!({"new":true,"name":"shop.example"}));
    assert_eq!(b(&mut t, save("second-Pass-2"))["ok"]["new"], false);
    let l = t.ok(json!({"cmd":"list"}));
    let id = l.as_array().unwrap().iter().find(|i| i["name"] == "shop.example").unwrap()["id"].as_str().unwrap().to_string();
    assert!(l.as_array().unwrap().len() == 2 && shown(&mut t, &id, "h0") == "first-Pass-1");
    assert!(b(&mut t, json!({"cmd":"make","url":"https://shop.example","user":"sam"})).get("ok").is_none() && shown(&mut t, &id, "pw") == "second-Pass-2", "a saved password is not replaced by one the site has not seen");
    let made = b(&mut t, json!({"cmd":"make","url":"https://shop.example","user":"new"}))["ok"]["pw"].clone();
    assert!(made.as_str().unwrap().len() >= 16);
    assert!(b(&mut t, json!({"cmd":"save","url":"http://shop.example","user":"x","pw":"y"})).get("ok").is_none());
    t.ok(json!({"cmd":"change_begin","id":gh}));
    let next = shown(&mut t, &gh, "next");
    assert_eq!(b(&mut t, json!({"cmd":"fill","url":"https://github.com","id":gh}))["ok"]["next"], "");
    assert_eq!(b(&mut t, json!({"cmd":"fill","url":"https://github.com","id":gh,"change":true}))["ok"]["next"], next);
    t.ok(json!({"cmd":"lock"}));
    assert_eq!(b(&mut t, find.clone()), json!({"err":{"code":"locked","message":vault_core::Error::Locked.to_string()},"none":false}));
    // Only Vault's own window opens the vault, so the browser has no way to ask for a fingerprint.
    assert_eq!(b(&mut t, json!({"cmd":"unlock"}))["err"]["code"], "invalid");
    assert_eq!(b(&mut t, find.clone())["err"]["code"], "locked");
    // The shortcut and the browser work before the vault is opened, so the Mac side starts with the app.
    t.mac.0.lock().unwrap().helpers = (false, false);
    t.quit();
    assert_eq!(t.mac.0.lock().unwrap().helpers, (false, true));
}

#[test]
fn a_page_that_just_opened_gets_a_login_only_when_there_is_no_doubt() {
    let mut t = T::new();
    pref(&mut t, "browser", json!(true));
    let b = |t: &mut T, v: Value| t.s.as_mut().unwrap().browser(v);
    let auto = |t: &mut T, url: &str| b(t, json!({"cmd":"auto","url":url}))["ok"].clone();
    let gh = login(&mut t, "GitHub", "https://www.github.com/login", "sam", "n4T!cYw7#sKpE9vQ2z");
    login(&mut t, "Tenant", "b2clogin.com", "sam", "Rk2!vBn8@wQe");
    login(&mut t, "Desk", "mycompany.zendesk.com", "sam", "Hd5!uYk2#vNq");
    login(&mut t, "Dev", "http://localhost:8080", "sam", "Sg7^dNw1!qHc4zz");
    login(&mut t, "No password", "empty.example", "sam", "");
    assert_eq!(auto(&mut t, "https://github.com/session"), json!({"user":"sam","pw":"n4T!cYw7#sKpE9vQ2z"}));
    // Anyone can have a page below some addresses, and a click is needed there.
    assert_eq!(b(&mut t, json!({"cmd":"find","url":"https://someone.b2clogin.com/"}))["ok"]["kind"], "match");
    for url in ["https://someone.b2clogin.com/", "https://zendesk.com/", "https://other.zendesk.com/", "https://github.com:8443/", "http://github.com/login", "http://localhost:8080/", "https://githud.com/", "https://g1thub.com/", "https://empty.example/", "https://evil.example/?u=https://github.com/login"] {
        assert!(auto(&mut t, url).is_null(), "{url}");
    }
    // Pages open by themselves, so they must not keep an idle vault open.
    pref(&mut t, "lock_after", json!(5));
    t.forward(299);
    assert!(!auto(&mut t, "https://github.com/login").is_null());
    t.forward(2);
    assert!(t.s.as_mut().unwrap().tick(), "a page that opened counted as someone using Vault");
    assert_eq!(b(&mut t, json!({"cmd":"auto","url":"https://github.com/login"}))["err"]["code"], "locked");
    t.unlock(PW).unwrap();
    login(&mut t, "GitHub at work", "github.com", "sam-work", "Wq8!second#Pass");
    assert!(auto(&mut t, "https://github.com/login").is_null(), "with two logins the person picks");
    t.ok(json!({"cmd":"delete","id":gh}));
    assert_eq!(auto(&mut t, "https://github.com/login")["user"], "sam-work", "a deleted login does not count");
    pref(&mut t, "browser", json!(false));
    assert_eq!(b(&mut t, json!({"cmd":"auto","url":"https://github.com/login"}))["err"]["code"], "invalid");
}

#[test]
fn the_popup_lists_names_and_copies_without_seeing_a_password() {
    let mut t = T::new();
    pref(&mut t, "browser", json!(true));
    let b = |t: &mut T, v: Value| t.s.as_mut().unwrap().browser(v);
    let gh = login(&mut t, "GitHub", "https://github.com/login?next=private", "sam", "SECRET-n4T!cYw7#sKp");
    let old = login(&mut t, "Old", "old.example", "sam", "SECRET-n4T!cYw7#sKp");
    let bank = login(&mut t, "Bank", "bank.example", "sam", "password1");
    let card = t.ok(json!({"cmd":"save","item":{"type":"card","name":"Visa","number":"4111 1111 1111 1234","cvv":"SECRETcvv","pin":"SECRETpin","notes":"SECRETnote"}}))["id"].clone();
    t.ok(json!({"cmd":"delete","id":old}));
    let r = b(&mut t, json!({"cmd":"all"}))["ok"].clone();
    let (rows, text) = (r["rows"].as_array().unwrap().clone(), r.to_string());
    assert!(rows.len() == 3 && r["next"].is_null() && r["recent"] == json!([]), "{text}");
    for x in ["SECRET", "password1", "1234", "private", "Old"] { assert!(!text.contains(x), "{x}"); }
    let of = |id: &str| rows.iter().find(|i| i["id"] == id).unwrap().clone();
    assert!(of(&bank)["breached"] == true && of(&gh)["breached"] == false && of(&gh)["site"] == "github.com" && of(&gh)["reused"] == false);
    // Copying happens in the app. The browser is told only how long it stays.
    assert_eq!(b(&mut t, json!({"cmd":"copy","id":gh,"field":"pw"}))["ok"], json!({"clip":30}));
    assert!(t.mac.0.lock().unwrap().clip.as_deref() == Some("SECRET-n4T!cYw7#sKp") && t.mac.0.lock().unwrap().clear_after == 30);
    b(&mut t, json!({"cmd":"copy","id":bank,"field":"user"}));
    assert_eq!(b(&mut t, json!({"cmd":"all"}))["ok"]["recent"], json!([bank, gh]), "the last one used comes first");
    for f in ["number", "cvv", "pin", "notes", "next", "h0"] { assert!(b(&mut t, json!({"cmd":"copy","id":card,"field":f})).get("ok").is_none(), "{f}"); }
    b(&mut t, json!({"cmd":"copy_text","text":"made-up-9!"}));
    assert_eq!(t.mac.0.lock().unwrap().clip.as_deref(), Some("made-up-9!"));
    assert_eq!(b(&mut t, json!({"cmd":"generate","options":{"len":24,"digits":true,"symbols":false}}))["ok"]["value"].as_str().unwrap().len(), 24);
    assert_eq!(b(&mut t, json!({"cmd":"address","id":gh}))["ok"]["url"], "https://github.com/login?next=private");
    assert!(b(&mut t, json!({"cmd":"address","id":card})).get("ok").is_none() && b(&mut t, json!({"cmd":"show","id":"nope"})).get("ok").is_none());
    assert!(b(&mut t, json!({"cmd":"show","id":card})).get("ok").is_some());
    b(&mut t, json!({"cmd":"lock"}));
    for q in [json!({"cmd":"all"}), json!({"cmd":"copy","id":gh,"field":"pw"}), json!({"cmd":"copy_text","text":"x"}), json!({"cmd":"address","id":gh}), json!({"cmd":"show","id":gh}), json!({"cmd":"generate","options":{"len":24,"digits":true,"symbols":false}})] {
        assert_eq!(b(&mut t, q.clone())["err"]["code"], "locked", "{q}");
    }
}

#[test]
fn a_very_long_list_goes_to_the_browser_in_parts() {
    let mut t = T::new();
    pref(&mut t, "browser", json!(true));
    // Long names in four-byte letters, so this stays a small vault and still does not fit in one part.
    let long = "\u{1F511}".repeat(300);
    for n in 0..260 { t.ok(json!({"cmd":"save","item":{"type":"login","name":format!("{n} {long}"),"user":long,"url":format!("s{n}.example"),"pw":""}})); }
    let (mut from, mut ids, mut parts) = (json!(0), std::collections::HashSet::new(), 0);
    while !from.is_null() {
        let r = t.s.as_mut().unwrap().browser(json!({"cmd":"all","from":from}));
        assert!(r.to_string().len() < 1024 * 1024, "the browser takes at most 1 MB");
        for i in r["ok"]["rows"].as_array().unwrap() { assert!(ids.insert(i["id"].as_str().unwrap().to_string()), "listed twice"); }
        from = r["ok"]["next"].clone();
        parts += 1;
    }
    assert!(ids.len() == 260 && parts > 1, "{} in {parts}", ids.len());
}

#[test]
fn a_neighbouring_address_gets_a_login_only_after_an_explicit_yes() {
    let mut t = T::new();
    t.mac.0.lock().unwrap().may_fill = true;
    pref(&mut t, "browser", json!(true));
    let desk = login(&mut t, "Help desk", "https://mycompany.zendesk.com/login", "sam", "vT9#kqLw2!mZr8Xe");
    let dev = login(&mut t, "Dev", "http://localhost:8080", "sam", "Sg7^dNw1!qHc4zz");
    let phone = login(&mut t, "Cash app", "android://aGFzaA==@com.example.cash/", "sam", "Kp7$xNf2@tGyLm");
    let b = |t: &mut T, v: Value| t.s.as_mut().unwrap().browser(v);
    for (id, url, here, saved) in [(&desk, "https://attacker.zendesk.com/login", "attacker.zendesk.com", "mycompany.zendesk.com"), (&dev, "http://localhost:3000/", "localhost:3000", "localhost:8080")] {
        let f = b(&mut t, json!({"cmd":"find","url":url}))["ok"].clone();
        assert!(f["kind"] == "near" && f["where"] == here && f["rows"][0]["site"] == saved, "{f}");
        let ask = json!({"cmd":"fill","url":url,"id":id});
        assert_eq!(b(&mut t, ask)["err"]["code"], "invalid");
        let yes = json!({"cmd":"fill","url":url,"id":id,"near":true});
        assert!(b(&mut t, yes)["ok"]["pw"].is_string());
    }
    // The yes covers neighbours only, never another site.
    assert_eq!(b(&mut t, json!({"cmd":"fill","url":"https://evil.example","id":desk,"near":true}))["err"]["code"], "invalid");
    // The right address needs no extra step.
    assert_eq!(b(&mut t, json!({"cmd":"find","url":"http://localhost:8080/x"}))["ok"]["kind"], "match");
    assert!(b(&mut t, json!({"cmd":"fill","url":"https://mycompany.zendesk.com","id":desk}))["ok"]["pw"].is_string());
    // A phone app's entry is not a website.
    assert_eq!(b(&mut t, json!({"cmd":"find","url":"https://example.cash"}))["ok"]["kind"], "none");
    assert_eq!(b(&mut t, json!({"cmd":"fill","url":"https://example.cash","id":phone,"near":true}))["err"]["code"], "invalid");
    // Saving on a neighbour makes its own login and leaves the first one alone.
    assert_eq!(b(&mut t, json!({"cmd":"save","url":"https://attacker.zendesk.com","user":"sam","pw":"typed-there-1"}))["ok"]["new"], true);
    assert_eq!(shown(&mut t, &desk, "pw"), "vT9#kqLw2!mZr8Xe");
    assert_eq!(b(&mut t, json!({"cmd":"save","url":"http://localhost:3000","user":"sam","pw":"typed-there-2"}))["ok"]["new"], true);
    assert_eq!(b(&mut t, json!({"cmd":"find","url":"http://localhost:3000"}))["ok"]["kind"], "match", "the port is kept");
}

#[test]
fn an_older_copy_of_the_whole_file_is_noticed() {
    let mut t = T::new();
    t.add("alpha", "one-Pass-1");
    let (db, seen, copy) = (t.d.path().join("data/vault.db"), t.d.path().join("data/vault.seen"), t.d.path().join("copy.vault"));
    let put_back = |t: &mut T, from: &std::path::Path| { drop(t.s.take()); std::fs::copy(from, &db).unwrap(); t.quit(); t.unlock(PW).unwrap(); };
    std::fs::copy(&db, &copy).unwrap();
    t.add("beta", "two-Pass-2");
    t.quit();
    t.unlock(PW).unwrap();
    assert!(t.st("older") == false && t.st("changedOutside") == false, "an ordinary restart says nothing");

    put_back(&mut t, &copy);
    assert!(t.st("older") == true && t.st("changedOutside") == false);
    // It outlives a save and a restart, until the person answers, and backups still work meanwhile.
    t.add("gamma", "three-Pass-3");
    t.ok(json!({"cmd":"backup_now"}));
    t.quit();
    t.unlock(PW).unwrap();
    assert_eq!(t.st("older"), true);
    t.ok(json!({"cmd":"notice_ok"}));
    assert_eq!(t.st("older"), false);
    t.quit();
    t.unlock(PW).unwrap();
    assert_eq!(t.st("older"), false);

    // Removing the note does not hide it.
    drop(t.s.take());
    std::fs::remove_file(&seen).unwrap();
    put_back(&mut t, &copy);
    assert_eq!(t.st("older"), true);
    t.ok(json!({"cmd":"notice_ok"}));

    // A copy from before the password change has another key, and is still noticed.
    std::fs::copy(&db, &copy).unwrap();
    let k = t.ok(json!({"cmd":"change_master","current":PW,"new":"maple-syrup-winter-cabin-road"}));
    t.ok(json!({"cmd":"master_finish","last":k[7]}));
    t.quit();
    t.unlock("maple-syrup-winter-cabin-road").unwrap();
    assert_eq!(t.st("older"), false, "changing the password is not a rollback");
    put_back(&mut t, &copy);
    assert_eq!(t.st("older"), true);
}

#[test]
fn restoring_a_backup_on_purpose_is_not_called_a_rollback() {
    let mut t = T::new();
    t.add("alpha", "one-Pass-1");
    t.ok(json!({"cmd":"backup_now"}));
    let b = std::fs::read_dir(t.d.path().join("backups")).unwrap().next().unwrap().unwrap().path();
    for n in ["beta", "gamma"] { t.add(n, "two-Pass-2"); }
    t.mac.0.lock().unwrap().pick = Some(b);
    t.ok(json!({"cmd":"restore_pick"}));
    t.ok(json!({"cmd":"restore_run","password":PW}));
    assert!(t.st("older") == false && t.ok(json!({"cmd":"list"})).as_array().unwrap().len() == 1);
    t.quit();
    t.unlock(PW).unwrap();
    assert_eq!(t.st("older"), false);
}

#[test]
fn phone_app_entries_are_not_merged_on_import() {
    let mut t = T::new();
    let f = t.d.path().join("e.csv");
    let csv = |second: &str| format!("url,username,password,totp,extra,name,grouping,fav\nandroid://aGFzaA==@com.example.cash/,sam,pw-one,,,Cash,,0\nandroid://aGFzaA==@com.example.maps/,sam,{second},,,Maps,,0\n");
    std::fs::write(&f, csv("pw-two")).unwrap();
    t.s.as_mut().unwrap().import_file(f.clone()).unwrap();
    t.ok(json!({"cmd":"import_run","rows":[{"n":0,"both":false},{"n":1,"both":false}]}));
    std::fs::write(&f, csv("pw-new")).unwrap();
    let r = t.s.as_mut().unwrap().import_file(f).unwrap();
    assert!(r["rows"][0]["state"] == "same" && r["rows"][1]["state"] == "differs", "{r}");
}
