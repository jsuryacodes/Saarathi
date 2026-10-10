// Screenshots every prototype state (both directions, 1440/1024/390 px, light/dark, 200% zoom), runs axe on each,
// and builds side-by-side boards. Usage: pnpm --filter @saarathi/web proto:shots   (installed Chrome; CHROME_PATH overrides)
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'shots');
const boards = join(here, '..', 'design');
mkdirSync(out, { recursive: true });
mkdirSync(boards, { recursive: true });
const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

const STATES = [
  'start',
  'greeting',
  'idle',
  'listening',
  'understanding',
  'working',
  'speaking',
  'compare',
  'confirming',
  'handoff',
  'error',
  'offline',
  'panel',
];
const DIRS = ['a', 'b'];
const WIDTHS = [1440, 1024, 390];
const THEMES = ['light', 'dark'];

const server = await createServer({
  root: here,
  logLevel: 'error',
  server: { port: 5199, watch: { ignored: ['**/shots/**'] } },
});
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
);

// Reduced motion keeps shots deterministic (no half-faded captions); it is also a state we must support.
async function shot(params, viewport, file, { axe = false, scale = 1 } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: scale, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}?${new URLSearchParams({ ...params, shot: '' })}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(out, file), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  let violations = [];
  if (axe) {
    await page.addScriptTag({ path: axePath });
    violations = (await page.evaluate(() => window.axe.run())).violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.map((n) => n.target.join(' ')),
    }));
  }
  await ctx.close();
  return { file, errors, overflow, violations };
}

const results = [];
for (const dir of DIRS)
  for (const state of STATES) {
    for (const theme of THEMES)
      for (const width of WIDTHS)
        results.push(
          await shot({ dir, state, theme }, { width, height: 900 }, `${dir}-${state}-${theme}-${width}.png`, {
            axe: true,
          }),
        );
    // 200% zoom of a 1440 px window = a 720 px CSS viewport at 2x.
    results.push(
      await shot(
        { dir, state, theme: 'light' },
        { width: 720, height: 450 },
        `${dir}-${state}-light-zoom200.png`,
        { scale: 2 },
      ),
    );
  }
for (const dir of DIRS)
  for (const state of ['greeting', 'speaking', 'confirming'])
    results.push(
      await shot(
        { dir, state, theme: 'light', lang: 'hi' },
        { width: 1440, height: 900 },
        `${dir}-${state}-light-1440-hi.png`,
      ),
    );

// Boards: the top of each state, direction A beside direction B.
async function board(name, states, theme, width) {
  const height = Math.round((width * 900) / 1440);
  const cell = (dir, state) =>
    `<figure><img src="${dir}-${state}-${theme}-${width}.png"><figcaption>${dir.toUpperCase()} · ${state}</figcaption></figure>`;
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:24px;background:#888;font:600 18px system-ui;display:grid;grid-template-columns:repeat(2,${width === 390 ? 390 : 680}px);gap:24px}
    figure{margin:0} img{display:block;width:100%;aspect-ratio:${width}/${width === 390 ? 844 : height};object-fit:cover;object-position:top}
    figcaption{color:#fff;padding:6px 0 0}</style>${states.flatMap((s) => DIRS.map((d) => cell(d, s))).join('')}`;
  writeFileSync(join(out, `${name}.html`), html);
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(join(out, `${name}.html`)).href);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await page.screenshot({ path: join(boards, `w1-${name}.jpg`), fullPage: true, type: 'jpeg', quality: 82 });
  await ctx.close();
}
const KEY = ['idle', 'listening', 'working', 'speaking', 'confirming', 'error'];
await board('board-light', KEY, 'light', 1440);
await board('board-dark', KEY, 'dark', 1440);
await board('board-phone', ['start', 'listening', 'speaking', 'confirming'], 'light', 390);

await browser.close();
await server.close();

const bad = results.filter((r) => r.errors.length || r.overflow || r.violations.length);
writeFileSync(join(out, 'report.json'), JSON.stringify(results, null, 2));
console.log(`${results.length} screenshots in ${out}; boards in ${boards}`);
console.log(
  `axe runs: ${results.filter((r) => r.file.match(/-(1440|1024|390)\.png$/)).length}, problems: ${bad.length}`,
);
for (const r of bad)
  console.log(
    `  ${r.file}: ${[...r.errors, r.overflow && 'horizontal overflow', ...r.violations.map((v) => `${v.id} (${v.impact}) ${v.nodes.join(', ')}`)].filter(Boolean).join('; ')}`,
  );
process.exitCode = bad.length ? 1 : 0;
