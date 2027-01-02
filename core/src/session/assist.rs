//! Help beyond storing: the online breach check, changing passwords, leaving a site,
//! and filling logins into the browser and other apps.
use super::*;
use crate::web::{self, Fit};
use sha1::{Digest, Sha1};
use std::sync::{atomic::{AtomicBool, AtomicUsize, Ordering}, Mutex, MutexGuard, TryLockError};
use std::time::{Duration, Instant};

/// What the person is looking at when they ask to fill.
#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Target { pub bundle: String, pub name: String, pub browser: bool, pub url: Option<String> }

/// Goes to the app or page being filled, never to the vault's own window.
#[derive(Default)]
pub struct Filled { pub user: Secret, pub pw: Secret, pub next: Secret, pub code: Secret }

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum FromBrowser {
    Find { url: String }, Fill { url: String, id: Id, #[serde(default)] change: bool, #[serde(default)] near: bool }, Auto { url: String },
    Save { url: String, user: String, pw: Secret }, Make { url: String, user: String },
    All { #[serde(default)] from: usize }, Copy { id: Id, field: String }, CopyText { text: Secret }, Address { id: Id }, Show { id: Id },
    Generate { options: generate::Options }, Lock,
}
/// The browser takes at most 1 MB in one message, so a long list goes over in parts of about this many bytes.
const PART: usize = 200_000;

fn free<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|p| p.into_inner()) }
/// The same, but gives up after a while. The session is held for as long as a fingerprint or file prompt is up,
/// and a browser must not hang until the person gets to it.
pub fn free_soon<T>(m: &Mutex<T>, most: Duration) -> Option<MutexGuard<'_, T>> {
    let end = Instant::now() + most;
    loop {
        match m.try_lock() {
            Ok(g) => return Some(g),
            Err(TryLockError::Poisoned(p)) => return Some(p.into_inner()),
            Err(TryLockError::WouldBlock) if Instant::now() >= end => return None,
            Err(TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(10)),
        }
    }
}
fn sha1(pw: &str) -> String { Sha1::digest(pw.as_bytes()).iter().map(|b| format!("{b:02X}")).collect() }

/// Asks Have I Been Pwned about every login. Only the first 5 characters of each password's SHA-1 leave the Mac.
/// The vault is not held while waiting for the network, so it can still be used or locked.
pub fn online_check(s: &Mutex<Session>, fetch: &(dyn Fn(&str) -> Result<String> + Sync)) -> Result<Value> {
    let ask = free(s).ranges()?;
    let (next, failed, got) = (AtomicUsize::new(0), AtomicBool::new(false), Mutex::new(HashMap::new()));
    std::thread::scope(|t| for _ in 0..8 {
        t.spawn(|| while !failed.load(Ordering::Relaxed) {
            let Some(p) = ask.get(next.fetch_add(1, Ordering::Relaxed)) else { break };
            match fetch(p) { Ok(b) => { free(&got).insert(p.clone(), b); } Err(_) => failed.store(true, Ordering::Relaxed) }
        });
    });
    if failed.into_inner() { return Err(Error::invalid("Have I Been Pwned could not be reached. Nothing was changed.")); }
    free(s).leaks(&got.into_inner().unwrap_or_default())
}

impl Session {
    fn ranges(&self) -> Result<Vec<String>> {
        let items = self.open()?.items()?;
        if !self.prefs.online { return Err(Error::invalid("Online checks are off. Turn them on in Settings.")); }
        let mut r: Vec<String> = items.iter().filter(|(_, i)| checkable(i)).map(|(_, i)| sha1(&i.pw)[..5].to_string()).collect();
        // Sorted, so the order says nothing about the vault.
        r.sort();
        r.dedup();
        Ok(r)
    }
    fn leaks(&mut self, got: &HashMap<String, String>) -> Result<Value> {
        let now = self.mac.now();
        let mut put = vec![];
        for (id, mut i) in self.open()?.items()? {
            if !checkable(&i) { continue; }
            let h = sha1(&i.pw);
            let Some(body) = got.get(&h[..5]) else { continue };
            // Padding lines come with a count of 0.
            i.leaks = body.lines().filter_map(|l| l.trim().split_once(':')).find(|(s, _)| s.eq_ignore_ascii_case(&h[5..])).and_then(|(_, n)| n.parse().ok()).unwrap_or(0);
            i.checked = now;
            put.push((Some(id), i));
        }
        let (n, bad) = (put.len(), put.iter().filter(|(_, i)| i.leaks > 0).count());
        self.open_mut()?.put(put)?;
        Ok(json!({ "checked": n, "leaked": bad }))
    }

