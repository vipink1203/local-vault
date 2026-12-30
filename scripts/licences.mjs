// Collects the licence texts that must travel with the built app. Prints one text file.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const target = process.argv[2];
const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', target], { maxBuffer: 1 << 28 }));
const byId = new Map(meta.packages.map(p => [p.id, p])), deps = new Map(meta.resolve.nodes.map(n => [n.id, n.deps]));
const seen = new Set(), todo = [meta.packages.find(p => p.name === 'vault').id];
while (todo.length) {
  const id = todo.pop();
  if (seen.has(id)) continue;
  seen.add(id);
  for (const d of deps.get(id)) if (d.dep_kinds.some(k => k.kind !== 'dev')) todo.push(d.pkg);
}
const line = '='.repeat(78), out = [readFileSync('NOTICE.md', 'utf8'), line, readFileSync('LICENSE', 'utf8'), line, 'Libraries inside the app'];
const missing = [];
for (const p of [...seen].map(i => byId.get(i)).filter(p => p.source).sort((a, b) => a.name.localeCompare(b.name))) {
  const dir = dirname(p.manifest_path), files = readdirSync(dir).filter(f => /^(licen[cs]e|copying|notice|unlicense)/i.test(f) && !/\.(rs|toml)$/.test(f));
  let text = '';
  for (const f of files) try { text += '\n' + readFileSync(join(dir, f), 'utf8').trim() + '\n'; } catch { /* a folder */ }
  if (!text) missing.push(p.name);
  out.push(line, `${p.name} ${p.version} - ${p.license ?? 'see text'}\n${p.repository ?? ''}\n${p.authors.join(', ')}`, text || `Its package holds no licence file. It is offered under: ${p.license}.`);
}
console.log(out.join('\n'));
console.error(`${seen.size} packages, ${missing.length} without a licence file of their own`);
