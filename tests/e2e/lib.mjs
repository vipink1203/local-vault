// Runs the real screens and the real core together. Only the Mac itself is pretend. All data is invented.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit } from 'playwright';

export const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '../..'), SHOTS = join(HERE, 'shots');
mkdirSync(SHOTS, { recursive: true });
const LIMIT = 20000;
export const PW = 'cedar lantern orbit plum gravel', ME = 'alex@example.com';
const port = () => new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
export const browser = await webkit.launch();

export async function world(name, { scheme = 'light', setup = true, items = [], motion = 'reduce' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'vault-e2e-')), p = await port(), base = `http://127.0.0.1:${p}`;
  const srv = spawn(join(ROOT, 'target/release/vault-harness'), [p, dir, join(ROOT, 'app/ui')], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, no) => { srv.stdout.once('data', ok); srv.once('exit', c => no(new Error('test server stopped ' + c))); });
  const post = async (path, body) => (await fetch(base + path, { method: 'POST', body: JSON.stringify(body ?? null) })).json();
  const api = async (cmd, a = {}) => { const r = await post('/call', { cmd, ...a }); if (r.err) throw new Error(cmd + ': ' + r.err.message); return r.ok; };
  let key;
  if (setup) { key = await api('setup_begin', { password: PW }); await api('setup_finish', { last: key.at(-1) }); for (const { fav, ...item } of items) { const { id } = await api('save', { item }); if (fav) await api('fav', { id }); } }
  const ctx = await browser.newContext({ viewport: { width: 1160, height: 760 }, deviceScaleFactor: 2, colorScheme: scheme, reducedMotion: motion });
  const page = await ctx.newPage(), w = { name, dir, base, post, api, key, page, fails: [], n: 0 };
  // A limit for something that never comes. GitHub's Macs can take over 5 seconds for one click.
  page.setDefaultTimeout(LIMIT);
  // WebKit reports the test's own polling as an error when a reload interrupts it.
  page.on('pageerror', e => /\/tick due to access control|Load failed$/.test(e.message) || w.fails.push('page error: ' + e.message));
  page.on('console', m => m.type() === 'error' && w.fails.push('console: ' + m.text()));
  page.on('request', r => r.url().startsWith(base) || r.url().startsWith('data:') || w.fails.push('left the machine: ' + r.url()));
  w.ok = (c, what) => { w.n++; if (!c) w.fails.push(what); };
  /** Waits for something that happens a moment after a click or a key. */
  w.soon = async (test, what) => { const end = Date.now() + LIMIT; let c; while (!(c = await test()) && Date.now() < end) await new Promise(r => setTimeout(r, 25)); w.ok(c, what); };
  w.see = async (sel, what = sel) => { w.n++; try { await page.locator(sel).first().waitFor({ state: 'visible' }); } catch { w.fails.push('not shown: ' + what); } };
  w.gone = async (sel, what = sel) => { w.n++; try { await page.locator(sel).first().waitFor({ state: 'hidden' }); } catch { w.fails.push('still shown: ' + what); } };
  w.click = sel => page.locator(sel).first().click();
  w.mac = b => post('/mac', b);
  w.shot = async n => { await page.waitForTimeout(250); await page.screenshot({ path: join(SHOTS, `${n}-${scheme}.png`) }); };
  /** Nothing may be cut off, spill out of the window, or lack a name. */
  w.tidy = async where => {
    const bad = await page.evaluate(() => {
      const out = [], root = document.querySelector('dialog[open]') || document.querySelector('#window');
      for (const e of root.querySelectorAll('button, h1, h2, p, dt, dd, label, .seg, .btn')) {
        const r = e.getBoundingClientRect(), s = getComputedStyle(e); if (!r.width) continue;
        if (r.right > innerWidth + 1 || r.left < -1) out.push('off screen: ' + e.textContent.slice(0, 40));
        if (e.scrollWidth > e.clientWidth + 1 && s.display !== 'inline' && s.textOverflow !== 'ellipsis') out.push('cut off: ' + e.textContent.slice(0, 40));
        if (e.tagName === 'BUTTON' && !(e.textContent.trim() || e.ariaLabel)) out.push('button without a name');
      }
      if (/undefined|NaN|\[object|Invalid Date/.test(root.innerText)) out.push('broken text: ' + root.innerText.match(/.{0,20}(undefined|NaN|\[object|Invalid Date).{0,20}/)[0]);
      return out;
    });
    w.n++; for (const b of bad) w.fails.push(`${where}: ${b}`);
  };
  w.close = async () => { await ctx.close(); srv.kill(); rmSync(dir, { recursive: true, force: true }); };
  await page.goto(base);
  return w;
}
export const L = (name, url, user, pw, folder, x = {}) => ({ type: 'login', name, url, user, pw, folder, ...x });
export const ITEMS = [
  L('Airbnb', 'airbnb.com', ME, 'maple2019', 'Travel'), L('Amazon', 'https://www.amazon.com/ap/signin', ME, 'vT9#kqLw2!mZr8Xe', 'Shopping', { fav: true, totp: 'JBSWY3DPEHPK3PXP' }),
  L('Apple Account', 'account.apple.com', ME, 'cedar-Lantern-41-orbit-plum', 'Personal', { fav: true }), L('City Water & Power', 'mycitywater.example', 'alex.r-4471', 'R3!vuPz8qWn4', 'Home', { notes: 'Account number 4471-002-18.\nBill is due on the 12th.' }),
  { type: 'card', name: 'Debit card', folder: 'Finance', holder: 'Alex Rivera', number: '4000 0012 3456 7899', expiry: '08 / 29', cvv: '318', pin: '4406' },
  L('Delta', 'delta.com', '9041882213', 'Kp7$xNf2@tGy', 'Travel'), L('Dropbox', 'dropbox.com', ME, 'maple2019', 'Work'), L('Figma', 'figma.com', 'alex@studio.example', 'wQ4!hTzn9^RbLc2s', 'Work'),
  L('First National Bank', 'firstnational.example', 'arivera88', 'Zx8&mVq1!pTd6@Kw3', 'Finance', { fav: true }), L('GitHub', 'github.com', 'alex-rivera', 'n4T!cYw7#sKpE9vQ2z', 'Work', { fav: true, totp: 'JBSWY3DPEHPK3PXP' }),
  L('Google', 'accounts.google.com', 'alex.rivera@example.com', 'harbor-Copper-88-violet-stone', 'Personal'), { type: 'note', name: 'Home Wi-Fi', folder: 'Home', notes: 'Network: Fernhill\nPassword: tulip-river-comet-29' },
  L('Hulu', 'hulu.com', ME, 'password1', 'Personal'), L('LinkedIn', 'linkedin.com', ME, 'J6@rWq!z3XnBt8', 'Work'), L('Netflix', 'netflix.com', ME, 'Hd5!uYk2#vNq', 'Personal'), L('PayPal', 'paypal.com', ME, 'Ye3#bQs8!wKf5Tn', 'Finance'),
  L('Spotify', 'spotify.com', 'alexrivera', 'Fv2!mXt9@pLz', 'Personal'), L('Zoom', 'zoom.us', 'alex@studio.example', 'Sg7^dNw1!qHc4', 'Work'),
];
/** Follows the column order LastPass publishes for its CSV export. */
export const CSV = `url,username,password,totp,extra,name,grouping,fav
https://www.adobe.com,alex@studio.example,Gd8!tRw3#kMz,,,Adobe,Work,0
https://www.amazon.com,alex@example.com,vT9#kqLw2!mZr8Xe,,,Amazon,Shopping,1
https://bookshop.example,alex@example.com,Nw5&amp;pXc7!yLq,,,Bookshop,Shopping,0
http://sn,,,,"NoteType:Credit Card
Name on Card:Alex Rivera
Number:4111 1111 1111 1111
Security Code:123
Expiration Date:April,2028",Backup card,Finance,0
https://www.delta.com,9041882213,Tk8!wPz3@vRn6,,,Delta,Travel,0
http://sn,,,,"Combination: 14-32-08",Garage lockbox,Home,0
https://library.example,20048811,,,,Public library,Personal,0
https://www.paypa1.com,alex@example.com,Ye3#bQs8!wKf5Tn,,,PayPal,Finance,0
https://slack.com,alex@studio.example,Rz4^xGp9!bNf2,JBSWY3DPEHPK3PXP,,Slack,Work,0
https://tax.example,arivera88,Wd6!sLq1@yHt8Kc,,,"Tax, <b>filing</b>",Finance,0`;
