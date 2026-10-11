import { describe, expect, it } from 'vitest';
import {
  SPEC,
  canHandle,
  specFor,
  initialState,
  reduce,
  trackFor,
  type AppState,
  type Event,
  type Phase,
  type Problem,
  workingWord,
} from './machine';
import type { Stage } from '@saarathi/extension-client';

const run = (events: Event[], from: AppState = initialState) => events.reduce(reduce, from);
const te = { text: 'పదిహేను వేల లోపు ఫోన్ చూపించు', textEn: 'show phones under 15000', lang: 'te' as const };
const reply = {
  text: 'ఇక్కడ ఉత్తమ 5 ఎంపికలు ఉన్నాయి.',
  textEn: 'Here are the best 5 options.',
  lang: 'te' as const,
};
const searching = {
  command: 'search_product',
  stage: 'searching',
  message: 'అమెజాన్‌లో వెతుకుతున్నాను.',
  lang: 'te',
} as const;
const problem: Problem = { title: 'Can’t reach the extension', detail: 'Reload the page.', action: 'reload' };
const idle = run([{ type: 'START' }, { type: 'GREETING_DONE' }]);
const working = run([{ type: 'TALK_DOWN' }, { type: 'TALK_UP' }, { type: 'PROGRESS', ...searching }], idle);

