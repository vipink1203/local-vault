<div align="center">

<img src="docs/images/icon.png" width="112" alt="">

# Local Vault

**A password manager for your Mac that keeps everything on your Mac.**<br>
No account, no server, no sync, no telemetry.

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
> Local Vault is young and has had no independent security audit.
> Read [what it cannot protect against](docs/security.md#what-it-cannot-protect-against) before you trust it with your most important accounts, and keep a backup.

## Features

- **Strong encryption.** Every item is sealed with XChaCha20-Poly1305. The master password goes through Argon2id with 512 MiB of memory.
- **Touch ID**, backed by the Secure Enclave, and a recovery key for the day you forget the master password.
- **Fills in Chrome, Brave and Edge** with one click, and in other Mac apps with a shortcut.
- **Names fake sites.** An address made to look like one you know gets a warning, not a password.
- **Tells you what to fix.** Breached, weak and reused passwords come first, with the steps to change them.
- **One-time codes, cards and secure notes** next to your logins.
- **Help with leaving a site.** Account deletion pages for thousands of sites, or a ready-made request by email.
- **Encrypted backups**, made for you every day.
- **Import from LastPass**, using its CSV export.

The app goes online for one thing only: an optional breach check, which is off until you turn it on.
It sends the first 5 characters of a password's SHA-1 hash, never the password.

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
<td align="center">The right site gets your login</td>
<td align="center">A lookalike gets nothing</td>
</tr>
</table>
</div>

## Install

### Download

Get the disk image from [Releases](https://github.com/vipink1203/local-vault/releases), open it, and drag Vault to Applications.

This is an early preview for Macs with Apple silicon.
It is not signed with an Apple developer certificate, so macOS blocks it the first time.
To allow it, open System Settings, Privacy & Security, and press **Open Anyway**.
If you would rather not skip that check, build it yourself.

### Build it yourself

It takes a few minutes.
You need macOS 13 or newer, [Rust](https://rustup.rs), [Node](https://nodejs.org) 22 or newer, and Apple's command line tools (`xcode-select --install`).

```bash
git clone https://github.com/vipink1203/local-vault.git
cd local-vault
npm ci
npm run app
ditto target/app/release/bundle/macos/Vault.app /Applications/Vault.app
```

The app is called **Vault** on your Mac.

To update, quit Vault first, then replace the app:

```bash
git pull
npm ci
npm run app
rm -rf /Applications/Vault.app
ditto target/app/release/bundle/macos/Vault.app /Applications/Vault.app
```

Your vault is stored apart from the app, so it stays as it is.

## Browser extension

1. In Vault, open Settings, turn on **Browser extension** and press **Show folder**.
2. Open your browser's extensions page and turn on **Developer mode**.
3. Drag the "Vault extension" folder onto that page.

Do not load the `extension/` folder from this repository.
It is only the source, and browsers refuse it.

You do this once.
After you update Vault, the extension's button offers **Update**.

Read more about [filling in browsers and other apps](docs/filling.md).

## Your files

- **Vault:** `~/Library/Application Support/app.localvault.mac/`
- **Backups:** `~/Documents/Vault Backups/`, encrypted, newest 30 kept

If you lose both the master password and the recovery key, nobody can open the vault.

## Contributing

Bug reports, fixes and security reviews are welcome.
Start with [CONTRIBUTING.md](CONTRIBUTING.md).

Found a security problem? Please report it privately, as [SECURITY.md](SECURITY.md) explains.

## Licence

[GPL-3.0](LICENSE).
Bundled data and logos have their own terms, listed in [NOTICE.md](NOTICE.md).

Local Vault is not connected to HashiCorp Vault, LastPass, or any brand shown in the app.
