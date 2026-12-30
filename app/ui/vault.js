import { call } from './bridge.js';
import { icon, warnMark } from './icons.js';
import { askedHTML, changeHTML, checkHTML } from './care.js';
import { settingsHTML } from './pages.js';
import { $, S, VIEWS, cur, day, dots, esc, folders, grouped, iconBtn, inView, lights, live, mark, paint, plural, rank, refresh, rows, toast, urgentCount, viewName, when, win } from './state.js';

export function sideHTML() {
  const row = (v, label, ic, n) => `<button class="side-row" data-view="${esc(v)}" ${S.view === v ? 'aria-current="page"' : ''}>${icon(ic)}<span>${esc(label)}</span>${n === undefined ? '' : `<small>${n}</small>`}</button>`;
  const count = v => S.items.filter(i => inView(i, v)).length, f = folders();
  return `<aside class="side">${lights}<nav aria-label="Vault">${VIEWS.map(([v, l, ic]) => row(v, l, ic, count(v))).join('')}
    ${f.length ? `<h2>Folders</h2>${f.map(x => row('f:' + x, x, 'folder', count('f:' + x))).join('')}` : ''}
    <h2>Manage</h2>${row('deleted', 'Recently deleted', 'trash', count('deleted') || undefined)}${row('import', 'Import', 'down')}${row('settings', 'Settings', 'gear')}</nav>
    <div class="side-foot"><button class="side-row" data-act="lock">${icon('lock')}<span>Lock now</span><small>⌘L</small></button></div></aside>`;
}

function noticeHTML() {
  const w = S.status.wrongTries, box = (h, p, a) => `<div class="notice">${warnMark(15)}<div><p><strong>${h}</strong></p><p>${p}</p>${a}</div></div>`;
  let out = '';
  if (S.status.changedOutside) out += box('This vault was changed outside the app', `Something other than this app edited the file.${S.status.unreadable ? ` ${plural(S.status.unreadable, 'item')} can no longer be read.` : ''} If you did not expect this, restore a backup.`, '<button class="link" data-act="notice-ok">Keep it as it is</button><button class="link" data-view="settings">Open Settings</button>');
  if (S.status.older) out += box('This may be an older copy of your vault', 'The file is not the latest one this app saved, so recent changes may be missing. If you did not put it back yourself, restore a newer backup.', '<button class="link" data-act="notice-ok">Keep it as it is</button><button class="link" data-view="settings">Open Settings</button>');
  if (w) out += box(`${w.n} wrong passwords tried`, `Last one ${esc(when(w.at).replace(/^(Today|Yesterday)/, m => m.toLowerCase()))}. If it was not you, change your master password.`, '<button class="link" data-act="notice-ok">It was me</button><button class="link" data-view="settings">Open Settings</button>');
  return out;
}
function listHTML() {
  const r = rows(), hot = grouped() ? urgentCount() : 0;
  const f = (k, l) => { const n = rows(k).length; return `<button data-filter="${k}" class="${n && k !== 'all' ? 'has-' + k : ''}" aria-pressed="${S.filter === k}">${l}<b>${n}</b></button>`; };
  const none = S.q ? `<strong>No matches for “${esc(S.q)}”</strong>Try part of the name, username or website.`
    : S.filter === 'weak' ? '<strong>No weak passwords here</strong>Everything in this view is hard to guess.'
    : S.filter === 'reused' ? '<strong>No reused passwords here</strong>Each login in this view has its own password.'
    : S.filter === 'breached' ? '<strong>No leaked passwords found</strong>' + (live().some(i => i.checked) ? 'Checked against known breaches.' : 'None are on the built-in list. Check online for a full answer.')
    : S.view === 'deleted' ? '<strong>Nothing deleted</strong>Deleted items stay here for 30 days.' : '<strong>Nothing here yet</strong>Add an item with the plus button.';
  const hasLogins = S.view !== 'deleted' && S.items.some(i => i.type === 'login' && inView(i, S.view));
  return `${noticeHTML()}${hasLogins ? `<div class="filters" role="group" aria-label="Filter">${f('all', 'All')}${f('breached', 'Breached')}${f('weak', 'Weak')}${f('reused', 'Reused')}</div>` : ''}${hasLogins && S.filter === 'breached' ? checkHTML() : ''}
  <ul class="items" role="listbox" tabindex="0" aria-label="${esc(viewName())}" ${r.some(i => i.id === S.sel) ? `aria-activedescendant="o-${S.sel}"` : ''}>${r.map((i, n) => {
    const head = !hot ? '' : n === 0 ? `<li class="list-head hot" role="presentation">Fix these first<b>${hot}</b></li>` : rank(i) === 2 && rank(r[n - 1]) < 2 ? '<li class="list-head" role="presentation">Everything else</li>' : '';
    const flag = i.deleted ? '' : i.changing ? 'Changing' : S.filter === 'reused' ? 'Reused' : i.breached ? 'Breached' : i.weak ? 'Weak' : i.reused.length ? 'Reused' : '';
    const under = i.type === 'login' ? i.user || 'No username' : i.type === 'card' ? (i.last4 ? 'Ends in ' + i.last4 : 'Card') : 'Secure note';
    return `${head}<li class="item ${flag === 'Breached' ? 'leak' : ''}" role="option" id="o-${i.id}" data-item="${i.id}" aria-selected="${i.id === S.sel}">${mark(i)}<div><p class="n">${esc(i.name)}</p><p class="u">${esc(under)}</p></div>${flag ? `<span class="flag ${flag.toLowerCase()}">${['Reused', 'Changing'].includes(flag) ? '' : warnMark(13)}${flag}</span>` : ''}</li>`;
  }).join('') || `<li class="none">${none}</li>`}</ul>`;
}

