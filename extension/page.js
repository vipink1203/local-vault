/** Runs inside the web page. Does nothing unless the page still has the address the vault agreed to. */
export function inPage(op, origin, v = {}) {
  if (location.origin !== origin) return null;
  const all = [], walk = r => { for (const e of r.querySelectorAll('*')) { if (e.tagName === 'INPUT') all.push(e); if (e.shadowRoot) walk(e.shadowRoot); } };
  walk(document);
  const open = all.filter(e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return !e.disabled && !e.readOnly && r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && +s.opacity !== 0; });
  const says = (e, x) => x.test(`${e.name} ${e.id} ${e.autocomplete} ${e.placeholder} ${e.ariaLabel || ''}`), text = e => ['text', 'email', 'tel', ''].includes(e.type);
  const pws = open.filter(e => e.type === 'password'), codes = open.filter(e => ['text', 'tel', 'number', ''].includes(e.type) && (e.autocomplete === 'one-time-code' || says(e, /otp|totp|2fa|mfa|one.?time|(verification|security|auth\w*).?code/i)));
  const before = pws[0] ? open.slice(0, open.indexOf(pws[0])).filter(e => text(e) && e.form === pws[0].form && !codes.includes(e)).at(-1) : null;
  const user = before || (pws[0] ? null : open.find(e => text(e) && !codes.includes(e) && (/username|email/.test(e.autocomplete) || e.type === 'email' || says(e, /user|e-?mail|login/i))));
  const now = pws.find(e => e.autocomplete === 'current-password') || (pws.length !== 2 ? pws[0] : null);
  const put = (e, t) => {
    if (!e || !t) return 0;
    e.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, t);
    for (const k of ['input', 'change']) e.dispatchEvent(new Event(k, { bubbles: true })); return 1;
  };
  // Filling without a click: one plain login form, or the first step of one, that the person is not busy with.
  const busy = (() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return !!a && a !== user && !pws.includes(a) && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); })();
  const here = `${location.hostname}${location.pathname}`, seen = e => !e || e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const step = pws.length ? pws[0] === now && now.autocomplete !== 'new-password' && pws.filter(e => e.form === now.form).length === 1 : !!user && (/username/.test(user.autocomplete) || /log-?_?in|sign-?_?in|auth|sso/i.test(here));
  const plain = step && !busy && seen(user) && seen(now) && !pws.some(e => e.value) && !/sign-?_?up|regist|join|create/i.test(location.pathname);
  if (op === 'ready') return { ok: plain };
  if (op === 'auto') return { n: plain && (!user?.value || user.value === v.user) ? put(user, v.user) + put(now, v.pw) : 0 };
  if (op === 'look') return { login: !!(pws.length || user), code: !pws.length && !!codes.length, begun: user?.value || codes.find(e => e.value)?.value || '', pws: pws.length, typed: pws.some(e => e.value), fresh: pws.some(e => !e.value) && (pws.length > 1 || pws[0].autocomplete === 'new-password') };
  if (op === 'read') return { user: user?.value || '', pw: (pws.filter(e => e !== now || pws.length === 1).find(e => e.value) || pws.find(e => e.value))?.value || '' };
  if (op === 'user') return { user: user?.value || '' };
  // A single password field takes the saved password, unless the page says it wants a new one.
  if (op === 'login') { const f = pws.length === 1 && now.autocomplete !== 'new-password' ? now : pws.find(e => e.autocomplete === 'current-password'); return { n: put(user, v.user) + put(f, v.pw) + (pws.length ? 0 : put(codes[0], v.code)) }; }
  if (op === 'change') { const old = pws.length > 2 || pws.find(e => e.autocomplete === 'current-password') ? now : null, next = pws.filter(e => e !== old); return { n: put(old, v.pw) + (next.length ? next.reduce((a, e) => a + put(e, v.next), 0) : 0) }; }
  if (op === 'new') return { n: pws.reduce((a, e) => a + put(e, v.pw), 0) };
}
/** Asks every frame of the same site. Frames from other sites refuse by themselves. */
export async function ask(tab, url, op, v) {
  try { return (await chrome.scripting.executeScript({ target: { tabId: tab, allFrames: true }, func: inPage, args: [op, new URL(url).origin, v ?? {}] })).map(r => r.result).filter(Boolean); } catch { return []; }
}
/** Asks only the one page that spoke up, so a page opened in its place meanwhile gets nothing. */
export async function askOne({ tab, documentId, url }, op, v) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id, documentIds: [documentId] }, func: inPage, args: [op, new URL(url).origin, v ?? {}] });
  return r?.result;
}