    fn login(&self, id: &str) -> Result<Item> {
        let i = self.open()?.get(id)?;
        if i.kind == Kind::Login && i.deleted.is_none() { Ok(i) } else { Err(Error::invalid("This is not a saved login.")) }
    }
    /// Keeps the new password beside the old one until the website has accepted it.
    /// `plain` leaves out symbols, for sites that refuse them.
    pub(super) fn change_begin(&mut self, id: Id, fresh: bool, plain: bool) -> Result<Value> {
        let i = self.login(&id)?;
        let pw = if !fresh && !i.next.is_empty() { i.next.clone() } else if plain { generate::password(generate::Options { words: None, len: 20, digits: true, symbols: false }) } else { web::password_for(&checks::host(&i.url)) };
        let s = checks::strength(&pw);
        self.change(id, |i| i.next = pw)?;
        Ok(json!({ "v": s.v, "label": s.label, "low": s.low }))
    }
    pub(super) fn change_open(&mut self, id: &str) -> Result<Value> {
        let i = self.login(id)?;
        let page = web::change_page(&checks::host(&i.url));
        self.mac.open_url(&match page { Some(p) => p.to_string(), None => web_address(&i.url)? });
        Ok(json!({ "known": page.is_some() }))
    }
    pub(super) fn change_done(&mut self, id: Id) -> Result<Value> {
        let mut i = self.login(&id)?;
        if i.next.is_empty() { return Err(Error::invalid("There is no new password to save.")); }
        let was = self.risky(&i);
        let (new, now) = (Zeroizing::new(std::mem::take(&mut i.next)), self.mac.now());
        i.set_password(&new, now);
        let fixed = was && !self.risky(&i);
        self.open_mut()?.put(vec![(Some(id), i)])?;
        Ok(json!({ "fixed": fixed }))
    }

    pub(super) fn leave_info(&self, id: &str) -> Result<Value> {
        let i = self.login(id)?;
        let host = checks::host(&i.url);
        let l = web::leave(&host);
        let account = if i.user.is_empty() { "my account".to_string() } else { format!("the account registered to {}", i.user) };
        let body = format!("Hello,\n\nPlease close {account} at {} and delete all personal data you hold about me. I make this request under the data protection law that applies to me, such as Article 17 of the GDPR or the California Consumer Privacy Act.\n\nPlease also ask any company you shared my data with to delete it. If you must keep some of it, tell me what, why and for how long.\n\nPlease confirm in writing when this is done. If you need to check who I am, tell me what you need.\n\nThank you,\n[Your name]", if host.is_empty() { &i.name } else { &host });
        Ok(json!({ "page": l.as_ref().is_some_and(|l| !l.url.is_empty()), "difficulty": l.as_ref().map(|l| l.difficulty), "notes": l.as_ref().map(|l| l.notes), "to": l.as_ref().map_or("", |l| l.email),
            "subject": "Please close my account and delete my personal data", "body": body }))
    }
    pub(super) fn leave_open(&self, id: &str) -> Result<()> {
        let l = web::leave(&checks::host(&self.login(id)?.url)).filter(|l| !l.url.is_empty()).ok_or_else(|| Error::invalid("There is no known page for this site."))?;
        self.mac.open_url(l.url);
        Ok(())
    }
    pub(super) fn leave_mail(&self, to: &str, subject: &str, body: &str) -> Result<()> {
        self.open()?;
        let to = to.trim();
        let fine = to.is_empty() || to.len() < 200 && to.split_once('@').is_some_and(|(a, b)| !a.is_empty() && b.contains('.')) && to.bytes().all(|b| b.is_ascii_alphanumeric() || b"@._%+-".contains(&b));
        if !fine { return Err(Error::invalid("Check the email address.")); }
        let enc = |s: &str| s.replace('\n', "\r\n").bytes().take(8000).map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>();
        self.mac.open_url(&format!("mailto:{}?subject={}&body={}", to.replace('%', "%25"), enc(subject), enc(body)));
        Ok(())
    }

