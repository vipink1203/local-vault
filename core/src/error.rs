use std::fmt;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug)]
pub enum Error {
    /// Wrong password, recovery key or fingerprint key.
    WrongKey,
    /// The password is switched off until Touch ID or the recovery key opens the vault.
    PasswordOff,
    /// Seconds to wait before the next try.
    Wait(u64),
    Locked,
    /// Data that does not decrypt or does not parse.
    Damaged,
    /// Something the person can fix, in words meant for them.
    Invalid(String),
    Cancelled,
    Storage(String),
}

impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Error::WrongKey => "wrong",
            Error::PasswordOff => "off",
            Error::Wait(_) => "wait",
            Error::Locked => "locked",
            Error::Damaged => "damaged",
            Error::Invalid(_) => "invalid",
            Error::Cancelled => "cancelled",
            Error::Storage(_) => "storage",
        }
    }
    pub fn invalid(s: &str) -> Self {
        Error::Invalid(s.into())
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Error::WrongKey => write!(f, "That did not unlock the vault."),
            Error::PasswordOff => write!(f, "The password is off after 3 wrong tries."),
            Error::Wait(s) => write!(f, "Try again in {s} seconds."),
            Error::Locked => write!(f, "The vault is locked."),
            Error::Damaged => write!(f, "This file is damaged or is not a vault."),
            Error::Invalid(m) => write!(f, "{m}"),
            Error::Cancelled => write!(f, "Cancelled."),
            Error::Storage(m) => write!(f, "The vault could not be saved or read. {m}"),
        }
    }
}
impl std::error::Error for Error {}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        match e.sqlite_error_code() {
            Some(rusqlite::ErrorCode::NotADatabase | rusqlite::ErrorCode::DatabaseCorrupt) => Error::Damaged,
            Some(rusqlite::ErrorCode::DatabaseBusy) => Error::Storage("It is open in another copy of the app.".into()),
            _ => Error::Storage(e.to_string()),
        }
    }
}
impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Error::Storage(e.to_string())
    }
}
