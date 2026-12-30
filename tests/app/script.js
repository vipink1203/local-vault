// Runs inside the real app window (debug build only) and drives it the way a person would. All data is invented.
(async () => {
  const say = t => window.__TAURI__.core.invoke('report', { text: t }), $ = s => document.querySelector(s), wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async (f, what, ms = 15000) => { const t = performance.now(); while (performance.now() - t < ms) { try { const v = f(); if (v) { say(`ok   ${what} (${Math.round(performance.now() - t)} ms)`); return v; } } catch { } await wait(20); } say(`FAIL ${what}: ${document.body.innerText.slice(0, 200).replace(/\n/g, ' | ')}`); throw 0; };
  const type = (s, v) => { const e = $(s); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); };
  const PW = 'cedar lantern orbit plum gravel', call = (cmd, a = {}) => window.__TAURI__.core.invoke('call', { request: { cmd, ...a } });
  window.addEventListener('error', e => say('FAIL page error ' + e.message)); window.addEventListener('securitypolicyviolation', e => say('FAIL blocked by the content policy: ' + e.violatedDirective + ' ' + e.blockedURI));
  try {
    await until(() => $('#s1'), 'first run screen');
    type('#s1', PW); type('#s2', PW); $('#setup1').requestSubmit();
    const key = await until(() => $('.keybox')?.children.length === 8 && [...$('.keybox').children].map(x => x.textContent), 'recovery key');
    type('#rk', key[7]); $('#setup2').requestSubmit();
    await until(() => $('[data-act=start-empty]'), 'vault made, real encryption cost'); $('[data-act=start-empty]').click();
    await until(() => $('.items'), 'empty vault');
    const L = (name, url, user, pw, folder, x = {}) => ({ type: 'login', name, url, user, pw, folder, ...x });
    for (const item of [L('Amazon', 'amazon.com', 'alex@example.com', 'vT9#kqLw2!mZr8Xe', 'Shopping', { totp: 'JBSWY3DPEHPK3PXP' }), L('Hulu', 'hulu.com', 'alex@example.com', 'password1', 'Personal'), L('GitHub', 'github.com', 'alex-rivera', 'n4T!cYw7#sKpE9vQ2z', 'Work'), L('Airbnb', 'airbnb.com', 'alex@example.com', 'maple2019', 'Travel'), L('Netflix', 'netflix.com', 'alex@example.com', 'Hd5!uYk2#vNq', 'Personal')]) await call('save', { item });
    say('note Touch ID possible: ' + (await call('status')).touchPossible + ', turned on: ' + (await call('status')).touch);
    $('[data-act=lock]').click(); await until(() => $('#mp'), 'locked');
    // A test run is never the active app, so the real Mac code has to refuse, without showing a prompt.
    if ((await call('status')).touch) { const e = await Promise.race([call('unlock_touch').then(() => 'it opened', x => x.message), wait(4000).then(() => 'a prompt is up')]); say((/to the front/.test(e) ? 'ok   ' : 'FAIL ') + 'no fingerprint while Vault is not the active window: ' + e); }
    type('#mp', 'not it'); $('#unlock').requestSubmit(); await until(() => /not your master/.test($('#mp-err')?.textContent), 'wrong password refused');
    type('#mp', PW); $('#unlock').requestSubmit(); await until(() => $('.alert.red'), 'unlocked, with the opening animation');
    say('SHOT open'); await wait(1500);
    $('[data-act=copy][data-key=pw]').click(); await until(() => $('.toast'), 'copy'); say('CLIP'); await wait(1200);
    await until(() => (call('status').then(s => { window.b = s.backup; }), window.b?.at), 'automatic backup');
    say('LOCKSCREEN'); await until(() => $('#mp') && /along with your Mac/.test(document.body.innerText), 'locks when the Mac locks'); await wait(300); say('SHOT lock'); await wait(1500);
    say('DONE');
  } catch { say('SHOT failed'); await wait(1000); say('DONE'); }
})();
