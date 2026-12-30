// state.js expects the app's bridge. Here the vault is reached through the browser's helper instead.
const HOST = 'app.localvault.mac';
/** Milliseconds to wait for an answer. macOS can hold the helper back before it even starts, so the helper's own limit is not enough. */
const LIMIT = 6000;
export function call(cmd, args = {}) {
  return new Promise((yes, no) => {
    const p = chrome.runtime.connectNative(HOST), late = setTimeout(() => { p.disconnect(); no({ code: 'slow' }); }, LIMIT);
    p.onMessage.addListener(r => { clearTimeout(late); p.disconnect(); if (r?.err) no({ ...r.err, none: r.none }); else yes(r.ok); });
    p.onDisconnect.addListener(() => { clearTimeout(late); void chrome.runtime.lastError; no({ code: 'missing' }); });
    p.postMessage({ cmd, ...args });
  });
}