describe('state machine', () => {
  it('walks a whole spoken turn', () => {
    const steps: [Event, Phase][] = [
      [{ type: 'START' }, 'greeting'],
      [{ type: 'GREETING_DONE' }, 'idle'],
      [{ type: 'TALK_DOWN' }, 'listening'],
      [{ type: 'TALK_UP' }, 'understanding'],
      [{ type: 'HEARD', line: te }, 'understanding'],
      [{ type: 'LANG', lang: 'te', locked: true }, 'understanding'],
      [{ type: 'PROGRESS', ...searching }, 'working'],
      [{ type: 'SPEAK', line: reply, index: 1, total: 2 }, 'speaking'],
      [{ type: 'REPLY_DONE', turn: { ...reply, who: 'saarathi' } }, 'idle'],
    ];
    let s = initialState;
    for (const [event, phase] of steps) {
      s = reduce(s, event);
      expect(s.phase, event.type).toBe(phase);
    }
    expect(s.turns.map((t) => t.who)).toEqual(['user', 'saarathi']);
    expect(s).toMatchObject({ lang: 'te', langLocked: true, caption: { who: 'saarathi', text: reply.text } });
    expect(s.chunk).toBeUndefined();
    expect(s.progress).toBeUndefined();
  });

  it('ignores events that are not allowed in the current phase', () => {
    for (const e of [
      { type: 'TEXT', text: 'hi' },
      { type: 'TALK_DOWN' },
      { type: 'FAIL', problem },
    ] as Event[])
      expect(reduce(initialState, e), `${e.type} before Start`).toBe(initialState);
    expect(reduce(idle, { type: 'TALK_UP' })).toBe(idle);
    expect(reduce(idle, { type: 'ONLINE' })).toBe(idle);
    expect(reduce(idle, { type: 'START' })).toBe(idle);
    expect(canHandle('idle', 'PROGRESS')).toBe(false);
    expect(canHandle('idle', 'RESULTS')).toBe(true);
  });

  it('tags typed Telugu and Hindi with their language before the session knows it', () => {
    expect(reduce(idle, { type: 'TEXT', text: 'నువ్వు ఏమి చేయగలవు?' }).caption?.lang).toBe('te');
    expect(reduce(idle, { type: 'TEXT', text: 'फ़ोन दिखाओ' }).turns.at(-1)?.lang).toBe('hi');
    expect(reduce(idle, { type: 'TEXT', text: 'phones' }).caption?.lang).toBe('en');
  });

  it('returns to idle when a turn ends without speaking', () => {
    const thinking = run([{ type: 'TALK_DOWN' }, { type: 'TALK_UP' }], idle);
    expect(reduce(thinking, { type: 'REPLY_DONE' }).phase).toBe('idle');
  });

  it('drops a late progress message after Esc', () => {
    const stopped = reduce(working, { type: 'STOP' });
    expect(stopped.phase).toBe('idle');
    expect(stopped.progress).toBeUndefined();
    expect(reduce(stopped, { type: 'PROGRESS', ...searching, stage: 'ranking' })).toBe(stopped);
  });

  it('lets talking interrupt anything after Start', () => {
    const greeting = reduce(initialState, { type: 'START' });
    const speaking = reduce(working, { type: 'SPEAK', line: reply, index: 1, total: 1 });
    const confirming = run(
      [
        { type: 'TEXT', text: 'add the second one' },
        { type: 'ASK_CONFIRM', confirm: { title: 'Moto', quantity: 1 } },
      ],
      idle,
    );
    for (const s of [greeting, idle, working, speaking, confirming]) {
      const next = reduce(s, { type: 'TALK_DOWN' });
      expect(next.phase, s.phase).toBe('listening');
      expect(next.confirm).toBeUndefined();
      expect(next.progress).toBeUndefined();
    }
  });

  it('holds the confirm question only while confirming, while the question is spoken', () => {
    const s = run(
      [
        { type: 'TEXT', text: 'add it' },
        { type: 'ASK_CONFIRM', confirm: { title: 'Motorola G57', price: '₹14,999', quantity: 1 } },
        // The question is spoken, then logged: the screen keeps waiting for the answer.
        { type: 'SPEAK', line: reply, index: 1, total: 1 },
        { type: 'REPLY_DONE', turn: { ...reply, who: 'saarathi' } },
      ],
      idle,
    );
    expect(s).toMatchObject({
      phase: 'confirming',
      confirm: { title: 'Motorola G57' },
      caption: { who: 'saarathi', text: reply.text },
    });
    expect(s.turns.at(-1)).toMatchObject({ who: 'saarathi', text: reply.text });
    expect(reduce(s, { type: 'STOP' }).confirm).toBeUndefined();
    const answered = reduce(s, { type: 'TEXT', text: 'yes' });
    expect(answered.phase).toBe('understanding');
    expect(answered).not.toHaveProperty('confirm');
  });

  it('pauses for a hand-off and resumes working', () => {
    const s = run(
      [
        { type: 'HANDOFF', handoff: { kind: 'login_required', prompt: 'Sign in.' } },
        { type: 'SPEAK', line: reply, index: 1, total: 1 },
      ],
      working,
    );
    expect(s).toMatchObject({
      phase: 'handoff',
      handoff: { kind: 'login_required' },
      progress: { stage: 'searching' },
    });
    const back = reduce(s, { type: 'HANDOFF_CLEARED' });
    expect(back.phase).toBe('working');
    expect(back.handoff).toBeUndefined();
  });

  it('survives errors and going offline', () => {
    const failed = reduce(working, { type: 'FAIL', problem });
    expect(failed).toMatchObject({ phase: 'error', problem });
    expect(failed.progress).toBeUndefined();
    // The problem is spoken and logged without leaving it.
    const said = run([{ type: 'SPEAK', line: reply, index: 1, total: 1 }, { type: 'REPLY_DONE' }], failed);
    expect(said).toMatchObject({ phase: 'error', problem, caption: { text: reply.text } });
    const retried = reduce(failed, { type: 'TALK_DOWN' });
    expect(retried.phase).toBe('listening');
    expect(retried).not.toHaveProperty('problem');
    const offline = reduce(working, { type: 'OFFLINE', problem });
    expect(offline.phase).toBe('offline');
    const online = reduce(offline, { type: 'ONLINE' });
    expect(online.phase).toBe('idle');
    expect(online).not.toHaveProperty('problem');
    expect(reduce(offline, { type: 'TALK_DOWN' }).phase).toBe('listening');
  });

  it('keeps data events phase-neutral', () => {
    const s = reduce(working, { type: 'EXTENSION', status: 'reload' });
    expect(s).toMatchObject({ phase: 'working', extension: 'reload' });
    expect(reduce(s, { type: 'LANG', lang: 'hi', locked: true })).toMatchObject({
      phase: 'working',
      lang: 'hi',
    });
    expect(reduce(s, { type: 'SUGGEST', phrases: ['Yes'] }).suggestions).toEqual(['Yes']);
    const logged = run(
      [
        { type: 'LOG', turn: { n: 1, heard: te, steps: [{ label: 'ASR', ms: 800 }], pairs: [] } },
        {
          type: 'LOG',
          turn: {
            n: 1,
            heard: te,
            steps: [
              { label: 'ASR', ms: 800 },
              { label: 'LLM', ms: 2100 },
            ],
            pairs: [],
          },
        },
      ],
      s,
    );
    expect(logged.pipeline).toHaveLength(1);
    expect(logged.pipeline[0]!.steps).toHaveLength(2);
  });

  it('describes every phase and the stage track', () => {
    for (const s of Object.values(SPEC)) expect(s.key).toBeTruthy();
    const track = (command: string, stage: Stage) => trackFor({ command, stage });
    expect(track('search_product', 'reading_results').map((s) => s.status)).toEqual([
      'done',
      'done',
      'now',
      'next',
    ]);
    expect(track('add_to_cart', 'verifying').at(-1)).toEqual({ label: 'Checking the cart', status: 'now' });
    // The same stage in another command's track: opening the cart is not opening a search.
    expect(track('get_cart', 'opening_site')[0]).toEqual({ label: 'Opening your cart', status: 'now' });
    expect(workingWord('get_product_details')).toBe('Reading the product…');
  });

  it('keeps what Saarathi said since the user last spoke, for the screen reader', () => {
    const line = { text: 'One.', lang: 'en' as const };
    const s = run(
      [
        { type: 'SPEAK', line, index: 1, total: 2 },
        { type: 'SPEAK', line: { ...line, text: 'Two.' }, index: 2, total: 2 },
      ],
      working,
    );
    expect(s.said.map((l) => l.text)).toEqual(['One.', 'Two.']);
    // Still there after the reply (R repeats add to it), cleared when the user talks or types.
    expect(run([{ type: 'REPLY_DONE' }], s).said).toHaveLength(2);
    expect(run([{ type: 'REPLY_DONE' }, { type: 'TALK_DOWN' }], s).said).toEqual([]);
    expect(run([{ type: 'REPLY_DONE' }, { type: 'TEXT', text: 'hi' }], s).said).toEqual([]);
  });

  it('words the talk key for hands-free, where talking needs no key', () => {
    expect(run([{ type: 'HANDSFREE', on: true }], initialState).handsfree).toBe(true);
    expect(specFor('idle', false).key).toBe('Hold Space to talk');
    expect(specFor('idle', true)).toMatchObject({ key: 'Listening for your voice', announce: 'Ready' });
    expect(specFor('working', true)).toEqual(SPEC.working);
  });
});
