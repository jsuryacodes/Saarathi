// W1 design prototype: one static page, every state, fake data. Not app code: W2 rebuilds this in React.
// URL: ?dir=a|b &state=<state> &theme=light|dark &lang=te|hi|en &shot (hides the prototype controls)
import './base.css';

const q = new URLSearchParams(location.search);
const dir = q.get('dir') === 'b' ? 'b' : 'a';
const lang = ['te', 'hi', 'en'].includes(q.get('lang')) ? q.get('lang') : 'te';
const theme = q.get('theme');
await (dir === 'b' ? import('./instrument.css') : import('./page.css'));

// Telugu and Hindi lines: greeting, sign-in and offline are the backend's real fixed prompts
// (backend/app/fixed_prompts.py, packages/voice-client); the rest are sample replies for the mock-up.
const LINES = {
  en: {
    greeting: 'Hello, I am Saarathi, your shopping assistant. Tell me what you would like to buy.',
    heard: 'show phones under 15000',
    found: 'There are 19 products for you. Here are the best 5 options.',
    best: 'Here are the best 5 options.',
    option1: 'Option 1, Redmi 13 5G, 13999 rupees, 4.2 stars, 5400 reviews.',
    compare: 'The Redmi costs less. The Motorola has the bigger battery.',
    confirm:
      'Add Motorola G57 Power 5G, 14999 rupees, quantity 1, to your Amazon cart? Please say yes or no.',
    signin:
      'Amazon wants you to sign in. I have opened the Amazon tab for you. I will carry on once you have signed in.',
    extension: 'I cannot reach the Saarathi extension. Please check that it is installed and turned on.',
    offline: 'I cannot reach the Saarathi server right now. Please check that it is running, then try again.',
  },
  te: {
    greeting: 'నమస్కారం, నేను సారథి. మీ షాపింగ్‌లో సహాయం చేస్తాను. మీరు ఏమి కొనాలనుకుంటున్నారో చెప్పండి.',
    heard: 'పదిహేను వేల లోపు ఫోన్ చూపించు',
    found: 'మీ కోసం 19 ఉత్పత్తులు ఉన్నాయి. ఇక్కడ ఉత్తమ 5 ఎంపికలు ఉన్నాయి.',
    best: 'ఇక్కడ ఉత్తమ 5 ఎంపికలు ఉన్నాయి.',
    option1: 'ఎంపిక 1, రెడ్‌మీ 13 5G, 13999 రూపాయలు, 4.2 స్టార్లు, 5400 సమీక్షలు.',
    compare: 'రెడ్‌మీ ధర తక్కువ. మోటరోలా బ్యాటరీ పెద్దది.',
    confirm: 'మోటరోలా G57 పవర్ 5G, 14999 రూపాయలు, ఒకటి. దీన్ని మీ అమెజాన్ కార్ట్‌లో చేర్చమంటారా?',
    signin:
      'అమెజాన్ మిమ్మల్ని సైన్ ఇన్ చేయమని అడుగుతోంది. అమెజాన్ ట్యాబ్ తెరిచాను. మీరు సైన్ ఇన్ చేశాక నేను కొనసాగిస్తాను.',
    extension: 'సారథి ఎక్స్‌టెన్షన్ అందుబాటులో లేదు. అది ఇన్‌స్టాల్ చేసి, ఆన్‌లో ఉందో లేదో చూడండి.',
    offline: 'ప్రస్తుతం సారథి సర్వర్‌ను చేరుకోలేకపోతున్నాను. దయచేసి కాసేపు ఆగి మళ్ళీ ప్రయత్నించండి.',
  },
  hi: {
    greeting: 'नमस्ते, मैं सारथी हूँ, खरीदारी में आपकी मदद के लिए। बताइए, आप क्या खरीदना चाहते हैं?',
    heard: 'पंद्रह हज़ार के अंदर फ़ोन दिखाओ',
    found: 'आपके लिए 19 उत्पाद हैं। ये रहे सबसे अच्छे 5 विकल्प।',
    best: 'ये रहे सबसे अच्छे 5 विकल्प।',
    option1: 'विकल्प 1, रेडमी 13 5G, 13999 रुपये, 4.2 स्टार, 5400 रिव्यू।',
    compare: 'रेडमी सस्ता है। मोटोरोला की बैटरी बड़ी है।',
    confirm: 'मोटोरोला G57 पावर 5G, 14999 रुपये, एक। क्या इसे आपके कार्ट में जोड़ दें?',
    signin:
      'अमेज़न आपसे साइन इन करने को कह रहा है। अमेज़न टैब खोल दिया गया है। साइन इन के बाद काम आगे चलेगा।',
    extension: 'सारथी एक्सटेंशन से संपर्क नहीं हो पा रहा है। कृपया देखिए कि वह इंस्टॉल और चालू है।',
    offline: 'अभी सारथी सर्वर से संपर्क नहीं हो पा रहा है। कृपया थोड़ी देर बाद फिर कोशिश कीजिए।',
  },
};
const LANG_NAME = { te: 'Telugu', hi: 'Hindi', en: 'English' };
const ALL = ['now', 'say', 'results', 'conv', 'typed', 'panel'];
const SAY_FIRST = ['Phones under 15,000', 'Earphones under 2,000', 'What can you do?'];
const SAY_RESULTS = ['Tell me more about the second one', 'Compare the first two', 'Slower'];

