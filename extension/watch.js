// Runs in the main page of https sites, only after the person turned on filling without a click.
// It notices that login fields appeared and tells worker.js. It never gets a password itself.
(() => {
  if (window.vaultWatches) return;
  window.vaultWatches = true;
  const LOOK = 'input[type=password], input[type=email], input[type=text], input[type=tel], input:not([type])';
  const login = e => e.matches?.(LOOK) && (['password', 'email'].includes(e.type) || /user|e-?mail|login/i.test(`${e.name} ${e.id} ${e.autocomplete} ${e.placeholder} ${e.ariaLabel || ''}`));
  const shown = e => { const r = e.getBoundingClientRect(); return !e.disabled && !e.readOnly && r.width > 1 && r.height > 1 && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }); };
  /** Fields that were asked about already. A page that changes all the time must not make Vault work all the time. */
  const asked = new WeakSet();
  let timer = 0, deep = 10, late = 6, waiting = false, over = false, again = true;
  const inside = (r, out = []) => { for (const e of r.querySelectorAll('*')) { if (e.shadowRoot) { out.push(...e.shadowRoot.querySelectorAll(LOOK)); inside(e.shadowRoot, out); } } return out; };
  function stop() { over = true; clearTimeout(timer); eyes.disconnect(); }
  async function check() {
    timer = 0;
    if (over || waiting || document.visibilityState !== 'visible') return;
    let all = [...document.querySelectorAll(LOOK)].filter(login);
    // Going through a whole page is slow, so only the first few looks do it.
    if (!all.length && deep-- > 0) all = inside(document).filter(login);
    const now = all.filter(e => !asked.has(e)), ready = now.filter(shown);
    // A form that fades in changes nothing else on the page, so look again a few times.
    if (!ready.length) { if (now.length && late-- > 0) soon(); return; }
    late = 6;
    ready.forEach(e => asked.add(e));
    let r;
    try { r = await chrome.runtime.sendMessage({ op: 'seen' }); } catch { return stop(); }
    if (r === 'later') { waiting = true; ready.forEach(e => asked.delete(e)); }
    // Some pages empty their fields once while they finish loading.
    if (r === 'yes' && again) { again = false; setTimeout(() => { const gone = ready.filter(e => e.isConnected && !e.value); if (gone.length === ready.length) { gone.forEach(e => asked.delete(e)); soon(); } }, 1200); }
  }
  const soon = () => { if (!timer && !over) timer = setTimeout(check, 400); };
  const eyes = new MutationObserver(soon);
  eyes.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'type', 'open'] });
  // Typing by hand in a login field means the person is taking care of it.
  addEventListener('input', e => { if (e.isTrusted && login(e.composedPath()[0])) stop(); }, true);
  // Vault was locked or closed. Coming back to the page is a good moment to ask again.
  const back = () => { waiting = false; soon(); };
  addEventListener('focus', back);
  document.addEventListener('visibilitychange', back);
  check();
})();
