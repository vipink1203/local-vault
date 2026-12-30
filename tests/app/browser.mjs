// Drives the extension exactly as unpacked by the app, through the real toolbar popup. Pages are made up here; nothing goes online.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
const ID = 'pmgmegegggfhmbaombmchgpfoaphpjam';
const user = '<input id=u type=email autocomplete=username>', now = '<input id=p type=password autocomplete=current-password>', fresh = '<input id=n type=password autocomplete=new-password><input id=m type=password autocomplete=new-password>';
const COPY = new URL('https://раураl.com/signin').href;
const PAGES = {
  'https://github.com/login': `<form>${user}${now}</form><iframe src="https://ads.example/frame"></iframe>`,
  'https://ads.example/frame': `<form>${user}${now}</form>`,
  'https://github.com/code': '<form><input id=c name=otp autocomplete=one-time-code></form>',
  'https://github.com/password': `<form>${now}${fresh}</form>`,
  'https://new.example/signup': `<form>${user}<input id=n type=password autocomplete=new-password></form>`,
  'https://new.example/login': `<form>${user}${now}</form>`,
  'https://paypa1.com/signin': `<form>${user}${now}</form>`,
  // paypal.com in Cyrillic letters, the way a browser reports it, and a neighbour of a saved address.
  [COPY]: `<form>${user}${now}</form>`,
  'https://other.zendesk.com/login': `<form>${user}${now}</form>`,
  'http://github.com/login': `<form>${user}${now}</form>`,
};
export async function browser(dir, shots, ok, app) {
  const ext = join(dir, 'data/Vault extension');
  // The browser starts with an older copy. The app puts the current one in its place when it starts again, below.
  const man = join(ext, 'manifest.json'), current = JSON.parse(readFileSync(man, 'utf8')); writeFileSync(man, JSON.stringify({ ...current, version_name: 'older' }));
  const c = await chromium.launchPersistentContext(join(dir, 'chromium'), { channel: 'chromium', headless: true, env: { ...process.env, VAULT_DIR: dir }, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--enable-unsafe-extension-debugging'] });
  const wait = ms => new Promise(r => setTimeout(r, ms));
  try {
    await c.route(/^https?:/, r => r.fulfill({ contentType: 'text/html', body: PAGES[r.request().url()] || '' }));
    // Loading an unpacked extension takes Developer mode, so the person has it on. Without it, a reload would turn the extension off.
    const q = await c.newPage(); await q.goto('chrome://extensions'); await q.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })); await q.close();
    const p = await c.newPage(), b = await c.browser().newBrowserCDPSession();
    const targets = async type => (await b.send('Target.getTargets', { filter: [{ type }] })).targetInfos;
    // The popup is not a page Playwright knows, so talk to it through its own session.
    const click = async () => b.send('Extensions.triggerAction', { id: ID, targetId: (await targets('tab')).find(x => x.url === p.url()).targetId });
    const open = async (there) => {
      if (!there) await click();
      let t; for (let i = 0; i < 40 && !(t = (await targets('page')).find(x => x.url.includes(ID))); i++) await wait(50);
      if (!t) throw Error('the popup did not open');
      const { sessionId } = await b.send('Target.attachToTarget', { targetId: t.targetId, flatten: false });
      let n = 0; const asked = new Map();
      const heard = e => { if (e.sessionId !== sessionId) return; const m = JSON.parse(e.message); asked.get(m.id)?.(m.result); };
      b.on('Target.receivedMessageFromTarget', heard);
      const send = (method, params = {}) => new Promise((r, no) => { const id = ++n; asked.set(id, r); setTimeout(() => no(Error(method + ' got no answer')), 5000); b.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).catch(no); });
      const js = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.value;
      const text = async () => { let s = ''; for (let i = 0; i < 60; i++) { s = await js("document.querySelector('#window')?.innerText.replace(/\\n+/g, ' / ')") || ''; if (s && !s.startsWith('Looking in your vault')) break; await wait(50); } return s; };
      return { text, js, press: k => js(`document.querySelector('[data-do=${k}]').click()`), shot: async f => { const [w, h, sw, sh] = await js('[innerWidth, innerHeight, document.documentElement.scrollWidth, document.documentElement.scrollHeight]'); ok(sw <= w && sh <= h, `the popup fits its window: ${f} (${w}x${h}, content ${sw}x${sh})`); const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(shots, `ext-${f}.png`), Buffer.from(s.data, 'base64')); },
        close: async () => { b.off('Target.receivedMessageFromTarget', heard); await b.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {}); await wait(150); } };
    };
    const val = (s, f = p) => f.evaluate(q => q.map(i => document.getElementById(i).value).join('|'), s);
    const filled = async (s, want) => { let v; for (let i = 0; i < 80; i++) { v = await val(s); if (want.test ? want.test(v) : v === want) return true; await wait(50); } return false; };
    const LOGIN = 'alex-rivera|n4T!cYw7#sKpE9vQ2z';
    const gone = async () => { for (let i = 0; i < 40; i++) { if (!(await targets('page')).some(x => x.url.includes(ID))) return true; await wait(50); } return false; };

    await p.goto('https://github.com/login'); await click();
    ok(await filled(['u', 'p'], LOGIN), 'one click on the button fills the login, with nothing else to press'); ok(await gone(), 'and the popup closes by itself');
    ok(await val(['u', 'p'], p.frames()[1]) === '|', 'a frame from another site gets nothing');

    // Something typed by hand is never overwritten without a yes.
    await p.goto('https://github.com/login'); await p.fill('#u', 'someone-else'); let x = await open();
    ok((await x.text()).includes('alex-rivera'), 'popup finds the login for the site: ' + await x.text());
    await x.shot('match'); ok(await val(['u', 'p']) === 'someone-else|', 'and leaves typed text alone');
    await x.press('fill'); ok(await gone(), 'popup closes after filling');
    ok(await filled(['u', 'p'], LOGIN), 'until Fill is pressed');

    await p.goto('https://github.com/code'); await click();
    ok(await filled(['c'], /^\d{6}$/) && await gone(), 'one-time code filled on a page that asks only for it');

    await p.goto('https://github.com/password'); x = await open(); await x.text(); await x.shot('change'); await x.press('change'); await wait(500);
    const [a, n, m] = (await val(['p', 'n', 'm'])).split('|');
    ok(a === 'n4T!cYw7#sKpE9vQ2z' && n.length > 12 && n === m && n !== a, 'change page gets the current password and the new one twice'); await x.close();

    await p.goto('https://paypa1.com/signin'); x = await open(); ok((await x.text()).includes('This is not paypal.com'), 'fake site is named: ' + await x.text()); await x.shot('fake'); await x.close();
    ok(await val(['u', 'p']) === '|', 'fake site gets nothing');
    await p.goto(COPY); x = await open(); ok(COPY.includes('xn--') && (await x.text()).includes('This is not paypal.com'), 'a copy in foreign letters is named: ' + await x.text()); await x.close();
    await p.goto('https://other.zendesk.com/login'); x = await open(); ok((await x.text()).includes('Is this the same site?') && (await x.text()).includes('mycompany.zendesk.com'), 'a neighbouring address is questioned: ' + await x.text()); await x.shot('near');
    await x.js("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))"); await wait(300); ok(await val(['u', 'p']) === '|', 'Enter alone does not fill it');
    await x.press('fill'); await gone(); ok(await val(['u', 'p']) === 'desk-agent|Rk2!vBn8@wQe', 'and it is filled after a yes');
    await p.goto('http://github.com/login'); x = await open(); ok((await x.text()).includes('not encrypted'), 'a page without https gets nothing'); await x.close();

    await p.goto('https://new.example/signup'); await p.fill('#u', 'new@example.com'); x = await open(); ok((await x.text()).includes('No login for new.example'), 'new site: ' + await x.text()); await x.shot('new');
    await x.press('make'); await wait(500); ok((await x.text()).includes('filled and saved'), 'new password made: ' + await x.text()); const made = await val(['n']); ok(made.length > 12, 'and typed into the page'); await x.shot('made'); await x.close();
    await p.goto('https://new.example/signup'); await p.fill('#u', 'new@example.com'); await p.fill('#n', 'typed-by-hand-9!'); x = await open(); await x.text(); await x.press('save'); await wait(500);
    ok((await x.text()).includes('Password updated'), 'typed login updates the saved one: ' + await x.text()); await x.close();

    // A click elsewhere closes the popup. The job has to finish without it.
    await p.goto('https://github.com/login'); await p.fill('#u', 'someone-else'); x = await open(); await x.text(); await x.js("document.querySelector('[data-do=fill]').click(); window.close()"); await gone();
    for (let i = 0; i < 40 && await val(['p']) === ''; i++) await wait(50);
    ok(await val(['u', 'p']) === 'alex-rivera|n4T!cYw7#sKpE9vQ2z', 'a fill finishes after the popup is gone');
    await p.goto('https://new.example/signup'); await p.fill('#u', 'late@example.com'); x = await open(); await x.text(); await x.js("document.querySelector('[data-do=make]').click(); window.close()"); await wait(1500);
    if (!(await targets('page')).some(t => t.url.includes(ID))) x = await open(); else x = await open(true);
    ok((await x.text()).includes('Saved for late@example.com') && (await val(['n'])).length > 12, 'and its result is shown the next time: ' + await x.text()); await x.close();
    await p.goto('https://new.example/login'); x = await open(); ok((await x.text()).includes('Choose a login for new.example') && await val(['u', 'p']) === '|', 'two logins for one site: the person picks'); await x.shot('two'); await x.close();
    // Vault, or macOS starting its helper, may not answer. The popup must say so and offer a way on, never sit there blank.
    app.pause(); await p.goto('https://github.com/login'); x = await open(); await wait(600); let t = await x.js("document.querySelector('#window').innerText");
    ok(/Looking in your vault/.test(t), 'while Vault does not answer, the popup says what it is doing: ' + (t || '(blank)'));
    await x.shot('wait'); for (let i = 0; i < 90 && !/did not answer/.test(t); i++) { await wait(100); t = await x.js("document.querySelector('#window').innerText"); }
    ok(/did not answer/.test(t) && /Try again/.test(t), 'and it gives up in time: ' + (t.replace(/\n+/g, ' / ') || '(blank)')); await x.shot('slow');
    app.resume(); await x.press('again'); ok(await filled(['u', 'p'], LOGIN) && await gone(), 'and Try again fills once Vault is back');

    app.closeWindow(); await p.goto('https://github.com/login'); await click();
    ok(await filled(['u', 'p'], LOGIN) && await gone(), 'filling still works with the window closed');
    await app.restart(); await p.goto('https://github.com/login'); x = await open(); ok((await x.text()).includes('Update available'), 'a new version of Vault brings a new extension: ' + await x.text()); await x.shot('update');
    await x.press('update').catch(() => {}); await wait(1500); await p.goto('https://github.com/login'); x = await open(); const t2 = await x.text();
    ok(!t2.includes('Update available') && await x.js('chrome.runtime.getManifest().version_name') === current.version_name, 'one click loads it: ' + current.version_name);
    ok((await x.text()).includes('Vault is locked'), 'after a restart: ' + await x.text()); await x.shot('locked'); await x.close();

    ok(await p.evaluate(id => typeof chrome === 'undefined' || !chrome.runtime?.sendMessage, ID), 'a web page has no way to talk to the extension');
  } finally { await c.close(); }
}
