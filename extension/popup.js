import { call } from './bridge.js';
import { icon, warnMark } from './icons.js';
import { ask } from './page.js';
import { $, esc, iconBtn, mark, paint, toast, win } from './state.js';

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const url = tab?.url || '', web = /^https?:/.test(url);
const EVERY = { origins: ['https://*/*'] };
/** P is what Vault says about this page, L what the page looks like, ALL the list without passwords. */
let P = null, L = {}, ALL = null, recent = [], busy = false, jobs = 0, auto = false;
const V = { pane: 'vault', tab: 'site', q: '', gen: { mode: 'chars', len: 20, words: 5, digits: true, symbols: true }, add: null };
/** The offer to fill without a click shows by itself once. Settings keeps it after that. */
const offered = () => auto || !!localStorage.offered;

const port = chrome.runtime.connect();
/** Hands a job to worker.js, which finishes it even after this popup is closed. */
const job = (op, v) => new Promise((yes, no) => {
  const n = ++jobs;
  port.onMessage.addListener(r => { if (r.n === n) yes(r); });
  port.onDisconnect.addListener(() => { void chrome.runtime.lastError; no({ message: 'The extension was updated. Quit the browser, open it again, then try once more.' }); });
  port.postMessage({ n, op, tab: tab.id, ...v });
});

/* ---------- pieces ---------- */
const btn = (act, l, main, id = '') => `<button type="button" class="btn ${main ? 'primary' : ''}" data-do="${act}" ${id && `data-id="${id}"`}>${l}</button>`;
const say = (t, p, acts = '', ic = 'alert') => `<div class="say"><span class="mark">${icon(ic)}</span><h2>${t}</h2><p>${p}</p>${acts && `<div class="acts">${acts}</div>`}</div>`;
const box = (look, t, p, acts = '') => `<div class="alert ${look}">${look === 'plain' ? icon('check', 20) : warnMark(20)}<div><h2>${t}</h2><p>${p}</p>${acts && `<div class="alert-acts">${acts}</div>`}</div></div>`;
const near = () => P?.kind === 'near';
const fits = id => P?.rows?.some(r => r.id === id);
/** One item. `fill` adds the button, on rows that belong to this page. */
const one = (i, fill, note) => `<li class="one"><button type="button" class="go" data-do="pick" data-id="${esc(i.id)}">${mark(i)}<span><span class="n">${esc(i.name)}</span><span class="u">${note || esc(i.user || { card: 'Card', note: 'Secure note' }[i.type] || 'No username')}</span></span></button>${fill ? btn('fill', near() ? 'Fill anyway' : 'Fill', 0, esc(i.id)) : ''}${i.type === 'login' ? iconBtn('', 'copy', `Copy password for ${i.name}`, `data-do="copy" data-id="${esc(i.id)}" data-key="pw"`) : ''}${iconBtn('', 'more', `More for ${i.name}`, `data-do="menu" data-id="${esc(i.id)}" aria-haspopup="menu"`)}</li>`;
const list = (rows, fill, note) => `<ul>${rows.map(r => one(r, fill, note?.(r))).join('')}</ul>`;
const loading = () => `<div class="wait">${say('Looking in your vault', 'This takes a moment.', '', 'key')}</div>`;

