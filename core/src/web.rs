//! What is known about websites without going online: who owns an address, where to change a password,
//! which passwords a site accepts, and how to close an account. The lists are credited in NOTICE.md.
use crate::{checks, crypto::below};
use std::net::IpAddr;

/// The part of an address one owner registers: login.example.co.uk gives example.co.uk.
/// Shared hosts such as github.io count as separate owners.
pub fn owner(host: &str) -> Option<&str> {
    if host.parse::<IpAddr>().is_ok() || host.starts_with('[') { return None; }
    psl::domain_str(host)
}
pub fn same_owner(a: &str, b: &str) -> bool { !a.is_empty() && (a == b || matches!((owner(a), owner(b)), (Some(x), Some(y)) if x == y)) }

/// How well a page fits the address a login is saved for.
#[derive(PartialEq, Eq, Clone, Copy, Debug)]
pub enum Fit {
    Same,
    /// The same registered name, but a neighbour: another subdomain beside the saved one, or another port.
    /// On zendesk.com or localhost that can belong to someone else, so it needs an explicit yes.
    Near,
    Not,
}
/// A page fits when it has the saved address, or is above or below it: a login saved for google.com fits
/// accounts.google.com, but one saved for mycompany.zendesk.com is only near other.zendesk.com.
pub fn fit(saved: &str, page: &str) -> Fit {
    let (a, b) = (checks::host(saved), checks::host(page));
    let below = |x: &str, y: &str| x.strip_suffix(y).is_some_and(|r| r.ends_with('.'));
    if !same_owner(&a, &b) { Fit::Not } else if checks::port(saved) == checks::port(page) && (a == b || below(&a, &b) || below(&b, &a)) { Fit::Same } else { Fit::Near }
}

/// Looks for the host itself, then each parent down to the registered name.
fn find<'a>(list: &'a str, host: &str) -> Option<Vec<&'a str>> {
    let top = owner(host)?;
    let mut h = host;
    loop {
        if let Some(l) = list.lines().find(|l| l.split('\t').next() == Some(h)) { return Some(l.split('\t').skip(1).collect()); }
        if h.len() <= top.len() { return None; }
        h = h.split_once('.')?.1;
    }
}
pub fn change_page(host: &str) -> Option<&'static str> { find(include_str!("../data/change.tsv"), host).map(|v| v[0]) }

pub struct Leave { pub difficulty: &'static str, pub url: &'static str, pub email: &'static str, pub notes: &'static str }
pub fn leave(host: &str) -> Option<Leave> { find(include_str!("../data/leave.tsv"), host).map(|v| Leave { difficulty: v[0], url: v[1], email: v[2], notes: v[3] }) }

const LOWER: &str = "abcdefghijkmnopqrstuvwxyz";
const UPPER: &str = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGIT: &str = "23456789";
const SPECIAL: &str = "!@#$%^&*-_=+?";

/// Password rules in the format Apple publishes: "minlength: 8; required: lower; allowed: [-_];"
#[derive(Default, Debug)]
pub struct Rules { pub min: usize, pub max: Option<usize>, pub run: Option<usize>, pub required: Vec<String>, pub allowed: String }

fn class(c: &str) -> String {
    match c {
        "lower" => LOWER.into(), "upper" => UPPER.into(), "digit" => DIGIT.into(), "special" => SPECIAL.into(),
        "ascii-printable" | "unicode" => [LOWER, UPPER, DIGIT, SPECIAL].concat(),
        c => {
            let own: String = c.trim_start_matches('[').strip_suffix(']').unwrap_or("").chars().filter(char::is_ascii_graphic).collect();
            // Symbols people can type and sites rarely break on come first.
            let easy: String = own.chars().filter(|c| [LOWER, UPPER, DIGIT, SPECIAL].iter().any(|s| s.contains(*c))).collect();
            if easy.is_empty() { own } else { easy }
        }
    }
}
/// Splits "lower, [-,;_]" at commas that are outside the brackets.
fn split(s: &str, at: char) -> Vec<String> {
    let (mut out, mut cur, mut inside) = (vec![], String::new(), false);
    let cs: Vec<char> = s.chars().collect();
    for (n, &c) in cs.iter().enumerate() {
        if c == '[' && !inside { inside = true } else if c == ']' && inside && cs[n + 1..].iter().find(|c| !c.is_whitespace()).is_none_or(|c| matches!(c, ',' | ';')) { inside = false }
        if c == at && !inside { out.push(std::mem::take(&mut cur)) } else { cur.push(c) }
    }
    out.push(cur);
    out.iter().map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect()
}
pub fn parse_rules(text: &str) -> Rules {
    let mut r = Rules::default();
    for p in split(text, ';') {
        let Some((k, v)) = p.split_once(':') else { continue };
        let v = v.trim();
        match k.trim() {
            "minlength" => r.min = r.min.max(v.parse().unwrap_or(0)),
            "maxlength" => r.max = v.parse().ok().map(|n: usize| r.max.map_or(n, |m| m.min(n))),
            "max-consecutive" => r.run = v.parse().ok(),
            "required" => { let s: String = split(v, ',').iter().map(|c| class(c)).collect(); if !s.is_empty() { r.required.push(s) } }
            "allowed" => r.allowed.extend(split(v, ',').iter().map(|c| class(c))),
            _ => {}
        }
    }
    r
}
pub fn rules(host: &str) -> Option<Rules> { find(include_str!("../data/rules.tsv"), host).map(|v| parse_rules(v[0])) }

