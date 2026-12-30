//! Thin, checked wrappers around libsodium. No home-made cryptography lives here.
use crate::{Error, Result};
use libsodium_sys as na;
use std::sync::OnceLock;
use zeroize::Zeroizing;

pub const KEY: usize = 32;
const NONCE: usize = na::crypto_aead_xchacha20poly1305_ietf_NPUBBYTES as usize;
const TAG: usize = na::crypto_aead_xchacha20poly1305_ietf_ABYTES as usize;
/// Plain text is padded to a multiple of this, so the file does not reveal password lengths.
const PAD: usize = 256;

fn init() {
    static READY: OnceLock<()> = OnceLock::new();
    READY.get_or_init(|| {
        // SAFETY: sodium_init has no preconditions and may be called more than once.
        assert!(unsafe { na::sodium_init() } >= 0, "libsodium did not start");
    });
}

/// A 256-bit key. Kept out of swap, and wiped when dropped.
pub struct Key(Box<[u8; KEY]>);

impl Key {
    fn blank() -> Self {
        init();
        let mut b = Box::new([0u8; KEY]);
        // SAFETY: the pointer and length describe memory this Key owns. Locking may be refused; the key still works.
        unsafe { na::sodium_mlock(b.as_mut_ptr().cast(), KEY) };
        Key(b)
    }
    pub fn random() -> Self {
        let mut k = Self::blank();
        fill(&mut k.0[..]);
        k
    }
    pub fn from_slice(s: &[u8]) -> Result<Self> {
        if s.len() != KEY {
            return Err(Error::Damaged);
        }
        let mut k = Self::blank();
        k.0.copy_from_slice(s);
        Ok(k)
    }
    pub fn bytes(&self) -> &[u8; KEY] {
        &self.0
    }
}
impl Drop for Key {
    fn drop(&mut self) {
        // SAFETY: same memory as in blank(). munlock also overwrites it with zeros.
        unsafe { na::sodium_munlock(self.0.as_mut_ptr().cast(), KEY) };
    }
}

fn fill(out: &mut [u8]) {
    init();
    // SAFETY: writes exactly out.len() bytes into out.
    unsafe { na::randombytes_buf(out.as_mut_ptr().cast(), out.len()) }
}
pub fn random<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    fill(&mut b);
    b
}
/// A fair random number below `n`.
pub fn below(n: usize) -> usize {
    init();
    // SAFETY: no pointers involved.
    unsafe { na::randombytes_uniform(n as u32) as usize }
}

/// XChaCha20-Poly1305 with a fresh random nonce in front. `label` is authenticated but not stored.
pub fn seal(key: &Key, label: &[u8], plain: &[u8]) -> Vec<u8> {
    init();
    let mut padded = Zeroizing::new(Vec::with_capacity((plain.len() / PAD + 1) * PAD));
    padded.extend_from_slice(plain);
    padded.push(0x80);
    let whole = padded.len().div_ceil(PAD) * PAD;
    padded.resize(whole, 0);
    let mut out = vec![0u8; NONCE + padded.len() + TAG];
    fill(&mut out[..NONCE]);
    let (nonce, body) = out.split_at_mut(NONCE);
    let mut len = 0u64;
    // SAFETY: body has room for padded.len() + TAG bytes; every pointer comes with its real length.
    let rc = unsafe {
        na::crypto_aead_xchacha20poly1305_ietf_encrypt(
            body.as_mut_ptr(), &mut len, padded.as_ptr(), padded.len() as u64,
            label.as_ptr(), label.len() as u64, std::ptr::null(), nonce.as_ptr(), key.0.as_ptr(),
        )
    };
    assert!(rc == 0 && len as usize == body.len(), "encryption failed");
    out
}

pub fn open(key: &Key, label: &[u8], sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    init();
    if sealed.len() < NONCE + TAG {
        return Err(Error::Damaged);
    }
    let (nonce, body) = sealed.split_at(NONCE);
    let mut out = Zeroizing::new(vec![0u8; body.len() - TAG]);
    let mut len = 0u64;
    // SAFETY: out holds body.len() - TAG bytes, which is the exact plain text size.
    let rc = unsafe {
        na::crypto_aead_xchacha20poly1305_ietf_decrypt(
            out.as_mut_ptr(), &mut len, std::ptr::null_mut(), body.as_ptr(), body.len() as u64,
            label.as_ptr(), label.len() as u64, nonce.as_ptr(), key.0.as_ptr(),
        )
    };
    if rc != 0 {
        return Err(Error::WrongKey);
    }
    let end = out.iter().rposition(|b| *b != 0).filter(|i| out[*i] == 0x80).ok_or(Error::Damaged)?;
    out.truncate(end);
    Ok(out)
}

