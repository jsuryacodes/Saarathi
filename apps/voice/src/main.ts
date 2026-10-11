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
  handsFree: boolean;
}
const DEFAULTS: Settings = {
  rate: 1,
  simpler: false,
  ageing: false,
  earcons: true,
  srRead: false,
  handsFree: false,
};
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
const extension = createSaarathiClient({ app: 'web', appVersion: '0.1.0' });
const agent = createVoiceAgent({
  api: createBackendApi(BACKEND),
  extension,
  player,
  earcons,
  listener: (events) => createVadListener({ ...events, assetPath: '/vad/' }),
  recorder: createRecorder,
  mode: { simpler: settings.simpler, ageing: settings.ageing },
  handsFree: settings.handsFree,
});
agent.rate = settings.rate;

const STATE_TEXT: Record<AgentState, string> = {
  off: 'Not started. Press Start or Space, then hold Space while you speak.',
  listening: 'Ready. Hold Space while you speak.',
  thinking: 'Thinking…',
  working: 'Working on Amazon…',
  speaking: 'Speaking. Press Space to interrupt.',
};
let micOn = false;
let recording = false;
let ended = false;

function renderState(s: AgentState) {
  const box = $('state');
  box.dataset.state = recording ? 'listening' : s;
  box.textContent = recording
    ? 'Listening to you…'
    : s === 'off' && ended
      ? 'Session ended. Press Start or Space to talk again.'
      : s === 'listening' && micOn
        ? 'Listening hands-free. Go ahead and talk.'
        : STATE_TEXT[s];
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

const controls = ['talk', 'stop', 'repeat'].map((id) => $<HTMLButtonElement>(id));
async function start() {
  if (agent.state !== 'off') return;
  ended = false;
  const b = $<HTMLButtonElement>('start');
  b.disabled = true;
  b.textContent = 'Saarathi is on';
  controls.forEach((c) => (c.disabled = false));
  await agent.start();
}
$('start').onclick = () => void start();
$('talk').onclick = () => void (agent.state === 'off' ? start() : agent.pushToTalk());
agent.on('recording', (on) => {
  recording = on;
  const b = $('talk');
  b.textContent = on ? 'Send what I said' : 'Talk (Space)';
  b.setAttribute('aria-pressed', String(on));
  renderState(agent.state);
});
// After a goodbye: back to the start screen. Space or Start begins a new session.
agent.on('ended', () => {
  ended = true;
  const b = $<HTMLButtonElement>('start');
  b.disabled = false;
  b.textContent = 'Start Saarathi';
  controls.forEach((c) => (c.disabled = true));
  renderState('off');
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

const checkbox = (
  id: string,
  key: 'simpler' | 'ageing' | 'earcons' | 'srRead' | 'handsFree',
  apply: () => void,
) => {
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
checkbox('hands-free', 'handsFree', () => void agent.setHandsFree(settings.handsFree));
checkbox('sr-read', 'srRead', applySrRead);

// ─── The talk key ─────────────────────────────────────────────────────────────
// The microphone records only while the user talks to Saarathi: hold Space and let go to send, or tap Space, speak,
// and tap it again. In a text field Space types a space, so there Ctrl + Space is the talk key.

const HOLD_MS = 350;
let downAt = 0;
let sendOnRelease = false;
let keyHeld = false;
/** Resolves once recording has started (starting Saarathi can take a moment). */
let talking: Promise<void> = Promise.resolve();

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const isTalkKey = (e: KeyboardEvent) => e.code === 'Space' && (e.ctrlKey || !typing(e.target));

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return agent.stop();
  if (!isTalkKey(e)) return;
  e.preventDefault(); // no page scroll, no button press: Space is for talking
  if (e.repeat || keyHeld) return;
  keyHeld = true;
  if (agent.recording) {
    sendOnRelease = false; // second tap: send now
    void agent.stopTalking();
    return;
  }
  downAt = performance.now();
  sendOnRelease = true;
  talking = (agent.state === 'off' ? start() : Promise.resolve()).then(() => agent.startTalking());
});

document.addEventListener('keyup', (e) => {
  if (e.code !== 'Space' || !keyHeld) return;
  e.preventDefault();
  keyHeld = false;
  // Held: send on release. Tapped: keep recording until the next tap.
  if (sendOnRelease && performance.now() - downAt >= HOLD_MS) void talking.then(() => agent.stopTalking());
  sendOnRelease = false;
});

// ─── Extension updates ───────────────────────────────────────────────────────
// A page stays connected to the extension build it loaded with. When the extension is reloaded (an update) or turned
// off, this page can no longer reach it, and only a page reload reconnects it. Say so, instead of failing later.
let toldExtensionGone = false;
extension.onStatus((st) => {
  if (st.connected || toldExtensionGone) return;
  toldExtensionGone = true;
  const text = 'The Saarathi extension was reloaded or turned off. Please reload this page.';
  setDetail(text, true);
  void player.speak(text, 'en');
});