/// A strong password this site should accept.
pub fn password_for(host: &str) -> String { make(&rules(host).unwrap_or_else(|| Rules { required: [LOWER, UPPER, DIGIT, SPECIAL].map(String::from).to_vec(), ..Default::default() })) }
fn make(r: &Rules) -> String {
    let mut need = r.required.clone();
    let mut all: String = need.concat() + &r.allowed;
    // A rule that only gives lengths says nothing about symbols, so none are used.
    if all.is_empty() { need = [LOWER, UPPER, DIGIT].map(String::from).to_vec(); all = need.concat(); }
    let mut set: Vec<char> = all.chars().collect();
    set.sort_unstable();
    set.dedup();
    let len = 20.max(r.min).min(r.max.unwrap_or(64)).max(need.len()).min(64);
    loop {
        let p: Vec<char> = (0..len).map(|_| set[below(set.len())]).collect();
        let run = p.chunk_by(|a, b| a == b).map(<[char]>::len).max().unwrap_or(0);
        if need.iter().all(|s| p.iter().any(|c| s.contains(*c))) && r.run.is_none_or(|m| run <= m.max(1)) { return p.into_iter().collect(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn owners() {
        assert!(same_owner("accounts.google.com", "mail.google.com") && same_owner("a.example.co.uk", "example.co.uk") && same_owner("localhost", "localhost"));
        for (a, b) in [("evil.co.uk", "bank.co.uk"), ("alice.github.io", "bob.github.io"), ("10.0.0.1", "192.0.0.1"), ("github.com", "github.com.evil.example"), ("evil-github.com", "github.com"), ("", "")] { assert!(!same_owner(a, b), "{a} {b}"); }
    }
    #[test]
    fn neighbours_are_told_apart_from_the_saved_site() {
        for (saved, page, want) in [
            ("google.com", "https://accounts.google.com/x", Fit::Same), ("https://www.github.com/login", "https://github.com", Fit::Same), ("signin.ebay.com", "https://ebay.com", Fit::Same),
            ("mycompany.zendesk.com", "https://attacker.zendesk.com", Fit::Near), ("localhost:8080", "http://localhost:3000", Fit::Near), ("localhost:3000", "http://localhost:3000/a", Fit::Same),
            ("192.168.1.1", "https://192.168.1.1:8443", Fit::Near), ("example.com", "https://example.com:443", Fit::Same), ("my.example.com", "https://notmy.example.com", Fit::Near),
            ("alice.github.io", "https://bob.github.io", Fit::Not), ("android://aGFzaA==@com.example.cash/", "https://example.cash", Fit::Not), ("", "https://example.com", Fit::Not),
        ] { assert_eq!(fit(saved, page), want, "{saved} {page}"); }
    }
    #[test]
    fn lists_are_found_by_site_or_subdomain() {
        assert!(change_page("adobe.com").is_some() && change_page("www.account.adobe.com").is_some() && change_page("nothing.example").is_none());
        assert!(leave("airbnb.com").is_some_and(|l| l.url.starts_with("https://")));
        for l in include_str!("../data/change.tsv").lines().chain(include_str!("../data/leave.tsv").lines()) { assert!(!l.contains("http://") || l.contains(' '), "{l}"); }
        for l in include_str!("../data/leave.tsv").lines() { assert_eq!(l.split('\t').count(), 5, "{l}"); }
    }
    #[test]
    fn every_listed_rule_gives_a_password_that_fits() {
        for l in include_str!("../data/rules.tsv").lines() {
            let r = parse_rules(l.split('\t').nth(1).unwrap());
            for _ in 0..5 {
                let p = make(&r);
                assert!(p.len() >= r.min.min(64) && r.max.is_none_or(|m| p.len() <= m), "{l} {p}");
                assert!(r.required.iter().all(|s| p.chars().any(|c| s.contains(c))), "{l} {p}");
            }
        }
        let r = parse_rules("minlength: 6; maxlength: 12; required: lower, upper; required: digit; allowed: [-;,_]]; max-consecutive: 2");
        assert_eq!((r.min, r.max, r.run, r.required.len(), &*r.allowed), (6, Some(12), Some(2), 2, "-_"));
        assert_eq!(password_for("nothing.example").len(), 20);
    }
}