/// How much work one guess of the master password costs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Cost {
    pub ops: u64,
    pub mem: u64,
}
impl Cost {
    /// 512 MiB and 3 passes.
    pub const STRONG: Cost = Cost { ops: 3, mem: 512 << 20 };
    /// Only for tests.
    pub const TEST: Cost = Cost { ops: 1, mem: 64 << 10 };
}

pub fn key_from_password(password: &str, salt: &[u8; 16], cost: Cost) -> Result<Key> {
    // A damaged file must not be able to ask for all the memory in the Mac.
    if cost.mem > 4 << 30 || cost.ops > 64 {
        return Err(Error::Damaged);
    }
    let mut k = Key::blank();
    // SAFETY: the output is KEY bytes, the salt is the 16 bytes Argon2id needs, the password has its real length.
    let rc = unsafe {
        na::crypto_pwhash_argon2id(
            k.0.as_mut_ptr(), KEY as u64, password.as_ptr().cast(), password.len() as u64, salt.as_ptr(),
            cost.ops, cost.mem as usize, na::crypto_pwhash_argon2id_ALG_ARGON2ID13 as i32,
        )
    };
    if rc == 0 { Ok(k) } else { Err(Error::Storage("There was not enough free memory to unlock.".into())) }
}

/// For the recovery key, which is already 160 random bits and needs no slow step.
pub fn key_from_random(secret: &[u8], salt: &[u8; 16]) -> Key {
    let mut k = Key::blank();
    hash_into(&mut k.0[..], &[b"vault recovery key", salt], Some(secret));
    k
}

pub fn hash(parts: &[&[u8]]) -> [u8; 32] {
    init();
    let mut out = [0u8; 32];
    hash_into(&mut out, parts, None);
    out
}
/// BLAKE2b. Each part is prefixed with its length, so parts cannot run into each other.
fn hash_into(out: &mut [u8], parts: &[&[u8]], key: Option<&[u8]>) {
    let mut st = std::mem::MaybeUninit::<na::crypto_generichash_state>::uninit();
    let (kp, kl) = key.map_or((std::ptr::null(), 0), |k| (k.as_ptr(), k.len()));
    // SAFETY: init writes the state before update and final read it; all lengths are real, and out is 32 bytes.
    unsafe {
        assert!(na::crypto_generichash_init(st.as_mut_ptr(), kp, kl, out.len()) == 0, "hash failed");
        for p in parts {
            let n = (p.len() as u64).to_le_bytes();
            na::crypto_generichash_update(st.as_mut_ptr(), n.as_ptr(), 8);
            na::crypto_generichash_update(st.as_mut_ptr(), p.as_ptr(), p.len() as u64);
        }
        na::crypto_generichash_final(st.as_mut_ptr(), out.as_mut_ptr(), out.len());
        na::sodium_memzero(st.as_mut_ptr().cast(), std::mem::size_of::<na::crypto_generichash_state>());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip_and_tamper() {
        let k = Key::random();
        for n in [0, 1, 255, 256, 257, 5000] {
            let plain = vec![0u8; n];
            let s = seal(&k, b"a", &plain);
            assert_eq!(&open(&k, b"a", &s).unwrap()[..], &plain[..]);
            assert!(open(&k, b"b", &s).is_err(), "label must match");
            assert!(open(&Key::random(), b"a", &s).is_err(), "key must match");
            for at in [0, NONCE, s.len() - 1] {
                let mut bad = s.clone();
                bad[at] ^= 1;
                assert!(open(&k, b"a", &bad).is_err());
            }
        }
        assert!(open(&k, b"a", b"short").is_err());
    }
    #[test]
    fn same_text_never_looks_the_same_and_length_is_hidden() {
        let k = Key::random();
        assert_ne!(seal(&k, b"", b"x"), seal(&k, b"", b"x"));
        assert_eq!(seal(&k, b"", b"short").len(), seal(&k, b"", &[b'x'; 200]).len());
    }
    /// The same inputs through a second, unrelated implementation must give the same bytes.
    #[test]
    fn agrees_with_another_implementation() {
        use chacha20poly1305::{aead::{Aead, Payload}, KeyInit, XChaCha20Poly1305};
        let mine = key_from_password("pässword", &[7; 16], Cost::TEST).unwrap();
        let mut other = [0u8; 32];
        argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, argon2::Params::new(64, 1, 1, Some(32)).unwrap())
            .hash_password_into("pässword".as_bytes(), &[7; 16], &mut other).unwrap();
        assert_eq!(mine.bytes(), &other);
        let sealed = seal(&mine, b"label", b"hello");
        let plain = XChaCha20Poly1305::new(&other.into()).decrypt(sealed[..NONCE].into(), Payload { msg: &sealed[NONCE..], aad: b"label" }).unwrap();
        assert!(plain.starts_with(b"hello\x80") && plain.len() == PAD);
    }
}
