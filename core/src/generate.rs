use crate::crypto::below;
use serde::Deserialize;

const WORDS: &str = include_str!("../data/words.txt");

#[derive(Deserialize, Clone, Copy)]
pub struct Options {
    pub words: Option<usize>,
    pub len: usize,
    pub digits: bool,
    pub symbols: bool,
}

pub fn password(o: Options) -> String {
    if let Some(n) = o.words {
        let list: Vec<&str> = WORDS.lines().collect();
        return (0..n.clamp(4, 12)).map(|_| list[below(list.len())]).collect::<Vec<_>>().join("-");
    }
    // Letters and digits that look alike, such as l and 1, are left out.
    let mut sets = vec!["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ"];
    if o.digits { sets.push("23456789") }
    if o.symbols { sets.push("!@#$%^&*-_=+?") }
    let all: Vec<char> = sets.concat().chars().collect();
    loop {
        let p: String = (0..o.len.clamp(8, 128)).map(|_| all[below(all.len())]).collect();
        if sets.iter().all(|s| p.chars().any(|c| s.contains(c))) {
            return p;
        }
    }
}

const RECOVERY: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/// 160 random bits as 32 characters.
pub fn recovery_key() -> String {
    (0..32).map(|_| RECOVERY[below(32)] as char).collect()
}
/// Accepts spaces, dashes, lower case, and letters people often mix up.
pub fn read_recovery_key(typed: &str) -> Option<String> {
    let k: String = typed.chars().filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| match c.to_ascii_uppercase() { 'O' => '0', 'I' | 'L' => '1', c => c }).collect();
    (k.len() == 32 && k.bytes().all(|b| RECOVERY.contains(&b))).then_some(k)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn follows_the_options() {
        for _ in 0..200 {
            let p = password(Options { words: None, len: 20, digits: true, symbols: true });
            assert_eq!(p.len(), 20);
            assert!(p.chars().any(|c| c.is_ascii_digit()) && p.chars().any(|c| c.is_ascii_punctuation()));
            let q = password(Options { words: None, len: 12, digits: false, symbols: false });
            assert!(q.chars().all(|c| c.is_ascii_alphabetic()));
        }
        assert_eq!(WORDS.lines().count(), 7776);
        assert!(password(Options { words: Some(5), len: 0, digits: false, symbols: false }).split('-').count() >= 5);
    }
    #[test]
    fn recovery_key_forgives_typing() {
        let k = recovery_key();
        let spaced = k.to_lowercase().as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap().to_string()).collect::<Vec<_>>().join(" - ");
        assert_eq!(read_recovery_key(&spaced), Some(k));
        assert_eq!(read_recovery_key("too short"), None);
        assert_eq!(read_recovery_key(&"o".repeat(32)), Some("0".repeat(32)));
    }
}
