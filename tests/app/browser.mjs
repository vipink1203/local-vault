// Drives the extension exactly as unpacked by the app, through the real toolbar popup. Pages are made up here; nothing goes online.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
const ID = 'pmgmegegggfhmbaombmchgpfoaphpjam';
const user = '<input id=u type=email autocomplete=username>', now = '<input id=p type=password autocomplete=current-password>', fresh = '<input id=n type=password autocomplete=new-password><input id=m type=password autocomplete=new-password>';
const COPY = new URL('https://раураl.com/signin').href;
const PAGES = {
  'https://github.com/login': `<form onsubmit="window.sent = true">${user}${now}</form><iframe src="https://ads.example/frame"></iframe>`,
  'https://ads.example/frame': `<form>${user}${now}</form>`,
  'https://github.com/code': '<form><input id=c name=otp autocomplete=one-time-code></form>',
  'https://github.com/password': `<form>${now}${fresh}</form>`,
  'https://new.example/signup': `<form>${user}<input id=n type=password autocomplete=new-password></form>`,
  'https://new.example/login': `<form>${user}${now}</form>`,
  'https://paypa1.com/signin': `<form>${user}${now}</form>`,
  // paypal.com in Cyrillic letters, the way a browser reports it, and a neighbour of a saved address.
  [COPY]: `<form>${user}${now}</form>`,
  'https://other.zendesk.com/login': `<form>${user}${now}</form>`,
  // For filling without a click: a form that comes late, one in two steps, one nobody can see, one that comes while the
  // person types elsewhere, an address below a saved one, and a login page shown inside another site.
  'https://github.com/late': `<div id=box></div><script>setTimeout(() => { box.innerHTML = '<form>${user}${now}</form>'; }, 900)</script>`,
  'https://github.com/signin': `<form novalidate onsubmit="event.preventDefault(); this.innerHTML = '${now}'">${user}<button id=go>Next</button></form>`,
  'https://github.com/hidden': `<div style="opacity:0"><form>${user}${now}</form></div>`,
  'https://github.com/search': `<input id=s type=search><div id=box></div><script>s.focus(); setTimeout(() => { box.innerHTML = '<form>${user}${now}</form>'; }, 300)</script>`,
  'https://github.com/newsletter': `<form>${'<input id=u type=email name=email>'}</form>`,
  'https://someone.paypal.com/login': `<form>${user}${now}</form>`,
  'https://new.example/framed': '<iframe src="https://github.com/login"></iframe>',
  'http://github.com/login': `<form>${user}${now}</form>`,
};
/** `part` is pages (a click on each kind of page), list (the rest of the popup) or alone (filling with nothing pressed). */
export async function browser(dir, shots, ok, app, part) {
  const ext = join(dir, 'data/Vault extension');
  // The browser starts with an older copy. The app puts the current one in its place when it starts again, below.
  const man = join(ext, 'manifest.json'), current = JSON.parse(readFileSync(man, 'utf8')); writeFileSync(man, JSON.stringify({ ...current, version_name: 'older', host_permissions: current.optional_host_permissions }));
  const c = await chromium.launchPersistentContext(join(dir, 'chromium'), { channel: 'chromium', headless: true, env: { ...process.env, VAULT_DIR: dir }, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--enable-unsafe-extension-debugging'] });
  const wait = ms => new Promise(r => setTimeout(r, ms));
  try {
    await c.route(/^https?:/, r => r.fulfill({ contentType: 'text/html', body: PAGES[r.request().url()] || '' }));
    // Loading an unpacked extension takes Developer mode, so the person has it on. Without it, a reload would turn the extension off.
    const q = await c.newPage(); await q.goto('chrome://extensions'); await q.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
    // No test can answer the browser's own question about access to all sites. Access it had before comes back without one,
    // so the copy above asks for it from the start, and the real manifest takes over here.
    writeFileSync(man, JSON.stringify({ ...current, version_name: 'older' })); await q.evaluate(id => chrome.developerPrivate.reload(id), ID); await wait(800);
    await q.evaluate(id => chrome.developerPrivate.reload(id), ID); await wait(500); await q.close();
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
      // Rows are drawn a moment after they are listed, and until then they have no text.
      const drawn = () => js("[...document.querySelectorAll('#body .one')].slice(0, 3).every(e => e.firstElementChild.checkVisibility({ contentVisibilityAuto: true }))");
      const text = async () => { let s = ''; for (let i = 0; i < 60; i++) { const ready = await drawn(); s = await js("document.querySelector('#body')?.innerText.replace(/\\n+/g, ' / ')") || ''; if (s && !s.startsWith('Looking in your vault') && ready) break; await wait(50); } return s; };
      return { text, drawn, js, press: k => send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(/^[.[]/.test(k) ? k : `[data-do=${k}]`)}).click()`, userGesture: true }), key: (k, at = 'document.activeElement') => js(`${at}.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true, cancelable: true }))`), type: t => js(`(() => { const q = document.querySelector('#q'); q.value = ${JSON.stringify(t)}; q.dispatchEvent(new Event('input', { bubbles: true })); })()`), dark: on => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] }), shot: async f => { await wait(120); const [w, h, sw, sh] = await js(`(() => { const o = [...document.querySelectorAll('#window, #window *')].filter(e => !e.closest('#body') || e.id === 'body').map(e => e.getBoundingClientRect()), b = document.querySelector('#body'); return [innerWidth, innerHeight, Math.max(b.scrollWidth, ...o.map(r => r.right)), Math.max(...o.map(r => r.bottom))]; })()`); ok(sw <= w && sh <= h, `the popup fits its window: ${f} (${w}x${h}, content ${sw}x${sh})`); const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(shots, `ext-${f}.png`), Buffer.from(s.data, 'base64')); },
        close: async () => { b.off('Target.receivedMessageFromTarget', heard); await b.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {}); await wait(150); } };
    };
    const val = (s, f = p) => f.evaluate(q => q.map(i => document.getElementById(i)?.value).join('|'), s);
    const filled = async (s, want) => { let v; for (let i = 0; i < 80; i++) { v = await val(s); if (want.test ? want.test(v) : v === want) return true; await wait(50); } return false; };
    const LOGIN = 'alex-rivera|n4T!cYw7#sKpE9vQ2z';
    /** Everything in the popup beyond the page's own login. */
    const list = async () => {
      await p.goto('https://github.com/login'); await p.fill('#u', 'someone-else'); let x = await open(); await x.text();
      const body = async () => { await wait(120); for (let i = 0; i < 40 && !await x.drawn(); i++) await wait(50); return x.js("document.querySelector('#body').innerText.replace(/\\n+/g, ' / ')"); }, toast = async want => { for (let i = 0; i < 40; i++) { if ((await x.js("document.querySelector('.toast')?.textContent") || '').includes(want)) return true; await wait(50); } return false; };
      ok(await x.js("document.activeElement.id") === 'q', 'the popup opens with the search ready for typing');
      await x.press('[data-tab=all]'); await wait(400); let t = await body(); ok(['GitHub', 'Help desk', 'PayPal', 'Vault'].every(n => t.includes(n)), 'All items lists the vault: ' + t);
      ok(!/n4T!|Rk2!|JBSW/.test(await x.js('document.documentElement.outerHTML')), 'and the popup holds no password'); await x.shot('all'); await x.dark(1); await x.shot('all-dark'); await x.dark(0);
      await x.type('paypal'); ok((await body()).startsWith('PayPal') && !(await body()).includes('Help desk'), 'search narrows the list: ' + await body());
      await x.press('[data-do=menu]'); t = await x.js("document.querySelector('.menu').innerText.replace(/\\n+/g, ' / ')"); ok(/Open the website.*Copy username.*Copy password.*Show in Vault/.test(t) && !t.includes('Fill'), 'the menu offers what fits, and no filling on another site: ' + t); await x.shot('menu');
      await x.key('Escape'); ok(!await x.js("!!document.querySelector('.menu')") && await x.js("document.activeElement.dataset.do") === 'menu', 'Escape closes only the menu');
      await x.press('[data-do=copy]'); ok(await toast('Password copied') && app.clipboard() === 'Ye3#bQs8é!wKf5Tn true', 'copy puts the password on the clipboard, marked as concealed'); await x.shot('copied');
      await x.type('zzz'); ok((await body()).includes('No matches'), 'a search without matches says so'); await x.type('');
      await x.press('[data-tab=fav]'); ok((await body()).includes('No favorites yet'), 'Favorites'); await x.press('[data-tab=recent]'); await wait(100); await x.press('[data-pane=vault]'); await x.press('[data-tab=recent]'); ok((await body()).includes('GitHub'), 'Recent lists what was filled: ' + await body());
      await x.press('[data-pane=alerts]'); await wait(200); t = await body(); ok(/Nothing to fix|Weak|breach/.test(t), 'Alerts: ' + t); await x.shot('alerts');
      await x.press('[data-pane=generator]'); await wait(400); const one = await x.js("document.querySelector('#gen-out').textContent"); await x.press('gen-new'); await wait(300); const two = await x.js("document.querySelector('#gen-out').textContent");
      ok(one.length === 20 && two.length === 20 && one !== two, 'the generator makes a new password each time'); await x.shot('generator'); await x.dark(1); await x.shot('generator-dark'); await x.dark(0); await x.press('gen-copy'); ok(await toast('Password copied') && app.clipboard() === `${two} true`, 'and copies it');
      await x.press('[data-pane=settings]'); await wait(100); await x.shot('settings');
      await x.press('add'); await wait(300); ok(await x.js("document.querySelector('#a-site').value + '|' + document.querySelector('#a-user').value") === 'github.com|someone-else', 'adding starts with this site and the name typed there');
      await x.js("document.querySelector('#a-site').value = 'plus.example'"); await x.press('add-gen'); await wait(300); ok((await x.js("document.querySelector('#a-pw').value")).length === 20, 'and can make the password'); await x.shot('add'); await x.js("document.querySelector('#add').requestSubmit()");
      ok(await toast('Login saved') && (await wait(300), await body()).includes('plus.example'), 'the new login is in the list: ' + await body()); await x.close();
      x = await open(); await x.text(); await x.press('[data-tab=all]'); await wait(300); await x.type('paypal'); await x.press('[data-do=menu]'); await x.press('.menu [data-do=show]'); ok(await gone(), 'Show in Vault closes the popup'); await wait(300);
      // Opening an item's website happens in this browser.
      x = await open(); await x.text(); await x.press('[data-tab=all]'); await wait(300); const pages = c.pages().length; await x.type('plus'); await x.key('Enter', "document.querySelector('#q')"); for (let i = 0; i < 60 && !c.pages().some(g => g.url().includes('plus.example')); i++) await wait(50);
      const opened = c.pages().find(g => g.url().includes('plus.example')) || p; ok(c.pages().length === pages + 1 && opened.url() === 'https://plus.example/', 'Enter on a found login opens its website: ' + opened.url()); if (opened !== p) await opened.close(); await p.bringToFront(); await p.goto('about:blank');
    };
    /** Filling as a page opens, with nothing pressed at all. */
    const alone = async () => {
      let x;
      await p.goto('https://github.com/login'); ok(await filled(['u', 'p'], LOGIN), 'a login page is filled as it opens'); ok(!await p.evaluate(() => window.sent) && await val(['u', 'p'], p.frames()[1]) === '|', 'the form is not sent, and a frame from another site gets nothing');
      // The extension starts again, as it does after Update, while a login page is open.
      await wait(1500); x = await open(); await x.text(); await p.evaluate(() => { document.querySelector('#u').value = document.querySelector('#p').value = ''; });
      await x.js('chrome.runtime.reload()').catch(() => {}); ok(await filled(['u', 'p'], LOGIN), 'a login page that was open before the extension started is filled too');
      await p.goto('https://github.com/late'); ok(await filled(['u', 'p'], LOGIN), 'a form that comes late is filled');
      await p.goto('https://github.com/signin'); ok(await filled(['u'], 'alex-rivera'), 'the username step is filled'); await p.click('#go'); ok(await filled(['p'], 'n4T!cYw7#sKpE9vQ2z'), 'and then the password step');
      for (const [at, why] of [['https://github.com/hidden', 'fields nobody can see'], ['https://github.com/search', 'a form that comes while the person is typing elsewhere'], ['https://github.com/newsletter', 'an email field that is not a login'], ['https://new.example/signup', 'a page that wants a new password'], ['https://new.example/login', 'a site with two logins'], ['https://someone.paypal.com/login', 'an address below the saved one'], ['https://other.zendesk.com/login', 'a neighbouring address'], ['https://paypa1.com/signin', 'a fake site'], [COPY, 'a copy in foreign letters'], ['http://github.com/login', 'a page without https']]) {
        await p.goto(at); await wait(1600); const all = (await p.evaluate(() => [...document.querySelectorAll('input')].map(i => i.value).join(''))); ok(all === '', `nothing goes to ${why}${all && ': ' + all}`);
      }
      await p.goto('https://new.example/framed'); await wait(1500); ok(await val(['u', 'p'], p.frames()[1]) === '|', 'nothing goes to a login page shown inside another site');
      await p.goto('https://someone.paypal.com/login'); await click(); ok(await filled(['u', 'p'], 'alex@example.com|Ye3#bQs8é!wKf5Tn') && await gone(), 'there, one click still fills');
      app.pause(); await p.goto('https://github.com/login'); await wait(5000); ok(await val(['u', 'p']) === '|', 'while Vault does not answer, nothing is filled'); app.resume(); await p.evaluate(() => dispatchEvent(new Event('focus'))); ok(await filled(['u', 'p'], LOGIN), 'and coming back to the page fills it');
      await p.goto('https://github.com/login'); await filled(['u', 'p'], LOGIN); await p.fill('#u', ''); await p.fill('#p', ''); await wait(1800); ok(await val(['u', 'p']) === '|', 'fields emptied by hand stay empty');
      await p.goto('https://new.example/framed'); x = await open(); ok(!(await x.text()).includes('without a click'), 'once it is on, it is not offered again'); await x.press('[data-pane=settings]'); await wait(100); await x.shot('settings-on');
      await x.press('auto-off'); await wait(500); ok(await x.js("document.querySelector('.switch').ariaChecked + (await chrome.permissions.getAll()).origins.length".replace(/^/, '(async () => ') + ')()') === 'false0', 'turning it off in the popup gives the access back'); await x.close();
      await p.goto('https://github.com/login'); await wait(1500); ok(await val(['u', 'p']) === '|', 'and nothing is filled by itself any more');
      // Turning it on again is a question only the person can answer, and until then nothing changes.
      await p.goto('https://new.example/framed'); x = await open(); await x.text(); await x.press('[data-pane=settings]'); await wait(100); await x.press('auto-on'); await wait(500);
      ok(await x.js('chrome.permissions.getAll().then(a => a.origins.length)') === 0, 'turning it on waits for a yes in the browser');
    };
    const gone = async () => { for (let i = 0; i < 40; i++) { if (!(await targets('page')).some(x => x.url.includes(ID))) return true; await wait(50); } return false; };

    if (part === 'alone') return await alone();
    // The first time, the popup stays to offer filling without a click. Here the person says no.
    await p.goto('https://github.com/login'); let x = await open(); await x.js("chrome.permissions.remove({ origins: ['https://*/*'] })"); await x.close();
    await p.goto('https://github.com/login'); x = await open(); ok((await x.text()).includes('Fill logins without a click?') && await filled(['u', 'p'], LOGIN), 'the first fill also offers filling without a click'); await x.shot('offer'); await x.dark(1); await x.shot('offer-dark');
    await x.press('auto-no'); ok(!(await x.text()).includes('without a click'), 'and Not now puts the offer away'); await x.close();

    if (part === 'list') return await list();

    await p.goto('https://github.com/login'); await wait(1200); ok(await val(['u', 'p']) === '|', 'without that access nothing is filled until the button is pressed'); await click();
    ok(await filled(['u', 'p'], LOGIN), 'one click on the button fills the login, with nothing else to press'); ok(await gone(), 'and the popup closes by itself');
    ok(await val(['u', 'p'], p.frames()[1]) === '|', 'a frame from another site gets nothing');

    // Something typed by hand is never overwritten without a yes.
    await p.goto('https://github.com/login'); await p.fill('#u', 'someone-else'); x = await open();
    ok((await x.text()).includes('alex-rivera'), 'popup finds the login for the site: ' + await x.text());
    await x.shot('match'); await x.dark(1); await x.shot('match-dark'); ok(await val(['u', 'p']) === 'someone-else|', 'and leaves typed text alone');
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
    app.pause(); await p.goto('https://github.com/login'); x = await open(); await wait(600); let t = await x.js("document.querySelector('#body').innerText");
    ok(/Looking in your vault/.test(t), 'while Vault does not answer, the popup says what it is doing: ' + (t || '(blank)'));
    await x.shot('wait'); for (let i = 0; i < 90 && !/did not answer/.test(t); i++) { await wait(100); t = await x.js("document.querySelector('#body').innerText"); }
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
