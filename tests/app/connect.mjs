// Runs the debug build of the real app in a throwaway folder. `forms` lets it fill forms of its own;
// `browser:pages`, `browser:list` and
// `browser:alone` drive the browser extension in a throwaway Chromium. It never opens your own browsers or vault.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browser } from './browser.mjs';
import { cameForward } from './front.mjs';
const HERE = import.meta.dirname, dir = mkdtempSync(join(tmpdir(), 'vault-connect-')), [part, only] = process.argv[2].split(':'), shots = process.argv[3] || HERE;
// Runs side by side must not hear each other.
const NAME = `.${part}${process.pid}`;
mkdirSync(join(dir, 'chromium'));
const start = more => spawn(join(HERE, '../../target/app/debug/vault'), { env: { ...process.env, VAULT_DIR: dir, VAULT_TEST: NAME, ...more }, stdio: ['ignore', 'pipe', 'inherit'] });
const began = new Date(), pids = [];
let app = start({ VAULT_SCRIPT: join(HERE, part + '-script.js') });
const swift = code => execFileSync('swift', ['-e', code], { encoding: 'utf8' }).trim();
const tell = (name, text) => swift(`import Foundation; DistributedNotificationCenter.default().postNotificationName(.init("app.localvault.test${NAME}.${name}"), object: #"${text}"#, userInfo: nil, deliverImmediately: true); RunLoop.main.run(until: Date() + 0.5)`);
const clipboard = () => swift(`import AppKit; let p = NSPasteboard(name: .init("app.localvault.test${NAME}")); print(p.string(forType: .string) ?? "nothing", p.types?.contains(.init("org.nspasteboard.ConcealedType")) ?? false)`);
let bad = 0, buf = '', want = null;
const quiet = pid => { let front = true, why = ''; try { front = cameForward(pid, began); } catch (e) { why = ': ' + e.message; } if (front) bad++; console.log((front ? 'FAIL ' : 'ok   ') + 'it stayed in the background and left the keyboard alone' + why); };
const ok = (good, text) => { if (!good) bad++; console.log((good ? 'ok   ' : 'FAIL ') + text); };
const end = setTimeout(() => { ok(false, 'took too long'); app.kill('SIGCONT'); app.kill(); }, 90000);
async function line(l) {
  if (l.startsWith('SHOT ')) { const f = join(shots, `app-${l.slice(5)}.png`); rmSync(f, { force: true }); tell('picture', f); if (!existsSync(f)) console.log('note no picture of ' + l.slice(5)); }
  else if (l.startsWith('FORMS ')) tell('form', l.slice(6));
  else if (l.startsWith('READ ')) { want = l.slice(5); tell('form', 'read'); }
  else if (l.startsWith('FORM ')) { const [u, p, seen] = l.slice(5).split('|'), got = `${u}|${p}`; ok(got === want, `form holds what it should (${want === '|' ? 'nothing' : want.split('|')[0]})${got === want ? '' : `: got ${got}`}`); if (seen) console.log('note the page noticed input in: ' + seen); }
  else if (l === 'BROWSER') { try { await browser(dir, shots, ok, { closeWindow: () => tell('form', 'close'), restart, pause: () => app.kill('SIGSTOP'), resume: () => app.kill('SIGCONT'), clipboard }, only); } catch (e) { ok(false, 'browser: ' + (e.stack || e)); } app.kill('SIGCONT'); app.kill(); }
  else if (l.startsWith('CLOSED ')) ok(l === 'CLOSED true', 'closing the window hides it' + (l === 'CLOSED true' ? '' : ': ' + l));
  else if (l === 'DONE') app.kill();
  else { if (l.startsWith('FAIL')) bad++; console.log(l); }
}
const watch = () => {
  pids.push(app.pid);
  app.stdout.on('data', d => { buf += d; const p = buf.split('\n'); buf = p.pop(); p.forEach(line); });
  app.on('exit', over);
};
const over = () => { clearTimeout(end); pids.forEach(quiet); rmSync(dir, { recursive: true, force: true }); process.exit(bad ? 1 : 0); };
async function restart() { app.off('exit', over); const gone = new Promise(r => app.on('exit', r)); app.kill(); await gone; app = start({}); watch(); await new Promise(r => setTimeout(r, 2000)); }
watch();
