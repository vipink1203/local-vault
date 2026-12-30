import { call } from './bridge.js';
import { icon } from './icons.js';
import { ask } from './page.js';
import { $, esc, mark, win } from './state.js';

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const url = tab?.url || '';
let P = null, L = {}, at = 0, busy = false, jobs = 0;

const port = chrome.runtime.connect();
/** Hands a job to worker.js, which finishes it even after this popup is closed. */
const job = (op, v) => new Promise((yes, no) => {
  const n = ++jobs;
  port.onMessage.addListener(r => { if (r.n === n) yes(r); });
  port.onDisconnect.addListener(() => { void chrome.runtime.lastError; no({ message: 'The extension was updated. Quit the browser, open it again, then try once more.' }); });
  port.postMessage({ n, op, tab: tab.id, ...v });
});
const say = (t, p, acts = '', ic = 'alert', body = '') => `<header><span class="mark">${icon(ic)}</span><div><h2>${t}</h2><p>${p}</p></div></header>${body}${acts ? `<footer>${acts}</footer>` : ''}`;
const btn = (act, l, main) => `<button class="btn ${main ? 'primary' : ''}" data-do="${act}">${l}</button>`;
const more = () => { const b = `${L.fresh && !P.rows?.[at]?.changing ? btn('make', 'Fill a new strong password and save it') : ''}${L.typed ? btn('save', 'Save the login typed on this page') : ''}`; return b ? `<div class="qf-more">${b}</div>` : ''; };
function draw() {
  const w = esc(P.where || ''), r = P.rows?.[at];
  const list = () => `<ul role="listbox" tabindex="0" aria-label="Logins" aria-activedescendant="r-${at}">${P.rows.map((x, n) => `<li role="option" id="r-${n}" data-n="${n}" aria-selected="${n === at}">${mark(x)}<div><p>${esc(x.name)}</p><p>${esc(x.user || 'No username')}</p></div></li>`).join('')}</ul>`;
  win.classList.toggle('bad', P.kind === 'fake');
  win.innerHTML = {
    match: () => `<h2 class="qf-title">${P.rows.length > 1 ? 'Choose a login for' : 'Your login for'} ${w}</h2>${list()}${more()}<footer>${r.changing && L.fresh ? `<span></span>${btn('fill', 'Fill current')}${btn('change', 'Fill new password <kbd>↵</kbd>', 1)}` : `<span></span>${btn('fill', 'Fill <kbd>↵</kbd>', 1)}`}</footer>`,
    near: () => say('Is this the same site?', `This page is ${w}.`, btn('fill', 'Fill anyway'), 'alert', `<div class="qf-body"><p>Your login was saved for a different address, ${esc(r.site)}. Someone else may run this one.</p></div>${P.rows.length > 1 ? list() : ''}${more()}`),
    none: () => say(`No login for ${w}`, 'Nothing in your vault is saved for this site.', '', 'key', more()),
    fake: () => say(`This is not ${esc(P.real)}`, `The address is ${w}. It is made to look like the real one.`, btn('real', `Open the real ${esc(P.real)}`, 1), 'alert', '<div class="qf-body"><p>Nothing was filled. Do not type your password here.</p></div>'),
    plain: () => say('This page is not encrypted', `${w} sends what you type as plain text, so Vault does not fill it.`),
    locked: () => say('Vault is locked', 'Unlock it in its own window, then click here again.', btn('open', 'Open Vault <kbd>↵</kbd>', 1), 'lock'),
    closed: () => say('Vault is not open', 'Open the app, then click here again.', btn('open', 'Open Vault <kbd>↵</kbd>', 1), 'lock'),
    missing: () => say('Not connected yet', 'In the Vault app, open Settings and turn on Browser extension.'),
    wait: () => say('Looking in your vault', 'This takes a moment.', '', 'key'),
    slow: () => say('Vault did not answer', 'It may be waiting for you in its own window. Look there, then try again.', btn('open', 'Open Vault') + btn('again', 'Try again <kbd>↵</kbd>', 1)),
    update: () => say('Update available', 'Takes a second. Then click the button again.', btn('update', 'Update <kbd>↵</kbd>', 1), 'key'),
    text: () => say(P.title, esc(P.text), '', P.good ? 'check' : 'alert'),
  }[P.kind]();
  // A login for another address is never one Enter away.
  if (P.kind !== 'near') ($('ul', win) || $('.primary', win) || $('.btn', win))?.focus({ preventScroll: true });
  $('#live').textContent = $('h2', win).textContent;
}
const show = p => { P = p; draw(); };
function failed(e) { show(['slow', 'busy'].includes(e.code) ? { kind: 'slow' } : e.code === 'locked' ? { kind: 'locked' } : ['closed', 'missing'].includes(e.code) ? { kind: e.code } : { kind: 'text', title: 'Nothing was filled', text: e.message || 'Something went wrong. Try again.' }); }
/** One login, on its own site, with empty fields waiting for it. Then there is nothing to ask.
 *  Anything the person already typed is left alone until they press Fill. */
function sure() {
  const r = P.rows?.[0];
  return P.kind === 'match' && P.rows.length === 1 && (L.login || L.code && r.totp) && !L.typed && !L.fresh && (!L.begun || L.begun === r.user);
}
/** Vault writes new files into the extension's folder by itself. The browser goes on using the old ones until told. */
async function outdated() {
  try { return (await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()).version_name !== chrome.runtime.getManifest().version_name; } catch { return false; }
}
async function load() {
  if (await outdated()) return show({ kind: 'update' });
  if (!/^https?:/.test(url)) return show({ kind: 'text', title: 'Nothing to fill here', text: 'Open a website’s login page first.' });
  // Old news is not worth waiting for.
  const l = await Promise.race([job('last', { url }), new Promise(r => setTimeout(r, 1500, {}))]); if (l.err) return failed(l.err); if (l.view) return show(l.view);
  P = await call('find', { url }); at = 0;
  if (['match', 'near', 'none'].includes(P.kind)) L = (await ask(tab.id, url, 'look')).reduce((a, r) => ({ pws: (a.pws || 0) + r.pws, typed: a.typed || r.typed, fresh: a.fresh || r.fresh, login: a.login || r.login, code: a.code || r.code, begun: a.begun || r.begun }), {});
  if (sure()) return ACT.fill();
  draw();
}
const work = op => async () => { const r = await job(op, { url, id: P.rows?.[at]?.id, near: P.kind === 'near' }); if (r.err) throw r.err; r.view ? show(r.view) : close(); };
const ACT = {
  fill: work('fill'), change: work('change'), save: work('save'), make: work('make'),
  async open() { await call('open'); close(); },
  update() { chrome.runtime.reload(); },
  async again() { show({ kind: 'wait' }); await load(); },
  async real() { await chrome.tabs.create({ url: 'https://' + P.real }); close(); },
};
async function act(k) { if (busy || !ACT[k]) return; busy = true; try { await ACT[k](); } catch (e) { failed(e); } finally { busy = false; } }
document.addEventListener('click', e => { const b = e.target.closest('[data-do]'), li = e.target.closest('[data-n]'); if (b) act(b.dataset.do); else if (li) { at = +li.dataset.n; P.kind === 'near' ? draw() : act('fill'); } });
document.addEventListener('keydown', e => {
  if (!P?.rows?.length) return;
  if (e.key === 'Enter' && !e.target.closest('button')) { e.preventDefault(); act($('.primary', win)?.dataset.do); }
  if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : P.rows.length - 1)) % P.rows.length; draw(); }
});
load().catch(failed);