// One entry per screen state (DESIGN.md "States"). `line` keys into LINES; `prev` = the last thing said, dimmed.
const STATES = {
  start: { parts: ['start'], langStatus: 'Auto', ext: 'connected' },
  greeting: {
    parts: ['now', 'say', 'typed', 'panel'],
    langStatus: 'Auto',
    who: 'Saarathi',
    line: 'greeting',
    key: 'Saying hello',
    sub: 'Press any key to skip',
    say: SAY_FIRST,
    log: false,
    announce: 'Saarathi is saying hello',
  },
  idle: {
    who: 'Saarathi said',
    line: 'best',
    prev: true,
    key: 'Hold Space to talk',
    sub: 'or click once to start, again to send',
    announce: 'Ready',
  },
  listening: {
    who: 'Saarathi said',
    line: 'best',
    prev: true,
    key: 'Listening…',
    sub: 'Let go of Space to send',
    announce: 'Listening',
  },
  understanding: {
    who: 'Saarathi said',
    line: 'best',
    prev: true,
    key: 'Thinking…',
    sub: 'Working out what you asked',
    announce: 'Thinking',
  },
  working: {
    parts: ['now', 'conv', 'typed', 'panel'],
    who: 'You said',
    line: 'heard',
    lineEn: 'heard',
    key: 'Searching Amazon…',
    sub: 'Reading 16 results.',
    stage: 2,
    log: 1,
    announce: 'Searching Amazon',
  },
  speaking: {
    who: 'Saarathi',
    line: 'option1',
    key: 'Speaking',
    sub: 'Space or Esc stops',
    chunk: [2, 6],
    announce: 'Speaking',
  },
  compare: {
    who: 'Saarathi',
    line: 'compare',
    key: 'Speaking',
    sub: 'Space or Esc stops',
    chunk: [1, 2],
    table: true,
    say: ['Add the first one to my cart', 'Tell me more about the Motorola', 'Repeat that'],
    announce: 'Speaking',
  },
  confirming: {
    who: 'Saarathi asks',
    line: 'confirm',
    key: 'Hold Space to answer',
    sub: 'Say yes or no',
    centre: 'confirm',
    say: ['Yes', 'No', 'Repeat that'],
    announce: 'Waiting for your yes or no',
  },
  handoff: {
    who: 'Saarathi',
    line: 'signin',
    key: 'Hold Space to talk',
    sub: 'Saarathi carries on after you sign in',
    centre: 'handoff',
    say: ['Stop', 'Repeat that'],
    announce: 'Waiting for you to sign in on Amazon',
  },
  error: {
    who: 'Saarathi',
    line: 'extension',
    key: 'Hold Space to talk',
    sub: 'Searching Amazon is paused',
    centre: 'problem',
    ext: 'not responding',
    problem: [
      'Can’t reach the Saarathi extension',
      'Check it is installed and turned on, then reload this page.',
      'Reload page',
    ],
    say: ['Try again', 'What can you do?'],
    announce: 'Problem: the extension is not responding',
  },
  offline: {
    who: 'Saarathi',
    line: 'offline',
    key: 'Hold Space to talk',
    sub: 'Saarathi will try again when you do',
    centre: 'problem',
    net: true,
    problem: [
      'Saarathi’s server isn’t answering',
      'Check that this computer is online and the Saarathi server is running. Your conversation is kept.',
      'Try again',
    ],
    say: ['Try again'],
    announce: 'Problem: the server is not answering',
  },
  panel: {
    who: 'Saarathi said',
    line: 'best',
    prev: true,
    key: 'Hold Space to talk',
    sub: 'or click once to start, again to send',
    open: true,
    announce: 'Ready',
  },
};
const state = STATES[q.get('state')] ? q.get('state') : 'idle';
const s = STATES[state];

