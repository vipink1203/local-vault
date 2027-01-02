// Same shape as app/ui/bridge.js, for a browser and the test server.
const post = async (path, body) => (await fetch(path, { method: 'POST', body: JSON.stringify(body ?? null) })).json();
const ask = async (path, body) => { const r = await post(path, body); if (r.err) throw r.err; return r.ok; };
export const call = (cmd, args = {}) => ask('/call', { cmd, ...args });
export const checkOnline = () => ask('/check');
export const panel = (cmd, args = {}) => { (window.asked ??= []).push({ cmd, ...args }); return ask('/panel', { cmd, ...args }); };
export const importDropped = () => call('import_pick');
export const onDropped = f => addEventListener('test-drop', f);
export const onLocked = f => setInterval(async () => { if (await post('/tick').catch(() => false)) f(); }, 200);
export const onChanged = f => addEventListener('test-changed', f);
export const onPanel = f => addEventListener('test-panel', f);
export const onShow = f => addEventListener('test-show', e => f(e.detail));
