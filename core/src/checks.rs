//! Weak, leaked and look-alike checks. All of them run on this Mac.
use serde::Serialize;
use zxcvbn::{feedback::Warning, zxcvbn};

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
pub struct Strength { pub v: f64, pub label: &'static str, pub low: bool, pub leaked: bool, #[serde(skip)] pub guesses: f64 }

pub fn strength(pw: &str) -> Strength {
    if pw.is_empty() {
        return Strength { v: 0.0, label: "", low: true, leaked: false, guesses: 0.0 };
    }
    let e = zxcvbn(pw, &[]);
    let g = e.guesses_log10();
    // The estimator ships with lists of passwords taken from real leaks. Only an exact match counts as leaked.
    let leaked = !pw.chars().any(char::is_uppercase) && e.feedback().and_then(|f| f.warning()).is_some_and(|w| matches!(w, Warning::ThisIsATop10Password | Warning::ThisIsATop100Password | Warning::ThisIsACommonPassword));
    let label = if g < 10.0 { "Weak" } else if g < 13.0 { "Fair" } else if g < 18.0 { "Strong" } else { "Very strong" };
    Strength { v: (g / 20.0).clamp(0.04, 1.0), label, low: g < 10.0, leaked, guesses: g }
}
/// Someone with a copied file can guess for years, so the master password has a higher bar.
pub fn good_master(pw: &str) -> bool {
    strength(pw).guesses >= 14.0
}

/// Only web addresses count. An entry for a phone app, such as android://...@com.example.cash, is not a
/// website, even when its name happens to read like one.
fn web(site: &str) -> Option<url::Url> {
    let s = site.trim();
    url::Url::parse(&if s.contains("://") { s.to_string() } else { format!("https://{s}") }).ok().filter(|u| matches!(u.scheme(), "https" | "http"))
}
pub fn host(site: &str) -> String {
    let h = web(site).and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default();
    h.strip_prefix("www.").unwrap_or(&h).to_string()
}
/// The port, when the address names one that is not the usual one.
pub fn port(site: &str) -> Option<u16> { web(site)?.port() }
/// The host with its port, when it has an unusual one: localhost:3000.
pub fn place(site: &str) -> String { match port(site) { Some(p) => format!("{}:{p}", host(site)), None => host(site) } }

fn brands() -> impl Iterator<Item = &'static str> { include_str!("../data/brands.txt").lines().filter(|l| !l.is_empty()) }

/// Rewrites characters that look alike to one form, so paypa1 and paypal come out the same.
/// Foreign letters go through the Unicode list of look-alikes first.
fn skeleton(s: &str) -> String {
    unicode_security::skeleton(s).flat_map(char::to_lowercase).map(|c| match c { '0' => 'o', 'i' | '1' => 'l', c => c })
        .collect::<String>().replace("rn", "m").replace("vv", "w")
}
/// Leaves out accents, for the address being judged only: pàypal.com imitates paypal.com, not the other way round.
fn bare(s: &str) -> String { s.chars().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect() }
/// Browsers report foreign letters as xn--. This turns them back into what a person would see.
fn shown(h: &str) -> String { idna::domain_to_unicode(h).0 }
fn base(h: &str) -> String { let p: Vec<_> = h.split('.').collect(); p[p.len().saturating_sub(2)..].join(".") }

/// Real sites to compare addresses with: well-known ones, plus any the caller adds.
pub struct Known(Vec<(String, String, String)>);
impl Known {
    pub fn new<'a>(saved: impl Iterator<Item = &'a str>) -> Self {
        let mut all: Vec<String> = brands().map(str::to_string).chain(saved.filter(|s| s.contains('.')).map(str::to_string)).collect();
        let mut seen = std::collections::HashSet::new();
        all.retain(|h| seen.insert(h.clone()));
        Known(all.into_iter().map(|h| { let (s, b) = (skeleton(&shown(&h)), h.split('.').next().unwrap_or("").to_string()); (h, s, b) }).collect())
    }
    /// The real site this address imitates, if any.
    pub fn imitated(&self, site: &str) -> Option<String> {
        let h = host(site);
        if !h.contains('.') || brands().any(|b| h == b || h.ends_with(&format!(".{b}"))) { return None; }
        let (own, look) = (base(&h), shown(&h));
        let form = bare(&skeleton(&base(&look)));
        let words: Vec<String> = look.split('.').filter(|p| p.contains('-')).flat_map(|p| p.split('-')).map(|w| bare(&skeleton(w))).collect();
        self.0.iter().find(|(k, skel, brand)| {
            if h == *k || own == base(k) { return false; }
            // github.com.evil.example puts the real name in front of someone else's domain.
            let nested = h.match_indices(k.as_str()).any(|(at, _)| (at == 0 || h.as_bytes()[at - 1] == b'.') && h.as_bytes().get(at + k.len()) == Some(&b'.'));
            nested || form == *skel || (brand.len() > 4 && !words.is_empty() && words.contains(&skeleton(brand)))
        }).map(|k| k.0.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strength_is_sensible() {
        for p in ["password", "maple2019", "P@ssw0rd1", "qwerty12345", "Summer2024!"] { assert!(strength(p).low, "{p}"); }
        for p in ["vT9#kqLw2!mZr8Xe", "cedar-lantern-orbit-plum-gravel"] { assert!(!strength(p).low, "{p}"); }
        assert!(strength("password").leaked && strength("123456").leaked && strength("iloveyou").leaked);
        assert!(!strength("vT9#kqLw2!mZr8Xe").leaked && !strength("maple2019").leaked);
        assert!(good_master("cedar-lantern-orbit-plum-gravel"));
        for p in ["maple2019", "correcthorse", "Tr0ub4dor&3", "letmein-please"] { assert!(!good_master(p), "{p}"); }
        for _ in 0..50 { assert!(good_master(&crate::generate::password(crate::generate::Options { words: Some(5), len: 0, digits: false, symbols: false }))); }
    }
    #[test]
    fn imitations_are_caught_and_real_sites_are_not() {
        let known = Known::new(["firstnational.example"].into_iter());
        for (bad, real) in [("paypa1.com", "paypal.com"), ("https://github.com.evil.example/login", "github.com"), ("github-login.example", "github.com"), ("раypal.com", "paypal.com")] {
            assert_eq!(known.imitated(bad).as_deref(), Some(real), "{bad}");
        }
        for ok in ["paypal.com", "https://www.paypal.com/x", "gist.github.com", "example.org", "", "localhost", "my-bank.example"] { assert_eq!(known.imitated(ok), None, "{ok}"); }
        assert_eq!(known.imitated("firstnationa1.example").as_deref(), Some("firstnational.example"));
    }
    #[test]
    fn imitations_are_caught_in_the_form_a_browser_reports() {
        let known = Known::new(["bücher.example"].into_iter());
        // Cyrillic, Greek and accented letters.
        for (typed, real) in [("раураl.com", "paypal.com"), ("gіthub.com", "github.com"), ("gοοgle.com", "google.com"), ("pàypal.com", "paypal.com"), ("githuḅ.com", "github.com"), ("раураl-login.example", "paypal.com")] {
            let sent = url::Url::parse(&format!("https://{typed}/signin")).unwrap().to_string();
            assert!(sent.contains("xn--"), "{sent}");
            assert_eq!(known.imitated(&sent).as_deref(), Some(real), "{typed} as {sent}");
        }
        for ok in ["https://bücher.example", "https://bucher.example", "https://münchen.example", "https://пример.example"] { assert_eq!(known.imitated(url::Url::parse(ok).unwrap().as_str()), None, "{ok}"); }
    }
    #[test]
    fn only_web_addresses_have_a_host() {
        for app in ["android://c29tZS1oYXNo@com.example.cash/", "ios://com.example.app", "file:///example.com", "ftp://example.com"] { assert_eq!(host(app), "", "{app}"); }
        assert_eq!([host("https://www.example.com:8443/a"), place("https://www.example.com:8443/a"), place("example.com:443"), place("http://localhost:3000")], ["example.com", "example.com:8443", "example.com", "localhost:3000"]);
    }
}
