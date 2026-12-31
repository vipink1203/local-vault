// Runs inside the real app (debug build). Makes a vault, asks the breach service, then fills forms of its own. All data is invented.
(async () => {
  const T = window.__TAURI__.core, say = t => T.invoke('report', { text: t }), wait = ms => new Promise(r => setTimeout(r, ms)), call = (cmd, a = {}) => T.invoke('call', { request: { cmd, ...a } });
  const inPanel = js => T.invoke('in_panel', { js });
  const tellPanel = () => inPanel(`window.__TAURI__.core.invoke('report', { text: 'note panel: ' + document.body.innerText.replace(/\\n+/g, ' / ') })`);
  // Presses Fill and waits until Vault says it is finished, however slow this Mac is. Then the form must hold everything.
  const fill = async () => {
    let done; const finished = new Promise(r => { done = r; }), stop = await window.__TAURI__.event.listen('changed', () => done(true)), began = Date.now();
    await inPanel(`document.querySelector('[data-do=fill]').click()`);
    const good = await Promise.race([finished, wait(12000)]); stop();
    say(good ? `ok   Vault says it filled the form (${Date.now() - began} ms)` : 'FAIL Vault did not finish filling within 12 seconds'); await tellPanel();
  };
  window.addEventListener('securitypolicyviolation', e => say('FAIL blocked by the content policy: ' + e.violatedDirective));
  try {
    const key = await call('setup_begin', { password: 'cedar lantern orbit plum gravel' }); await call('setup_finish', { last: key[7] });
    for (const item of [{ name: 'GitHub', url: 'github.com', user: 'alex-rivera', pw: 'n4T!cYw7#sKpE9vQ2z', totp: 'JBSWY3DPEHPK3PXP' }, { name: 'PayPal', url: 'paypal.com', user: 'alex@example.com', pw: 'Ye3#bQs8é!wKf5Tn' }, { name: 'Vault', url: 'desk.example', user: 'desk-user', pw: 'Hd5!uYk2#vNq$%&' }]) await call('save', { item: { type: 'login', ...item } });
    const gh = (await call('list')).find(i => i.name === 'GitHub').id; await call('change_begin', { id: gh });
    const { prefs } = await call('status'); await call('set_prefs', { prefs: { ...prefs, online: true, fill: true, touch: false, lock_after: 60 } });
    // The real breach service, asked once with an invented vault.
    try { const r = await T.invoke('check_online'); say(`${r.checked === 3 && r.leaked === 0 ? 'ok  ' : 'FAIL'} breach service answered: ${JSON.stringify(r)}`); } catch (e) { say('note breach service not reached: ' + e.message); }
    await wait(2000);
    say('FORMS native'); await wait(3500); say('SHOT panel-native'); await wait(1200); await tellPanel();
    await fill(); say('READ desk-user|Hd5!uYk2#vNq$%&'); await wait(1200);
    say('FORMS https://github.com/login'); await wait(4500); say('SHOT panel-web'); await wait(1200); await tellPanel();
    await fill(); say('READ alex-rivera|n4T!cYw7#sKpE9vQ2z'); await wait(1200);
    say('FORMS https://paypa1.com/signin'); await wait(4500); say('SHOT panel-fake'); await wait(1200); await inPanel(`window.__TAURI__.core.invoke('report', { text: (/This is not paypal.com/.test(document.body.innerText) ? 'ok   ' : 'FAIL ') + 'fake site named in the panel: ' + document.body.innerText.slice(0, 60).replace(/\\n/g, ' ') })`); say('READ |'); await wait(1000);
    await inPanel(`window.__TAURI__.core.invoke('call', { request: { cmd: 'list' } }).then(() => window.__TAURI__.core.invoke('report', { text: 'FAIL the panel can read the vault' }), () => window.__TAURI__.core.invoke('report', { text: 'ok   the panel cannot use the main commands' })); window.__TAURI__.core.invoke('panel', { request: { cmd: 'close' } })`);
    await wait(500); say('DONE');
  } catch (e) { say('FAIL ' + (e?.message || e)); say('DONE'); }
})();
