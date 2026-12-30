//! The vault itself: encryption, storage, import and password checks.
//! There is no window and no network code in this crate.
pub mod checks;
pub mod crypto;
pub mod error;
pub mod generate;
pub mod import;
pub mod item;
pub mod session;
pub mod store;
pub mod totp;
pub mod web;

pub use error::{Error, Result};