    /// What the small panel over another app should show.
    pub fn panel(&self, t: &Target) -> Value {
        if !self.mac.may_fill() { return json!({ "kind": "permission" }); }
        if !self.is_open() || self.must_set_master { return json!({ "kind": "locked" }); }
        self.find(t).unwrap_or_else(|e| json!({ "kind": "nothing", "text": e.to_string() }))
    }
    /// Saved logins for what is on screen. Never includes passwords.
    pub fn find(&self, t: &Target) -> Result<Value> {
        let items = self.open()?.items()?;
        let logins = || items.iter().filter(|(_, i)| i.kind == Kind::Login && i.deleted.is_none());
        let row = |id: &Id, i: &Item, first: bool| json!({ "id": id, "type": "login", "name": i.name, "user": i.user, "site": checks::place(&i.url), "totp": !i.totp.is_empty(), "changing": !i.next.is_empty(), "first": first });
        if t.browser {
            let Some(host) = page(t)? else { return Ok(json!({ "kind": "unknown" })) };
            let fits = |f: Fit| logins().filter(|(_, i)| web::fit(&i.url, &host) == f).collect::<Vec<_>>();
            // Logins for a neighbouring address are shown only when none fits, and only with a warning.
            let (mut m, mut kind) = (fits(Fit::Same), "match");
            if m.is_empty() { (m, kind) = (fits(Fit::Near), "near") }
            if m.is_empty() {
                kind = "none";
                let hosts: Vec<String> = logins().map(|(_, i)| checks::host(&i.url)).collect();
                // Said about unencrypted pages too, because it is the more important thing to know.
                if let Some(real) = Known::new(hosts.iter().map(|h| &**h)).imitated(&host) { return Ok(json!({ "kind": "fake", "real": real, "where": host })); }
            }
            if !private(t) { return Ok(json!({ "kind": "plain", "where": host })); }
            m.sort_by_key(|(_, i)| (checks::place(&i.url) != host, i.name.to_lowercase(), i.user.clone()));
            return Ok(json!({ "kind": kind, "where": host, "rows": m.iter().map(|(id, i)| row(id, i, false)).collect::<Vec<_>>() }));
        }
        // com.spotify.client suggests spotify.com. An app can claim any name, so an unlinked match is only a suggestion.
        let mut p = t.bundle.split('.');
        let maker = match (p.next(), p.next()) { (Some(a), Some(b)) => format!("{b}.{a}").to_lowercase(), _ => String::new() };
        let linked: Vec<_> = logins().filter(|(_, i)| !t.bundle.is_empty() && i.apps.contains(&t.bundle)).collect();
        let first = linked.is_empty();
        let m = if first { logins().filter(|(_, i)| web::same_owner(&checks::host(&i.url), &maker) || i.name.eq_ignore_ascii_case(&t.name)).collect() } else { linked };
        // Nothing fits, so the person picks one. Only for apps: a website never gets a login saved for another.
        let (kind, mut m) = if m.is_empty() { ("choose", logins().collect::<Vec<_>>()) } else { ("match", m) };
        m.sort_by_key(|(_, i)| (i.name.to_lowercase(), i.user.clone()));
        Ok(json!({ "kind": kind, "where": t.name, "app": true, "rows": m.iter().map(|(id, i)| row(id, i, first)).collect::<Vec<_>>() }))
    }
    /// Whether this login may go to this page. `near` means the person was told that the page only
    /// neighbours the saved address and said yes. Returns the page's address and how well it fits.
    fn may_go(&self, i: &Item, t: &Target, near: bool) -> Result<(String, Fit)> {
        let host = page(t)?.ok_or_else(|| Error::invalid("The address of this page could not be read."))?;
        if !private(t) { return Err(Error::invalid("This page is not encrypted, so nothing was filled.")); }
        match web::fit(&i.url, &host) {
            Fit::Not => Err(Error::invalid("This login belongs to a different site.")),
            Fit::Near if !near => Err(Error::Invalid(format!("This login is saved for {}, not for {host}.", checks::place(&i.url)))),
            f => Ok((host, f)),
        }
    }
    /// The login to type in. Checks the match again, so a page cannot ask for another site's password.
    pub fn fill(&mut self, id: &str, t: &Target, near: bool) -> Result<Filled> {
        let mut i = self.login(id)?;
        if t.browser { self.may_go(&i, t, near)?; } else if !t.bundle.is_empty() && !i.apps.contains(&t.bundle) {
            i.apps.push(t.bundle.clone());
            self.open_mut()?.put(vec![(Some(id.into()), i.clone())])?;
        }
        self.active = self.mac.now();
        self.used(id);
        let code = if i.totp.is_empty() { String::new() } else { totp::code(&i.totp, self.mac.now() as u64 / 1000).map(|c| c.0).unwrap_or_default() };
        Ok(Filled { user: i.user.clone().into(), pw: i.pw.clone().into(), next: i.next.clone().into(), code: code.into() })
    }

