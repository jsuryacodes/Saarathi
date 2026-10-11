/**
 * Sample data for the dev state switcher and the screenshots. Dev only: never shipped.
 * The greeting, sign-in and offline lines are the backend's real fixed prompts (backend/app/fixed_prompts.py,
 * packages/voice-client); the rest are sample replies, to be checked by a native speaker.
 */
import type { Item } from '@saarathi/extension-client';
import { initialState, type AppState, type Lang, type Line, type PipelineTurn } from '../state/machine';
import { EXTENSION_MISSING, OFFLINE, TASK_PROBLEMS } from '../voice/controller';
import { NO_MODES, type Modes } from '../modes';

export const STATES = [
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
  // Shopping modes (modes.ts)
  'choosing',
  'easy',
  'guided',
  'guided-compare',
] as const;
export type DevState = (typeof STATES)[number];

const LINES = {
  en: {
    greeting: 'Hello, I am Saarathi, your shopping assistant. Tell me what you would like to buy.',
    heard: 'show phones under 15000',
    searching: 'Searching Amazon.',
    reading: 'Reading the results.',
    count: 'There are 19 products for you.',
    best: 'Here are the best 5 options.',
    option1: 'Option 1, Redmi 13 5G, 13999 rupees, 4.2 stars, 5400 reviews.',
    compare: 'The Redmi costs less. The Motorola has the bigger battery.',
    details: 'The Motorola G57 Power 5G costs 14999 rupees and is in stock.',
    confirm:
      'Add Motorola G57 Power 5G, 14999 rupees, quantity 1, to your Amazon cart? Please say yes or no.',
    signin:
      'Amazon wants you to sign in. I have opened the Amazon tab for you. I will carry on once you have signed in.',
    extension: 'I cannot reach the Saarathi extension. Please check that it is installed and turned on.',
    missing: 'To shop on Amazon I need the Saarathi Chrome extension. Please install it.',
    offline: 'I cannot reach the Saarathi server right now. Please check that it is running, then try again.',
  },
  te: {
    greeting: 'నమస్కారం, నేను సారథి. మీ షాపింగ్‌లో సహాయం చేస్తాను. మీరు ఏమి కొనాలనుకుంటున్నారో చెప్పండి.',
    heard: 'పదిహేను వేల లోపు ఫోన్ చూపించు',
    searching: 'అమెజాన్‌లో వెతుకుతున్నాను.',
    reading: 'ఫలితాలు చదువుతున్నాను.',
    count: 'మీ కోసం 19 ఉత్పత్తులు ఉన్నాయి.',
    best: 'ఇక్కడ ఉత్తమ 5 ఎంపికలు ఉన్నాయి.',
    option1: 'ఎంపిక 1, రెడ్‌మీ 13 5G, 13999 రూపాయలు, 4.2 స్టార్లు, 5400 సమీక్షలు.',
    compare: 'రెడ్‌మీ ధర తక్కువ. మోటరోలా బ్యాటరీ పెద్దది.',
    details: 'మోటరోలా G57 పవర్ 5G ధర 14999 రూపాయలు, స్టాక్‌లో ఉంది.',
    confirm: 'మోటరోలా G57 పవర్ 5G, 14999 రూపాయలు, ఒకటి. దీన్ని మీ అమెజాన్ కార్ట్‌లో చేర్చమంటారా?',
    signin:
      'అమెజాన్ మిమ్మల్ని సైన్ ఇన్ చేయమని అడుగుతోంది. అమెజాన్ ట్యాబ్ తెరిచాను. మీరు సైన్ ఇన్ చేశాక నేను కొనసాగిస్తాను.',
    extension: 'సారథి ఎక్స్‌టెన్షన్ అందుబాటులో లేదు. అది ఇన్‌స్టాల్ చేసి, ఆన్‌లో ఉందో లేదో చూడండి.',
    missing:
      'అమెజాన్‌లో షాపింగ్ చేయడానికి నాకు సారథి క్రోమ్ ఎక్స్‌టెన్షన్ కావాలి. దయచేసి దాన్ని ఇన్‌స్టాల్ చేయండి.',
    offline: 'ప్రస్తుతం సారథి సర్వర్‌ను చేరుకోలేకపోతున్నాను. దయచేసి కాసేపు ఆగి మళ్ళీ ప్రయత్నించండి.',
  },
  hi: {
    greeting: 'नमस्ते, मैं सारथी हूँ, खरीदारी में आपकी मदद के लिए। बताइए, आप क्या खरीदना चाहते हैं?',
    heard: 'पंद्रह हज़ार के अंदर फ़ोन दिखाओ',
    searching: 'अमेज़न पर खोज जारी है।',
    reading: 'नतीजे पढ़े जा रहे हैं।',
    count: 'आपके लिए 19 उत्पाद हैं।',
    best: 'ये रहे सबसे अच्छे 5 विकल्प।',
    option1: 'विकल्प 1, रेडमी 13 5G, 13999 रुपये, 4.2 स्टार, 5400 रिव्यू।',
    compare: 'रेडमी सस्ता है। मोटोरोला की बैटरी बड़ी है।',
    details: 'मोटोरोला G57 पावर 5G की कीमत 14999 रुपये है और यह स्टॉक में है।',
    confirm: 'मोटोरोला G57 पावर 5G, 14999 रुपये, एक। क्या इसे आपके कार्ट में जोड़ दें?',
    signin:
      'अमेज़न आपसे साइन इन करने को कह रहा है। अमेज़न टैब खोल दिया गया है। साइन इन के बाद काम आगे चलेगा।',
    extension: 'सारथी एक्सटेंशन से संपर्क नहीं हो पा रहा है। कृपया देखिए कि वह इंस्टॉल और चालू है।',
    missing: 'अमेज़न पर खरीदारी के लिए सारथी क्रोम एक्सटेंशन चाहिए। कृपया उसे इंस्टॉल कीजिए।',
    offline: 'अभी सारथी सर्वर से संपर्क नहीं हो पा रहा है। कृपया थोड़ी देर बाद फिर कोशिश कीजिए।',
  },
} satisfies Record<Lang, Record<string, string>>;
type Key = keyof typeof LINES.en;