const urgentLogin = i => !i.deleted && rank(i) < 2;
const LABELS = { user: 'Username', pw: 'Password', site: 'Website', holder: 'Name on card', number: 'Card number', expiry: 'Expires', cvv: 'Security code', pin: 'PIN' };
function secretRow(key, label = LABELS[key], what = label.toLowerCase()) {
  const v = S.shown.get(key);
  return `<div class="row"><dt>${label}</dt><dd class="secret">${v === undefined ? dots : paint(v)}</dd><div class="acts">${iconBtn('reveal', v === undefined ? 'eye' : 'hide', `${v === undefined ? 'Show' : 'Hide'} ${what}`, `data-key="${key}"`)}${iconBtn('copy', 'copy', `Copy ${what}`, `data-key="${key}" data-label="${key[0] === 'h' && key !== 'holder' ? 'Earlier password' : label}"`)}</div></div>`;
}
function plainRow(key, value, { label = LABELS[key], field = key, extra = '', top } = {}) {
  return value ? `<div class="row ${top ? 'top' : ''}"><dt>${label}</dt><dd class="${top ? 'pre' : ''}">${esc(value)}</dd><div class="acts">${extra}${iconBtn('copy', 'copy', `Copy ${label.toLowerCase()}`, `data-key="${field}" data-label="${label}"`)}</div></div>` : '';
}
function detailHTML() {
  if (S.edit) return editHTML();
  const i = cur(), d = S.detail;
  if (!i || !inView(i, S.view) || d?.id !== i.id) return `<div class="detail-top" data-tauri-drag-region></div>${i && inView(i, S.view) ? '' : '<div class="none" style="margin:auto"><strong>No item selected</strong>Choose one from the list to see it here.</div>'}`;
  const names = i.reused.map(id => `<button class="link" data-goto="${id}">${esc(S.items.find(x => x.id === id)?.name)}</button>`);
  const joined = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : names[0];
  let body = '';
  if (i.type === 'login') {
    const urgent = urgentLogin(i);
    body = askedHTML(i);
    if (i.changing && !i.deleted) body += changeHTML(i, d);
    else if (urgent) body += `<section class="alert ${i.breached ? 'red' : 'amber'}">${warnMark(22)}<div><h2>${i.breached ? 'Change this password now' : 'This password is easy to guess'}</h2><p>${i.breached ? i.leaks ? `It appears ${i.leaks.toLocaleString('en-US')} ${i.leaks === 1 ? 'time' : 'times'} in known data breaches, so attackers already have it.` : 'It is on a public list of leaked passwords, so attackers already have it.' : 'Attackers try passwords like this one first.'}${names.length ? ` The same password also opens ${joined}.` : ''}</p><div class="alert-acts"><button class="btn" data-act="fix">Change password</button>${i.site ? '<button class="btn ghost" data-act="open">Open website</button>' : ''}</div></div></section>`;
    const inside = `${plainRow('user', i.user)}${d.has.pw ? secretRow('pw') : ''}${i.totp ? `<div class="row"><dt>One-time code</dt><dd class="code"><span id="code"></span><svg class="ring" id="ring" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="7"/><circle class="t" cx="9" cy="9" r="7" pathLength="30" stroke-dasharray="30 30"/></svg></dd><div class="acts">${iconBtn('copy', 'copy', 'Copy one-time code', 'data-key="code" data-label="One-time code"')}</div></div>` : ''}${plainRow('site', i.site || d.url, { field: 'url', extra: i.site ? iconBtn('open', 'open', 'Open website') : '' })}${i.fake && !i.deleted ? `<div class="advice">${icon('alert')}<p><strong>Check this address.</strong> It looks like ${esc(i.fake)}, but it is a different site.</p></div>` : ''}${!i.deleted && !urgent && names.length ? `<div class="advice">${icon('alert')}<p><strong>This password is reused.</strong> It is also used for ${joined}.</p></div>` : ''}`;
    if (inside) body += `<dl class="group ${urgent && i.breached ? 'leaked' : ''}">${inside}</dl>`;
  } else if (i.type === 'card') {
    const inside = `${plainRow('holder', d.holder)}${d.has.number ? secretRow('number') : ''}${plainRow('expiry', d.expiry)}${d.has.cvv ? secretRow('cvv') : ''}${d.has.pin ? secretRow('pin', 'PIN', 'PIN') : ''}`;
    if (inside) body = `<dl class="group">${inside}</dl>`;
  }
  if (d.notes) body += `<dl class="group">${plainRow('notes', d.notes, { label: i.type === 'note' ? 'Note' : 'Notes', top: true })}</dl>`;
  if (d.history.length) body += `<details><summary>${icon('chev')}${plural(d.history.length, 'earlier password')}</summary><dl class="group">${d.history.map((at, n) => secretRow('h' + n, day(at), 'this earlier password')).join('')}</dl></details>`;
  if (i.type === 'login' && !i.deleted) body += `<div class="more">${i.changing || !d.has.pw || urgentLogin(i) ? '' : '<button class="btn" data-act="fix">Change password</button>'}${i.asked ? '' : '<button class="btn" data-act="leave">Delete my account…</button>'}</div>`;
  const acts = i.deleted ? '<button class="btn" data-act="restore">Restore</button><button class="btn danger" data-act="purge">Delete forever…</button>'
    : `<button class="icon ${i.fav ? 'on' : ''}" data-act="fav" aria-pressed="${i.fav}" aria-label="Favorite" title="Favorite">${icon('star', 16, i.fav)}</button>${iconBtn('delete', 'trash', 'Delete')}<button class="btn" data-act="edit" style="margin-left:4px">Edit</button>`;
  return `<div class="detail-top" data-tauri-drag-region>${acts}</div><div class="scroll"><div class="sheet"><header class="head">${mark(i, true)}<div><h1>${esc(i.name)}</h1><p>${esc(i.folder || 'No folder')}</p></div></header>${body}<p class="meta">Added ${day(i.created)}${day(i.changed) !== day(i.created) ? `, last changed ${day(i.changed)}` : ''}</p></div></div>`;
}

