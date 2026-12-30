// Looking after a login: the online breach check, changing a password step by step, and leaving a site.
import { call, checkOnline } from './bridge.js';
import { icon } from './icons.js';
import { ask } from './pages.js';
import { $, S, cur, day, dots, esc, iconBtn, paint, plural, refresh, toast, when } from './state.js';
import { drawDetail, drawList, drawVault, reload, saidFixed } from './vault.js';

/* ---------- online breach check ---------- */
export function checkHTML() {
  const at = Math.max(0, ...S.items.filter(i => !i.deleted && i.type === 'login').map(i => i.checked));
  return `<div class="check"><p>${S.checking ? 'Checking online…' : at ? `Checked ${esc(when(at).replace(/^(Today|Yesterday)/, m => m.toLowerCase()))}` : 'Built-in list only'}</p><button class="btn" data-act="breach" ${S.checking ? 'disabled' : ''}>${at ? 'Check again' : 'Check online…'}</button></div>`;
}
async function check() {
  S.checking = true; if ($('#list')) drawList();
  try {
    const r = await checkOnline();
    S.checking = false; await reload();
    toast(r.leaked ? `${plural(r.leaked, 'login')} with a breached password` : 'No breached passwords found', 6);
  } finally { S.checking = false; if ($('#list')) drawList(); }
}
export function breach(setPref, run) {
  if (S.status.prefs.online) return check();
  ask('Check your passwords online?', 'Each password is scrambled on this Mac, and only the first 5 characters of the result go to Have I Been Pwned. Your passwords, usernames and websites are not sent. The service can see your IP address.', 'Check now', () => run(async () => { await setPref('online', true); await check(); }), 'primary');
}

/* ---------- changing a password ---------- */
export function changeHTML(i, d) {
  const v = S.shown.get('next'), step = (t, p, a) => `<li><div><p>${t}</p>${p ? `<p>${p}</p>` : ''}</div><div class="acts">${a}</div></li>`;
  return `<section class="group change" aria-label="Change this password"><header><h2>Change this password</h2><p>The old one stays in place until you say the new one works.</p></header>
  <div class="next"><output class="secret" aria-label="New password">${v === undefined ? dots : paint(v)}</output>${iconBtn('reveal', v === undefined ? 'eye' : 'hide', `${v === undefined ? 'Show' : 'Hide'} new password`, 'data-key="next"')}<button class="btn" data-act="change-new">${icon('spin')}Try another</button><label><input type="checkbox" id="plain" ${S.plain ? '' : 'checked'}> Symbols</label></div>
  <ol>${i.site ? step('Open the website', d.page ? 'This goes to its password page. Sign in if it asks.' : 'Sign in, then look for Password or Security in your account.', `<button class="btn" data-act="change-open">Open ${esc(i.site)}</button>`) : ''}${step('Paste the current password', '', '<button class="btn" data-act="copy" data-key="pw" data-label="Current password">Copy current</button>')}${step('Paste the new password', '', '<button class="btn" data-act="copy" data-key="next" data-label="New password">Copy new</button>')}</ol>
  <footer><p>Did the website accept it?</p><button class="btn" data-act="change-cancel">Keep the old one</button><button class="btn primary" data-act="change-done">Yes, save it</button></footer></section>`;
}
const begin = async a => { await call('change_begin', { id: S.sel, ...a }); await reload(); };
export const CARE = {
  async fix() { S.plain = false; await begin(); $('.change')?.scrollIntoView({ block: 'nearest' }); $('[data-act=change-open], .change [data-key=pw]')?.focus(); },
  async 'change-new'() { const seen = S.shown.has('next'), id = S.sel; await begin({ fresh: true, plain: !!S.plain }); if (seen) { S.shown.set('next', await call('reveal', { id, field: 'next' })); drawDetail(); } $('[data-act=change-new]')?.focus(); },
  'change-open': () => call('change_open', { id: S.sel }),
  async 'change-cancel'() { await call('change_cancel', { id: S.sel }); await reload(); toast('The old password was kept'); },
  async 'change-done'() { const r = await call('change_done', { id: S.sel }); await reload(); saidFixed(r.fixed); },
  leave, 'leave-stop': async () => { await call('leave_asked', { id: S.sel, on: false }); await reload(); },
};

/* ---------- leaving a site ---------- */
const LEVEL = { easy: 'You can delete this account yourself on the website.', medium: 'You can delete this account yourself, in a few steps.', limited: 'You can delete this account yourself if you live in certain places.', hard: 'This site does not let you delete the account yourself. You have to ask.', impossible: 'This site is known for not deleting accounts. A written request is the best way to try.' };
export const askedHTML = i => i.asked && !i.deleted ? `<div class="group asked"><div><p>Deletion asked for on ${day(i.asked)}</p><p>${Date.now() > i.asked + 45 * 864e5 ? 'An answer was due by' : 'An answer is usually due by'} ${day(i.asked + 45 * 864e5)}.</p></div><button class="btn" data-act="leave-stop">Not any more</button><button class="btn" data-act="delete">Account is gone</button></div>` : '';
async function leave() {
  const i = cur(), l = await call('leave_info', { id: i.id }), d = $('#dialog'); d.className = 'form leave';
  const text = l.difficulty ? LEVEL[l.difficulty] : 'Vault has no page on file for this site. You can ask by email instead.';
  const F = (id, label, inner) => `<div><label for="l-${id}">${label}</label>${inner}</div>`;
  d.innerHTML = `<form novalidate><h2>Delete your ${esc(i.name)} account</h2><p>${text}</p>${l.notes ? `<p class="tip">${esc(l.notes)}</p>` : ''}${l.page ? `<button type="button" class="btn big" data-open>${icon('open')}Open the account page</button>` : ''}
  <details ${l.page && !['hard', 'impossible'].includes(l.difficulty) ? '' : 'open'}><summary>${icon('chev')}Ask by email</summary><div class="stack">${F('to', 'To', `<input class="field" id="l-to" name="to" type="email" value="${esc(l.to)}" placeholder="Look for the address on their privacy page" autocomplete="off" spellcheck="false">`)}${F('body', 'Message', `<textarea class="field" id="l-body" name="body">${esc(l.body)}</textarea>`)}</div><p class="tip">This opens in your mail app. You read it and send it yourself.</p><button class="btn big" data-ok>Open in mail app</button></details>
  <p class="err" role="alert"></p><div class="dialog-acts"><button type="button" class="btn" data-x>Close</button><button type="button" class="btn primary" data-asked>I have asked them</button></div></form>`;
  const go = async f => { $('.err', d).textContent = ''; try { await f(); } catch (e) { $('.err', d).textContent = e.message; } };
  d.onclick = e => {
    if (e.target.closest('[data-x]')) d.close();
    if (e.target.closest('[data-open]')) go(() => call('leave_open', { id: i.id }));
    if (e.target.closest('[data-asked]')) go(async () => { await call('leave_asked', { id: i.id, on: true }); d.close(); await reload(); toast('Noted. The login stays here until the account is gone', 6); });
  };
  d.oninput = () => { $('.err', d).textContent = ''; };
  $('form', d).onsubmit = e => { e.preventDefault(); e.stopPropagation(); const v = Object.fromEntries(new FormData(e.target)); go(() => call('leave_mail', { to: v.to, subject: l.subject, body: v.body })); };
  d.showModal(); $('[data-open], #l-to', d).focus();
}

/** Something changed the vault from outside this window. An open edit is left alone. */
export async function changedOutside() { if (S.edit || S.view === 'import' || $('#dialog').open) return; S.view === 'settings' ? (await refresh(), drawVault()) : await reload(); }
