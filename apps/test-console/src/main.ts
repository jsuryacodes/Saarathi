import {
  createSaarathiClient,
  type IntentInput,
  type NeedsUserPayload,
  type SaarathiTask,
  type TaskResultPayload,
} from '@saarathi/extension-client';

const client = createSaarathiClient({ app: 'test-console', appVersion: '0.1.0' });

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
};
const button = (label: string, onClick: () => void) => {
  const b = el('button', label);
  b.type = 'button';
  b.onclick = onClick;
  return b;
};

const PRESETS: [string, IntentInput][] = [
  ['Phones under ₹50k', { name: 'search_product', query: 'smartphone', maxPrice: 50000 }],
  [
    'Earphones under ₹2k rated 4+',
    { name: 'search_product', query: 'wireless earphones', maxPrice: 2000, minRating: 4 },
  ],
  [
    'Laptop under ₹60k with details',
    { name: 'search_product', query: 'laptop', maxPrice: 60000, withDetails: true },
  ],
];

// ─── Status ───────────────────────────────────────────────────────────────────

let installed: boolean | undefined;
function renderStatus() {
  const s = client.status;
  $('status').textContent =
    installed === undefined
      ? 'Checking for the extension…'
      : !installed
        ? 'Extension not found. Load apps/extension/.output/chrome-mv3 in chrome://extensions, then reload this page.'
        : `Extension v${client.info?.extensionVersion}: ${s?.connected ? 'connected' : 'disconnected, reload the page'}, ` +
          (s?.busy ? `busy with task ${s.activeTaskId}` : 'idle') +
          `. Can do: ${client.info?.capabilities.join(', ') || 'nothing yet'}.`;
}
client.onStatus(renderStatus);
void client.isInstalled().then((ok) => {
  installed = ok;
  renderStatus();
});

// ─── Log + speech ─────────────────────────────────────────────────────────────

function log(kind: string, text: string, data?: unknown) {
  const li = el('li', `${new Date().toLocaleTimeString()}  ${kind}  ${text}`);
  if (data !== undefined) {
    const d = el('details');
    d.append(el('summary', 'data'), el('pre', JSON.stringify(data, null, 2)));
    li.append(d);
  }
  $('log').prepend(li);
}

