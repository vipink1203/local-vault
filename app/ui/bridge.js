// The only way the screens reach the vault. The tests swap this file for one that talks to the test server.
const { core, event } = window.__TAURI__;
export const call = (cmd, args = {}) => core.invoke('call', { request: { cmd, ...args } });
export const checkOnline = () => core.invoke('check_online');
export const panel = (cmd, args = {}) => core.invoke('panel', { request: { cmd, ...args } });
export const importDropped = () => core.invoke('import_drop');
export const onLocked = f => event.listen('locked', f);
export const onDropped = f => event.listen('dropped', f);
/** The vault was changed from the browser or the panel. */
export const onChanged = f => event.listen('changed', f);
export const onPanel = f => event.listen('panel', f);
/** The browser asked for one item to be shown here. */
export const onShow = f => event.listen('show', e => f(e.payload));
