import { createSaarathiClient } from '@saarathi/extension-client';
import {
  createBackendApi,
  createEarcons,
  createPlayer,
  createRecorder,
  createVadListener,
  createVoiceAgent,
  type AgentState,
  type Display,
  type Lang,
} from '@saarathi/voice-client';

const BACKEND = import.meta.env.VITE_BACKEND_URL ?? 'http://localhost:8000';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', attrs: Record<string, string> = {}) => {
  const e = document.createElement(tag);
  e.textContent = text;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

// ─── Settings (per browser; a convenience, so failures are ignored) ───────────

interface Settings {
  rate: number;
  simpler: boolean;
  ageing: boolean;
  earcons: boolean;
  srRead: boolean;
}
const DEFAULTS: Settings = { rate: 1, simpler: false, ageing: false, earcons: true, srRead: false };
const settings: Settings = (() => {
  try {
    return {
      ...DEFAULTS,
      ...(JSON.parse(localStorage.getItem('saarathi.voice') ?? '{}') as Partial<Settings>),
    };
  } catch {
    return { ...DEFAULTS };
  }
})();
const save = () => {
  try {
    localStorage.setItem('saarathi.voice', JSON.stringify(settings));
  } catch {
    /* private window: settings just don't persist */
  }
};

// ─── Agent ────────────────────────────────────────────────────────────────────

const earcons = createEarcons();
earcons.enabled = settings.earcons;
const player = createPlayer();
const agent = createVoiceAgent({
  api: createBackendApi(BACKEND),
  extension: createSaarathiClient({ app: 'web', appVersion: '0.1.0' }),
  player,
  earcons,
  listener: (events) => createVadListener({ ...events, assetPath: '/vad/' }),
  recorder: createRecorder,
  mode: { simpler: settings.simpler, ageing: settings.ageing },
});
agent.rate = settings.rate;

const STATE_TEXT: Record<AgentState, string> = {
  off: 'Not started.',
  listening: 'Listening. Go ahead and talk.',
  thinking: 'Thinking…',
  working: 'Working on Amazon…',
  speaking: 'Speaking. Talk any time to interrupt.',
};
/** undefined until Chrome's microphone prompt is answered. */
let micOn: boolean | undefined;

function renderState(s: AgentState) {
  const box = $('state');
  box.dataset.state = s;
  box.textContent =
    s !== 'listening' || micOn
      ? STATE_TEXT[s]
      : micOn === undefined
        ? 'Waiting for the microphone. Allow it when Chrome asks, or type below.'
        : 'Microphone is off. Type below, or press Resume listening.';
}
agent.on('state', (s) => {
  renderState(s);
  if (s === 'thinking') setDetail('');
});

function setDetail(text: string, problem = false) {
  const d = $('detail');
  d.textContent = text;
  d.classList.toggle('problem', problem);
}
agent.on('status', (text) => setDetail(text, /cannot|not found|problem|wrong/i.test(text)));

agent.on('listening', (on) => {
  micOn = on;
  $('mic').textContent = on ? 'Pause listening' : 'Resume listening';
  renderState(agent.state);
});

// ─── Conversation log ─────────────────────────────────────────────────────────

const conv = $('conv');
const LANG_TAG: Record<Lang, string> = { te: 'te', hi: 'hi', en: 'en' };
agent.on('caption', (c) => {
  const li = el('li');
  li.append(el('span', c.who === 'user' ? 'You: ' : 'Saarathi: ', { class: 'who' }));
  // Mark the language so a screen reader switches voice for Telugu and Hindi.
  li.append(el('span', c.text, { lang: c.who === 'saarathi' ? LANG_TAG[agent.lang] : '' }));
  if (c.who === 'saarathi' && c.textEn && c.textEn !== c.text)
    li.append(el('span', c.textEn, { class: 'en', lang: 'en' }));
  conv.append(li);
  li.scrollIntoView({ block: 'nearest' });
});
const applySrRead = () => conv.setAttribute('aria-live', settings.srRead ? 'polite' : 'off');
applySrRead();

// ─── Results (the backend's `display`) ────────────────────────────────────────