/* ---------- this page ---------- */
function siteHTML() {
  if (P.kind === 'text') return say(esc(P.title), esc(P.text), '', P.good ? 'check' : 'alert');
  const w = esc(P.where || ''), r = P.rows?.[0], changing = L.fresh && P.kind === 'match' && P.rows.find(x => x.changing);
  const acts = `${changing ? btn('change', 'Fill the new password', 1, esc(changing.id)) : ''}${L.fresh && !changing ? btn('make', 'Fill a new strong password and save it') : ''}${L.typed ? btn('save', 'Save the login typed on this page') : ''}`;
  const more = acts ? `<div class="page-acts">${acts}</div>` : '';
  const offer = !auto && !localStorage.declined && P.kind !== 'fake' ? box('plain', 'Fill logins without a click?', 'Vault can fill a login page as soon as it opens. Your browser will ask for access to all https sites, because any of them can have a login page.', btn('auto-on', 'Turn on', 1) + btn('auto-no', 'Not now')) : '';
  if (offer) localStorage.offered = '1';
  return {
    match: () => `${offer}<h3>${P.rows.length > 1 ? 'Choose a login for' : 'Your login for'} ${w}</h3>${list(P.rows, true)}${more}`,
    near: () => `${box('amber', 'Is this the same site?', `This page is ${w}. Your login was saved for a different address, ${esc(r.site)}. Someone else may run this one.`)}${list(P.rows, true)}${more}`,
    none: () => `${offer}${say(`No login for ${w}`, 'Nothing in your vault is saved for this site.', acts ? '' : btn('add', 'Add a login'), 'key').replace('class="say"', `class="say" style="height:${offer || more ? 'auto;padding:32px 24px 20px' : '100%'}"`)}${more}`,
    fake: () => box('red', `This is not ${esc(P.real)}`, `The address is ${w}. It is made to look like the real one. Nothing was filled. Do not type your password here.`, btn('real', `Open the real ${esc(P.real)}`)),
    plain: () => box('amber', 'This page is not encrypted', `${w} sends what you type as plain text, so Vault does not fill it.`),
  }[P.kind]();
}

/* ---------- lists ---------- */
function listHTML() {
  if (!ALL) return loading();
  const q = V.q.trim().toLowerCase();
  if (q) { const r = ALL.filter(i => [i.name, i.user, i.site].some(t => t.toLowerCase().includes(q))); return r.length ? list(r) : say('No matches', 'Try part of the name or the username.', '', 'search'); }
  const r = { all: () => ALL, fav: () => ALL.filter(i => i.fav), recent: () => recent.map(id => ALL.find(i => i.id === id)).filter(Boolean) }[V.tab]();
  return r.length ? list(r) : { all: say('Your vault is empty', 'Add a login here, or import your passwords in Vault.', btn('add', 'Add a login'), 'key'), fav: say('No favorites yet', 'Open an item in Vault and press its star.', '', 'star'), recent: say('Nothing used yet', 'Logins you fill or copy are listed here until you quit Vault.', '', 'clock') }[V.tab];
}
const GROUPS = [['Found in a breach', i => i.breached, 'Change this password first'], ['Weak', i => i.weak && !i.breached, 'Easy to guess'], ['Used more than once', i => i.reused && !i.breached && !i.weak, 'Shared with another login']];
function alertsHTML() {
  if (!ALL) return loading();
  const g = GROUPS.map(([t, f, n]) => [t, ALL.filter(f), n]).filter(x => x[1].length);
  return g.length ? g.map(([t, r, n]) => `<h3>${t}<b>${r.length}</b></h3>${list(r, false, i => i.user ? `${esc(i.user)} · ${n}` : n)}`).join('') : say('Nothing to fix', 'Vault found no weak, reused or breached passwords.', '', 'check');
}

