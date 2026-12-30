import { call, importDropped } from './bridge.js';
import { icon } from './icons.js';
import { $, S, esc, plural, toast, when, win } from './state.js';
import { reload, sideHTML } from './vault.js';

/* ---------- settings ---------- */
export function settingsHTML() {
  const p = S.status.prefs, b = S.status.backup;
  const sel = (k, opts, label) => `<select class="field select" data-pref="${k}" aria-label="${label}">${opts.map(([v, l]) => `<option value="${v}" ${String(p[k]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const row = (t, d, c) => `<div class="row set"><div><p>${t}</p>${d ? `<p>${d}</p>` : ''}</div>${c}</div>`;
  const sw = (k, l, off) => `<button class="switch" role="switch" aria-checked="${p[k]}" aria-label="${l}" data-switch="${k}" ${off ? 'disabled' : ''}></button>`;
  const btn = (act, l) => `<div class="acts"><button class="btn" data-act="${act}">${l}</button></div>`;
  const last = b.error ? `<span class="warn">The last try failed. ${esc(b.error)}</span>` : b.at ? when(b.at) : 'None yet';
  return `<section class="page"><div class="page-top" data-tauri-drag-region><h1>Settings</h1></div><div class="scroll"><div class="narrow">
  <h2>Locking</h2><div class="group">${row('Lock when idle', '', sel('lock_after', [[0, 'Never'], [1, 'After 1 minute'], [5, 'After 5 minutes'], [15, 'After 15 minutes']], 'Lock when idle'))}${row('Lock when the Mac sleeps or its screen locks', '', sw('sleep', 'Lock when the Mac sleeps or its screen locks'))}${row('Unlock with Touch ID', S.status.touchPossible ? 'Your master password is still needed after a restart.' : 'Touch ID is not ready on this Mac.', sw('touch', 'Unlock with Touch ID', !S.status.touchPossible && !p.touch))}</div>
  <h2>Autofill</h2><div class="group">${row('Fill passwords in other apps', 'macOS will ask you to allow this under Accessibility.', sw('fill', 'Fill passwords in other apps'))}${p.fill ? `${S.status.mayFill ? '' : row('<span class="warn">macOS has not allowed this yet</span>', 'Turn on Vault under Privacy &amp; Security, then Accessibility.', btn('ask-fill', 'Allow…'))}${row('Shortcut', 'Press it while the login field is selected.', '<kbd>⌃⌥V</kbd>')}` : ''}${row('Browser extension', 'For Chrome, Brave and Edge.', sw('browser', 'Browser extension'))}${p.browser ? `<div class="row set guide"><div><p>Add it to your browser</p><ol><li>Open the extensions page from the browser’s menu.</li><li>Turn on Developer mode.</li><li>Drag the “Vault extension” folder onto the page.</li></ol></div>${btn('show-extension', 'Show folder')}</div>` : ''}${p.fill || p.browser ? '<p class="note">Vault keeps running when you close its window, so filling still works. Quit it with ⌘Q.</p>' : ''}</div>
  <h2>Breached passwords</h2><div class="group">${row('Allow online checks', 'Contacts Have I Been Pwned only when you press Check.', sw('online', 'Allow online checks'))}</div>
  <h2>Clipboard</h2><div class="group">${row('Clear copied passwords', '', sel('clip', [[15, 'After 15 seconds'], [30, 'After 30 seconds'], [60, 'After 1 minute'], [0, 'Never']], 'Clear copied passwords'))}</div>
  <h2>Backups</h2><div class="group">${row('Automatic backup', `Encrypted, saved to Documents › ${esc(b.folder)}. The newest 30 are kept.`, sel('backup', [['Daily', 'Daily'], ['Weekly', 'Weekly'], ['Off', 'Off']], 'Automatic backup'))}${row('Last backup', last, btn('backup', 'Back up now'))}${row('Restore from a backup', 'Your current vault is kept as a copy.', btn('restore-backup', 'Choose backup…'))}</div>
  <h2>Master password</h2><div class="group">${row('Change master password', 'Older backups still open with the old one.', btn('change-master', 'Change…'))}${row('Recovery key', 'Making a new key stops the old one from working.', btn('new-recovery', 'Make new key…'))}</div>
  <p class="hint">${p.online ? 'The breach check is the only time this app connects to the internet.' : 'This app does not connect to the internet.'} If you lose both your master password and your recovery key, nobody can open this vault.</p></div></div></section>`;
}

/* ---------- import ---------- */
const GROUPS = { all: () => true, new: r => r.state === 'new', dup: r => r.match, look: r => ['empty', 'fake'].includes(r.state) };
export const shownRows = () => S.imp.rows.filter(GROUPS[S.impFilter]);
function importHTML() {
  const m = S.imp, top = `<div class="page-top" data-tauri-drag-region><h1>Import from LastPass</h1>${m.step === 3 ? '' : '<button class="btn" data-act="imp-cancel">Cancel</button>'}</div>`;
  if (m.step === 1) return `<section class="page">${top}<div class="scroll"><div class="narrow"><h2 class="title">Bring your passwords over</h2><p class="lead">LastPass gives you a file with everything in it. The file is read on this Mac and nothing is sent anywhere.</p>
    <ol class="steps"><li>In LastPass, open Advanced options and choose Export.</li><li>Confirm the export if LastPass emails you.</li><li>Save the CSV file, then choose it here.</li></ol>
    <button class="drop" data-act="imp-file">${icon('file', 24)}<strong>Choose the export file</strong><span>or drop it here</span></button>
    <p class="err" role="alert" style="margin:10px 2px 0">${esc(m.error || '')}</p>
    <p class="hint" style="margin-top:10px">The export file is not encrypted. You can delete it as soon as the import is done.</p></div></div></section>`;
  if (m.step === 2) {
    const tab = (k, l) => `<button data-impfilter="${k}" aria-pressed="${S.impFilter === k}">${l}<b>${m.rows.filter(GROUPS[k]).length}</b></button>`;
    const n = m.rows.filter(r => r.on).length, shown = shownRows();
    const status = (r, x) => r.state === 'same' ? '<span class="quiet">Already in your vault</span>' : r.state === 'empty' ? '<span class="warn">No password in file</span>' : r.state === 'fake' ? `<span class="warn">Not ${esc(r.fake)}: ${esc(r.site)}</span>`
      : r.state === 'differs' ? `<select class="field select" data-choice="${x}" aria-label="${esc(r.name)} has a different password in your vault"><option value="" ${r.both ? '' : 'selected'}>Different password: use new</option><option value="both" ${r.both ? 'selected' : ''}>Different password: keep both</option></select>` : 'New';
    return `<section class="page">${top}<div class="review-top"><h2>Check what will be imported</h2><p>${plural(m.rows.length, 'item')} found in ${esc(m.file)}.${m.converted ? ` ${plural(m.converted, 'password')} had web codes such as &amp;amp; in place of symbols, now changed back. The original is kept as an earlier password.` : ''}</p><div class="filters" role="group" aria-label="Filter">${tab('all', 'All')}${tab('new', 'New')}${tab('dup', 'Already saved')}${tab('look', 'Needs a look')}</div></div>
    <div class="tablewrap"><table><colgroup><col style="width:48px"><col style="width:24%"><col style="width:27%"><col style="width:15%"><col></colgroup><thead><tr><th><input type="checkbox" data-act="imp-all" aria-label="Import all shown" ${shown.length && shown.every(r => r.on) ? 'checked' : ''}></th><th>Name</th><th>Username</th><th>Folder</th><th>Status</th></tr></thead><tbody>${shown.map(r => { const x = m.rows.indexOf(r); return `<tr class="${r.on ? '' : 'off'}"><td><input type="checkbox" data-row="${x}" ${r.on ? 'checked' : ''} aria-label="Import ${esc(r.name)}"></td><td title="${esc(r.name)}">${esc(r.name)}</td><td>${esc(r.type === 'login' ? r.user : r.type === 'card' ? 'Card' : 'Secure note')}</td><td>${esc(r.folder)}</td><td>${status(r, x)}</td></tr>`; }).join('')}</tbody></table></div>
    <div class="page-foot"><p>${m.rows.length - n ? `${plural(m.rows.length - n, 'item')} will be left out` : 'Everything will be imported'}</p><button class="btn primary" data-act="imp-run" ${n ? '' : 'disabled'}>Import ${plural(n, 'item')}</button></div></section>`;
  }
  return `<section class="page">${top}<div class="scroll"><div class="narrow"><h2 class="title">${plural(m.done, 'item')} imported</h2><p class="lead">Open a few logins and check they work before you close your LastPass account.</p>
    <div class="group">${m.deleted ? '<div class="row set"><div><p>Export file deleted</p><p>Also remove any copies you made, such as in Downloads or a backup.</p></div></div>' : `<div class="advice">${icon('alert')}<p><strong>Delete the export file.</strong> ${esc(m.file)} holds every password as plain text, and anyone who opens it can read them.</p></div><div class="row set"><div><p>${esc(m.file)}</p></div><div class="acts"><button class="btn danger" data-act="imp-del">Delete file</button></div></div>`}</div>
    <button class="btn primary" data-act="imp-finish">Open vault</button></div></div></section>`;
}
export function drawImport() {
  const top = $('.tablewrap', win)?.scrollTop || 0;
  win.innerHTML = `<div class="app wide">${sideHTML()}${importHTML()}</div>`;
  if ($('.tablewrap', win)) $('.tablewrap', win).scrollTop = top;
  const all = $('[data-act=imp-all]', win); if (all) all.indeterminate = !all.checked && !!$('[data-row]:checked', win);
}
export async function loadImport(dropped) {
  try {
    const r = dropped ? await importDropped() : await call('import_pick');
    S.imp = { step: 2, ...r, rows: r.rows.map(x => ({ ...x, on: !['same', 'fake'].includes(x.state), both: false })) };
    S.impFilter = 'all';
  } catch (e) { if (e.code === 'cancelled') return; S.imp = { step: 1, error: e.message }; }
  if (S.view === 'import') drawImport();
}
export async function runImport() {
  const rows = S.imp.rows.map((r, n) => ({ n, on: r.on, both: r.both })).filter(r => r.on).map(({ n, both }) => ({ n, both }));
  const done = await call('import_run', { rows });
  const { file } = S.imp;
  await reload(); S.imp = { step: 3, done, file }; drawImport();
}

/* ---------- dialogs ---------- */
export function ask(title, text, label, fn, kind = 'danger') {
  const d = $('#dialog'); d.className = '';
  d.innerHTML = `<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="dialog-acts"><button class="btn" data-x>Cancel</button><button class="btn ${kind}" data-ok>${esc(label)}</button></div>`;
  d.onclick = e => { if (e.target.closest('[data-ok]')) { d.close(); fn(); } else if (e.target.closest('[data-x]')) d.close(); }; d.showModal();
}
/** A small form over the page. `run` gets the values; if it fails, its message is shown and the form stays. */
export function form({ title, text, middle = '', fields, label, run }) {
  const d = $('#dialog'); d.className = 'form';
  d.innerHTML = `<form novalidate><h2>${esc(title)}</h2><p>${esc(text)}</p>${middle}<div class="stack">${fields.map(f => `<div><label for="d-${f.id}">${f.label}</label><input class="field ${f.cls || ''}" id="d-${f.id}" name="${f.id}" type="${f.type || 'password'}" ${f.max ? `maxlength="${f.max}"` : ''} autocomplete="off" autocorrect="off" spellcheck="false"></div>`).join('')}</div><p class="err" role="alert"></p><div class="dialog-acts"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary" data-ok>${esc(label)}</button></div></form>`;
  d.onclick = async e => { if (e.target.closest('[data-x]')) d.close(); if (e.target.closest('[data-print]')) printKey(S.freshKey); };
  $('form', d).onsubmit = async e => {
    e.preventDefault(); e.stopPropagation();
    const ok = $('[data-ok]', d), v = Object.fromEntries(new FormData(e.target)); ok.disabled = true;
    try { await run(v); } catch (x) { const m = $('.err', d); if (m) m.textContent = x.message; if (ok.isConnected) ok.disabled = false; $('input', d)?.focus(); }
  };
  if (!d.open) d.showModal();
  $('input', d).focus();
}
$('#dialog').addEventListener('close', () => { $('#dialog').innerHTML = ''; $('#print').innerHTML = ''; S.freshKey = null; });

export const keyBox = k => `<div class="keybox" aria-label="Recovery key">${k.map(x => `<span>${x}</span>`).join('')}</div>`;
export function printKey(k) {
  $('#print').innerHTML = `<h1>Vault recovery key</h1><p>This key opens your vault if you forget your master password. Keep it somewhere safe, away from your Mac. Anyone who has this key and your vault file can read everything in it.</p>${keyBox(k)}<p>Made ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</p>`;
  call('print');
}
export function changeMaster() {
  form({ title: 'Change master password', text: 'Use five or more random words. Changing it builds a new key for the vault, so you will save a fresh recovery key next.', label: 'Continue',
    fields: [{ id: 'current', label: 'Current master password' }, { id: 'fresh', label: 'New master password' }, { id: 'again', label: 'Type the new one again' }],
    async run(v) {
      if (v.fresh !== v.again) throw { message: 'The two new passwords do not match.' };
      const key = S.freshKey = await call('change_master', { current: v.current, new: v.fresh });
      form({ title: 'Save your new recovery key', text: 'Changing your password made a new recovery key. Print it and keep it somewhere safe, away from this Mac. Your old password still works until you confirm this key.', label: 'Finish', middle: `${keyBox(key)}<button type="button" class="btn big" data-print style="width:100%;margin-top:10px">Print or save as PDF…</button>`,
        fields: [{ id: 'last', label: 'Type the last four characters to confirm', type: 'text', max: 4, cls: 'last4' }],
        async run(x) { await call('master_finish', { last: x.last }); $('#dialog').close(); toast('Master password changed'); } });
    } });
}
// After the recovery key opened the vault and a new master password was chosen, the vault is re-keyed,
// which hands back a fresh recovery key to save and confirm before the vault opens.
export function confirmNewMasterKey(key, done) {
  S.freshKey = key;
  form({ title: 'Save your new recovery key', text: 'Your new master password built a new key for the vault, so this is your new recovery key. Print it and keep it somewhere safe, away from this Mac.', label: 'Finish', middle: `${keyBox(key)}<button type="button" class="btn big" data-print style="width:100%;margin-top:10px">Print or save as PDF…</button>`,
    fields: [{ id: 'last', label: 'Type the last four characters to confirm', type: 'text', max: 4, cls: 'last4' }],
    async run(x) { await call('master_finish', { last: x.last }); $('#dialog').close(); if (done) await done(); } });
}
export function newRecovery() {
  form({ title: 'Make a new recovery key', text: 'Enter your master password first. The old key works until you confirm the new one.', label: 'Continue', fields: [{ id: 'pw', label: 'Master password' }],
    async run(v) {
      const key = S.freshKey = await call('recovery_begin', { password: v.pw });
      form({ title: 'Save your new recovery key', text: 'Print it and keep it somewhere safe, away from this Mac.', label: 'Use this key', middle: `${keyBox(key)}<button type="button" class="btn big" data-print style="width:100%;margin-top:10px">Print or save as PDF…</button>`,
        fields: [{ id: 'last', label: 'Type the last four characters to confirm', type: 'text', max: 4, cls: 'last4' }],
        async run(x) { await call('recovery_finish', { last: x.last }); $('#dialog').close(); toast('New recovery key is in use'); } });
    } });
}
export async function restoreBackup(done) {
  let name; try { name = await call('restore_pick'); } catch (e) { if (e.code !== 'cancelled') toast(esc(e.message), 6); return; }
  form({ title: 'Restore this backup?', text: `${name} will take the place of the vault on this Mac. A copy of the current one is kept.`, label: 'Restore', fields: [{ id: 'pw', label: 'Master password for that backup' }],
    async run(v) { await call('restore_run', { password: v.pw }); $('#dialog').close(); await done(); toast('Backup restored'); } });
}