function renderDisplay(d: Display) {
  const out: HTMLElement[] = [];
  if (d.heading) out.push(el('h3', d.heading));
  if (d.bullets.length) {
    const list = el(d.bullets.every((b) => /^Option \d/.test(b)) ? 'ol' : 'ul');
    list.append(...d.bullets.map((b) => el('li', b)));
    out.push(list);
  }
  if (d.table?.columns.length) {
    const t = el('table');
    t.append(el('caption', d.table.caption));
    const head = el('tr');
    head.append(...d.table.columns.map((c) => el('th', c, { scope: 'col' })));
    const body = el('tbody');
    for (const row of d.table.rows) {
      const tr = el('tr');
      row.forEach((cell, i) => tr.append(i === 0 ? el('th', cell, { scope: 'row' }) : el('td', cell)));
      body.append(tr);
    }
    const thead = el('thead');
    thead.append(head);
    t.append(thead, body);
    out.push(t);
    if (d.table.summary_en) out.push(el('p', d.table.summary_en));
  }
  if (d.links.length) {
    out.push(el('h4', 'Open on Amazon.in'));
    const ul = el('ul');
    for (const l of d.links) {
      const li = el('li');
      li.append(
        el('a', l.label, {
          href: l.href,
          target: '_blank',
          rel: 'noopener',
          'aria-label': `${l.label} on Amazon.in, opens in a new tab`,
        }),
      );
      ul.append(li);
    }
    out.push(ul);
  }
  $('results').replaceChildren(...out);
}
agent.on('display', renderDisplay);

// ─── Pipeline timings ─────────────────────────────────────────────────────────

const pipeline = $('pipeline').querySelector('tbody')!;
agent.on('log', ({ turn, entries }) => {
  for (const e of entries) {
    const tr = el('tr');
    tr.append(
      el('td', String(turn)),
      el('td', e.stage),
      el('td', `${(e.ms / 1000).toFixed(1)} s`),
      el('td', e.detail ?? ''),
    );
    pipeline.prepend(tr);
  }
});

// ─── Controls ─────────────────────────────────────────────────────────────────

const controls = ['talk', 'mic', 'stop', 'repeat'].map((id) => $<HTMLButtonElement>(id));
$('start').onclick = async () => {
  const start = $<HTMLButtonElement>('start');
  start.disabled = true;
  start.textContent = 'Saarathi is on';
  controls.forEach((b) => (b.disabled = false));
  await agent.start();
};
$('mic').onclick = () => void agent.setListening(!micOn);
$('talk').onclick = () => void agent.pushToTalk();
agent.on('recording', (on) => {
  const b = $('talk');
  b.textContent = on ? 'Send what I said' : 'Push to talk';
  b.setAttribute('aria-pressed', String(on));
});
$('stop').onclick = () => agent.stop();
$('repeat').onclick = () => agent.repeat();

$<HTMLFormElement>('type-form').onsubmit = (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('typed');
  const text = input.value;
  input.value = '';
  if (agent.state === 'off') void agent.start().then(() => agent.sendText(text));
  else void agent.sendText(text);
};

function showRate(r: number) {
  $('rate').textContent = `${r.toFixed(2).replace(/0$/, '')}×`;
  settings.rate = r;
  save();
}
agent.on('rate', showRate);
showRate(agent.rate);
$('slower').onclick = () => (agent.rate = agent.rate - 0.1);
$('faster').onclick = () => (agent.rate = agent.rate + 0.1);

const checkbox = (id: string, key: 'simpler' | 'ageing' | 'earcons' | 'srRead', apply: () => void) => {
  const box = $<HTMLInputElement>(id);
  box.checked = settings[key];
  box.onchange = () => {
    settings[key] = box.checked;
    save();
    apply();
  };
};
const applyMode = () => (agent.mode = { simpler: settings.simpler, ageing: settings.ageing });
checkbox('simpler', 'simpler', applyMode);
checkbox('ageing', 'ageing', () => {
  applyMode();
  // Ageing mode also slows the voice a little (BACKEND.md: 0.9×), unless the user already chose a speed.
  if (settings.ageing && agent.rate === 1) agent.rate = 0.9;
});
checkbox('earcons', 'earcons', () => (earcons.enabled = settings.earcons));
checkbox('sr-read', 'srRead', applySrRead);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') agent.stop();
  else if (e.code === 'Space' && e.ctrlKey) {
    e.preventDefault();
    if (agent.state === 'off') void agent.start().then(() => agent.pushToTalk());
    else void agent.pushToTalk();
  }
});
