// Screenshots of every screen state (dev state switcher) at 1440/1024/390 px in light and dark, plus 200% and 400%
// zoom; axe-core on each; boards of the key states for the PR. Fails on any axe violation, horizontal overflow or
// console error. Usage: pnpm --filter @saarathi/web shots   (uses the installed Chrome; CHROME_PATH overrides)
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(app, 'shots');
const boards = join(app, 'design');
mkdirSync(out, { recursive: true });
mkdirSync(boards, { recursive: true });
const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

// Same names as STATES in src/dev/fixtures.ts.
const STATES = [
  'start',
  'greeting',
  'idle',
  'listening',
  'understanding',
  'working',
  'speaking',
  'compare',
  'details',
  'confirming',
  'handoff',
  'error',
  'missing',
  'offline',
  'handsfree',
  'panel',
  'help',
  'settings',
  'choosing',
  'easy',
  'guided',
  'guided-compare',
];
const WIDTHS = [1440, 1024, 390];
const THEMES = ['light', 'dark'];

const server = await createServer({
  root: app,
  logLevel: 'error',
  server: { port: 5199, watch: { ignored: ['**/shots/**', '**/design/**'] } },
});
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
);

// Reduced motion keeps shots deterministic (no half-faded captions); it is also a mode we must support.
async function shot(params, viewport, file, scale = 1) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: scale, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${base}?${new URLSearchParams({ ...params, shot: '' })}`);
  await page.waitForFunction((s) => document.documentElement.dataset.dev === s, params.state);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(out, file), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  await page.addScriptTag({ path: axePath });
  const violations = (await page.evaluate(() => window.axe.run())).violations.map(
    (v) => `${v.id} (${v.impact}) ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
  await ctx.close();
  return { file, errors, overflow, violations };
}

const results = [];
for (const state of STATES) {
  for (const theme of THEMES)
    for (const width of WIDTHS)
      results.push(await shot({ state, theme }, { width, height: 900 }, `${state}-${theme}-${width}.png`));
  // Browser zoom on a 1440 px window: 200% = a 720 px CSS viewport at 2x, 400% = 360 px at 4x.
  results.push(
    await shot({ state, theme: 'light' }, { width: 720, height: 450 }, `${state}-light-zoom200.png`, 2),
  );
  results.push(
    await shot({ state, theme: 'light' }, { width: 360, height: 225 }, `${state}-light-zoom400.png`, 4),
  );
}
for (const state of ['greeting', 'speaking', 'confirming', 'choosing'])
  results.push(
    await shot(
      { state, theme: 'light', lang: 'hi' },
      { width: 1440, height: 900 },
      `${state}-light-1440-hi.png`,
    ),
  );

// Boards for the PR: the top of each state.
async function board(name, states, theme, width) {
  const phone = width === 390;
  const cell = (s) => `<figure><img src="${s}-${theme}-${width}.png"><figcaption>${s}</figcaption></figure>`;
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:24px;background:#777;font:600 18px system-ui;display:grid;grid-template-columns:repeat(3,${phone ? 300 : 460}px);gap:24px}
    figure{margin:0} img{display:block;width:100%;aspect-ratio:${phone ? '390/844' : '1440/900'};object-fit:cover;object-position:top}
    figcaption{color:#fff;padding:6px 0 0}</style>${states.map(cell).join('')}`;
  writeFileSync(join(out, `${name}.html`), html);
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(join(out, `${name}.html`)).href);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await page.screenshot({ path: join(boards, `${name}.jpg`), fullPage: true, type: 'jpeg', quality: 82 });
  await ctx.close();
}
const KEY = [
  'start',
  'greeting',
  'idle',
  'listening',
  'working',
  'speaking',
  'compare',
  'confirming',
  'handoff',
  'error',
  'offline',
  'settings',
];
await board('board-light', KEY, 'light', 1440);
await board('board-dark', KEY, 'dark', 1440);
// The shopping modes: the choice, easy control (hands-free, large keys), guided (cards, steps).
await board('board-modes', ['choosing', 'easy', 'guided', 'guided-compare'], 'light', 1440);
await board('board-modes-phone', ['choosing', 'easy', 'guided', 'guided-compare'], 'light', 390);
await board(
  'board-phone',
  ['start', 'listening', 'working', 'speaking', 'confirming', 'settings'],
  'light',
  390,
);

await browser.close();
await server.close();

const bad = results.filter((r) => r.errors.length || r.overflow || r.violations.length);
writeFileSync(join(out, 'report.json'), JSON.stringify(results, null, 2));
console.log(`${results.length} screenshots and axe runs in ${out}; boards in ${boards}`);
console.log(`problems: ${bad.length}`);
for (const r of bad)
  console.log(
    `  ${r.file}: ${[...r.errors, r.overflow && 'horizontal overflow', ...r.violations].filter(Boolean).join('; ')}`,
  );
process.exitCode = bad.length ? 1 : 0;