const $ = (sel) => document.querySelector(sel);
const slot = (name) => $(`[data-slot="${name}"]`);
const root = document.documentElement;
root.dataset.dir = dir;
root.dataset.state = state;
if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;

const parts = s.parts ?? ALL;
for (const el of document.querySelectorAll('[data-part]'))
  if (['now', 'say', 'results', 'conv', 'typed', 'panel', 'start'].includes(el.dataset.part))
    el.hidden = !parts.includes(el.dataset.part);
for (const p of ['confirm', 'handoff', 'problem']) $(`[data-part="${p}"]`).hidden = s.centre !== p;
$('[data-part="stages"]').hidden = s.stage === undefined;
$('[data-part="list"]').hidden = !!s.table;
$('[data-part="table"]').hidden = !s.table;
slot('results-h').textContent = s.table ? 'Comparing 2 phones' : 'Results for phone under ₹15,000';

slot('ext').textContent = s.ext ?? 'connected';
slot('net-item').hidden = !s.net;
slot('lang').textContent = s.langStatus ?? `${LANG_NAME[lang]}, locked`;
slot('announce').textContent = s.announce ?? '';

if (s.line) {
  const line = slot('line');
  const user = s.who === 'You said';
  line.textContent = LINES[lang][s.line];
  line.lang = lang;
  line.classList.toggle('prev', !!s.prev);
  slot('who').textContent = s.who;
  // The English line under a user's words is what Saarathi understood (normalized_query_en).
  const en = slot('line-en');
  en.textContent = lang === 'en' ? '' : user ? `Understood as: ${LINES.en[s.line]}` : LINES.en[s.line];
  en.hidden = lang === 'en';
  en.classList.toggle('prev', !!s.prev);
}
slot('chunk').hidden = !s.chunk;
if (s.chunk) {
  slot('chunk-text').textContent = `Part ${s.chunk[0]} of ${s.chunk[1]}`;
  slot('chunk').style.setProperty('--p', String(s.chunk[0] / s.chunk[1]));
}
if (s.key) {
  slot('state').textContent = s.key;
  slot('sub').textContent = s.sub;
}
if (s.problem)
  [slot('problem-h').textContent, slot('problem-p').textContent, slot('problem-btn').textContent] = s.problem;
if (s.stage !== undefined)
  for (const li of document.querySelectorAll('[data-stage]')) {
    const n = Number(li.dataset.stage);
    li.dataset.done = String(n < s.stage);
    if (n === s.stage) li.setAttribute('aria-current', 'step');
  }

slot('say').replaceChildren(
  ...(s.say ?? SAY_RESULTS).map((t) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'phrase';
    b.textContent = `“${t}”`;
    li.append(b);
    return li;
  }),
);

