// Everything shown while there is no open vault: the lock screen and the first run.
import { call } from './bridge.js';
import { icon } from './icons.js';
import { $, S, calm, esc, iconBtn, lights, plural, win } from './state.js';
import { keyBox } from './pages.js';

// The logo itself, three times over: the whole picture, its ring and its knob, so that the parts can turn.
const DIAL = '<div class="dial" aria-hidden="true"><i></i><i class="dial-ring"></i><i class="dial-knob"></i></div>';
const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const waitLeft = () => Math.max(0, Math.ceil(((S.until || 0) - performance.now()) / 1000));

export async function lockStatus() {
  S.status = await call('status');
  S.until = performance.now() + S.status.wait * 1000;
}
setInterval(async () => {
  const el = $('#wait'); if (!el || el.closest('.opening')) return;
  const left = waitLeft(); if (left) { el.textContent = `Try again in ${clock(left)}`; return; }
  await lockStatus(); if ($('#wait')) drawLock();
}, 250);

export function drawLock(err) {
  const st = S.status, key = S.useKey, held = !key && st.off, waiting = !key && !held && waitLeft() > 0;
  const id = key ? 'rkey' : 'mp', label = key ? 'Recovery key' : 'Master password';
  const why = key ? 'Enter the key you saved when you set up this vault' : st.why === 'idle' ? `Locked after ${plural(st.prefs.lock_after, 'minute')} idle` : st.why === 'sleep' ? 'Locked along with your Mac' : st.why === 'you' ? 'You locked it just now' : 'Enter your master password to continue';
  win.innerHTML = `<div class="gate locked ${waiting || held ? 'waiting' : ''}">${lights}<div class="gate-body"><form class="gate-col center" id="unlock" novalidate>${DIAL}<h1>${held ? 'Use your fingerprint' : waiting ? 'Too many wrong tries' : 'Unlock your vault'}</h1><p class="sub" ${waiting ? 'id="wait"' : ''}>${waiting ? `Try again in ${clock(waitLeft())}` : held ? 'Password is off after 3 wrong tries' : why}</p>
  ${held ? `<button type="button" class="btn primary touch-only" data-act="touch">${icon('touch', 20)}Use Touch ID</button><p class="entry-note" id="mp-err" role="status" style="margin-top:-46px;margin-bottom:26px">${esc(err || '')}</p>` : `<div class="entry ${key ? 'key' : ''}"><input ${waiting ? 'disabled' : ''} type="${key ? 'text' : 'password'}" id="${id}" placeholder="${label}" aria-label="${label}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" ${err && !waiting ? 'aria-invalid="true"' : ''} aria-describedby="mp-err">${key || waiting ? '' : iconBtn('peek', 'eye', 'Show password', 'data-for="mp"')}<button class="enter" ${waiting ? 'disabled' : ''} aria-label="Unlock" title="Unlock"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg></button></div>
  <p class="entry-note" id="mp-err" role="status">${waiting ? 'Your recovery key still works.' : esc(err || '')}</p>
  ${st.touch && !key ? `<button type="button" class="touch" data-act="touch">${icon('touch', 18)}Use Touch ID</button>` : ''}`}</form></div>
  <footer class="gate-foot"><span>${icon('lock', 14)}Stored only on this Mac</span><button data-act="use-key">${!key ? 'Use recovery key' : st.off ? 'Use Touch ID' : 'Use master password'}</button></footer></div>`;
  (held ? $('.touch-only') : waiting ? $('[data-act=use-key]') : $('#' + id)).focus({ preventScroll: true });
  if (err && !calm.matches) $('.dial-ring').animate([{ transform: 'none' }, { transform: 'rotate(-14deg)' }, { transform: 'rotate(9deg)' }, { transform: 'none' }], { duration: 280, easing: 'ease-out' });
}

