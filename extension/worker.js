// Does the filling and saving. The browser closes the popup as soon as the person clicks elsewhere,
// so the work cannot live there.
import { call } from './bridge.js';
import { ask, askOne } from './page.js';

const text = (good, title, text) => ({ kind: 'text', good, title, text });
const none = () => text(0, 'No login fields found', 'Open the page where you type your username or password.');
const sum = r => r.reduce((a, x) => a + (x.n || 0), 0);
/** Each returns what to show, or nothing when the filled page says enough. */
const DO = {
  async fill({ tab, url, id, near }) { const v = await call('fill', { url, id, near }); return sum(await ask(tab, url, 'login', v)) ? null : none(); },
  async change({ tab, url, id }) { const v = await call('fill', { url, id, change: true }); return sum(await ask(tab, url, 'change', v)) ? text(1, 'New password filled', 'Send the form. When the site accepts it, press “Yes, save it” in Vault.') : none(); },
  async save({ tab, url }) { const v = (await ask(tab, url, 'read')).find(r => r.pw); if (!v) return none(); const r = await call('save', { url, ...v }); return text(1, r.new ? 'Login saved' : 'Password updated', `${r.name} is in your vault.${r.new ? '' : ' The old password is kept as an earlier one.'}`); },
  async make({ tab, url }) { const user = (await ask(tab, url, 'user')).find(r => r.user)?.user || '', v = await call('make', { url, user }); await ask(tab, url, 'new', v); return text(1, 'New password filled and saved', user ? `Saved for ${user}. Send the form to finish.` : 'Send the form to finish. Then add your username in Vault.'); },
};
/** What happened after the popup was gone, for the next time it opens on that tab. Never holds a password. */
let last = null;
chrome.runtime.onConnect.addListener(port => {
  // Only our own popup. A page's process would come with a tab.
  if (port.sender?.tab || port.sender?.url !== chrome.runtime.getURL('popup.html')) return port.disconnect();
  let open = true;
  port.onDisconnect.addListener(() => { open = false; });
  port.onMessage.addListener(async m => {
    if (m.op === 'last') { const l = last; last = null; chrome.action.setBadgeText({ text: '' }); return port.postMessage({ ...(l?.tab === m.tab && l.url === m.url ? l.r : {}), n: m.n }); }
    if (!Object.hasOwn(DO, m.op)) return;
    let r;
    try { r = { view: await DO[m.op](m) }; } catch (e) { r = { err: { code: e.code, message: e.message } }; }
    if (open) return port.postMessage({ ...r, n: m.n });
    if (!r.err && !r.view) return;
    last = { tab: m.tab, url: m.url, r };
    chrome.action.setBadgeText({ text: r.view?.good ? '✓' : '!' });
    // Newer browsers can show the popup again by themselves. In others the mark on the button is the hint.
    try { await chrome.action.openPopup(); } catch { /* the mark stays */ }
  });
});

/* ---------- filling without a click ---------- */

/** Needs access to every https page, because any of them could be a login page. The browser asks the person for it once. */
const EVERY = { origins: ['https://*/*'] };
async function match() {
  const on = await chrome.permissions.contains(EVERY), [is] = await chrome.scripting.getRegisteredContentScripts({ ids: ['watch'] });
  if (on && !is) {
    await chrome.scripting.registerContentScripts([{ id: 'watch', matches: EVERY.origins, js: ['watch.js'], runAt: 'document_idle' }]);
    // That covers pages opened from now on. One that is on screen already, as after an update, should not need a reload.
    for (const t of await chrome.tabs.query({ active: true })) if (t.url?.startsWith('https:')) chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['watch.js'] }).catch(() => {});
  }
  if (!on && is) await chrome.scripting.unregisterContentScripts({ ids: ['watch'] });
}
// One at a time, because two events can arrive together.
let turn = Promise.resolve();
const settle = () => (turn = turn.then(match).catch(() => {}));
settle();
chrome.runtime.onInstalled.addListener(settle);
chrome.permissions.onRemoved.addListener(settle);
chrome.permissions.onAdded.addListener(settle);
/** Answers watch.js: yes when filled, no when there is nothing to do here, later when Vault could not say. */
async function opened(page) {
  if (!(await askOne(page, 'ready'))?.ok) return 'no';
  let v;
  try { v = await call('auto', { url: page.url }); } catch (e) { return e.code === 'invalid' ? 'no' : 'later'; }
  return v && (await askOne(page, 'auto', v))?.n ? 'yes' : 'no';
}
// The address comes from the browser, never from the message. Frames inside a page get nothing.
chrome.runtime.onMessage.addListener((m, from, answer) => {
  if (m?.op !== 'seen' || from.id !== chrome.runtime.id || !from.tab || from.frameId !== 0 || !from.url?.startsWith('https:')) return;
  opened(from).then(answer, () => answer('no'));
  return true;
});