// Conversation: turns as headed articles, newest last (role="log", aria-live="off": Saarathi's own voice reads them).
const TURNS = [
  ['You said', 'heard'],
  ['Saarathi said', 'found'],
];
const turns = s.log === false ? [] : TURNS.slice(0, s.log ?? TURNS.length);
slot('log').replaceChildren(
  ...turns.map(([h, key]) => {
    const a = document.createElement('article');
    a.className = h === 'You said' ? 'turn you' : 'turn saarathi';
    a.innerHTML = '<h3></h3><p class="said"></p>';
    a.querySelector('h3').textContent = h;
    const p = a.querySelector('.said');
    p.textContent = LINES[lang][key];
    p.lang = lang;
    if (h !== 'You said' && lang !== 'en') {
      const en = document.createElement('p');
      en.className = 'said-en';
      en.lang = 'en';
      en.textContent = LINES.en[key];
      a.append(en);
    }
    return a;
  }),
);

const disclose = $('.disclose');
const setOpen = (open) => {
  disclose.setAttribute('aria-expanded', String(open));
  $('#bts-body').hidden = !open;
};
setOpen(!!s.open);
disclose.addEventListener('click', () => setOpen(disclose.getAttribute('aria-expanded') !== 'true'));

// The talk control has focus on load, so Space works at once (and screen readers land on it).
(state === 'start' ? $('.key-start') : $('#talk')).focus();

// ─── Earcons (DESIGN.md "Sound"): Web Audio only, each under 200 ms ─────────────
// [frequency Hz, start s, length s, wave]
const EARCONS = {
  'mic open': [
    [587.33, 0, 0.07, 'sine'],
    [880, 0.08, 0.1, 'sine'],
  ],
  'mic closed': [
    [880, 0, 0.07, 'sine'],
    [587.33, 0.08, 0.1, 'sine'],
  ],
  thinking: [[440, 0, 0.045, 'triangle', 0.5]],
  done: [
    [1046.5, 0, 0.16, 'sine', 0.6],
    [1567.98, 0, 0.16, 'sine', 0.35],
  ],
  error: [
    [311.13, 0, 0.08, 'triangle'],
    [233.08, 0.09, 0.1, 'triangle'],
  ],
  confirm: [
    [659.25, 0, 0.045, 'sine'],
    [659.25, 0.065, 0.045, 'sine'],
    [987.77, 0.13, 0.06, 'sine'],
  ],
};
let ctx;
function play(name, volume = 0.6) {
  ctx ??= new AudioContext();
  const t0 = ctx.currentTime + 0.01;
  for (const [f, start, len, type, gain = 1] of EARCONS[name]) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = f;
    const peak = 0.25 * volume * gain;
    g.gain.setValueAtTime(0, t0 + start);
    g.gain.linearRampToValueAtTime(peak, t0 + start + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + start + len);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0 + start);
    osc.stop(t0 + start + len + 0.02);
  }
}

// ─── Prototype controls (hidden with ?shot) ──────────────────────────────────────
const nav = slot('proto');
if (q.has('shot')) nav.remove();
else {
  const link = (k, v) => {
    const p = new URLSearchParams(location.search);
    p.set(k, v);
    const a = document.createElement('a');
    a.href = `?${p}`;
    a.textContent = v;
    if ((q.get(k) ?? { dir: 'a', state: 'idle', lang: 'te', theme: 'system' }[k]) === v)
      a.setAttribute('aria-current', 'page');
    return a;
  };
  const row = (label, k, values) => {
    const p = document.createElement('p');
    p.append(`${label}: `, ...values.flatMap((v) => [link(k, v), ' ']));
    return p;
  };
  const sounds = document.createElement('p');
  sounds.append('Earcons: ');
  for (const name of Object.keys(EARCONS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.onclick = () => play(name);
    sounds.append(b, ' ');
  }
  nav.append(
    row('Direction', 'dir', ['a', 'b']),
    row('State', 'state', Object.keys(STATES)),
    row('Theme', 'theme', ['system', 'light', 'dark']),
    row('Language', 'lang', ['te', 'hi', 'en']),
    sounds,
  );
}
