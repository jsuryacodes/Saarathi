import { useEffect, useRef, type CSSProperties } from 'react';
import type { Settings } from '../settings';
import {
  specFor,
  trackFor,
  workingWord,
  type AppState,
  type Handoff,
  type Lang,
  type Phase,
} from '../state/machine';
import type { Actions } from '../voice/controller';
import { steady } from './Access';

/** Phases where the caption is the last thing said, shown dimmed until a new line arrives. */
const PREVIOUS: Phase[] = ['idle', 'listening', 'understanding'];

const HANDOFF_TITLE: Record<Handoff['kind'], string> = {
  login_required: 'Amazon wants you to sign in',
  captcha: 'Amazon is showing a security check',
  otp: 'Amazon sent you a one-time code',
};
const HANDOFF_DO: Record<Handoff['kind'], string> = {
  login_required: 'The Amazon tab is open and in front. Sign in there, or ask a sighted helper to.',
  captcha: 'The Amazon tab is open and in front. A sighted helper may need to complete the check.',
  otp: 'The Amazon tab is open and in front. Type the code from your phone into it.',
};

/** The centre of the page: the words being spoken, any question or problem, and the talk key. */
export function Now({
  state,
  settings,
  act,
  large,
}: {
  state: AppState;
  settings: Settings;
  act: Actions;
  /** Large, tremor-safe controls (easy control or guided shopping). */
  large?: boolean;
}) {
  /** A press: in large mode a second one within a moment is a tremor, and ignored. */
  const press = (fn: () => void) => () => (large ? steady(fn) : fn());
  const { phase, caption: c, chunk } = state;
  const prev = c && c.who !== 'user' && PREVIOUS.includes(phase);
  // A long question can push Yes / No below the fold on a phone: bring them into view when it is asked.
  const yesNo = useRef<HTMLDivElement>(null);
  const asking = !!state.confirm;
  useEffect(() => {
    if (asking) yesNo.current?.scrollIntoView({ block: 'nearest' });
  }, [asking]);
  const who =
    c?.who === 'user'
      ? 'You said'
      : phase === 'confirming'
        ? 'Saarathi asks'
        : prev
          ? 'Saarathi said'
          : 'Saarathi';
  const working = phase === 'working' && state.progress;
  const spec = specFor(phase, state.handsfree);
  return (
    <section className="now" aria-labelledby="h-now">
      <h2 id="h-now" className="vh">
        Now
      </h2>
      {c && (
        <div className="caption">
          <p className="who">{who}</p>
          <p key={c.text} className={prev ? 'line prev' : 'line'} lang={c.lang}>
            {c.text}
          </p>
          {settings.showEnglish && c.textEn && c.lang !== 'en' && (
            <p className={prev ? 'line-en prev' : 'line-en'} lang="en">
              {c.who === 'user' ? `Understood as: ${c.textEn}` : c.textEn}
            </p>
          )}
          {chunk && (
            <div className="chunk" aria-hidden="true">
              <span>
                Part {chunk.index} of {chunk.total}
              </span>
              <i style={{ '--p': chunk.index / chunk.total } as CSSProperties} />
            </div>
          )}
        </div>
      )}

      {state.confirm && (
        <div className="ask" role="group" aria-labelledby="h-confirm">
          <h3 id="h-confirm">Add to your Amazon cart?</h3>
          <p className="ask-item">{state.confirm.title}</p>
          <dl className="ask-facts">
            {state.confirm.price && (
              <div>
                <dt>Price</dt>
                <dd>{state.confirm.price}</dd>
              </div>
            )}
            <div>
              <dt>Quantity</dt>
              <dd>{state.confirm.quantity}</dd>
            </div>
          </dl>
          <div className="yn" ref={yesNo}>
            <button
              className="key"
              type="button"
              aria-keyshortcuts="Y Alt+Y"
              onClick={press(() => act.say('yes'))}
            >
              Yes, add it <kbd aria-hidden="true">Y</kbd>
            </button>
            <button
              className="key"
              type="button"
              aria-keyshortcuts="N Alt+N"
              onClick={press(() => act.say('no'))}
            >
              No <kbd aria-hidden="true">N</kbd>
            </button>
          </div>
          <p className="ask-note">Or hold Space and say yes or no. Nothing is added until you say yes.</p>
        </div>
      )}

      {state.handoff && (
        <div className="ask" role="group" aria-labelledby="h-handoff">
          <h3 id="h-handoff">{HANDOFF_TITLE[state.handoff.kind]}</h3>
          <p>{HANDOFF_DO[state.handoff.kind]}</p>
          <p>Saarathi waits up to 3 minutes and carries on by itself when you are done.</p>
          <button className="btn" type="button" aria-keyshortcuts="Escape" onClick={act.stop}>
            Stop waiting <kbd aria-hidden="true">Esc</kbd>
          </button>
        </div>
      )}

      {state.problem && (
        <div className="ask problem" role="group" aria-labelledby="h-problem">
          <h3 id="h-problem">Problem: {state.problem.title}</h3>
          <p>{state.problem.detail}</p>
          {state.problem.action === 'reload' ? (
            <button className="btn" type="button" onClick={() => location.reload()}>
              Reload page
            </button>
          ) : (
            <button className="btn" type="button" onClick={act.stop}>
              Try again
            </button>
          )}
        </div>
      )}

      <div className="control">
        <TalkKey
          phase={phase}
          // While working: the line Saarathi speaks for the extension's progress, in the user's language.
          sub={working ? working.message : spec.sub}
          subLang={working ? working.lang : 'en'}
          word={phase === 'working' ? workingWord(state.progress?.command) : spec.key}
          handsfree={state.handsfree}
          large={large}
          act={act}
        />
        <div className="meter" aria-hidden="true">
          <span />
        </div>
        {state.progress && (
          <ol className="stages" aria-label="Progress on Amazon">
            {trackFor(state.progress).map((s) => (
              <li
                key={s.label}
                data-done={s.status === 'done'}
                aria-current={s.status === 'now' ? 'step' : undefined}
              >
                {s.label}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

/** A Space press shorter than this is a tap: it toggles listening on, and the next press sends. */
const TAP_MS = 300;

/**
 * Push to talk: hold Space and let go to send, or tap Space (or click, or Enter) once to start and again to send.
 * Hands-free: the microphone is always on, and the key silences Saarathi. The key has focus on load, so a
 * screen-reader user's Space reaches it.
 */
function TalkKey(props: {
  phase: Phase;
  word: string;
  sub: string;
  subLang: Lang;
  handsfree: boolean;
  act: Actions;
  large?: boolean;
}) {
  const { phase, act } = props;
  const spaceUp = useRef(false);
  const downAt = useRef(0);
  const listening = phase === 'listening';
  return (
    <button
      id="talk"
      className="key talk"
      type="button"
      // Focus lands here on load and after Start (brief §6).
      autoFocus
      // A toggle only in push to talk, where it switches the microphone.
      aria-pressed={props.handsfree ? undefined : listening}
      aria-keyshortcuts="Space"
      aria-describedby={props.sub ? 'talk-sub' : undefined}
      onKeyDown={(e) => {
        if (e.code !== 'Space') return;
        e.preventDefault();
        if (e.repeat) return;
        if (listening) return act.talkUp(); // second tap
        downAt.current = e.timeStamp;
        act.talkDown();
      }}
      onKeyUp={(e) => {
        if (e.code !== 'Space') return;
        e.preventDefault();
        // The browser may still turn this keyup into a click: ignore that one, and only that one.
        spaceUp.current = true;
        setTimeout(() => (spaceUp.current = false));
        if (listening && e.timeStamp - downAt.current >= TAP_MS) act.talkUp(); // let go after holding
      }}
      onClick={() => {
        if (spaceUp.current) return;
        const go = () => (listening ? act.talkUp() : act.talkDown());
        // Large mode: tap to start, tap to send, and a tremor's quick second tap doesn't send an empty clip.
        if (props.large) steady(go);
        else go();
      }}
    >
      <span className="talk-state">{props.word}</span>
      {props.sub && (
        <span className="talk-sub" id="talk-sub" lang={props.subLang}>
          {props.sub}
        </span>
      )}
    </button>
  );
}
