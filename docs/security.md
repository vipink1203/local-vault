# How Local Vault protects your passwords

This page says what the app does, and just as plainly what it cannot do.
To report a problem, see [SECURITY.md](../SECURITY.md).

## The vault file

- Each item is encrypted with XChaCha20-Poly1305 under a random vault key.
- The vault key is locked by the master password through Argon2id with 512 MiB of memory, which makes guessing slow and expensive.
- A 160-bit recovery key is the only other way in.
  It is shown once and never stored.
- Changing the master password or the recovery key makes a new vault key and encrypts everything again.
  Older copies of the file still open with the old password, but they give no way into the current vault.
- Changes made to the file outside the app are noticed and shown: items, settings, and the stored forms of the master password and recovery key.
- An older copy of the whole file put back in place is noticed too, through a note kept beside the vault.
  A program that puts back an old vault together with its matching old note is not noticed.

Encryption is done by [libsodium](https://doc.libsodium.org).
The code is in [`core/src/crypto.rs`](../core/src/crypto.rs) and [`core/src/store.rs`](../core/src/store.rs).

## Unlocking

- The master password is always needed after a Mac restart.
- One unlock lasts until the Mac sleeps or its screen locks, or Vault quits.
  A shorter idle limit can be set in Settings.
- Touch ID uses a key inside the Secure Enclave.
  It works only on that Mac and stops working if the enrolled fingerprints change.
- Vault asks for a fingerprint only while its own window is the active one, and takes the question back if another app comes to the front.
  The small panel and the browser popup cannot unlock the vault.
  They open its window instead.
- After three wrong master passwords, the password is turned off until Touch ID or the recovery key is used.
  Without Touch ID, waits grow from 30 seconds to an hour.
  This stops someone typing guesses into the app.
  Someone who copied the file can guess without the app, and there Argon2id and a strong master password are the protection.
- Copied passwords are marked as concealed, stay on that Mac, and are cleared after 30 seconds by default.

## The browser extension

- It sees a page only when you click its button, unless you turn on filling without a click.
- It does not store logins.
  The popup gets names, usernames and site names from Vault each time it opens, and never a saved password, a note or a card number.
  A password you copy goes from Vault to the clipboard without passing through the browser.
- Filling without a click is off until you turn it on.
  It needs access to all https sites, and the browser asks you for it.
  A small script then looks for login fields on each https page you open and tells the extension when it finds some.
  Vault answers only if exactly one login was saved for exactly that address, and [other conditions](filling.md#without-a-click) hold.
  Pages that open by themselves do not keep an idle vault unlocked.
- The app answers only a helper that is this same app, run by you, and started by Chrome, Brave or Edge with its maker's signature.
- The helper sends nothing until it has checked that the program answering is this same app.
- While Vault is unlocked, fills and saves do not ask again.
- A locked vault gives nothing.

## The breach check

It is off until you turn it on in Settings, and it runs only when you press Check.

- Vault computes the SHA-1 hash of each password and sends only its first 5 characters to [Have I Been Pwned](https://haveibeenpwned.com/Passwords).
- The service answers with every leaked password hash that starts the same way, and the comparison happens on your Mac.
- Full passwords, usernames and site names never leave the Mac.

## What it cannot protect against

Spyware that already controls the Mac can read what you type and what is on screen while the vault is open.

A program running under your own account is hard to keep out, because macOS lets it change your files:

- It could load Vault's Touch ID key and show a fingerprint prompt of its own.
  One touch would then open the vault, even after a restart.
  If a fingerprint prompt appears and Vault is not in front, it is not from Vault, so cancel it.
  A program could still wait until Vault is in front.
  Only an Apple developer certificate, which ties the key to this app, or turning Touch ID off closes that.
- It could change the unpacked browser extension, which can then see a login typed on a page.
- While Vault is open, it could misuse a browser and its extension to list what is in your vault and ask for saved logins one at a time, and you would not see a prompt.

Another browser extension that you gave access to all sites can read a password after it is filled into a page.

Harmful code inside a website you have a login for can read that login once it is filled.
With filling without a click, that happens as soon as its login page opens, and you have no moment to notice that something is wrong.
Leave it off if you prefer to decide each time.

If both the master password and the recovery key are lost, nobody can open the vault.