let busy = false;
/** `how` asks the vault to open. The dial keeps turning while the key is worked out, which is slow on purpose. */
export async function unlock(how, opened) {
  if (busy) return; busy = true;
  const g = $('.gate.locked'), ring = $('.dial-ring', g);
  g.classList.add('working'); for (const x of g.querySelectorAll('input, button')) x.disabled = true;
  const spin = !calm.matches && ring.animate([{ rotate: '0deg' }, { rotate: '360deg' }], { duration: 2600, iterations: Infinity });
  try {
    await how();
    if (spin) {
      // Comes to rest with the green mark at the top, then the vault opens.
      const at = spin.currentTime % 2600 / 2600 * 360, from = at + (S.turn || 0) % 360; spin.cancel(); ring.style.transition = 'none'; ring.style.transform = 'none';
      ring.animate([{ rotate: `${from}deg` }, { rotate: `${Math.ceil((from + 40) / 360) * 360}deg` }], { duration: 380, easing: 'cubic-bezier(.23, 1, .32, 1)' });
    }
    g.classList.add('opening');
    await new Promise(r => setTimeout(r, calm.matches ? 0 : 420));
    S.useKey = false; await opened();
  } catch (e) {
    S.turn = 0; await lockStatus();
    drawLock(e.code === 'cancelled' ? '' : e.code === 'wrong' ? (S.status.off || S.status.wait ? ' ' : S.status.fails === 2 ? (S.status.touch ? 'Wrong again. After one more, you will need Touch ID.' : 'Wrong again. Next one starts a 30 second wait.') : 'That is not your master password.') : e.message);
  } finally { busy = false; }
}

/* ---------- first run ---------- */
const meter = '<div class="bar low" id="s1bar" style="--v:0"><i></i><span></span></div>';
const twice = err => `<div class="stack"><div><label class="lab" for="s1">Master password</label><div class="pass" style="margin:0"><input class="field" type="password" id="s1" autocomplete="off">${iconBtn('peek', 'eye', 'Show password', 'data-for="s1"')}</div>${meter}</div><div><label class="lab" for="s2">Type it again</label><input class="field" style="height:36px" type="password" id="s2" autocomplete="off"><p class="err" role="alert">${esc(err || '')}</p></div></div>`;
const page = body => { win.innerHTML = `<div class="gate">${lights}<div class="gate-body"><div class="gate-col mid">${body}</div></div></div>`; $('input', win)?.focus({ preventScroll: true }); };

export function drawSetup(err) {
  const s = S.setup;
  if (s.step === 1) page(`<form id="setup1" novalidate><p class="step">Step 1 of 3</p><h1>Choose a master password</h1><p class="sub">This is the one password you need to remember. Five or more random words are easier to remember than symbols, and harder to guess.</p>${twice(err)}<button class="btn primary big" style="margin-top:10px">Continue</button><p class="sub" style="font-size:12px;margin-top:16px">Moving from another Mac? <button type="button" class="link" data-act="restore-backup">Restore a backup</button></p></form>`);
  else if (s.step === 2) page(`<form id="setup2" novalidate><p class="step">Step 2 of 3</p><h1>Save your recovery key</h1><p class="sub">If you forget your master password, this key is the only other way in. Print it and keep it somewhere safe, away from this Mac.</p>${keyBox(s.key)}<button type="button" class="btn big" data-act="print">Print or save as PDF…</button><div class="stack"><div><label class="lab" for="rk">Type the last four characters to confirm</label><input class="field last4" style="height:36px" id="rk" maxlength="4" autocomplete="off" autocorrect="off" spellcheck="false"><p class="err" role="alert">${esc(err || '')}</p></div></div><button class="btn primary big" style="margin-top:10px">Continue</button></form>`);
  else page(`<p class="step">Step 3 of 3</p><h1>Add your passwords</h1><p class="sub">You can import at any time from the sidebar.</p><div class="stack" style="gap:8px"><button class="choice" data-act="start-import">${icon('down', 18)}<div><strong>Import from LastPass</strong><span>Use the file LastPass gives you</span></div>${icon('chev')}</button><button class="choice" data-act="start-empty">${icon('plus', 18)}<div><strong>Start with an empty vault</strong><span>Add passwords one at a time</span></div>${icon('chev')}</button></div>`);
}
export function drawNewMaster(err) {
  page(`<form id="newmaster" novalidate><h1>Choose a new master password</h1><p class="sub">Your recovery key opened the vault. Pick a new master password before you carry on. Five or more random words work best.</p>${twice(err)}<button class="btn primary big" style="margin-top:10px">Continue</button></form>`);
}
export function drawProblem() {
  page(`<h1>This vault cannot be opened</h1><p class="sub">${esc(S.status.problem)}</p><p class="sub">Nothing was changed. If you have a backup, you can restore it, and the damaged file will be kept.</p><button class="btn primary big" data-act="restore-backup" style="margin-top:22px">Restore a backup…</button>`);
}
