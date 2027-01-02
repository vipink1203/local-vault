import { call, onChanged, onDropped, onLocked, onShow } from './bridge.js';
import { CARE, breach, changedOutside } from './care.js';
import { drawLock, drawNewMaster, drawProblem, drawSetup, lockStatus, unlock } from './gate.js';
import { icon } from './icons.js';
import { ask, changeMaster, confirmNewMasterKey, drawImport, loadImport, newRecovery, printKey, restoreBackup, runImport, shownRows } from './pages.js';
import { $, S, calm, cur, esc, forget, hush, mark, refresh, rows, toast, win } from './state.js';
import { drawDetail, drawList, drawVault, grabEdit, pickItem, reload, saidFixed, select, suggest } from './vault.js';

/* ---------- which screen ---------- */
async function start() {
  $('#dialog').close(); hush(); forget();
  await lockStatus();
  const s = S.status;
  if (s.mustSetMaster) { S.stage = 'setup'; return drawNewMaster(); }
  if (s.state === 'open') return openVault();
  if (s.state === 'locked') { S.stage = 'locked'; S.turn = 0; S.useKey = false; return drawLock(); }
  S.stage = 'setup';
  if (s.problem) return drawProblem();
  S.setup = { step: 1 }; drawSetup();
}
async function openVault() {
  await lockStatus();
  if (S.status.mustSetMaster) { S.stage = 'setup'; return drawNewMaster(); }
  S.stage = 'vault'; S.view = 'all'; await reload();
}
async function view(v) {
  if (v === 'import') { S.view = v; S.edit = S.gen = null; S.imp = { step: 1 }; S.impFilter = 'all'; return drawImport(); }
  if (S.view === 'import' && S.imp?.step === 2) call('import_cancel');
  S.view = v; S.q = ''; S.filter = 'all'; S.imp = null;
  if (v === 'settings') await refresh();
  const r = rows(); await pickItem(r.some(i => i.id === S.sel) ? S.sel : r[0]?.id);
  drawVault(); $(`[data-view="${CSS.escape(v)}"]`)?.focus({ preventScroll: true });
}
async function goTo(id) { S.view = 'all'; S.filter = 'all'; S.q = ''; await pickItem(id); drawVault(); }
/** After the search or filter changed: keep the chosen item if it is still listed. */
async function narrowed() {
  const r = rows(), keep = r.some(i => i.id === S.sel);
  if (!keep || S.edit) await pickItem(keep ? S.sel : r[0]?.id);
  drawList(); drawDetail();
}

