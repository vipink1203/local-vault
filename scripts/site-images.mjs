// Takes the pictures on the website from the real screens. All data is invented.
// Needs the test server: cargo build --release -p vault-harness
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browser, ITEMS, ROOT, world } from '../tests/e2e/lib.mjs';

const OUT = join(ROOT, 'site/img'), tmp = mkdtempSync(join(tmpdir(), 'site-'));
const webp = (from, to) => execFileSync('cwebp', ['-quiet', '-m', '6', '-q', '86', '-sharp_yuv', from, '-o', to]);

await Promise.all(['dark', 'light'].map(async scheme => {
  const w = await world('site', { scheme, items: ITEMS }), p = w.page;
  const save = async (name, part) => { await p.mouse.move(0, 0); await p.waitForTimeout(400); const f = join(tmp, `${name}-${scheme}.png`); await p.screenshot({ path: f, ...part && { clip: await p.locator(part).boundingBox() } }); webp(f, join(OUT, `${name}-${scheme}.webp`)); };
  // The Mac draws the window buttons, so a browser has none.
  const lights = () => p.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;left:18px;top:16px;display:flex;gap:8px;z-index:9'; for (const c of ['#ff5f57', '#febc2e', '#28c840']) { const i = document.createElement('i'); i.style.cssText = `width:12px;height:12px;border-radius:50%;background:${c}`; d.append(i); } document.body.append(d); });
  await w.see('.alert.red'); await lights(); await save('vault');
  await w.click('[data-act=fix]'); await w.see('.change'); await w.click('.change [data-act=reveal]'); await p.evaluate(() => document.activeElement.blur()); await save('change', '.change');
  await p.keyboard.press('Meta+l'); await w.see('text=You locked it just now');
  await p.evaluate(() => document.activeElement.blur()); await save('lock');
  // The page lays a moving dial over this picture, so it needs these places as shares of the window.
  if (scheme === 'dark') console.log(await p.evaluate(() => Object.fromEntries(['.dial', '.entry', '#mp'].map(q => { const r = document.querySelector(q).getBoundingClientRect(); return [q, [r.left / innerWidth, r.top / innerHeight, r.width / innerWidth, r.height / innerHeight].map(n => +(n * 100).toFixed(3)).join(' ')]; }))));
  await w.close();

  const f = await world('panel', { scheme, items: ITEMS }), q = f.page;
  for (const [name, url] of [['site', 'https://github.com/login'], ['fake', 'https://paypa1.com/signin']]) {
    await f.mac({ may_fill: true, target: { browser: true, bundle: 'com.google.Chrome', name: 'Google Chrome', url } });
    await q.setViewportSize({ width: 350, height: 400 }); await q.goto(f.base + '/fill.html?now'); await f.see('.qf footer');
    const { height } = (await q.evaluate(() => window.asked)).findLast(a => a.cmd === 'size');
    await q.setViewportSize({ width: 350, height }); await q.waitForTimeout(300);
    const file = join(tmp, `${name}-${scheme}.png`); await q.screenshot({ path: file }); webp(file, join(OUT, `${name}-${scheme}.webp`));
    if (scheme === 'dark') console.log(name, height);
  }
  await f.close();
  for (const x of [w, f]) if (x.fails.length) { console.log(x.fails); process.exitCode = 1; }
}));
copyFileSync(join(ROOT, 'app/ui/logo.jpg'), join(OUT, 'logo.jpg')); copyFileSync(join(ROOT, 'docs/images/icon.png'), join(OUT, 'icon.png'));

// The picture shown when someone shares the link.
const card = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: 'dark' });
const inline = f => `data:image/${f.endsWith('jpg') ? 'jpeg' : 'webp'};base64,${readFileSync(join(OUT, f)).toString('base64')}`;
await card.setContent(`<style>*{margin:0;box-sizing:border-box}body{height:630px;overflow:hidden;color:#eef0ef;font-family:-apple-system;background:radial-gradient(75% 110% at 50% -14%,#343d39,#0f1110)}
main{position:absolute;left:72px;top:0;height:630px;width:440px;display:flex;flex-direction:column;justify-content:center}img.i{width:84px;border-radius:19px;box-shadow:0 0 0 1px rgb(255 255 255/.1),0 14px 28px -8px rgb(0 0 0/.7)}
h1{font-size:58px;line-height:1.05;letter-spacing:-.032em;font-weight:600;margin:32px 0 22px}p{font-size:25px;line-height:1.4;color:#a9afac}
img.w{position:absolute;left:568px;top:92px;width:980px;border-radius:12px;box-shadow:0 0 0 1px rgb(255 255 255/.12),0 40px 80px -20px #000}</style>
<main><img class="i" src="${inline('logo.jpg')}"><h1>Passwords that stay on your Mac</h1><p>Local Vault is free and open source, and it works without an account.</p></main><img class="w" src="${inline('vault-dark.webp')}">`);
await card.waitForTimeout(400); await card.screenshot({ path: join(OUT, 'preview.png') });
await browser.close(); rmSync(tmp, { recursive: true, force: true });