    /// Answers the browser extension. The caller has already checked who is asking.
    pub fn browser(&mut self, msg: Value) -> Value {
        let r = serde_json::from_value(msg).map_err(|_| Error::invalid("The extension and the app do not match. Update both.")).and_then(|m| self.from_browser(m));
        match r { Ok(v) => json!({ "ok": v }), Err(e) => json!({ "err": { "code": e.code(), "message": e.to_string() }, "none": matches!(self.state, State::None) }) }
    }
    fn from_browser(&mut self, m: FromBrowser) -> Result<Value> {
        self.open()?;
        if self.must_set_master { return Err(Error::Locked); }
        if !self.prefs.browser { return Err(Error::invalid("The browser extension is turned off in Vault's settings.")); }
        let at = |url: String| Target { browser: true, url: Some(url), ..Default::default() };
        match m {
            FromBrowser::Find { url } => self.find(&at(url)),
            FromBrowser::Fill { url, id, change, near } => {
                let f = self.fill(&id, &at(url), near)?;
                Ok(json!({ "user": *f.user, "pw": *f.pw, "code": *f.code, "next": if change { &**f.next } else { "" } }))
            }
            FromBrowser::Auto { url } => self.auto(&at(url)),
            FromBrowser::All { from } => self.all(from),
            FromBrowser::Copy { id, field } => {
                if !matches!(&*field, "user" | "pw" | "code") { return Err(Error::invalid("There is nothing to copy.")); }
                self.active = self.mac.now();
                self.copy(&id, &field)?;
                Ok(json!({ "clip": self.prefs.clip }))
            }
            FromBrowser::CopyText { text } => { self.active = self.mac.now(); self.mac.copy(&text, self.prefs.clip); Ok(json!({ "clip": self.prefs.clip })) }
            FromBrowser::Address { id } => { self.active = self.mac.now(); Ok(json!({ "url": web_address(&self.login(&id)?.url)? })) }
            // The app brings its own window forward once this says the item is there.
            FromBrowser::Show { id } => { self.active = self.mac.now(); self.open()?.get(&id).map(|_| Value::Null) }
            FromBrowser::Generate { options } => { self.active = self.mac.now(); Ok(suggestion(options)) }
            FromBrowser::Lock => { self.lock("you"); Ok(Value::Null) }
            FromBrowser::Save { url, user, pw } => self.keep(&at(url), user, pw, false),
            FromBrowser::Make { url, user } => {
                let t = at(url);
                let pw = Zeroizing::new(web::password_for(&checks::host(&page(&t)?.unwrap_or_default())));
                self.keep(&t, user, pw.clone(), true)?;
                Ok(json!({ "pw": *pw }))
            }
        }
    }
    /// The login for a page that just opened, when nobody pressed anything. So it is stricter than `fill`: only one
    /// login fits, and it was saved for exactly this address. On a page below the saved address, such as
    /// someone.b2clogin.com for b2clogin.com, a stranger may be in charge, and there the person has to ask.
    /// Pages open by themselves, so this does not count as someone using Vault.
    fn auto(&mut self, t: &Target) -> Result<Value> {
        let Some(host) = page(t)?.filter(|h| !h.is_empty() && address(t).is_some_and(|u| u.scheme() == "https")) else { return Ok(Value::Null) };
        let found = self.find(t)?;
        let (Some("match"), Some([one])) = (found["kind"].as_str(), found["rows"].as_array().map(Vec::as_slice)) else { return Ok(Value::Null) };
        let id = one["id"].as_str().unwrap_or_default();
        let i = self.login(id)?;
        if checks::place(&i.url) != host || i.pw.is_empty() { return Ok(Value::Null); }
        self.used(id);
        Ok(json!({ "user": i.user, "pw": i.pw }))
    }
    /// What the popup lists: names, never passwords, notes or card numbers.
    fn all(&mut self, from: usize) -> Result<Value> {
        let list = self.list()?;
        let short = |v: &Value| v.as_str().unwrap_or_default().chars().take(100).collect::<String>();
        let (mut rows, mut size, mut next) = (vec![], 0, None);
        for (n, i) in list.as_array().into_iter().flatten().enumerate().skip(from).filter(|(_, i)| i["deleted"].is_null()) {
            if size > PART { next = Some(n); break; }
            let row = json!({ "id": i["id"], "type": i["type"], "name": short(&i["name"]), "user": short(&i["user"]), "site": short(&i["site"]), "fav": i["fav"], "totp": i["totp"],
                "weak": i["weak"], "breached": i["breached"], "reused": i["reused"].as_array().is_some_and(|r| !r.is_empty()) });
            size += row.to_string().len();
            rows.push(row);
        }
        Ok(json!({ "rows": rows, "next": next, "recent": self.recent }))
    }
    /// Remembers the last logins used, newest first, until Vault quits. Only their ids, and only in memory.
    pub(super) fn used(&mut self, id: &str) {
        self.recent.retain(|r| r != id);
        self.recent.insert(0, id.into());
        self.recent.truncate(20);
    }
    /// Saves a login typed on a page, or updates the one already saved for that username.
    /// With `only_new`, a saved login is left alone, because the site has not accepted the new password.
    fn keep(&mut self, t: &Target, user: String, pw: Secret, only_new: bool) -> Result<Value> {
        let host = page(t)?.filter(|h| !h.is_empty()).ok_or_else(|| Error::invalid("This page has no web address."))?;
        if !private(t) { return Err(Error::invalid("This page is not encrypted, so the login was not saved.")); }
        if pw.is_empty() { return Err(Error::invalid("There is no password on this page yet.")); }
        let now = self.mac.now();
        self.active = now;
        let same = self.open()?.items()?.into_iter().find(|(_, i)| i.kind == Kind::Login && i.deleted.is_none() && i.user == user && web::fit(&i.url, &host) == Fit::Same);
        if let (Some((_, i)), true) = (&same, only_new) { return Err(Error::invalid(&format!("{} already has a password saved for this username. To change it, use Change password in Vault.", i.name))); }
        let (id, mut i, new) = match same { Some((id, i)) => (Some(id), i, false), None => {
            let mut i = Item::default();
            i.name = web::owner(&checks::host(&host)).unwrap_or(&host).to_string();
            (i.url, i.user, i.created) = (host, user, now);
            (None, i, true)
        } };
        i.set_password(&pw, now);
        let name = i.name.clone();
        self.open_mut()?.put(vec![(id, i)])?;
        Ok(json!({ "new": new, "name": name }))
    }
}