/* ---------- actions ---------- */
const NEW_GEN = { mode: 'chars', len: 20, words: 5, digits: true, symbols: true };
const ACT = {
  async lock() { await call('lock'); await start(); },
  touch: () => unlock(() => call('unlock_touch'), openVault),
  'use-key'() { S.useKey = !S.useKey; S.turn = 0; drawLock(); },
  peek(b) { const f = $('#' + b.dataset.for), show = f.type === 'password'; f.type = show ? 'text' : 'password'; b.innerHTML = icon(show ? 'hide' : 'eye'); b.ariaLabel = b.title = show ? 'Hide password' : 'Show password'; f.focus(); },
  async reveal(b) {
    const k = b.dataset.key, id = S.sel;
    if (S.shown.has(k)) S.shown.delete(k); else { const v = await call('reveal', { id, field: k }); if (S.sel !== id) return; S.shown.set(k, v ?? ''); }
    drawDetail(); $(`#detail [data-act=reveal][data-key="${k}"]`)?.focus();
  },
  async copy(b) {
    await call('copy', { id: S.sel, field: b.dataset.key }); const what = esc(b.dataset.label), n = S.status.prefs.clip;
    n ? toast('', n, x => `${what} copied <span>Clears in ${x}s</span>`) : toast(`${what} copied`);
  },
  async fav() { await call('fav', { id: S.sel }); await reload(); $('[data-act=fav]')?.focus(); },
  async edit() { const id = S.sel, e = await call('edit', { id }); if (S.sel !== id) return; S.shown.clear(); S.edit = e; S.gen = null; S.editErr = S.siteWarn = ''; drawDetail(); $('#e-name').focus(); },
  new() {
    if (['deleted', 'settings', 'import'].includes(S.view)) S.view = 'all';
    S.edit = { type: ['card', 'note'].includes(S.view) ? S.view : 'login', name: '', folder: S.view.startsWith('f:') ? S.view.slice(2) : '' };
    S.shown.clear(); S.gen = null; S.editErr = S.siteWarn = ''; drawVault(); $('#e-name').focus();
  },
  async cancel() { await pickItem(S.sel); drawDetail(); $('.items', win)?.focus(); },
  async gen() { grabEdit(); S.gen = S.gen ? null : { ...NEW_GEN }; if (S.gen) await suggest(true); else drawDetail(); },
  'gen-new'() { return suggest(); },
  'gen-use'() { grabEdit(); S.edit.pw = S.gen.value; S.gen = null; drawDetail(); $('#e-pw').focus(); },
  ...CARE, breach: () => breach(setPref, run), 'ask-fill': () => call('ask_fill'), 'show-extension': () => call('show_extension'),
  async 'fix-next'() { hush(); S.view = 'all'; S.filter = 'all'; S.q = ''; await pickItem(rows()[0]?.id); drawVault(); },
  async delete() { const i = cur(), r = rows(), at = r.indexOf(i); await call('delete', { id: i.id }); S.undo = i.id; await reload((r[at + 1] || r[at - 1])?.id); toast(`<span class="cut">${esc(i.name)}</span>deleted<button data-act="undo">Undo</button>`, 6); },
  async undo() { hush(); await call('restore', { id: S.undo }); await reload(S.undo); },
  async restore() { const i = cur(); await call('restore', { id: i.id }); await reload(); toast(`<span class="cut">${esc(i.name)}</span>restored`); },
  purge() { const i = cur(); ask(`Delete ${i.name} forever?`, 'You cannot undo this. It will still be in older backups.', 'Delete forever', async () => { await call('purge', { id: i.id }); await reload(); }); },
  open: () => call('open', { id: S.sel }),
  async 'notice-ok'() { await call('notice_ok'); await refresh(); drawList(); $('.items', win).focus(); },
  async backup(b) { b.disabled = true; try { await call('backup_now'); } finally { await refresh(); if (S.view === 'settings') drawVault(); } toast('Backup saved and checked'); },
  'restore-backup': () => restoreBackup(openVault), 'change-master': changeMaster, 'new-recovery': newRecovery,
  print: () => printKey(S.setup.key),
  'imp-cancel'() { return view('all'); }, 'imp-file': () => loadImport(), 'imp-run'(b) { b.disabled = true; return runImport(); },
  async 'imp-del'() { await call('import_delete'); S.imp.deleted = true; drawImport(); },
  'imp-finish'() { call('import_cancel'); return view('all'); },
  async 'start-import'() { await openVault(); await view('import'); }, 'start-empty': openVault,
};
/** Changes one setting. Kept here at once, so a second quick change does not undo the first. */
async function setPref(k, v) {
  const was = S.status.prefs[k]; S.status.prefs[k] = v;
  try { await call('set_prefs', { prefs: S.status.prefs }); } catch (e) { S.status.prefs[k] = was; throw e; } finally { if (S.stage === 'vault') await refresh(); }
}
/** Runs something that talks to the vault, and says so plainly when it fails. */
async function run(f) {
  try { await f(); } catch (e) {
    if (e?.code === 'locked') return start();
    if (e?.code === 'cancelled') return;
    toast(esc(e?.message || 'Something went wrong. Nothing was changed.'), 6);
  }
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('button, [data-item], input[data-act]'); if (!b || b.closest('dialog') || b.disabled) return; const d = b.dataset;
  run(async () => {
    if (d.act === 'imp-all') { shownRows().forEach(r => { r.on = b.checked; }); drawImport(); }
    else if (d.act) await ACT[d.act](b);
    else if (d.view) await view(d.view);
    else if (d.filter) { S.filter = d.filter; await narrowed(); $(`[data-filter="${d.filter}"]`).focus(); }
    else if (d.impfilter) { S.impFilter = d.impfilter; drawImport(); $(`[data-impfilter="${d.impfilter}"]`).focus(); }
    else if (d.item) await select(d.item, true);
    else if (d.goto) await goTo(d.goto);
    else if (d.switch) {
      await setPref(d.switch, !S.status.prefs[d.switch]); b.setAttribute('aria-checked', S.status.prefs[d.switch]);
      if (['fill', 'browser', 'online'].includes(d.switch)) { drawVault(); $(`[data-switch=${d.switch}]`).focus(); }
    }
    else if (d.gen === 'mode') { S.gen.mode = d.v; grabEdit(); await suggest(true); $(`[data-gen=mode][data-v=${d.v}]`)?.focus(); }
    else if (d.type) { grabEdit(); S.edit.type = d.type; S.gen = null; drawDetail(); $(`[data-type=${d.type}]`).focus(); }
  });
});
let typing = 0;
document.addEventListener('input', e => {
  const t = e.target, d = t.dataset;
  if (t.id === 'mp' || t.id === 'rkey') { S.turn = t.value ? (S.turn || 0) + 18 : 0; if (!calm.matches) $('.dial-ring').style.transform = `rotate(${S.turn}deg)`; t.removeAttribute('aria-invalid'); if (!$('#mp-err').dataset.caps) $('#mp-err').textContent = ''; }
  else if (t.id === 'q') { S.q = t.value; run(narrowed); }
  else if (t.id === 's1') {
    const turn = ++typing;
    run(async () => { const st = await call('strength', { password: t.value, master: true }), b = $('#s1bar'); if (turn !== typing || !b) return; b.style.setProperty('--v', st.v); b.classList.toggle('low', st.low); $('span', b).textContent = t.value && st.low ? 'Too weak' : st.label; });
  }
  else if (t.id === 'e-url' || t.id === 'e-name') {
    grabEdit(); S.edit.site = ''; $('#e-mark').innerHTML = mark(S.edit, true);
    if (t.id === 'e-url') { const turn = ++typing; run(async () => { const k = await call('imitates', { site: t.value }); if (turn === typing && $('#site-warn')) { S.siteWarn = k ? `Check this address. It looks like ${esc(k)}, but it is a different site.` : ''; $('#site-warn').innerHTML = S.siteWarn; } }); }
  }
  else if (d.gen === 'len') { S.gen[S.gen.mode === 'words' ? 'words' : 'len'] = +t.value; run(() => suggest()); }
  else if (d.gen) { S.gen[d.gen] = t.checked; run(() => suggest()); }
});
document.addEventListener('change', e => {
  const t = e.target, d = t.dataset;
  if (t.id === 'plain') { S.plain = !t.checked; run(async () => { await CARE['change-new'](); $('#plain')?.focus(); }); }
  if (d.pref) run(async () => { await setPref(d.pref, isNaN(t.value) ? t.value : +t.value); t.value = S.status.prefs[d.pref]; });
  if (d.row) { S.imp.rows[d.row].on = t.checked; drawImport(); $(`[data-row="${d.row}"]`)?.focus(); }
  if (d.choice) S.imp.rows[d.choice].both = t.value === 'both';
  if (t.id === 'e-folder' && t.value === '+') { grabEdit(); S.edit.folder = ''; S.edit.newFolder = true; drawDetail(); $('#e-folder').focus(); }
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const id = e.target.id, a = $('#s1')?.value, same = () => a === $('#s2').value;
  if (id === 'unlock') {
    if (S.status.off && !S.useKey) return;
    const pw = $(S.useKey ? '#rkey' : '#mp').value;
    if (!pw) return drawLock(S.useKey ? 'Enter your recovery key.' : 'Enter your master password.');
    unlock(() => S.useKey ? call('unlock_recovery', { key: pw }) : call('unlock', { password: pw }), openVault);
  }
  if (id === 'setup1') run(async () => { if (!same()) return drawSetup('The two passwords do not match.'); try { S.setup = { step: 2, key: await call('setup_begin', { password: a }) }; drawSetup(); } catch (x) { drawSetup(x.message); } });
  if (id === 'setup2') run(async () => { const b = $('.primary', e.target); b.disabled = true; b.textContent = 'Encrypting…'; try { await call('setup_finish', { last: $('#rk').value }); S.setup = { step: 3 }; $('#print').innerHTML = ''; drawSetup(); } catch (x) { drawSetup(x.message); } });
  if (id === 'newmaster') run(async () => { if (!same()) return drawNewMaster('The two passwords do not match.'); let key; try { key = await call('set_master', { new: a }); } catch (x) { if (x.code === 'locked') throw x; return drawNewMaster(x.message); } confirmNewMasterKey(key, openVault); });
  if (id === 'edit') run(async () => {
    grabEdit(); const { newFolder, site, ...item } = S.edit;
    try {
      const r = await call('save', { item }), fresh = !item.id;
      if (fresh) { S.filter = 'all'; S.q = ''; }
      S.edit = null; await reload(r.id);
      if (S.sel !== r.id) { S.view = 'all'; S.filter = 'all'; await reload(r.id); }
      saidFixed(r.fixed);
    } catch (x) { if (x.code !== 'invalid') throw x; S.editErr = x.message; drawDetail(); $(/name/.test(x.message) ? '#e-name' : '#e-totp')?.focus(); $('#e-err').scrollIntoView({ block: 'nearest' }); }
  });
});
for (const t of ['keydown', 'keyup']) document.addEventListener(t, e => {
  const n = $('#mp-err'); if (!n || S.useKey || S.status.off || !e.getModifierState) return;
  if (e.getModifierState('CapsLock')) { n.textContent = 'Caps Lock is on.'; n.dataset.caps = '1'; } else if (n.dataset.caps) { n.textContent = ''; delete n.dataset.caps; }
});
document.addEventListener('keydown', e => {
  const cmd = e.metaKey, open = S.stage === 'vault', dialog = $('#dialog').open;
  if (cmd && e.key === 'l' && open) { e.preventDefault(); run(ACT.lock); }
  if (dialog) return;
  if (cmd && e.key === 'f' && $('#q')) { e.preventDefault(); $('#q').select(); }
  if (cmd && e.key === 'n' && open) { e.preventDefault(); ACT.new(); }
  if (cmd && e.key === ',' && open) { e.preventDefault(); run(() => view('settings')); }
  if (e.key === 'Escape' && S.edit) run(ACT.cancel);
  if (['ArrowDown', 'ArrowUp'].includes(e.key) && e.target.matches('.items, #q')) {
    e.preventDefault(); const r = rows(), at = r.findIndex(i => i.id === S.sel), n = r[Math.max(0, Math.min(r.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (n && n.id !== S.sel) run(() => select(n.id, e.target.matches('.items')));
  }
});
// The browser menu has nothing useful outside text, and its Reload would throw away an edit.
document.addEventListener('contextmenu', e => { if (!e.target.closest('input, textarea, .pre, .secret, .keybox')) e.preventDefault(); });
for (const t of ['dragover', 'drop']) document.addEventListener(t, e => e.preventDefault());
let last = 0;
for (const t of ['pointermove', 'keydown', 'pointerdown', 'wheel']) document.addEventListener(t, () => { if (S.stage === 'vault' && performance.now() - last > 5000) { last = performance.now(); call('active'); } }, { passive: true });

onLocked(() => { if (S.stage !== 'locked') start(); });
onChanged(() => run(async () => { if (S.stage === 'vault') await changedOutside(); }));
// An edit or an import that is under way stays on screen.
onShow(id => run(async () => { if (S.stage === 'vault' && !S.edit && !S.imp && !$('#dialog').open) { await refresh(); await goTo(id); $(`[data-item="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }); } }));
// Coming back from System Settings: show whether macOS allows filling now.
addEventListener('focus', () => { if (S.stage === 'vault' && S.view === 'settings' && !$('#dialog').open) run(async () => { const was = S.status.mayFill; await refresh(); if (S.status.mayFill !== was) drawVault(); }); });
onDropped(() => { if (S.view === 'import' && S.imp?.step === 1) run(() => loadImport(true)); });
start();