function speak(text: string) {
  if (!$<HTMLInputElement>('speak').checked) return;
  speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

// ─── Tasks ────────────────────────────────────────────────────────────────────

let current: SaarathiTask | undefined;

function run(intent: IntentInput) {
  $<HTMLTextAreaElement>('intent').value = JSON.stringify(intent, null, 2);
  const task = client.startTask(intent);
  current = task;
  log('start', `${intent.name} (${task.id})`, intent);
  task.on('ack', () => log('ack', task.id));
  task.on('progress', (p) => {
    log('progress', `[${p.stage}${p.pct === undefined ? '' : ` ${p.pct}%`}] ${p.message}`);
    speak(p.message);
  });
  task.on('needs_user', (q) => {
    log('needs_user', `${q.kind}: ${q.prompt}`, q);
    showQuestion(task, q);
    speak(q.prompt);
  });
  task.on('result', (r) => {
    log('result', `${r.status}: ${r.summary}`, r);
    hideQuestion();
    renderResult(r);
    speak(r.summary);
  });
  task.on('error', (e) => {
    log('error', `${e.code}${e.stage ? ` at ${e.stage}` : ''}: ${e.message}`);
    hideQuestion();
    speak(e.message);
  });
}

for (const [label, intent] of PRESETS) $('presets').append(button(label, () => run(intent)));

$('send').onclick = () => {
  try {
    run(JSON.parse($<HTMLTextAreaElement>('intent').value) as IntentInput);
  } catch (e) {
    log('error', `Intent is not valid JSON: ${String(e)}`);
  }
};
$('cancel').onclick = () => current?.cancel();
$('clear-log').onclick = () => $('log').replaceChildren();

// ─── needs_user ───────────────────────────────────────────────────────────────

function showQuestion(task: SaarathiTask, q: NeedsUserPayload) {
  const answer = (a: { confirmed?: boolean; value?: string }) => {
    log('respond', JSON.stringify(a));
    task.respond(q.requestId, a);
    hideQuestion();
  };
  $('question-prompt').textContent = q.prompt;
  $('question-options').replaceChildren(
    ...(q.options ?? []).map((o) => button(o, () => answer({ value: o }))),
  );
  $('answer-yes').onclick = () => answer({ confirmed: true });
  $('answer-no').onclick = () => answer({ confirmed: false });
  $('answer-send').onclick = () => answer({ value: $<HTMLInputElement>('answer-value').value });
  $('question').hidden = false;
  $('answer-yes').focus();
}

function hideQuestion() {
  $('question').hidden = true;
}

// ─── Results ──────────────────────────────────────────────────────────────────

function renderResult(r: TaskResultPayload) {
  const out: HTMLElement[] = [el('p', r.summary)];
  switch (r.intent) {
    case 'search_product':
    case 'get_similar': {
      if (r.intent === 'get_similar')
        out.push(el('p', `Alternatives to ${r.data.base.spokenTitle} (searched: ${r.data.query})`));
      const ol = el('ol');
      for (const it of r.data.items) {
        const li = el('li');
        li.className = 'item';
        const link = el('a', it.spokenTitle);
        link.href = it.url;
        link.target = '_blank';
        const facts = [
          it.price?.display ?? 'no price',
          it.rating === undefined ? undefined : `${it.rating} stars from ${it.reviewCount ?? 0} reviews`,
          it.isSponsored ? 'sponsored' : undefined,
          `score ${it.score.toFixed(2)}`,
        ].filter(Boolean);
        li.append(
          link,
          el('div', facts.join(' · ')),
          el('div', it.reasons.join('; ')),
          button(`Details for #${it.rank}`, () => run({ name: 'get_product_details', asin: it.asin })),
          button(`Reviews for #${it.rank}`, () => run({ name: 'get_reviews', asin: it.asin })),
          button(`Similar to #${it.rank}`, () => run({ name: 'get_similar', asin: it.asin })),
          button(`Add #${it.rank} to cart`, () => run({ name: 'add_to_cart', asin: it.asin })),
        );
        if (it.details) li.append(el('div', `Details: ${it.details.bullets.slice(0, 2).join(' / ')}`));
        ol.append(li);
      }
      out.push(ol);
      break;
    }
    case 'get_product_details': {
      const d = r.data;
      out.push(
        el('h3', d.spokenTitle),
        el(
          'p',
          `${d.price?.display ?? 'no price'} · ${d.inStock ? 'in stock' : 'out of stock'} · ${d.availability ?? ''}`,
        ),
      );
      const ul = el('ul');
      ul.append(...d.bullets.map((b) => el('li', b)));
      const dl = el('dl');
      for (const [k, v] of Object.entries(d.specs)) dl.append(el('dt', k), el('dd', v));
      out.push(
        ul,
        dl,
        button('Add to cart', () => run({ name: 'add_to_cart', asin: d.asin })),
      );
      break;
    }
    case 'add_to_cart':
      out.push(
        el(
          'p',
          `${r.data.added ? 'Added' : 'Not added'}: ${r.data.title} × ${r.data.quantity}. Cart count: ${r.data.cartCount ?? 'unknown'}.`,
        ),
      );
      break;
    case 'get_reviews': {
      const d = r.data;
      out.push(el('h3', d.spokenTitle));
      if (d.histogram) out.push(el('p', d.histogram.map((h) => `${h.stars}★ ${h.percent}%`).join(' · ')));
      if (d.customersSay) out.push(el('p', `Customers say: ${d.customersSay}`));
      if (d.aspects.length) {
        const ul = el('ul');
        ul.append(
          ...d.aspects.map((a) =>
            el('li', `${a.name}: ${a.positive} positive, ${a.negative} negative of ${a.mentions}`),
          ),
        );
        out.push(ul);
      }
      const ol = el('ol');
      ol.append(
        ...d.reviews.map((rv) =>
          el('li', `${rv.rating ?? '?'}★ ${rv.verified ? '(verified) ' : ''}${rv.title}: ${rv.text}`),
        ),
      );
      out.push(ol);
      break;
    }
    case 'get_cart': {
      const ul = el('ul');
      for (const i of r.data.items) {
        const li = el('li', `${i.title} × ${i.quantity ?? 1} — ${i.price?.display ?? ''} `);
        const asin = i.asin;
        if (asin) li.append(button('Remove from cart', () => run({ name: 'remove_from_cart', asin })));
        ul.append(li);
      }
      out.push(ul);
      break;
    }
    case 'remove_from_cart':
      out.push(
        el(
          'p',
          `${r.data.removed ? 'Removed' : 'Not removed'}: ${r.data.title}. Cart count: ${r.data.cartCount ?? 'unknown'}.`,
        ),
      );
      break;
  }
  $('result').replaceChildren(...out);
}