/* ---------- generator and edit form ---------- */
function genHTML() {
  const g = S.gen, words = g.mode === 'words';
  return `<div class="gen"><output class="secret" id="gen-out" aria-label="Suggested password">${paint(g.value)}</output><div class="bar ${g.low ? 'low' : ''}" id="gen-bar" style="--v:${g.v}"><i></i><span>${g.label}</span></div>
  <div class="gen-bar"><span class="seg" role="group" aria-label="Password style"><button type="button" data-gen="mode" data-v="chars" aria-pressed="${!words}">Characters</button><button type="button" data-gen="mode" data-v="words" aria-pressed="${words}">Words</button></span>
  <label>Length <input type="range" data-gen="len" min="${words ? 4 : 12}" max="${words ? 9 : 40}" value="${words ? g.words : g.len}"><span class="num" id="gen-num">${words ? g.words : g.len}</span></label>
  </div>${words ? '' : `<div class="gen-bar"><label><input type="checkbox" data-gen="digits" ${g.digits ? 'checked' : ''}> Numbers</label><label><input type="checkbox" data-gen="symbols" ${g.symbols ? 'checked' : ''}> Symbols</label></div>`}
  <div class="gen-bar"><button type="button" class="btn primary" data-act="gen-use">Use this password</button><button type="button" class="btn" data-act="gen-new">${icon('spin')}Try another</button></div></div>`;
}
let genTurn = 0;
/** Makes a new suggestion. Updates it in place, so the slider can be dragged without losing hold of it. */
export async function suggest(redraw) {
  const g = S.gen, turn = ++genTurn;
  const r = await call('generate', { options: { words: g.mode === 'words' ? g.words : null, len: g.len, digits: g.digits, symbols: g.symbols } });
  if (turn !== genTurn || S.gen !== g) return;
  Object.assign(g, r);
  if (redraw || !$('#gen-out')) return drawDetail();
  $('#gen-out').innerHTML = paint(g.value); $('#gen-num').textContent = g.mode === 'words' ? g.words : g.len;
  const b = $('#gen-bar'); b.style.setProperty('--v', g.v); b.classList.toggle('low', g.low); $('span', b).textContent = g.label;
}
function editHTML() {
  const e = S.edit, bad = S.editErr, f = folders();
  const inp = (k, l, x = '', cls = '') => `<div class="row"><label for="e-${k}">${l}</label><input class="field ${cls}" id="e-${k}" name="${k}" value="${esc(e[k])}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" ${x}></div>`;
  const fields = e.type === 'login' ? inp('user', 'Username') + `<div class="row"><label for="e-pw">Password</label><input class="field secret" id="e-pw" name="pw" value="${esc(e.pw)}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"><div class="acts"><button type="button" class="btn" data-act="gen" aria-expanded="${!!S.gen}">Generate</button></div>${S.gen ? genHTML() : ''}</div>` + `<div class="row"><label for="e-url">Website</label><div><input class="field" id="e-url" name="url" value="${esc(e.url)}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-describedby="site-warn"><p class="site-warn" id="site-warn" role="status">${S.siteWarn || ''}</p></div></div>` + inp('totp', 'One-time code', 'placeholder="Setup key from the website, if it has one"')
    : e.type === 'card' ? inp('holder', 'Name on card') + inp('number', 'Card number') + inp('expiry', 'Expires', 'placeholder="MM / YY"') + inp('cvv', 'Security code') + inp('pin', 'PIN') : '';
  const folder = e.newFolder ? `<input class="field" id="e-folder" name="folder" value="${esc(e.folder)}" placeholder="Folder name" autocomplete="off">`
    : `<select class="field select" id="e-folder" name="folder" style="justify-self:start"><option value="">No folder</option>${f.map(x => `<option ${x === e.folder ? 'selected' : ''}>${esc(x)}</option>`).join('')}<option value="+">New folder…</option></select>`;
  return `<form id="edit" style="display:contents" novalidate><div class="detail-top" data-tauri-drag-region><button type="button" class="btn" data-act="cancel">Cancel</button><button class="btn primary">Save</button></div><div class="scroll"><div class="sheet"><header class="head"><span id="e-mark">${mark(e, true)}</span><h1>${e.id ? 'Edit ' + esc(cur()?.name) : 'New item'}</h1></header>
  ${e.id ? '' : `<div style="margin:-6px 0 16px"><span class="seg" role="group" aria-label="Item type">${[['login', 'Login'], ['card', 'Card'], ['note', 'Secure note']].map(([t, l]) => `<button type="button" data-type="${t}" aria-pressed="${e.type === t}">${l}</button>`).join('')}</span></div>`}
  <div class="group"><div class="row"><label for="e-name">Name</label><input class="field" id="e-name" name="name" value="${esc(e.name)}" autocomplete="off" ${bad ? 'aria-describedby="e-err"' : ''}></div><div class="row"><label for="e-folder">Folder</label>${folder}</div></div>
  ${fields ? `<div class="group">${fields}</div>` : ''}<div class="group"><div class="row top"><label for="e-notes" style="padding-top:6px">${e.type === 'note' ? 'Note' : 'Notes'}</label><textarea class="field" id="e-notes" name="notes">${esc(e.notes)}</textarea></div></div>
  <p class="err" id="e-err" role="alert">${esc(bad || '')}</p></div></div></form>`;
}
export const grabEdit = () => { const f = $('#edit'); if (f) for (const [k, v] of new FormData(f)) S.edit[k] = v; };

