import { call } from './bridge.js';
import { LOGOS } from './logos.js';
import { icon } from './icons.js';

export const $ = (s, r = document) => r.querySelector(s);
export const win = $('#window');
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const day = ms => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const when = ms => {
  const d = new Date(ms), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 864e5);
  return `${days === 0 ? 'Today' : days === 1 ? 'Yesterday' : day(ms)} at ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};
export const calm = matchMedia('(prefers-reduced-motion: reduce)');

// `items` never holds passwords. `shown` holds only the ones on screen right now, and `edit` the one being edited.
export const S = {};
export function forget() {
  Object.assign(S, { view: 'all', filter: 'all', q: '', sel: null, items: [], detail: null, code: null, shown: new Map(), edit: null, gen: null, imp: null, impFilter: 'all', setup: null, undo: null, checking: false, plain: false });
}
forget();
S.stage = 'locked'; S.status = null; S.useKey = false; S.turn = 0;

export async function refresh() {
  [S.items, S.status] = [await call('list'), await call('status')];
  S.items.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}
export const live = () => S.items.filter(i => !i.deleted);
export const cur = () => S.items.find(i => i.id === S.sel);
export const VIEWS = [['all', 'All items', 'all'], ['fav', 'Favorites', 'star'], ['login', 'Logins', 'key'], ['card', 'Cards', 'card'], ['note', 'Secure notes', 'note'], ['totp', 'One-time codes', 'clock']];
export const inView = (i, v) => v === 'deleted' ? !!i.deleted : !i.deleted && (v === 'all' || (v === 'fav' && i.fav) || i.type === v || (v === 'totp' && i.totp) || v === 'f:' + i.folder);
export const viewName = () => S.view === 'deleted' ? 'Recently deleted' : S.view.startsWith('f:') ? S.view.slice(2) : VIEWS.find(v => v[0] === S.view)?.[1] || '';
export const folders = () => [...new Set(live().map(i => i.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
export const rank = i => i.breached ? 0 : i.weak ? 1 : 2;
export const grouped = () => S.view === 'all' && S.filter === 'all' && !S.q.trim();
export const urgentCount = () => live().filter(i => rank(i) < 2).length;
export function rows(filter = S.filter) {
  const q = S.q.trim().toLowerCase();
  const r = S.items.filter(i => inView(i, S.view)
    && (filter === 'all' || (filter === 'weak' && i.weak && !i.breached) || (filter === 'reused' && i.reused.length) || (filter === 'breached' && i.breached))
    && (!q || [i.name, i.user, i.site, i.folder].some(t => t?.toLowerCase().includes(q))));
  return grouped() && filter === 'all' ? r.sort((a, b) => rank(a) - rank(b)) : r;
}

// Matches the site or a subdomain of it, so evil-github.com or github.com.evil.example never shows GitHub's logo.
export function logoFor(site) {
  let host; try { host = new URL(/^[a-z]+:\/\//i.test(site) ? site : 'https://' + site).hostname; } catch { return null; }
  const parts = host.split('.');
  for (let n = 0; n < parts.length - 1; n++) { const k = parts.slice(n).join('.'); if (Object.hasOwn(LOGOS, k)) return LOGOS[k]; }
  return null;
}
export function mark(i, lg) {
  const l = i.type === 'login' && (i.site || i.url) && logoFor(i.site || i.url), size = lg ? ' lg' : '';
  if (l) return `<span class="mark logo${size}${l[3] ? ' wide' : ''}" aria-hidden="true"><svg viewBox="${l[2] || '0 0 24 24'}" fill="${l[0]}"><path d="${l[1]}"/></svg></span>`;
  return `<span class="mark${size}" aria-hidden="true">${i.type === 'login' && i.name ? esc([...i.name][0].toUpperCase()) : icon(i.type === 'login' ? 'key' : i.type, lg ? 22 : 16)}</span>`;
}
export const paint = pw => [...pw].map(c => /\d/.test(c) ? `<span class="d">${c}</span>` : /\p{L}/u.test(c) ? esc(c) : `<span class="s">${esc(c)}</span>`).join('');
export const dots = '<span class="dots" aria-label="Hidden">••••••••••••</span>';
export const lights = '<div class="lights" data-tauri-drag-region></div>';
export const iconBtn = (act, name, label, extra = '') => `<button type="button" class="icon" data-act="${act}" ${extra} aria-label="${esc(label)}" title="${esc(label)}">${icon(name)}</button>`;

let toastTimer;
export function hush() { clearInterval(toastTimer); $('.toast', win)?.remove(); }
export function toast(html, seconds = 4, tick) {
  hush();
  const t = document.createElement('div'); t.className = 'toast'; win.append(t);
  let left = seconds; const draw = () => { t.innerHTML = tick ? tick(left) : html; }; draw();
  $('#live').textContent = t.textContent;
  toastTimer = setInterval(() => { if (--left <= 0) hush(); else if (tick) draw(); }, 1000);
}
