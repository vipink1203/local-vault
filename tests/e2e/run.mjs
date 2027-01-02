import { copyFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { CSV, ITEMS, L, PW, browser, world } from './lib.mjs';

const NEWPW = 'velvet anchor puzzle ribbon stadium';
const flows = {
  async 'first run'(w) {
    const { page: p, see, ok, click } = w;
    await see('text=Step 1 of 3'); await w.tidy('step 1'); await w.shot('setup1');
    await p.fill('#s1', 'password123'); await see('#s1bar >> text=Too weak'); await p.fill('#s2', 'password123'); await p.keyboard.press('Enter');
    await see('text=/guess|random words/ >> visible=true'); ok(await p.locator('text=Step 1 of 3').isVisible(), 'a weak master password was accepted');
    await p.fill('#s1', PW); await p.fill('#s2', PW + 'x'); await p.keyboard.press('Enter'); await see('text=do not match');
    await p.fill('#s1', PW); await p.fill('#s2', PW); await p.keyboard.press('Enter');
    await see('text=Step 2 of 3'); await w.tidy('step 2'); await w.shot('setup2');
    const key = (await p.locator('.keybox span').allTextContents()); ok(key.length === 8 && key.join('').length === 32, 'recovery key is not 32 characters');
    await click('[data-act=print]'); ok((await w.mac({})).printed === 1, 'print was not asked for'); ok((await p.locator('#print').innerHTML()).includes(key[0]), 'print sheet lacks the key');
    await p.fill('#rk', 'zzzz'); await p.keyboard.press('Enter'); await see('.err:not(:empty)');
    await p.fill('#rk', key[7].toLowerCase()); await p.keyboard.press('Enter'); await see('text=Step 3 of 3'); await w.tidy('step 3'); await w.shot('setup3');
    ok(await p.locator('#print').innerHTML() === '', 'the recovery key stays in the page after setup');
    await click('[data-act=start-empty]'); await see('text=Nothing here yet'); await w.tidy('empty vault'); await w.shot('empty');
  },
  async 'vault'(w) {
    const { page: p, see, gone, ok, click } = w;
    await see('.item'); await see('.list-head.hot >> text=Fix these first'); await see('.alert.red'); await w.tidy('vault'); await w.shot('vault');
    ok(!/maple2019|password1/.test(await p.content()), 'a hidden password is in the page');
    await click('[data-act=reveal][data-key=pw]'); await see('dd.secret >> text=password'); ok((await p.locator('dd.secret').first().innerText()) === 'password1', 'wrong password shown');
    await click('[data-act=copy][data-key=pw]'); await see('.toast >> text=Clears in'); let m = await w.mac({}); ok(m.clip === 'password1' && m.clear_after === 30, 'copy went wrong ' + JSON.stringify(m));
    await click('.item:has-text("Amazon")'); await see('#code'); await p.waitForFunction(() => /^\d{3} \d{3}$/.test(document.querySelector('#code').textContent)); await w.tidy('login'); await w.shot('login');
    ok(!(await p.content()).includes('password1'), 'a shown password stays after moving on');
    await click('[data-act=copy][data-key=code]'); m = await w.mac({}); ok(/^\d{6}$/.test(m.clip), 'code copied as ' + m.clip);
    await click('[data-act=open]'); m = await w.mac({}); ok(m.opened.at(-1) === 'https://www.amazon.com/ap/signin', 'opened ' + m.opened.at(-1));
    await p.locator('.items').focus(); await p.keyboard.press('ArrowDown'); await see('h1 >> text=Apple Account');
    // The browser asked for one item. It is shown whatever was on screen, but an edit under way is left alone.
    const figma = await p.locator('.item:has-text("Figma")').getAttribute('data-item'), ask = () => p.evaluate(id => dispatchEvent(new CustomEvent('test-show', { detail: id })), figma);
    await click('[data-view=settings]'); await see('.page-top >> text=Settings'); await ask(); await see('.detail h1 >> text=Figma'); await see('.item[aria-selected=true] >> text=Figma');
    await click('.item:has-text("Amazon")'); await see('.detail h1 >> text=Amazon'); await click('[data-act=edit]'); await p.fill('#e-user', 'half typed'); await ask(); await p.waitForTimeout(300); ok(await p.inputValue('#e-user') === 'half typed', 'an edit was thrown away by the browser'); await click('[data-act=cancel]');
    await p.keyboard.press('Meta+f'); await p.keyboard.type('fig'); await p.waitForFunction(() => document.querySelectorAll('.item').length === 1); await see('.detail h1 >> text=Figma'); ok(await p.evaluate(() => document.activeElement.id === 'q'), 'search lost focus while typing');
    await p.fill('#q', 'zzz'); await see('text=No matches for'); await w.tidy('no matches'); await p.fill('#q', '');
    await click('[data-filter=breached]'); await see('.alert.red'); await click('[data-act=edit]'); await click('[data-act=gen]'); await see('.gen'); await w.tidy('generator'); await w.shot('gen');
    const before = await p.locator('#gen-out').innerText(); await p.locator('[data-gen=len]').fill('32'); await p.waitForFunction(b => { const t = document.querySelector('#gen-out').textContent; return t !== b && t.length === 32; }, before); ok(true);
    await click('[data-gen=mode][data-v=words]'); await see('[data-gen=mode][data-v=words][aria-pressed=true]');
    const fresh = await p.locator('#gen-out').innerText(); await click('[data-act=gen-use]'); ok(await p.inputValue('#e-pw') === fresh, 'the suggestion was not used'); await click('#edit .btn.primary:has-text("Save")');
    await see('.toast >> text=left'); await w.shot('fixed'); await click('.toast button'); await see('.alert'); await gone('.toast');
    // edit: folder, look-alike address, one-time code key
    await click('.item:has-text("GitHub")'); await see('.detail h1 >> text=GitHub'); await click('[data-act=edit]'); await p.fill('#e-url', 'https://paypa1.com'); await see('#site-warn >> text=paypal.com'); await w.tidy('edit'); await w.shot('edit'); await p.fill('#e-url', 'github.com'); await p.waitForFunction(() => !document.querySelector('#site-warn').textContent);
    await p.fill('#e-totp', 'not a key!'); await click('#edit .btn.primary'); await see('#e-err:not(:empty)'); await p.fill('#e-totp', ''); await p.selectOption('#e-folder', '+'); await p.fill('#e-folder', 'Code'); await click('#edit .btn.primary'); await see('.side-row:has-text("Code")'); await gone('#code');
    await click('[data-act=edit]'); await p.fill('#e-name', 'Changed'); await p.keyboard.press('Escape'); await see('.detail h1 >> text=GitHub');
    // new item with awkward text
    await p.keyboard.press('Meta+n'); await p.fill('#e-name', ''); await click('#edit .btn.primary'); await see('#e-err:not(:empty)');
    const odd = '<img src=x onerror=alert(1)> & "Friends" ' + 'long'.repeat(20); await p.fill('#e-name', odd); await p.fill('#e-user', 'someone.with.a.very.long.address.' + 'x'.repeat(60) + '@example.com'); await p.fill('#e-pw', 'é€漢<b>' + 'W'.repeat(80)); await click('#edit .btn.primary');
    await see('.detail h1 >> text=onerror'); await click('[data-act=reveal][data-key=pw]'); await w.tidy('awkward text'); await w.shot('awkward'); ok(await p.locator('.window img').count() === 0, 'a name was run as HTML');
    await click('[data-act=delete]'); await see('.toast >> text=deleted'); await click('[data-act=undo]'); await see('.detail h1 >> text=onerror'); await click('[data-act=delete]');
    await click('[data-view=deleted]'); await see('.item:has-text("onerror")'); await w.tidy('deleted'); await click('[data-act=purge]'); await see('dialog[open]'); await w.tidy('dialog'); await w.shot('ask'); await click('dialog [data-ok]'); await see('text=Nothing deleted');
    await click('[data-view=card]'); await see('.item:has-text("Debit card")'); await see('text=Ends in 7899'); await w.shot('card'); await click('[data-act=reveal][data-key=number]'); await see('text=4000 0012 3456 7899');
    await click('[data-view=note]'); await see('text=tulip-river'); await click('[data-view="f:Work"]'); await see('.item:has-text("Zoom")'); await p.setViewportSize({ width: 940, height: 600 }); await w.tidy('smallest window'); await w.shot('small');
  },
  async 'locking'(w) {
    const { page: p, see, gone, ok, click } = w;
    await see('.item'); await p.keyboard.press('Meta+l'); await see('text=You locked it just now'); await see('[data-act=touch]'); ok(await p.evaluate(async () => { const i = new Image(); i.src = 'logo.jpg'; await i.decode(); return i.naturalWidth === 640; }).catch(() => false), 'the logo picture is missing'); await w.tidy('lock'); await w.shot('lock');
    // Waits for the movement itself to end, because a slow Mac needs longer than the animation says.
    const rest = () => p.evaluate(async () => { for (let calm = 0; calm < 3;) { await new Promise(requestAnimationFrame); calm = document.getAnimations().some(a => a.playState === 'running' && a.effect.getComputedTiming().endTime < 1e4) ? 0 : calm + 1; } });
    const turned = async on => { await p.evaluate(on => { document.querySelector('.gate').classList.toggle('opening', on); }, on); await rest(); return p.evaluate(() => getComputedStyle(document.querySelector('.dial-knob')).transform); };
    ok(/^matrix\((0|6[^,]*e-17), 1/.test(await turned(true)), 'the keyhole does not turn'); await w.shot('opening'); ok(await turned(false) === 'none', 'the keyhole does not turn back');
    ok(!/maple2019|Airbnb/.test(await p.content()), 'names stay in the page after locking');
    // The ring turns with typing, and an unlock carries on from that angle without a jump.
    const angle = () => p.evaluate(() => { const c = getComputedStyle(document.querySelector('.dial-ring')), m = new DOMMatrix(c.transform); return ((Math.atan2(m.b, m.a) * 180 / Math.PI + (parseFloat(c.rotate) || 0)) % 360 + 360) % 360; });
    await p.emulateMedia({ reducedMotion: 'no-preference' }); await rest();
    await p.locator('#mp').pressSequentially(PW.slice(0, 5)); await rest(); ok(Math.abs(await angle() - 90) < 1, 'the ring does not follow typing: ' + await angle()); await w.shot('typing');
    await p.fill('#mp', PW); await rest();
    // Compares the angle last drawn with the angle the final turn starts from, less what the ring turns in between. Two drawn frames would not do: on a slow Mac they lie far apart.
    // The ring's own clock counts, because a busy Mac starts the turning a moment late.
    const steps = await p.evaluate(async () => {
      const turn = d => ((d % 360) + 540) % 360 - 180, ring = document.querySelector('.dial-ring'), calls = [], animate = ring.animate; let last, spun = 0;
      const read = () => { const c = getComputedStyle(ring), m = new DOMMatrix(c.transform); last = { angle: Math.atan2(m.b, m.a) * 180 / Math.PI + (parseFloat(c.rotate) || 0), at: calls[0]?.it.currentTime ?? 0 }; };
      ring.animate = function (frames, how) { const it = animate.call(this, frames, how), cancel = it.cancel; it.cancel = () => { spun = it.currentTime; cancel.call(it); }; calls.push({ it, from: parseFloat(frames[0].rotate), to: parseFloat(frames.at(-1).rotate), before: last, ms: how.duration }); return it; };
      read(); document.querySelector('#unlock').requestSubmit();
      while (ring.isConnected) { await new Promise(requestAnimationFrame); if (calls.length < 2) read(); }
      const [spin, end] = calls;
      return end && { jump: turn(end.from - end.before.angle - (spun - end.before.at) * 360 / spin.ms), turned: end.to - end.from, end: turn(end.to) };
    });
    ok(steps && Math.abs(steps.jump) < 12, 'the ring jumps when the vault opens: ' + steps?.jump); ok(steps?.turned >= 40 && Math.abs(steps.end) < 1, 'the green mark does not end at the top: ' + steps?.end);
    await see('.item'); await p.emulateMedia({ reducedMotion: 'reduce' }); await p.keyboard.press('Meta+l'); await see('#mp');
    await w.mac({ finger: 'cancel' }); await click('[data-act=touch]'); await p.waitForTimeout(150); await see('#mp'); ok(await p.locator('#mp-err').innerText() === '', 'cancel shows an error');
    await w.mac({ finger: 'ok' }); await click('[data-act=touch]'); await see('.item');
    await w.mac({ forward: 86400 }); await p.waitForTimeout(1500); ok(await p.locator('.item').count() > 0, 'it locked by itself without being asked to');
    await w.api('set_prefs', { prefs: { ...(await w.api('status')).prefs, lock_after: 5 } });
    await w.mac({ forward: 301 }); await see('text=Locked after 5 minutes idle');
    for (const say of ['not your master', 'Wrong again']) { await p.fill('#mp', 'nope'); await p.keyboard.press('Enter'); await see('#mp-err >> text=' + say); }
    await w.shot('wrong'); await p.fill('#mp', 'nope'); await p.keyboard.press('Enter'); await see('h1 >> text=Use your fingerprint'); await gone('#mp'); await w.tidy('fingerprint only'); await w.shot('off');
    await w.post('/quit'); await p.reload(); await see('h1 >> text=Use your fingerprint'); await click('.touch-only'); await see('.notice >> text=3 wrong passwords'); await w.tidy('notice'); await w.shot('notice'); await click('[data-act=notice-ok]'); await gone('.notice');
    await w.post('/asleep'); await w.post('/quit'); await w.mac({ boot: 'boot-2' }); await p.reload(); await see('#mp'); ok(await p.locator('[data-act=touch]').count() === 0, 'Touch ID offered after a restart');
    for (const says of ['That is not your master password', 'Wrong again', 'Too many wrong tries']) { await p.fill('#mp', 'nope'); await p.keyboard.press('Enter'); await see('text=' + says); } await see('#wait >> text=/0:[123]\\d/'); await w.tidy('waiting'); await w.shot('wait');
    await click('[data-act=use-key]'); await see('#rkey'); await w.shot('key'); await p.fill('#rkey', 'WRONG'); await p.keyboard.press('Enter'); await see('#mp-err:not(:empty)');
    await p.fill('#rkey', w.key.join('-').toLowerCase()); await p.keyboard.press('Enter'); await see('text=Choose a new master password'); await w.tidy('new master'); await w.shot('newmaster');
    // Setting a new master re-keys the vault, so it issues a fresh recovery key to save and confirm.
    await p.fill('#s1', NEWPW); await p.fill('#s2', NEWPW); await p.keyboard.press('Enter'); await see('dialog .keybox');
    await p.fill('#d-last', await p.locator('dialog .keybox span').last().innerText()); await p.keyboard.press('Enter'); await see('.item');
    await p.keyboard.press('Meta+l'); await see('#mp'); await p.fill('#mp', NEWPW); await p.keyboard.press('Enter'); await see('.item');
  },
  async 'import'(w) {
    const { page: p, see, gone, ok, click } = w, file = join(w.dir, 'export.csv');
    writeFileSync(file, 'name,colour\na,b'); await w.mac({ pick: file });
    await click('[data-view=import]'); await see('text=Bring your passwords over'); await w.tidy('import 1'); await w.shot('imp1'); await click('[data-act=imp-file]'); await see('.err:not(:empty)');
    writeFileSync(file, CSV); await click('[data-act=imp-file]'); await see('text=Check what will be imported'); await see('text=10 items found'); await w.tidy('import 2'); await w.shot('imp2');
    await see('text=1 password had web codes'); await see('tr:has-text("Amazon") >> text=Already in your vault'); await see('text=Not paypal.com: paypa1.com'); ok(!(await p.content()).includes('Gd8!tRw3'), 'import table holds passwords'); ok(await p.locator('td b').count() === 0, 'a name was run as HTML');
    await click('[data-impfilter=look]'); ok(await p.locator('tbody tr').count() === 2, 'needs a look should list 2'); await click('[data-impfilter=all]');
    await p.selectOption('tr:has-text("Delta") select', 'both'); await click('[data-act=imp-run]'); await see('text=8 items imported'); await w.tidy('import 3'); await w.shot('imp3');
    ok(existsSync(file), 'file deleted too early'); await click('[data-act=imp-del]'); await see('text=Export file deleted'); ok(!existsSync(file), 'the export file is still there');
    await click('[data-act=imp-finish]'); await see('.item:has-text("Slack")'); ok(await p.locator('.item:has-text("Delta")').count() === 2, 'keep both did not keep both'); await gone('.item:has-text("paypa1")');
    await click('.item:has-text("Bookshop")'); await click('[data-act=reveal][data-key=pw]'); await see('dd.secret >> text=Nw5&pXc7!yLq'); await click('summary'); await see('details[open]');
  },
  async 'settings'(w) {
    const { page: p, see, gone, ok, click } = w;
    await click('[data-view=settings]'); await see('h1 >> text=Settings'); await w.tidy('settings'); await w.shot('settings');
    await p.selectOption('[data-pref=clip]', '15'); await click('[data-switch=sleep]'); await see('[data-switch=sleep][aria-checked=false]'); let pr = (await w.api('status')).prefs; ok(pr.clip === 15 && pr.sleep === false, 'settings not kept ' + JSON.stringify(pr));
    await click('[data-act=backup]'); await see('.toast >> text=Backup saved'); await see('text=/Today at/'); const dir = join(w.dir, 'Vault Backups'), b = readdirSync(dir).filter(f => f.endsWith('.vault')).sort(); ok(b.length >= 1, 'no backup file');
    await click('[data-act=change-master]'); await see('dialog[open] h2'); await w.tidy('change master'); await w.shot('change'); await p.fill('#d-current', 'wrong one'); await p.fill('#d-fresh', NEWPW); await p.fill('#d-again', NEWPW); await p.keyboard.press('Enter'); await see('dialog .err:not(:empty)');
    await p.fill('#d-current', PW); await p.keyboard.press('Enter'); await see('dialog .keybox'); await w.tidy('change key'); await w.shot('change-key');
    await p.fill('#d-last', await p.locator('dialog .keybox span').last().innerText()); await p.keyboard.press('Enter'); await gone('dialog[open]'); await see('.toast >> text=Master password changed');
    await click('[data-act=new-recovery]'); await p.fill('#d-pw', NEWPW); await p.keyboard.press('Enter'); await see('dialog .keybox'); await w.tidy('new recovery'); await w.shot('recovery'); const last = await p.locator('dialog .keybox span').last().innerText(); await p.fill('#d-last', last); await p.keyboard.press('Enter'); await see('.toast >> text=New recovery key'); ok(!(await p.content()).includes(last), 'the new key stays in the page');
    // lose an item, then bring it back from the backup, which still has the old password
    const id = (await w.api('list')).find(i => i.name === 'Zoom').id; await w.api('delete', { id }); await w.api('purge', { id });
    await w.mac({ pick: join(dir, b.at(-1)) }); await click('[data-act=restore-backup]'); await see('dialog >> text=Restore this backup?'); await w.shot('restore'); await p.fill('#d-pw', NEWPW); await p.keyboard.press('Enter'); await see('dialog .err:not(:empty)'); await p.fill('#d-pw', PW); await p.keyboard.press('Enter'); await gone('dialog[open]'); await see('.item:has-text("Zoom")');
    ok(readdirSync(join(w.dir, 'data')).some(f => f.startsWith('before restore')), 'the replaced vault was not kept');
    // a damaged vault says so and offers a backup
    await w.api('lock'); await w.post('/quit'); const db = join(w.dir, 'data', 'vault.db');
    await w.damage(db); await p.reload(); await see('text=This vault cannot be opened'); await w.tidy('damaged'); await w.shot('damaged'); await click('[data-act=restore-backup]'); await p.fill('#d-pw', PW); await p.keyboard.press('Enter'); await see('.item:has-text("Zoom")');
  },
};
Object.assign(flows, {
  async 'breach check'(w) {
    const { page: p, see, gone, ok, click } = w;
    await click('.item:has-text("Netflix")'); await click('[data-filter=breached]'); await see('.check >> text=Built-in list only'); await w.tidy('strip');
    await click('[data-act=breach]'); await see('dialog >> text=only the first 5 characters'); await w.tidy('ask online'); await w.shot('breach-ask'); await click('dialog [data-x]'); ok((await w.mac({})).asked.length === 0, 'asked online without a yes');
    await w.mac({ offline: true }); await click('[data-act=breach]'); await click('dialog [data-ok]'); await see('.toast >> text=could not be reached'); await see('[data-act=breach]:not([disabled])');
    await w.mac({ offline: false, leaked: ['Hd5!uYk2#vNq'] }); const n = (await w.mac({})).asked.length; await click('[data-act=breach]'); await see('.toast >> text=1 login with a breached'); await see('.check >> text=/Checked today at/'); await w.shot('breach-done');
    const m = await w.mac({}); ok(m.asked.length > n && m.asked.every(a => /^[0-9A-F]{5}$/.test(a)), 'sent more than 5 characters: ' + m.asked);
    await click('.item:has-text("Netflix")'); await see('.alert.red >> text=1,204 times'); await w.tidy('breached login'); await w.shot('breach-login');
    await click('[data-view=settings]'); await see('[data-switch=online][aria-checked=true]'); await see('text=The breach check is the only time'); await click('[data-switch=online]'); await see('text=This app does not connect');
  },
  async 'change password'(w) {
    const { page: p, see, gone, ok, click } = w;
    await click('.item:has-text("Hulu")'); await see('.alert.red'); await click('[data-act=fix]'); await see('.change'); await gone('.alert'); await see('.item:has-text("Hulu") >> text=Changing'); await w.tidy('change'); await w.shot('change-steps');
    ok(!(await p.content()).includes('password1'), 'the old password is in the page');
    await click('.change [data-act=reveal]'); const one = await p.locator('.change output').innerText(); ok(one.length >= 12, 'short suggestion ' + one); await w.shot('change-shown');
    await click('[data-act=change-new]'); await p.waitForFunction(x => { const t = document.querySelector('.change output')?.textContent; return t && t !== x && !t.includes('•'); }, one);
    await p.uncheck('#plain'); await p.waitForFunction(() => /^[A-Za-z0-9]{20}$/.test(document.querySelector('.change output')?.textContent)); await see('#plain:not(:checked)');
    const next = await p.locator('.change output').innerText();
    await click('[data-act=change-open]'); let m = await w.mac({}); ok(m.opened.at(-1).startsWith('https://my.disney.com'), 'opened ' + m.opened.at(-1));
    await click('.change [data-act=copy][data-key=pw]'); ok((await w.mac({})).clip === 'password1', 'current was not copied'); await click('.change [data-act=copy][data-key=next]'); ok((await w.mac({})).clip === next, 'new was not copied');
    await click('.item:has-text("GitHub")'); await gone('.change'); await click('.item:has-text("Hulu")'); await see('.change');
    await click('[data-act=change-cancel]'); await see('.toast >> text=old password was kept'); await see('.alert.red'); await click('[data-act=fix]'); await see('.change'); await click('[data-act=change-done]'); await see('.toast >> text=Fixed'); await gone('.alert'); await gone('.change'); await see('summary >> text=1 earlier password');
    await click('.item:has-text("City Water")'); await click('.more [data-act=fix]'); await see('.change >> text=Security in your account'); await p.setViewportSize({ width: 940, height: 600 }); await w.tidy('change, small'); await w.shot('change-small');
  },
  async 'delete account'(w) {
    const { page: p, see, gone, ok, click } = w;
    await click('.item:has-text("Airbnb")'); await click('[data-act=leave]'); await see('dialog h2 >> text=Delete your Airbnb account'); await w.tidy('leave'); await w.shot('leave');
    await click('dialog [data-open]'); await w.soon(async () => (await w.mac({})).opened.at(-1)?.startsWith('https://'), 'no page opened');
    if (!await p.locator('#l-to').isVisible()) await click('dialog summary');
    await p.fill('#l-to', 'nonsense'); await click('dialog [data-ok]'); await see('dialog .err:not(:empty)'); await p.fill('#l-to', 'privacy@example.com'); await w.tidy('leave mail'); await w.shot('leave-mail'); await click('dialog [data-ok]');
    let u; await w.soon(async () => (u = (await w.mac({})).opened.at(-1)).startsWith('mailto:'), 'no mail draft'); ok(u.startsWith('mailto:privacy@example.com?') && u.includes('alex%40example.com') && !u.includes('maple2019'), 'mail draft ' + u.slice(0, 200));
    await click('dialog [data-asked]'); await see('.asked >> text=Deletion asked for'); await gone('[data-act=leave]'); await w.tidy('asked'); await w.shot('asked');
    await click('[data-act=leave-stop]'); await gone('.asked'); await click('[data-act=leave]'); await click('dialog [data-asked]'); await click('.asked [data-act=delete]'); await see('.toast >> text=deleted');
    await click('.item:has-text("City Water")'); await click('[data-act=leave]'); await see('dialog >> text=no page on file'); await see('#l-to'); await w.tidy('leave unknown'); await w.shot('leave-unknown'); await p.keyboard.press('Escape'); await gone('dialog[open]');
    await p.setViewportSize({ width: 940, height: 600 }); await click('[data-act=leave]'); await see('dialog [data-asked]'); ok(await p.evaluate(() => { const r = document.querySelector('dialog').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'the dialog does not fit the smallest window');
  },
  async 'filling settings'(w) {
    const { page: p, see, gone, ok, click } = w;
    await click('[data-view=settings]'); await see('[data-switch=fill][aria-checked=false]'); await gone('kbd'); await click('[data-switch=fill]'); await see('text=macOS has not allowed this yet'); let m = await w.mac({}); ok(m.helpers[0] && m.asked_fill === 1, 'macOS was not asked');
    await click('[data-act=ask-fill]'); await w.soon(async () => (await w.mac({})).asked_fill === 2, 'Allow did nothing'); await w.mac({ may_fill: true }); await p.evaluate(() => dispatchEvent(new Event('focus'))); await gone('text=macOS has not allowed this yet'); await see('kbd');
    await click('[data-switch=browser]'); await see('text=Developer mode'); await click('[data-act=show-extension]'); m = await w.mac({}); ok(m.helpers[1] && m.shown === 1, 'browser not turned on'); await p.locator('h2:has-text("Autofill")').scrollIntoViewIfNeeded(); await w.tidy('filling'); await w.shot('filling');
    await click('[data-switch=browser]'); await click('[data-switch=fill]'); await gone('kbd'); m = await w.mac({}); ok(!m.helpers[0] && !m.helpers[1], 'still on');
  },
  async 'older copy'(w) {
    const { page: p, see, gone, ok, click } = w, db = join(w.dir, 'data', 'vault.db'), copy = join(w.dir, 'copy.vault');
    // The page asks for the time every second, so it waits elsewhere while the vault is closed.
    await p.goto('about:blank'); await w.post('/quit-only'); copyFileSync(db, copy); await w.post('/start'); await w.api('unlock', { password: PW }); await w.api('save', { item: { type: 'login', name: 'Added later', url: 'later.example', user: 'sam', pw: 'x' } });
    await w.post('/quit-only'); copyFileSync(copy, db); await w.post('/start'); await w.api('unlock', { password: PW }); await p.goto(w.base);
    await see('.notice >> text=This may be an older copy'); await gone('text=changed outside the app'); await w.tidy('older copy'); await w.shot('older-copy');
    await click('[data-act=notice-ok]'); await gone('.notice'); ok(!(await w.api('status')).older, 'the notice came back');
  },
  async 'panel'(w) {
    const { page: p, see, gone, ok, click } = w, id = n => w.list.find(i => i.name === n).id; w.list = await w.api('list');
    const said = () => p.evaluate(() => window.asked), show = async (name, target, mac = {}) => { await w.mac({ may_fill: true, target, ...mac }); await p.setViewportSize({ width: 350, height: 400 }); await p.goto(w.base + '/fill.html?now'); await see('.qf footer', name); const h = (await said()).findLast(a => a.cmd === 'size').height; await p.setViewportSize({ width: 350, height: h }); await w.tidy(name); ok(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight), name + ' does not fit its height'); await w.shot('panel-' + name); };
    const chrome = url => ({ browser: true, bundle: 'com.google.Chrome', name: 'Google Chrome', url });
    await show('permission', chrome('https://github.com'), { may_fill: false }); await see('text=needs your permission');
    await show('site', chrome('https://github.com/login')); await see('text=Saved for github.com'); await p.keyboard.press('Enter'); await w.soon(async () => (await said()).some(a => a.cmd === 'fill' && a.id === id('GitHub') && !a.code), 'Enter did not fill'); ok(!(await p.content()).includes('n4T!'), 'the panel holds a password');
    await show('fake', chrome('https://paypa1.com/signin')); await see('text=the number 1 in place of the letter l'); await p.keyboard.press('Enter'); await w.soon(async () => (await said()).some(a => a.cmd === 'real' && a.site === 'paypal.com'), 'the real site did not open'); ok(!(await said()).some(a => a.cmd === 'fill'), 'filled a fake site');
    await show('near', chrome('https://mail.google.com/x')); await see('text=saved for a different address, accounts.google.com'); await p.keyboard.press('Enter'); await w.soon(async () => (await said()).at(-1).cmd === 'close', 'Enter did not close'); ok(!(await said()).some(a => a.cmd === 'fill'), 'Enter filled a neighbouring address');
    await show('near', chrome('https://mail.google.com/x')); await click('[data-do=fill]'); await w.soon(async () => (await said()).some(a => a.cmd === 'fill' && a.near && a.id === id('Google')), 'Fill anyway did nothing');
    await show('none', chrome('https://nothing.example')); await show('plain', chrome('http://github.com')); await show('unknown', chrome(null)); await show('nothing', chrome('chrome://settings'));
    await show('app', { bundle: 'us.zoom.xos', name: 'zoom.us' }); await see('text=Vault will remember'); await Promise.all([p.waitForResponse(r => r.url().endsWith('/panel') && r.request().postDataJSON().cmd === 'fill'), p.keyboard.press('Enter')]); await show('app-again', { bundle: 'us.zoom.xos', name: 'zoom.us' }); await see('text=Saved for the zoom.us app');
    await show('choose', { bundle: 'com.acme.tool', name: 'Acme Tool' }); await gone('.primary'); await p.keyboard.type('fi'); await see('li >> text=Figma'); await p.keyboard.press('ArrowDown'); await see('li[aria-selected=true] >> text=First National'); await p.setViewportSize({ width: 350, height: (await said()).findLast(a => a.cmd === 'size').height }); await w.tidy('chosen'); await w.shot('panel-chosen'); await p.keyboard.press('Enter'); await w.soon(async () => (await said()).at(-1).id === id('First National Bank'), 'picked the wrong login');
    await w.api('save', { item: { type: 'login', name: 'GitHub, the second one with quite a long name', url: 'github.com', user: 'alex-rivera-at-a-very-long-company-name@example.com', pw: 'zzzzT4!xLw' } });
    await show('two', chrome('https://github.com/login')); await p.keyboard.press('ArrowDown'); await see('li[aria-selected=true] >> text=second'); await p.keyboard.press('Escape'); await w.soon(async () => (await said()).at(-1).cmd === 'close', 'Escape did not close');
    await w.api('lock'); await show('locked', chrome('https://github.com')); await see('text=Unlock it in its own window'); await gone('text=fingerprint'); await click('.primary'); await w.soon(async () => (await said()).at(-1).cmd === 'open', 'Open Vault did nothing');
  },
});
const opts = { 'first run': { setup: false }, 'import': { items: ITEMS } };
async function flow(name, scheme) {
  const w = await world(name, { scheme, items: ITEMS, ...opts[name] });
  // Overwrites the start of the file while the vault is closed, the way a failing disk might.
  w.damage = async db => { await w.post('/quit-only'); writeFileSync(db, 'not a vault any more'.repeat(500)); await w.post('/start'); };
  try { await flows[name](w); } catch (e) { w.fails.push('stopped: ' + e.message.split('\n').slice(0, 3).join(' ')); await w.page.screenshot({ path: `${import.meta.dirname}/shots/failed ${name}-${scheme}.png` }); }
  await w.close();
  return { name: `${name} (${scheme})`, n: w.n, fails: [...new Set(w.fails)] };
}
const only = process.argv[2], jobs = Object.keys(flows).filter(n => !only || n === only).flatMap(n => ['light', 'dark'].map(s => [n, s]));
// All at once is too much for a small Mac, so each processor core takes one at a time.
const out = [], next = jobs.entries();
await Promise.all(Array.from({ length: availableParallelism() }, async () => { for (const [i, job] of next) out[i] = await flow(...job); }));
await browser.close();
let bad = 0;
for (const r of out) { bad += r.fails.length; console.log(`${r.fails.length ? 'FAIL' : 'ok  '} ${r.name}: ${r.n} checks`); for (const f of r.fails) console.log('     ' + f); }
console.log(`${out.reduce((a, r) => a + r.n, 0)} checks, ${bad} problems`);
process.exit(bad ? 1 : 0);
