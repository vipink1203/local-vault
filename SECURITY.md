# Security policy

Local Vault holds people's passwords, so security reports come before everything else.

## Reporting a problem

Please do not open a public issue.
Use GitHub's private form: [Report a vulnerability](https://github.com/vipink1203/local-vault/security/advisories/new).

Say what an attacker needs, what they get, and how to repeat it.
Use a throwaway vault with invented entries, and never send a real vault file, password or recovery key.

This is a volunteer project, so there is no promised response time and no bounty.
You will be credited in the fix unless you ask not to be.

## What counts

- Reading saved data without the master password, the recovery key or an enrolled fingerprint.
- Getting a login filled or handed over on a site it was not saved for.
- A web page, another extension or another user of the Mac reaching the vault.
- Changing the vault file without the app noticing, beyond the limits already described.

The [known limits](docs/security.md#what-it-cannot-protect-against) are written down.
A new way around them, or a way to close one, is very welcome.

## Supported versions

Only the newest version on the `main` branch gets fixes.
