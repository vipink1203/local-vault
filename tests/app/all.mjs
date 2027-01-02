// Runs every check of the real app, a few at a time, and prints each one's results together.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
const ALL = [['connect.mjs', 'browser:alone'], ['connect.mjs', 'browser:pages'], ['connect.mjs', 'browser:list'], ['connect.mjs', 'forms'], ['run.mjs'], ['impostor.mjs'], ['folder.mjs']], AT_ONCE = 3;
let bad = 0;
const one = ([file, ...args]) => new Promise(done => {
  let out = ''; const p = spawn(process.execPath, [join(import.meta.dirname, file), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [p.stdout, p.stderr]) s.on('data', d => { out += d; });
  p.on('exit', code => { if (code) bad++; console.log(`\n${file} ${args.join(' ')}: ${code ? 'FAILED' : 'passed'}\n${out.trimEnd()}`); done(); });
});
await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (ALL.length) await one(ALL.shift()); }));
process.exit(bad ? 1 : 0);