fn checkable(i: &Item) -> bool { i.kind == Kind::Login && i.deleted.is_none() && !i.pw.is_empty() }
fn address(t: &Target) -> Option<url::Url> { url::Url::parse(t.url.as_deref()?).ok() }
/// The site on screen, with its port if that is unusual, or None when the address could not be read.
fn page(t: &Target) -> Result<Option<String>> {
    let Some(u) = address(t) else { return Ok(None) };
    if !matches!(u.scheme(), "https" | "http") { return Err(Error::invalid("There is nothing to fill on this page.")); }
    Ok(u.host_str().map(|_| checks::place(u.as_str())))
}
/// Encrypted, or a page served by this Mac itself.
fn private(t: &Target) -> bool { address(t).is_some_and(|u| u.scheme() == "https" || matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_browser_does_not_hang_while_a_prompt_holds_the_vault() {
        let m = std::sync::Arc::new(Mutex::new(1));
        let held = m.lock().unwrap();
        let start = Instant::now();
        assert!(free_soon(&m, Duration::from_millis(60)).is_none());
        assert!(start.elapsed() >= Duration::from_millis(60) && start.elapsed() < Duration::from_secs(2));
        let other = m.clone();
        let waits = std::thread::spawn(move || free_soon(&other, Duration::from_secs(5)).is_some());
        std::thread::sleep(Duration::from_millis(30));
        drop(held);
        assert!(waits.join().unwrap(), "it goes on as soon as the prompt is gone");
        // One crash must not lock the browser out for good.
        let bad = m.clone();
        let _ = std::thread::spawn(move || { let _g = bad.lock().unwrap(); panic!("on purpose") }).join();
        assert!(free_soon(&m, Duration::ZERO).is_some());
    }
}