/* ---------- generator, adding, settings ---------- */
function genHTML() {
  const g = V.gen, words = g.mode === 'words';
  return `<div class="pane"><h2>Password generator</h2><div class="gen"><output class="secret" id="gen-out" aria-label="Suggested password">${paint(g.value || '')}</output><div class="bar ${g.low ? 'low' : ''}" id="gen-bar" style="--v:${g.v || 0}"><i></i><span>${g.label || ''}</span></div>
  <div class="gen-bar"><span class="seg" role="group" aria-label="Password style"><button type="button" data-mode="chars" aria-pressed="${!words}">Characters</button><button type="button" data-mode="words" aria-pressed="${words}">Words</button></span></div>
  <div class="gen-bar"><label>Length <input type="range" data-gen="${words ? 'words' : 'len'}" min="${words ? 4 : 12}" max="${words ? 9 : 40}" value="${words ? g.words : g.len}"><span class="num" id="gen-num">${words ? g.words : g.len}</span></label></div>
  ${words ? '' : `<div class="gen-bar"><label><input type="checkbox" data-gen="digits" ${g.digits ? 'checked' : ''}> Numbers</label><label><input type="checkbox" data-gen="symbols" ${g.symbols ? 'checked' : ''}> Symbols</label></div>`}</div>
  <div class="two">${btn('gen-new', `${icon('spin')}Try another`)}${btn('gen-copy', 'Copy', 1)}</div></div>`;
}
const options = g => ({ words: g.mode === 'words' ? g.words : null, len: g.len, digits: g.digits, symbols: g.symbols });
let genTurn = 0;
async function suggest() {
  const turn = ++genTurn, r = await call('generate', { options: options(V.gen) });
  if (turn !== genTurn) return;
  Object.assign(V.gen, r);
  const o = $('#gen-out'), b = $('#gen-bar'); if (!o) return;
  o.innerHTML = paint(r.value); $('#gen-num').textContent = V.gen.mode === 'words' ? V.gen.words : V.gen.len;
  b.style.setProperty('--v', r.v); b.classList.toggle('low', r.low); $('span', b).textContent = r.label;
}
const field = (k, l, x = '') => `<label class="lab" for="a-${k}">${l}</label><input class="field" id="a-${k}" value="${esc(V.add[k])}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" ${x}>`;
const addHTML = () => `<div class="pane"><h2>${iconBtn('', 'back', 'Back', 'data-do="back"')}Add a login</h2><form id="add">${field('site', 'Website', 'placeholder="example.com"')}${field('user', 'Username')}<label class="lab" for="a-pw">Password</label><div class="pw"><input class="field secret" id="a-pw" type="${V.add.show ? 'text' : 'password'}" value="${esc(V.add.pw)}" autocomplete="new-password" spellcheck="false"><div class="acts">${iconBtn('', 'dice', 'Make a strong password', 'data-do="add-gen"')}${iconBtn('', V.add.show ? 'hide' : 'eye', V.add.show ? 'Hide password' : 'Show password', 'data-do="add-show"')}</div></div><p class="err" role="alert">${esc(V.add.err || '')}</p><button class="btn primary big">Save</button></form></div>`;
const settingsHTML = () => `<div class="pane"><h2>Settings</h2><div class="group"><div class="row set"><div><p>Fill without a click</p><p>Fills a login page as it opens. Needs access to all https sites.</p></div><button class="switch" role="switch" aria-checked="${auto}" aria-label="Fill without a click" data-do="${auto ? 'auto-off' : 'auto-on'}"></button></div></div>
  <div class="group"><div class="row set"><div><p>Lock Vault</p><p>Your master password or Touch ID opens it again.</p></div>${btn('lock', 'Lock now')}</div></div>
  <p class="meta">Everything else is in Vault’s own settings. Extension ${esc(chrome.runtime.getManifest().version)}</p></div>`;

