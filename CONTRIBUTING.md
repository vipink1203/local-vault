# Contributing

Thank you for helping.
For anything larger than a small fix, please open an issue first, so nobody writes code that cannot be merged.

Security problems go through the [private form](SECURITY.md), not an issue.

## Set up

You need macOS 13 or newer, Rust, Node 22 or newer, and Apple's command line tools.

```bash
npm ci
npx playwright install webkit chromium
npm test          # core, session rules, and every screen in WebKit
npm run test:app  # drives the real app in a throwaway folder, and the extension in a throwaway Chromium
npm run app       # builds target/app/release/bundle/macos/Vault.app
npm run dmg       # builds the disk image for a release, in target/dmg
```

`npm run test:app` asks the real breach service about three invented passwords.
It stays in the background and never takes the keyboard.

## Where things are

| Path | What it holds |
| --- | --- |
| `core/` | Encryption, storage, import, password checks and the rules for locking. It knows nothing about screens or macOS. |
| `core/data/` | Word lists, change-password pages, password rules and account deletion pages. |
| `app/src/`, `app/native/` | The Mac app: the window, Touch ID, clipboard, sleep, and filling other apps. |
| `app/src/browser.rs` | The private link between the app and the browser extension. |
| `app/ui/` | The screens. They reach the vault only through `bridge.js`. |
| `extension/` | The source of the browser extension. The app adds the shared files and unpacks the complete copy. |
| `tests/harness/` | Runs the real core behind a pretend Mac, so tests control the clock, fingerprint and file picker. |
| `tests/e2e/` | Drives every screen, in light and dark. |
| `tests/app/` | Drives the real app and the real extension. |

## Rules

- **Never use real data.**
  Every login in tests, screenshots and issues is invented.
  Tests never read another password manager's files and never open your own browser.
- **Start a bug fix with a test that fails.**
- **Keep secrets out of the screens.**
  A screen gets a password only when the person asks to see it.
- **Think twice before adding a dependency.**
  Each one is code that runs next to someone's passwords.
- **Write for people.**
  Labels and errors say what happened and what to do next, in plain words.
- **Say it when protection changes.**
  If a change affects what Vault can or cannot protect against, update [docs/security.md](docs/security.md) in the same pull request.

## Licence

By contributing, you agree that your work is released under the [GPL-3.0](LICENSE).
