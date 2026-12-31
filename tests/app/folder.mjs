// The source folder must not load as an extension, and one with files missing must say so instead of waiting for ever.
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
const SRC = join(import.meta.dirname, '../../extension'), dir = mkdtempSync(join(tmpdir(), 'vault-folder-')), ext = join(dir, 'ext'), shots = process.argv[2] || import.meta.dirname;
let bad = 0; const ok = (good, text) => { if (!good) bad++; console.log((good ? 'ok   ' : 'FAIL ') + text); };
ok(!existsSync(join(SRC, 'manifest.json')), 'a browser refuses the source folder, because it has no manifest.json');
cpSync(SRC, ext, { recursive: true }); cpSync(join(SRC, 'manifest.source.json'), join(ext, 'manifest.json'));
const c = await chromium.launchPersistentContext(join(dir, 'chromium'), { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
try {
  for (const colorScheme of ['light', 'dark']) {
    const p = await c.newPage(); await p.emulateMedia({ colorScheme }); await p.setViewportSize({ width: 350, height: 110 });
    await p.goto('chrome-extension://pmgmegegggfhmbaombmchgpfoaphpjam/popup.html');
    const seen = await p.waitForFunction(() => /incomplete[^]*Show folder/.test(document.querySelector('#window').innerText), null, { timeout: 3000 }).then(() => true, () => false);
    ok(seen, `a popup with missing files says what to do (${colorScheme}): ` + (await p.innerText('#window')).replace(/\n+/g, ' / '));
    // The first view fades in after a moment. A slow Mac may draw it later, so wait for it rather than for a fixed time.
    await p.waitForFunction(() => getComputedStyle(document.querySelector('header')).opacity === '1', null, { timeout: 3000 }).catch(() => {}); const [ink, paper] = await p.evaluate(() => [getComputedStyle(document.querySelector('#window h2')).color, getComputedStyle(document.querySelector('header')).opacity]);
    ok(paper === '1' && (colorScheme === 'dark' ? ink === 'rgb(255, 255, 255)' : ink === 'rgb(0, 0, 0)'), `and it can be read (${colorScheme}): ${ink}, opacity ${paper}`);
    await p.screenshot({ path: join(shots, `ext-incomplete-${colorScheme}.png`) });
  }
} finally { await c.close(); rmSync(dir, { recursive: true, force: true }); }
process.exit(bad ? 1 : 0);
