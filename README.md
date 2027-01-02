<div align="center">

<img src="docs/images/icon.png" width="112" alt="">

# Local Vault

**A password manager that stays on your Mac.**<br>
You don't need an account, because there's no server.<br>
The app doesn't sync, and it doesn't collect usage data.

[![CI](https://github.com/vipink1203/local-vault/actions/workflows/ci.yml/badge.svg)](https://github.com/vipink1203/local-vault/actions/workflows/ci.yml)
[![Licence: GPL-3.0](https://img.shields.io/badge/licence-GPL--3.0-2f6f57)](LICENSE)
[![macOS 13 or newer](https://img.shields.io/badge/macOS-13%2B-555)](#install)

[Install](#install) · [Browser extension](#browser-extension) · [How it protects you](docs/security.md) · [Contributing](CONTRIBUTING.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/vault-dark.png">
  <img src="docs/images/vault-light.png" width="900" alt="The main window. A breached Hulu password is listed first, with a red alert and a Change password button.">
</picture>

</div>

> [!IMPORTANT]
> Local Vault is new, and it has not had an independent security audit.
> Read [what it can't protect against](docs/security.md#what-it-cannot-protect-against) before you rely on it for your most important accounts, and keep a backup.

## Features

- Vault encrypts every item with XChaCha20-Poly1305.
  It runs your master password through Argon2id with 512 MiB of memory, so guessing it is slow and expensive.
- You can unlock it with Touch ID, which uses a key inside the Secure Enclave.
  If you forget your master password, a recovery key gets you back in.
- In Chrome, Brave and Edge, you click the Vault button to fill a login.
  In other Mac apps, you use a keyboard shortcut.
- If a site's address is made to look like one you know, Vault warns you and fills nothing.
- Breached, weak and reused passwords are at the top of the list, with the steps to change them.
- You can keep one-time codes, payment cards and private notes with your logins.
- Vault knows the account deletion page for thousands of sites.
  For the rest, it writes a deletion request you can email.
- It saves an encrypted backup every day.
- You can move from LastPass by importing its CSV export.

The app only goes online to check your passwords against known data breaches.
This is off until you turn it on.
When you press Check, Vault sends the first 5 characters of each password's SHA-1 hash.
It never sends the password.

<div align="center">
<table>
<tr>
<td align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/panel-dark.png">
  <img src="docs/images/panel-light.png" width="380" alt="A small panel offering the saved GitHub login for github.com.">
</picture>
</td>
<td align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/fake-dark.png">
  <img src="docs/images/fake-light.png" width="380" alt="A warning that the page only looks like PayPal, and that nothing was filled.">
</picture>
</td>
</tr>
<tr>
<td align="center">This matches the saved address, so Vault offers the login</td>
<td align="center">The last letter is really a number, so Vault fills nothing</td>
</tr>
</table>
</div>

## Install

There's no ready-made app to download.
You build it from the source code, which takes a few minutes.

You'll need macOS 13 or newer, [Rust](https://rustup.rs), [Node](https://nodejs.org) 22 or newer, and Apple's command line tools (`xcode-select --install`).

```bash
git clone https://github.com/vipink1203/local-vault.git
cd local-vault
npm ci
npm run app
ditto target/app/release/bundle/macos/Vault.app /Applications/Vault.app
```

On your Mac, the app is just called **Vault**.

To update, quit Vault first, then replace the app:

```bash
git pull
npm ci
npm run app
rm -rf /Applications/Vault.app
ditto target/app/release/bundle/macos/Vault.app /Applications/Vault.app
```

This only replaces the app.
Your vault is stored in a different folder.

## Browser extension

1. In Vault, open Settings, turn on **Browser extension** and press **Show folder**.
2. Open your browser's extensions page and turn on **Developer mode**.
3. Drag the "Vault extension" folder onto that page.

Don't load the `extension/` folder from this repository.
It only holds the source, and browsers refuse it.

You only need to follow these steps once.
After you update Vault, click the extension's button and press **Update**.

Click the button on a login page and it is filled.
To have pages filled as they open, turn on **Fill without a click** in the popup's Settings.

Read more about [filling in browsers and other apps](docs/filling.md).

## Your files

Your vault is in `~/Library/Application Support/app.localvault.mac/`.
Backups are in `~/Documents/Vault Backups/`.
They are encrypted, and Vault keeps the newest 30.

If you lose both your master password and your recovery key, nobody can open the vault for you.

## Contributing

You can help by reporting bugs, sending fixes or reviewing the security.
[CONTRIBUTING.md](CONTRIBUTING.md) explains how to start.

If you find a security problem, please report it privately.
[SECURITY.md](SECURITY.md) explains how.

## Licence

Local Vault is free under the [GPL-3.0 licence](LICENSE).
The data and logos that come with it have their own terms, listed in [NOTICE.md](NOTICE.md).

Local Vault isn't connected to HashiCorp Vault, LastPass or any brand shown in the app.
