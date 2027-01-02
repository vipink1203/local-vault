// Runs inside the real app (debug build). Makes a vault and turns on the browser link. All data is invented.
(async () => {
  const T = window.__TAURI__.core, say = t => T.invoke('report', { text: t }), wait = ms => new Promise(r => setTimeout(r, ms)), call = (cmd, a = {}) => T.invoke('call', { request: { cmd, ...a } });
  window.addEventListener('securitypolicyviolation', e => say('FAIL blocked by the content policy: ' + e.violatedDirective));
  try {
    const key = await call('setup_begin', { password: 'cedar lantern orbit plum gravel' }); await call('setup_finish', { last: key[7] });
    for (const item of [{ name: 'GitHub', url: 'github.com', user: 'alex-rivera', pw: 'n4T!cYw7#sKpE9vQ2z', totp: 'JBSWY3DPEHPK3PXP' }, { name: 'PayPal', url: 'paypal.com', user: 'alex@example.com', pw: 'Ye3#bQs8é!wKf5Tn' }, { name: 'Vault', url: 'desk.example', user: 'desk-user', pw: 'Hd5!uYk2#vNq$%&' }, { name: 'Help desk', url: 'mycompany.zendesk.com', user: 'desk-agent', pw: 'Rk2!vBn8@wQe' }]) await call('save', { item: { type: 'login', ...item } });
    const gh = (await call('list')).find(i => i.name === 'GitHub').id; await call('change_begin', { id: gh });
    const { prefs } = await call('status'); await call('set_prefs', { prefs: { ...prefs, browser: true, touch: false, lock_after: 60 } });
    window.__TAURI__.event.listen('show', async e => { const i = (await call('list')).find(i => i.id === e.payload); say(`${i?.name === 'PayPal' ? 'ok  ' : 'FAIL'} the app is told which item to show: ${i?.name}`); });
    await call('show_extension'); say('BROWSER');
  } catch (e) { say('FAIL ' + (e?.message || e)); say('DONE'); }
})();