/* ---------- drawing ---------- */
export function drawVault() {
  if (S.view === 'settings') { const top = $('.page .scroll', win)?.scrollTop || 0; win.innerHTML = `<div class="app wide">${sideHTML()}${settingsHTML()}</div>`; $('.page .scroll', win).scrollTop = top; return; }
  win.innerHTML = `<div class="app">${sideHTML()}<section class="list" aria-label="Items"><div class="list-top" data-tauri-drag-region><div class="search">${icon('search', 14)}<input type="search" id="q" placeholder="Search ${esc(viewName().toLowerCase())}" aria-label="Search" value="${esc(S.q)}" autocomplete="off" autocorrect="off" spellcheck="false"></div>${iconBtn('new', 'plus', 'New item')}</div><div id="list" style="display:contents">${listHTML()}</div></section><section class="detail" id="detail" aria-label="Item details">${detailHTML()}</section></div>`;
  tick(); $('.item[aria-selected=true]', win)?.scrollIntoView({ block: 'nearest' });
}
export const drawList = () => { const top = $('.items', win)?.scrollTop; $('#list').innerHTML = listHTML(); $('.items', win).scrollTop = top; };
export function drawDetail() {
  if (!$('#detail')) return;
  const top = $('#detail .scroll')?.scrollTop || 0, open = $('#detail details')?.open;
  $('#detail').innerHTML = detailHTML();
  if (open && $('#detail details')) $('#detail details').open = true;
  if ($('#detail .scroll')) $('#detail .scroll').scrollTop = top;
  tick();
}
/** Picks an item and loads its details. Leaves edit mode and hides anything that was shown. */
export async function pickItem(id) {
  S.sel = id ?? null; S.shown.clear(); S.edit = S.gen = null; S.editErr = S.siteWarn = ''; S.detail = S.code = null;
  if (!id) return;
  const d = await call('detail', { id });
  if (S.sel === id) S.detail = d;
}
export async function select(id, focus) {
  const go = pickItem(id); drawList();
  $('#o-' + id)?.scrollIntoView({ block: 'nearest' }); if (focus) $('.items', win).focus();
  await go; if (S.sel === id) { drawDetail(); const s = $('#detail .scroll'); if (s) s.scrollTop = 0; }
}
/** Reloads from the vault, keeps the choice if it is still in view, and draws everything. */
export async function reload(want = S.sel) {
  await refresh();
  const r = rows();
  await pickItem(r.some(i => i.id === want) ? want : r[0]?.id);
  drawVault();
}

let asking = false;
export async function tick() {
  const el = $('#code'); if (!el) return;
  const id = S.sel, now = performance.now();
  if (!S.code || S.code.id !== id || now >= S.code.ends) {
    if (asking) return; asking = true;
    try { const c = await call('code', { id }); S.code = { ...c, id, ends: performance.now() + c.left }; } catch { S.code = { id, code: 'Not valid', ends: Infinity, period: 1 }; } finally { asking = false; }
    return tick();
  }
  const t = S.code.code, text = /^\d+$/.test(t) ? t.slice(0, t.length / 2) + ' ' + t.slice(t.length / 2) : t, ring = $('#ring');
  if (el.textContent !== text) el.textContent = text;
  const left = (S.code.ends - now) / S.code.period * 30;
  $('.t', ring).setAttribute('stroke-dasharray', `${Math.min(30, left).toFixed(1)} 30`); ring.classList.toggle('low', left < 6);
}
setInterval(tick, 250);

export function saidFixed(fixed) {
  const left = urgentCount();
  toast(!fixed ? 'Saved' : left ? `Fixed <span>${left} left</span><button data-act="fix-next">Next one</button>` : 'Fixed. No risky passwords left', fixed ? 8 : 4);
}
