use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Login,
    Card,
    Note,
}
impl Zeroize for Kind {
    fn zeroize(&mut self) {}
}

#[derive(Clone, Default, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct Old {
    pub pw: String,
    pub at: i64,
}

/// One decrypted entry. Wiped from memory when dropped. Deliberately has no Debug, so it cannot end up in a log.
#[derive(Clone, Default, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct Item {
    #[serde(rename = "type")]
    #[serde(default)]
    pub kind: Kind,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub folder: String,
    #[serde(default)]
    pub fav: bool,
    #[serde(default)]
    pub user: String,
    #[serde(default)]
    pub pw: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub totp: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub holder: String,
    #[serde(default)]
    pub number: String,
    #[serde(default)]
    pub expiry: String,
    #[serde(default)]
    pub cvv: String,
    #[serde(default)]
    pub pin: String,
    #[serde(default)]
    pub history: Vec<Old>,
    #[serde(default)]
    pub created: i64,
    #[serde(default)]
    pub changed: i64,
    #[serde(default)]
    pub deleted: Option<i64>,
    /// A new password the website has not accepted yet.
    #[serde(default)]
    pub next: String,
    /// How often this password appears in known breaches, and when that was last asked.
    #[serde(default)]
    pub leaks: u64,
    #[serde(default)]
    pub checked: i64,
    /// When the person asked the site to delete their data.
    #[serde(default)]
    pub asked: Option<i64>,
    /// Mac apps this login was filled into before.
    #[serde(default)]
    pub apps: Vec<String>,
}

impl Item {
    /// Changes the password and keeps the old one in history.
    pub fn set_password(&mut self, new: &str, now: i64) {
        if self.pw == new {
            return;
        }
        if !self.pw.is_empty() {
            self.history.insert(0, Old { pw: self.pw.clone(), at: self.changed });
        }
        self.pw.zeroize();
        self.pw = new.to_string();
        self.changed = now;
        (self.leaks, self.checked) = (0, 0);
    }

    pub fn secret(&self, field: &str) -> Option<&str> {
        let v = match field {
            "pw" => &self.pw,
            "next" => &self.next,
            "number" => &self.number,
            "cvv" => &self.cvv,
            "pin" => &self.pin,
            "user" => &self.user,
            "notes" => &self.notes,
            "holder" => &self.holder,
            "expiry" => &self.expiry,
            "url" => &self.url,
            h => &self.history.get(h.strip_prefix('h')?.parse::<usize>().ok()?)?.pw,
        };
        (!v.is_empty()).then_some(v)
    }
}