const item = (
  rank: number,
  asin: string,
  spokenTitle: string,
  amount: number,
  rating: number,
  reviewCount: number,
  extra?: string,
): Item => {
  const display = `₹${amount.toLocaleString('en-IN')}`;
  return {
    asin,
    rank,
    title: spokenTitle,
    spokenTitle,
    price: { amount, currency: 'INR', display },
    rating,
    reviewCount,
    isSponsored: false,
    url: `https://www.amazon.in/dp/${asin}`,
    score: 0.9 - rank / 20,
    reasons: [
      `Under budget at ${display}`,
      `rated ${rating} from ${reviewCount.toLocaleString('en-IN')} reviews`,
      ...(extra ? [extra] : []),
    ],
  };
};
const ITEMS: Item[] = [
  item(1, 'B0SAMPLE01', 'Redmi 13 5G, 6 GB, 128 GB', 13999, 4.2, 5400, '12% off'),
  item(2, 'B0SAMPLE02', 'Motorola G57 Power 5G, 8 GB, 128 GB', 14999, 4.2, 1248, 'Prime delivery'),
  item(3, 'B0SAMPLE03', 'Samsung Galaxy M07, 4 GB, 64 GB', 11999, 4.0, 2113),
  item(4, 'B0SAMPLE04', 'realme NARZO 80 Lite 5G, 4 GB, 128 GB', 10499, 4.1, 3870, '16% off'),
  item(5, 'B0SAMPLE05', 'iQOO Z10 Lite 5G, 4 GB, 128 GB', 9999, 4.1, 2950),
];

