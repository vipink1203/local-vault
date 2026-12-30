//! One-time codes (RFC 6238).
use crate::{Error, Result};
use hmac::{Hmac, Mac};
use zeroize::Zeroizing;

struct Setup { secret: Zeroizing<Vec<u8>>, digits: u32, period: u64, alg: &'static str }

fn base32(s: &str) -> Option<Zeroizing<Vec<u8>>> {
    let (mut out, mut acc, mut n) = (Zeroizing::new(Vec::with_capacity(s.len())), 0u32, 0);
    for c in s.chars().filter(|c| !c.is_whitespace() && !matches!(c, '-' | '=')) {
        let v = match c.to_ascii_uppercase() { c @ 'A'..='Z' => c as u32 - 65, c @ '2'..='7' => c as u32 - 24, _ => return None };
        acc = (acc << 5 | v) & 0xffff;
        n += 5;
        if n >= 8 { n -= 8; out.push((acc >> n) as u8); }
    }
    (!out.is_empty()).then_some(out)
}

fn read(input: &str) -> Result<Setup> {
    let bad = || Error::invalid("That one-time code key is not valid. Copy it again from the website.");
    let mut s = Setup { secret: Zeroizing::new(vec![]), digits: 6, period: 30, alg: "SHA1" };
    let input = input.trim();
    if input.to_ascii_lowercase().starts_with("otpauth://totp") {
        for (k, v) in url::Url::parse(input).map_err(|_| bad())?.query_pairs() {
            match &*k.to_ascii_lowercase() {
                "secret" => s.secret = base32(&v).ok_or_else(bad)?,
                "digits" => s.digits = v.parse().ok().filter(|d| (6..=8).contains(d)).ok_or_else(bad)?,
                "period" => s.period = v.parse().ok().filter(|p| (5..=300).contains(p)).ok_or_else(bad)?,
                "algorithm" => s.alg = match &*v.to_ascii_uppercase() { "SHA1" => "SHA1", "SHA256" => "SHA256", "SHA512" => "SHA512", _ => return Err(bad()) },
                _ => {}
            }
        }
    } else {
        s.secret = base32(input).ok_or_else(bad)?;
    }
    if s.secret.is_empty() { Err(bad()) } else { Ok(s) }
}
pub fn check(input: &str) -> Result<()> { read(input).map(|_| ()) }

/// The code, how many seconds it has left, and how long each code lasts.
pub fn code(input: &str, unix: u64) -> Result<(String, u64, u64)> {
    let s = read(input)?;
    let msg = (unix / s.period).to_be_bytes();
    macro_rules! mac { ($h:ty) => {{ let mut m = <Hmac<$h>>::new_from_slice(&s.secret).map_err(|_| Error::Damaged)?; m.update(&msg); m.finalize().into_bytes().to_vec() }} }
    let h = match s.alg { "SHA256" => mac!(sha2::Sha256), "SHA512" => mac!(sha2::Sha512), _ => mac!(sha1::Sha1) };
    let at = (h[h.len() - 1] & 15) as usize;
    let n = (u32::from_be_bytes([h[at], h[at + 1], h[at + 2], h[at + 3]]) & 0x7fff_ffff) % 10u32.pow(s.digits);
    Ok((format!("{n:0w$}", w = s.digits as usize), s.period - unix % s.period, s.period))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rfc_6238_examples() {
        // The three secrets from RFC 6238 appendix B, in base32.
        let sha1 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
        let sha256 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA";
        let sha512 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA";
        for (alg, s, want) in [("SHA1", sha1, ["94287082", "07081804", "65353130"]), ("SHA256", sha256, ["46119246", "68084774", "77737706"]), ("SHA512", sha512, ["90693936", "25091201", "47863826"])] {
            for (t, w) in [59, 1111111109, 20000000000].into_iter().zip(want) {
                assert_eq!(code(&format!("otpauth://totp/x?secret={s}&digits=8&algorithm={alg}"), t).unwrap().0, w, "{alg} {t}");
            }
        }
        assert_eq!(code("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", 59).unwrap(), ("287082".into(), 1, 30));
        assert!(check("not a key!").is_err() && check("").is_err());
    }
}