/* ---------- the window ---------- */
/** Takes the whole window, because nothing else works until it is dealt with. */
const BARE = {
  locked: () => say('Vault is locked', 'Unlock it in its own window, then come back here.', btn('open', 'Open Vault', 1), 'lock'),
  closed: () => say('Vault is not open', 'Open the app, then come back here.', btn('open', 'Open Vault', 1), 'lock'),
  missing: () => say('Not connected yet', 'In the Vault app, open Settings and turn on Browser extension.'),
  wait: loading,
  slow: () => say('Vault did not answer', 'It may be waiting for you in its own window. Look there, then try again.', btn('open', 'Open Vault') + btn('again', 'Try again', 1)),
  update: () => say('Update available', 'Takes a second. Then click the button again.', btn('update', 'Update', 1), 'key'),
};
const TABS = [['site', 'This site'], ['all', 'All items'], ['fav', 'Favorites'], ['recent', 'Recent']];
const DOCK = [['vault', 'Vault', 'key'], ['generator', 'Generator', 'dice'], ['alerts', 'Alerts', 'bell'], ['settings', 'Settings', 'gear']];
function draw() {
  closeMenu();
  if (BARE[P.kind]) {
    win.className = 'pop bare'; win.innerHTML = `<div id="body">${BARE[P.kind]()}</div>`; $('.primary', win)?.focus({ preventScroll: true });
  } else {
    if (!$('#q')) {
      win.className = 'pop';
      win.innerHTML = `<header class="pop-top"><div class="search">${icon('search')}<input id="q" type="search" placeholder="Search" aria-label="Search your vault" autocomplete="off" spellcheck="false"></div><button type="button" class="btn" data-do="open" title="Open the Vault app">Vault ${icon('open', 14)}</button>${iconBtn('', 'plus', 'Add a login', 'data-do="add"')}</header>
        <div class="filters" role="group" aria-label="Show">${TABS.map(([k, l]) => `<button type="button" data-tab="${k}">${l}</button>`).join('')}</div><div id="body"></div><nav class="dock" aria-label="Vault">${DOCK.map(([k, l, i]) => `<button type="button" data-pane="${k}">${icon(i, 18)}${l}</button>`).join('')}</nav>`;
      $('#q').focus({ preventScroll: true });
    }
    const lists = V.pane === 'vault' && !V.q.trim();
    for (const b of win.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', lists && b.dataset.tab === V.tab);
    for (const b of win.querySelectorAll('[data-pane]')) b.toggleAttribute('aria-current', b.dataset.pane === (V.pane === 'add' ? 'vault' : V.pane));
    const n = ALL?.filter(i => i.breached || i.weak).length, a = $('[data-pane=alerts]');
    $('b', a)?.remove(); if (n) a.insertAdjacentHTML('beforeend', `<b aria-label="${n} to fix">${n > 99 ? '99+' : n}</b>`);
    $('#body').innerHTML = { add: addHTML, generator: genHTML, alerts: alertsHTML, settings: settingsHTML, vault: () => V.q.trim() || V.tab !== 'site' ? listHTML() : siteHTML() }[V.pane]();
  }
  $('#live').textContent = $('#body :is(h2, h3)')?.textContent || '';
}
const show = p => { P = p; if (p.kind === 'text') { V.pane = 'vault'; V.tab = 'site'; V.q = ''; if ($('#q')) $('#q').value = ''; } draw(); };
function failed(e) {
  if (['slow', 'busy'].includes(e.code)) return show({ kind: 'slow' });
  if (['locked', 'closed', 'missing'].includes(e.code)) return show({ kind: e.code });
  const m = e.message || 'Something went wrong. Try again.';
  if (P && !BARE[P.kind] && $('#q')) toast(esc(m), 5); else show({ kind: 'text', title: 'Nothing was filled', text: m });
}

/* ---------- loading ---------- */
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
async function loadAll() {
  const rows = []; let from = 0, r;
  do { r = await call('all', { from }); rows.push(...r.rows); from = r.next; } while (from);
  recent = r.recent; ALL = rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  // Drawing again would take the keyboard away from a form, and only these show the list.
  const typing = ['generator', 'settings', 'add'].includes(V.pane) || V.pane === 'vault' && V.tab === 'site' && !V.q.trim();
  if (!typing) return draw();
  const n = ALL.filter(i => i.breached || i.weak).length, a = $('[data-pane=alerts]');
  if (a && n && !$('b', a)) a.insertAdjacentHTML('beforeend', `<b aria-label="${n} to fix">${n > 99 ? '99+' : n}</b>`);
}
async function look() {
  P = await call('find', { url });
  L = ['match', 'near', 'none'].includes(P.kind) ? (await ask(tab.id, url, 'look')).reduce((a, r) => ({ pws: (a.pws || 0) + r.pws, typed: a.typed || r.typed, fresh: a.fresh || r.fresh, login: a.login || r.login, code: a.code || r.code, begun: a.begun || r.begun }), {}) : {};
}
async function load() {
  if (await outdated()) return show({ kind: 'update' });
  auto = await chrome.permissions.contains(EVERY);
  if (!web) { V.tab = 'all'; P = { kind: 'text', title: 'Nothing to fill here', text: 'Open a website’s login page first.' }; await loadAll(); return; }
  // Old news is not worth waiting for.
  const l = await Promise.race([job('last', { url }), new Promise(r => setTimeout(r, 1500, {}))]);
  if (l.err) return failed(l.err); if (l.view) { show(l.view); return loadAll(); }
  await look();
  if (sure()) return ACT.fill();
  draw(); await loadAll();
}

/* ---------- actions ---------- */
const work = op => async b => {
  const r = await job(op, { url, id: b?.dataset.id || P.rows?.[0]?.id, near: near() });
  if (r.err) throw r.err;
  if (r.view) show(r.view); else if (offered()) close(); else { draw(); await loadAll(); }
};
const item = id => ALL?.find(i => i.id === id) || P.rows?.find(i => i.id === id);
const copied = (what, n) => toast(`${what} copied${n ? ` <span>Clears in ${n} seconds</span>` : ''}`, 3);
const back = () => { V.pane = 'vault'; draw(); };
const ACT = {
  fill: work('fill'), change: work('change'), save: work('save'), make: work('make'),
  async open() { await call('open'); close(); },
  update() { chrome.runtime.reload(); },
  async again() { show({ kind: 'wait' }); await load(); },
  async real() { await chrome.tabs.create({ url: 'https://' + P.real }); close(); },
  /** The large part of a row: fill here when it belongs here, otherwise go to its website. */
  pick(b) {
    const i = item(b.dataset.id);
    if (V.pane === 'alerts') return ACT.show(b);
    if (fits(i.id)) return near() ? menu(b.parentElement.querySelector('[data-do=menu]')) : ACT.fill(b);
    return i.site ? ACT.visit(b) : ACT.show(b);
  },
  async visit(b) { const r = await call('address', { id: b.dataset.id }); await chrome.tabs.create({ url: r.url }); close(); },
  async show(b) { await call('show', { id: b.dataset.id }); close(); },
  async copy(b) { const k = b.dataset.key, r = await call('copy', { id: b.dataset.id, field: k }); closeMenu(); copied({ pw: 'Password', user: 'Username', code: 'Code' }[k], r.clip); },
  menu: b => menu(b),
  async add() {
    const t = web ? (await ask(tab.id, url, 'read')).find(r => r.pw) || (await ask(tab.id, url, 'user'))[0] : null;
    V.add = { site: P.where && !['fake', 'plain'].includes(P.kind) ? P.where : '', user: t?.user || '', pw: t?.pw || '', show: false };
    V.pane = 'add'; draw(); $(V.add.site ? V.add.user ? '#a-pw' : '#a-user' : '#a-site').focus();
  },
  back,
  async 'add-gen'() { keep(); V.add.pw = (await call('generate', { options: { words: null, len: 20, digits: true, symbols: true } })).value; V.add.show = true; draw(); $('#a-pw').focus(); },
  'add-show'() { keep(); V.add.show = !V.add.show; draw(); $('[data-do=add-show]').focus(); },
  'gen-new': suggest,
  async 'gen-copy'() { copied('Password', (await call('copy_text', { text: V.gen.value })).clip); },
  // Asked first thing, because the browser only allows it right after a click. Its question may close this popup; worker.js does the rest.
  async 'auto-on'() { auto = await chrome.permissions.request(EVERY); if (auto) toast('Logins now fill by themselves'); draw(); $('.switch', win)?.focus(); },
  async 'auto-off'() { await chrome.permissions.remove(EVERY); auto = false; localStorage.declined = '1'; draw(); $('.switch', win)?.focus(); },
  'auto-no'() { localStorage.declined = '1'; draw(); $('#q').focus(); },
  async lock() { await call('lock'); show({ kind: 'locked' }); },
};
const keep = () => { for (const k of ['site', 'user', 'pw']) V.add[k] = $('#a-' + k).value; };
async function act(k, b) { if (busy || !Object.hasOwn(ACT, k)) return; busy = true; try { await ACT[k](b); } catch (e) { failed(e); } finally { busy = false; } }

function closeMenu() { const m = $('.menu', win); if (!m) return false; $('.one.on', win)?.classList.remove('on'); m.remove(); return true; }
function menu(b) {
  const row = b.closest('.one'), was = row.classList.contains('on'); closeMenu(); if (was) return;
  const i = item(b.dataset.id), it = (act, l, ic, key = '') => `<button type="button" role="menuitem" data-do="${act}" data-id="${esc(i.id)}" ${key && `data-key="${key}"`}>${icon(ic)}${l}</button>`, login = i.type === 'login';
  const m = document.createElement('div'); m.className = 'menu'; m.role = 'menu'; m.ariaLabel = i.name;
  m.innerHTML = `${fits(i.id) ? it('fill', near() ? 'Fill anyway' : 'Fill on this page', 'key') : ''}${login && i.site ? it('visit', 'Open the website', 'open') : ''}${login && i.user ? it('copy', 'Copy username', 'copy', 'user') : ''}${login ? it('copy', 'Copy password', 'copy', 'pw') : ''}${i.totp ? it('copy', 'Copy one-time code', 'clock', 'code') : ''}${it('show', 'Show in Vault', 'lock')}`;
  win.append(m); row.classList.add('on');
  const at = b.getBoundingClientRect(), up = at.bottom + m.offsetHeight + 8 > innerHeight;
  m.classList.toggle('up', up); m.style.top = `${up ? Math.max(8, at.top - m.offsetHeight - 4) : at.bottom + 4}px`;
  $('button', m).focus();
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('button'), d = b?.dataset;
  if (!e.target.closest('.menu') && d?.do !== 'menu' && closeMenu() && !b) return;
  if (!b) return;
  if (d.do) act(d.do, b);
  else if (d.tab) { V.pane = 'vault'; V.tab = d.tab; V.q = $('#q').value = ''; draw(); }
  else if (d.pane) { V.pane = d.pane; V.q = $('#q').value = ''; draw(); if (d.pane === 'generator') suggest().catch(failed); }
  else if (d.mode) { V.gen.mode = d.mode; draw(); $(`[data-mode=${d.mode}]`).focus(); suggest().catch(failed); }
});
document.addEventListener('input', e => {
  const t = e.target, g = t.dataset.gen;
  if (t.id === 'q') { V.q = t.value; V.pane = 'vault'; draw(); $('#body').scrollTop = 0; }
  else if (g) { V.gen[g] = t.type === 'checkbox' ? t.checked : +t.value; suggest().catch(failed); }
});
document.addEventListener('submit', async e => {
  e.preventDefault(); if (busy) return; keep(); busy = true;
  const a = V.add, site = a.site.trim();
  try {
    // The page's own address when it is the same one, because that one can have an unusual port.
    const r = await call('save', { url: site === P.where ? url : /^[a-z]+:\/\//i.test(site) ? site : `https://${site}`, user: a.user.trim(), pw: a.pw });
    V.add = null; V.pane = 'vault'; V.tab = web && site === P.where ? 'site' : 'all';
    if (web) await look(); else P = { kind: 'text', title: 'Nothing to fill here', text: 'Open a website’s login page first.' };
    draw(); toast(r.new ? 'Login saved' : `Password updated for ${esc(r.name)}`); await loadAll();
  } catch (x) { if (x.code !== 'invalid') failed(x); else { V.add.err = x.message; draw(); $(a.pw ? '#a-site' : '#a-pw').focus(); } } finally { busy = false; }
});
document.addEventListener('keydown', e => {
  const m = $('.menu', win), t = e.target, step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (e.key === 'Escape') {
    // Otherwise Escape closes the whole popup, as it does everywhere in the browser.
    const from = $('.one.on [data-do=menu]', win);
    if (closeMenu()) { e.preventDefault(); from?.focus(); } else if (V.pane === 'add') { e.preventDefault(); back(); }
    return;
  }
  if (m && step) { e.preventDefault(); const b = [...m.querySelectorAll('button')]; b[(b.indexOf(document.activeElement) + step + b.length) % b.length].focus(); return; }
  if (V.pane !== 'vault') return;
  const rows = [...win.querySelectorAll('.one .go')];
  // A login for another address is never one Enter away.
  if (e.key === 'Enter' && t.id === 'q' && rows[0]) { e.preventDefault(); if (!near() || !fits(rows[0].dataset.id)) act('pick', rows[0]); }
  if (step && rows.length && (t.id === 'q' || t.closest('.one'))) {
    e.preventDefault(); const at = t.id === 'q' ? -1 : rows.indexOf(t.closest('.one').querySelector('.go')), n = at + step;
    if (n < 0) $('#q').focus(); else rows[Math.min(n, rows.length - 1)].focus();
  }
});
load().catch(failed);