export function fixture(
  name: DevState,
  lang: Lang,
): { state: AppState; panel?: boolean; help?: boolean; settings?: boolean; modes?: Modes } {
  const L = (key: Key): Line =>
    lang === 'en' ? { text: LINES.en[key], lang } : { text: LINES[lang][key], textEn: LINES.en[key], lang };
  const found: Line = {
    text: `${L('count').text} ${L('best').text}`,
    textEn: `${LINES.en.count} ${LINES.en.best}`,
    lang,
  };
  const pipeline: PipelineTurn = {
    n: 1,
    heard: L('heard'),
    steps: [
      { label: `Speech to text (${lang})`, ms: 840, detail: 'Bhashini ASR' },
      { label: 'Understand', ms: 2100, detail: 'NVIDIA Nemotron: search “phone”, up to ₹15,000' },
      { label: 'Amazon', ms: 6300, detail: 'Extension: opening, searching, reading 16 results, ranking' },
      { label: 'Write the answer', ms: 0, detail: 'Template, no model call' },
      ...(lang === 'en'
        ? []
        : [{ label: `English to ${lang === 'te' ? 'Telugu' : 'Hindi'}`, ms: 600, detail: 'Bhashini MT' }]),
      { label: 'Text to speech', ms: 2900, detail: 'Bhashini TTS, first sentence' },
    ],
    pairs: (['count', 'best'] as const).map((k) => ({ en: LINES.en[k], text: LINES[lang][k], lang })),
  };
  const base: AppState = {
    ...initialState,
    phase: 'idle',
    lang,
    langLocked: true,
    extension: 'connected',
    caption: { ...L('best'), who: 'saarathi' },
    results: { kind: 'list', heading: 'Results for phone under ₹15,000', items: ITEMS },
    turns: [
      { ...L('heard'), who: 'user' },
      { ...found, who: 'saarathi' },
    ],
    suggestions: ['Tell me more about the second one', 'Compare the first two', 'Slower'],
    pipeline: [pipeline],
  };

  const compareTable = {
    caption: 'Redmi 13 5G and Motorola G57 Power 5G',
    columns: ['', 'Redmi 13 5G', 'Motorola G57 Power 5G'],
    rows: [
      ['Price', '₹13,999', '₹14,999'],
      ['Rating', '4.2 from 5,400 reviews', '4.2 from 1,248 reviews'],
      ['Memory', '6 GB RAM, 128 GB', '8 GB RAM, 128 GB'],
      ['Battery', '5,030 mAh', '7,000 mAh'],
      ['In stock', 'Yes', 'Yes'],
    ],
  };

  switch (name) {
    case 'choosing':
      return {
        state: {
          ...base,
          phase: 'greeting',
          langLocked: false,
          choosing: true,
          caption: {
            text: 'Welcome to Saarathi. How would you like to shop? You can choose more than one.',
            lang: 'en',
            who: 'saarathi',
          },
          results: undefined,
          turns: [],
          pipeline: [],
          suggestions: ['One', 'Two and three', 'All three'],
        },
        modes: { ...NO_MODES, voice: true, guided: true },
      };
    case 'easy':
      return {
        state: { ...base, handsfree: true, lastIntent: 'search' },
        modes: { ...NO_MODES, voice: true, motor: true },
      };
    case 'guided':
      return {
        state: {
          ...base,
          lastIntent: 'search',
          results: { kind: 'list', heading: 'Results for phone under ₹15,000', items: ITEMS.slice(0, 3) },
        },
        modes: { ...NO_MODES, guided: true },
      };
    case 'guided-compare':
      return {
        state: {
          ...base,
          handsfree: true,
          lastIntent: 'compare',
          caption: { ...L('compare'), who: 'saarathi' },
          results: { kind: 'table', heading: 'Comparing 2 phones', table: compareTable },
          suggestions: ['Add the first one to my cart', 'Tell me more about the Motorola', 'Repeat that'],
        },
        modes: { ...NO_MODES, guided: true, motor: true },
      };
    case 'start':
      return { state: { ...initialState, extension: 'connected' } };
    case 'greeting':
      return {
        state: {
          ...base,
          phase: 'greeting',
          langLocked: false,
          caption: { ...L('greeting'), who: 'saarathi' },
          results: undefined,
          turns: [],
          pipeline: [],
          suggestions: ['Phones under 15,000', 'Earphones under 2,000', 'What can you do?'],
        },
      };
    case 'idle':
    case 'listening':
    case 'understanding':
      return { state: { ...base, phase: name } };
    case 'handsfree':
      return { state: { ...base, handsfree: true } };
    case 'panel':
      return { state: base, panel: true };
    case 'help':
      return { state: base, help: true };
    case 'settings':
      return { state: base, settings: true };
    case 'working':
      return {
        state: {
          ...base,
          phase: 'working',
          caption: { ...L('heard'), who: 'user' },
          results: undefined,
          turns: base.turns.slice(0, 1),
          progress: { command: 'search_product', stage: 'reading_results', message: L('reading').text, lang },
        },
      };
    case 'speaking':
      return {
        state: {
          ...base,
          phase: 'speaking',
          caption: { ...L('option1'), who: 'saarathi' },
          chunk: { index: 2, total: 6 },
        },
      };
    case 'compare':
      return {
        state: {
          ...base,
          phase: 'speaking',
          caption: { ...L('compare'), who: 'saarathi' },
          chunk: { index: 1, total: 2 },
          results: {
            kind: 'table',
            heading: 'Comparing 2 phones',
            table: {
              caption: 'Redmi 13 5G and Motorola G57 Power 5G',
              columns: ['', 'Redmi 13 5G', 'Motorola G57 Power 5G'],
              rows: [
                ['Price', '₹13,999', '₹14,999'],
                ['Rating', '4.2 from 5,400 reviews', '4.2 from 1,248 reviews'],
                ['Memory', '6 GB RAM, 128 GB', '8 GB RAM, 128 GB'],
                ['Battery', '5,030 mAh', '7,000 mAh'],
                ['In stock', 'Yes', 'Yes'],
              ],
            },
          },
          suggestions: ['Add the first one to my cart', 'Tell me more about the Motorola', 'Repeat that'],
        },
      };
    case 'details':
      return {
        state: {
          ...base,
          phase: 'speaking',
          caption: { ...L('details'), who: 'saarathi' },
          chunk: { index: 1, total: 3 },
          results: {
            kind: 'bullets',
            heading: 'Motorola G57 Power 5G, 8 GB, 128 GB',
            bullets: [
              '6.7 inch 120 Hz display',
              '7,000 mAh battery',
              '8 GB RAM, 128 GB storage',
              'In stock, sold by Amazon',
            ],
            links: [{ href: 'https://www.amazon.in/dp/B0SAMPLE02', label: 'Motorola G57 Power 5G' }],
          },
          suggestions: ['Add it to my cart', 'How are the reviews?', 'Repeat that'],
        },
      };
    case 'confirming':
      return {
        state: {
          ...base,
          phase: 'confirming',
          caption: { ...L('confirm'), who: 'saarathi' },
          confirm: { title: 'Motorola G57 Power 5G, 8 GB, 128 GB', price: '₹14,999', quantity: 1 },
          suggestions: ['Yes', 'No', 'Repeat that'],
        },
      };
    case 'handoff':
      return {
        state: {
          ...base,
          phase: 'handoff',
          caption: { ...L('signin'), who: 'saarathi' },
          handoff: { kind: 'login_required', prompt: LINES.en.signin },
          progress: { command: 'search_product', stage: 'searching', message: L('searching').text, lang },
          suggestions: ['Stop', 'Repeat that'],
        },
      };
    case 'error':
      return {
        state: {
          ...base,
          phase: 'error',
          extension: 'reload',
          caption: { ...L('extension'), who: 'saarathi' },
          problem: TASK_PROBLEMS.EXTENSION_UNAVAILABLE!,
          suggestions: ['Try again', 'What can you do?'],
        },
      };
    case 'missing':
      return {
        state: {
          ...base,
          phase: 'error',
          extension: 'missing',
          caption: { ...L('missing'), who: 'saarathi' },
          results: undefined,
          turns: [],
          problem: EXTENSION_MISSING,
          suggestions: ['What can you do?'],
        },
      };
    case 'offline':
      return {
        state: {
          ...base,
          phase: 'offline',
          caption: { ...L('offline'), who: 'saarathi' },
          problem: OFFLINE,
          suggestions: ['Try again'],
        },
      };
  }
}
