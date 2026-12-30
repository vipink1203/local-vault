// Starts the debug build of the real app in a throwaway folder and runs script.js inside it.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cameForward } from './front.mjs';
const HERE = import.meta.dirname, dir = mkdtempSync(join(tmpdir(), 'vault-app-')), shots = process.argv[2] || HERE;
const app = spawn(join(HERE, '../../target/app/debug/vault'), { env: { ...process.env, VAULT_DIR: dir, VAULT_SCRIPT: join(HERE, 'script.js') }, stdio: ['ignore', 'pipe', 'inherit'] });
const swift = code => execFileSync('swift', ['-e', code], { encoding: 'utf8' }).trim();
let bad = 0, buf = '';
const began = new Date();
const quiet = pid => { let front = true, why = ''; try { front = cameForward(pid, began); } catch (e) { why = ': ' + e.message; } if (front) bad++; console.log((front ? 'FAIL ' : 'ok   ') + 'it stayed in the background and left the keyboard alone' + why); };
const end = setTimeout(() => { console.log('FAIL took too long'); bad++; app.kill(); }, 90000);
const line = l => {
  if (l.startsWith('SHOT')) { const f = join(shots, `app-${l.slice(5)}.png`); rmSync(f, { force: true }); swift(`import Foundation; DistributedNotificationCenter.default().postNotificationName(.init("app.localvault.test.picture"), object: "${f}", userInfo: nil, deliverImmediately: true); RunLoop.main.run(until: Date() + 0.8)`); if (!existsSync(f)) console.log('note no picture of the window'); }
  else if (l === 'CLIP') { const t = swift('import AppKit; let p = NSPasteboard(name: .init("app.localvault.test")); print(p.string(forType: .string) ?? "nothing", p.types?.contains(.init("org.nspasteboard.ConcealedType")) ?? false)'); if (t !== 'password1 true') bad++; console.log((t === 'password1 true' ? 'ok   ' : 'FAIL ') + 'clipboard holds the password, marked as concealed'); }
  else if (l === 'LOCKSCREEN') swift('import Foundation; DistributedNotificationCenter.default().postNotificationName(.init("app.localvault.test.locked"), object: nil, userInfo: nil, deliverImmediately: true); RunLoop.main.run(until: Date() + 0.3)');
  else if (l === 'DONE') { console.log('note files: ' + readdirSync(dir, { recursive: true }).join(', ') + '; folder mode ' + (statSync(join(dir, 'data')).mode & 0o777).toString(8)); app.kill(); }
  else { if (l.startsWith('FAIL')) bad++; console.log(l); }
};
app.stdout.on('data', d => { buf += d; const p = buf.split('\n'); buf = p.pop(); p.forEach(line); });
app.on('exit', () => { clearTimeout(end); quiet(app.pid); rmSync(dir, { recursive: true, force: true }); process.exit(bad ? 1 : 0); });
