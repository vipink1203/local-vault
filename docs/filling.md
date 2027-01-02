# Filling logins

## In the browser

Click the Vault button on a login page.
If one saved login fits the address and the fields are empty, it is filled at once.

You choose when several logins fit, when you already typed something, and when the page asks for a new password.
The same button saves a login you typed, or makes a strong new password and saves it.

### Without a click

Vault can also fill the username and password as soon as a login page opens.
The popup offers this once, and the switch is under Settings in the popup.
Your browser then asks for access to all https sites, because any of them can have a login page.
Turning the switch off gives that access back.

Vault fills by itself only when all of this is true:

- Exactly one login fits, and it was saved for exactly this address.
  A login saved for `b2clogin.com` is not filled by itself on `someone.b2clogin.com`, because a stranger can run that page.
  Click the button there, and it is filled.
- The page is encrypted and is not inside another site's page.
- The fields are empty, you can see them, and you are not typing somewhere else on the page.
- The page does not ask for a new password.

Vault never sends the form, and it leaves one-time codes to you.
If Vault is locked when the page opens, unlock it and go back to the page.

### The popup

- **This site** shows the logins for the page you are on.
- **All items**, **Favorites** and **Recent** show the rest of the vault.
  Recent holds the last 20 logins you used and is empty again after Vault quits.
- Search looks through everything.
  Press a login to open its website.
- The copy button copies the password.
  The menu beside it copies the username or one-time code, or shows the item in Vault.
- **+** adds a login, **Generator** makes passwords, and **Alerts** lists weak, reused and breached ones.

- It works in Chrome, Brave and Edge.
  Safari extensions need Xcode and an Apple developer account.
- Keep Developer mode on in your browser.
  Without it, the browser turns off extensions that were loaded from a folder.
- While filling is on, closing the window keeps Vault running.
  Quit it with Command Q.

### If it does not work

| The popup says | What to do |
| --- | --- |
| Not connected yet | In Vault, open Settings and turn on Browser extension. |
| Vault is not open, or Vault is locked | Press Open Vault, unlock it, then click the button again. |
| Vault did not answer | Look at Vault's own window. It may be waiting for you. |
| The extension is incomplete | The wrong folder was loaded. Use the one behind Show folder in Vault's Settings. |
| Update available | Press Update, then click the button again. |

## In other apps

1. Turn on **Fill passwords in other apps** in Settings, and allow Vault under Privacy & Security, Accessibility.
2. Click a login field and press Control Option V.

You choose the login once for each app, and Vault remembers it.

An app you build yourself is not signed with an Apple developer certificate, so macOS asks for the permission again after each build.

## Which login fits which site

- A login fits the address it was saved for, and addresses above or below it.
  One saved for `google.com` fits `accounts.google.com`.
- On a neighbouring address, such as `other.zendesk.com` for a login saved on `mycompany.zendesk.com`, or another port, Vault warns first and fills only if you say so.
  To use one login across a whole site, save it under the main address.
- Addresses made to look like a known site are named as fakes, including ones written with foreign letters.
- Pages without encryption get nothing.
- If the page's real address cannot be read, nothing is filled in a browser.
- Entries for phone apps (`android://`) are kept but never offered on websites.
