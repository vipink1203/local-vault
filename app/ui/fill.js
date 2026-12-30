// The small panel shown over another app when the shortcut is pressed. It never receives a password.
import { onPanel, panel } from './bridge.js';
import { icon } from './icons.js';
import { $, esc, mark, win } from './state.js';

let P = null, at = 0, q = '', busy = false;
const found = () => { const t = q.trim().toLowerCase(); return P.kind === 'choose' ? P.rows.filter(r => t && [r.name, r.user, r.site].some(x => x.toLowerCase().includes(t))).slice(0, 5) : P.rows; };
const say = (t, p, body, acts, bad, ic = 'alert') => `<header><span class="mark">${icon(ic)}</span><div><h2>${t}</h2><p>${p}</p></div></header>${body ? `<div class="qf-body"><p>${body}</p></div>` : ''}<footer><button class="btn" data-do="close">Close</button>${acts || ''}</footer>`;
const main = (act, l) => `<button class="btn primary" data-do="${act}">${l} <kbd>↵</kbd></button>`;
const lines = r => r.map((x, n) => `<li role="option" id="r-${n}" data-n="${n}" aria-selected="${n === at}">${mark(x)}<div><p>${esc(x.name)}</p><p>${esc(x.user || 'No username')}</p></div></li>`).join('');
/** Says which letters give a copied name away: "the number 1 in place of the letter l". */
function trick(real, fake) {
  const names = { 0: 'the number 0', 1: 'the number 1', 3: 'the number 3', 5: 'the number 5' };
  if (real.length === fake.length) for (let i = 0; i < real.length; i++) if (real[i] !== fake[i]) return names[fake[i]] ? `, with ${names[fake[i]]} in place of the letter ${esc(real[i])}` : '';
  return '';
}
function draw() {
  const w = esc(P.where || ''), foot = r => `<footer>${r?.totp ? '<button class="btn" data-do="code">Fill code</button>' : ''}<span></span><button class="btn" data-do="close">Close</button>${r ? main('fill', 'Fill') : ''}</footer>`;
  win.classList.toggle('bad', P.kind === 'fake');
  if (P.kind === 'match' && P.rows.length === 1) {
    const r = P.rows[0];
    win.innerHTML = `<header>${mark(r)}<div><h2>${esc(r.name)}</h2><p>${esc(r.user || 'No username')}</p></div></header><div class="qf-body"><p>${P.app ? r.first ? `Is this for the ${w} app? Vault will remember.` : `Saved for the ${w} app` : `Saved for ${esc(r.site)}`}</p></div>${foot(r)}`;
  } else if (P.kind === 'match') {
    win.innerHTML = `<h2 class="qf-title">Choose a login for ${w}</h2><ul role="listbox" tabindex="0" aria-label="Logins" aria-activedescendant="r-${at}">${lines(P.rows)}</ul>${foot(P.rows[at])}`;
  } else if (P.kind === 'choose') {
    const r = found(), keep = $('#fq') && document.activeElement === $('#fq') ? $('#fq').selectionStart : null;
    win.innerHTML = `<h2 class="qf-title">Which login is for ${w}?</h2><div class="search">${icon('search', 14)}<input id="fq" type="search" placeholder="Search your logins" aria-label="Search" value="${esc(q)}" autocomplete="off" spellcheck="false"></div>${r.length ? `<ul role="listbox" aria-label="Logins">${lines(r)}</ul>` : `<p class="qf-none">${q.trim() ? 'No matches. Try part of the name.' : 'Vault remembers your choice for next time.'}</p>`}${foot(r[at])}`;
    const f = $('#fq'); f.focus(); if (keep !== null) f.setSelectionRange(keep, keep);
  } else if (P.kind === 'near') {
    const r = P.rows[at];
    win.innerHTML = `<header><span class="mark">${icon('alert')}</span><div><h2>Is this the same site?</h2><p>This page is ${w}.</p></div></header><div class="qf-body"><p>Your login was saved for a different address, ${esc(r.site)}. Someone else may run this one.</p></div>${P.rows.length > 1 ? `<ul role="listbox" tabindex="0" aria-label="Logins" aria-activedescendant="r-${at}">${lines(P.rows)}</ul>` : ''}<footer><button class="btn" data-do="fill">Fill anyway</button><span></span><button class="btn primary" data-do="close">Close <kbd>↵</kbd></button></footer>`;
  } else win.innerHTML = {
    locked: () => say('Vault is locked', 'Unlock it in its own window, then press the shortcut again.', '', main('open', 'Open Vault'), 0, 'lock'),
    permission: () => say('Vault needs your permission', 'macOS asks before one app may fill in another.', 'In System Settings, open Privacy &amp; Security, then Accessibility, and turn on Vault.', main('allow', 'Open Settings')),
    fake: () => say(`This is not ${esc(P.real)}`, `The address is ${w}${trick(P.real, P.where)}.`, 'Nothing was filled. Do not type your password here.', `<button class="btn primary" data-do="real">Open the real ${esc(P.real)}</button>`),
    none: () => say(`No login for ${w}`, 'Nothing in your vault is saved for this site.', '', main('open', 'Open Vault'), 0, 'key'),
    plain: () => say('This page is not encrypted', `${w} sends what you type as plain text.`, 'Nothing was filled. Look for an address that starts with https.'),
    unknown: () => say('Vault cannot see the address', 'Without it, a copy of the real site could get your password.', 'Click the login field on the page, then try again.'),
    nothing: () => say('Nothing was filled', esc(P.text || ''), P.hint ? esc(P.hint) : ''),
  }[P.kind]();
  if (!$('#fq')) ($('ul', win) || $('.primary', win) || $('.btn', win))?.focus({ preventScroll: true });
  panel('size', { height: Math.ceil(win.getBoundingClientRect().height) });
}
async function load() { at = 0; q = ''; busy = false; P = await panel('state'); draw(); }
async function act(what) {
  if (busy) return;
  const r = P.rows && found()[at];
  try {
    busy = true;
    if (what === 'fill' || what === 'code') { if (r) await panel('fill', { id: r.id, code: what === 'code', near: P.kind === 'near' }); }
    else if (what === 'real') await panel('real', { site: P.real });
    else await panel(what);
  } catch (e) { if (e.code !== 'cancelled') { P = { kind: 'nothing', text: e.message }; draw(); } } finally { busy = false; }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-do]'), li = e.target.closest('[data-n]');
  if (b) act(b.dataset.do); else if (li) { if (at === +li.dataset.n && e.detail > 1 && P.kind !== 'near') return act('fill'); at = +li.dataset.n; draw(); }
});
document.addEventListener('input', e => { if (e.target.id === 'fq') { q = e.target.value; at = 0; draw(); } });
document.addEventListener('keydown', e => {
  if (!P) return;
  if (e.key === 'Escape') { e.preventDefault(); return act('close'); }
  if (e.key === 'Enter' && !e.target.closest('button')) { e.preventDefault(); return act(P.kind === 'near' ? 'close' : 'fill'); }
  if (['ArrowDown', 'ArrowUp'].includes(e.key) && P.rows) { e.preventDefault(); const n = found().length; if (n) { at = (at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; draw(); } }
});
document.addEventListener('contextmenu', e => e.preventDefault());
onPanel(load);
if (new URLSearchParams(location.search).has('now')) load();
