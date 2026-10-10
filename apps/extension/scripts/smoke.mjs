// Smoke test: built extension + test console + one real Amazon.in search, in Chromium.
// Usage: pnpm build && pnpm smoke   (CHROME_PATH=/path/to/chromium to use your own Chromium / Chrome for Testing;
// otherwise run `pnpm exec playwright-core install chromium` once). Amazon may challenge automated
// browsers; a CAPTCHA here is reported, not a failure of the extension.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const extension = join(root, 'apps/extension/.output/chrome-mv3');
const consoleUrl = 'http://localhost:5174';

const vite = spawn('pnpm', ['--filter', '@saarathi/test-console', 'dev'], { cwd: root, stdio: 'ignore' });
const stop = () => vite.kill();
process.on('exit', stop);

let ctx;
try {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'saarathi-smoke-')), {
    ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }),
    headless: !process.env.HEADED,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const page = await ctx.newPage();
  for (let i = 0; ; i++) {
    try {
      await page.goto(consoleUrl);
      break;
    } catch (e) {
      if (i > 40) throw e; // vite still starting
      await page.waitForTimeout(250);
    }
  }
  await page.waitForFunction(
    () => document.querySelector('#status')?.textContent?.includes('connected'),
    null,
    {
      timeout: 15_000,
    },
  );
  console.log('✓', await page.textContent('#status'));

  const t0 = Date.now();
  await page.click('text=Phones under ₹50k');
  await page.waitForFunction(
    () => /\b(result|error)\b/.test(document.querySelector('#log li')?.firstChild?.textContent ?? ''),
    null,
    { timeout: 60_000 },
  );
  const last = await page.$eval('#log li', (li) => li.firstChild.textContent);
  console.log(last.includes(' result ') ? '✓' : '✗', `${Date.now() - t0} ms:`, last.trim());
  process.exitCode = last.includes(' result ') ? 0 : 1;
} catch (e) {
  console.error('✗ smoke failed:', e.message);
  process.exitCode = 1;
} finally {
  await ctx?.close();
  stop();
}
