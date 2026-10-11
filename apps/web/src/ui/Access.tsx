/**
 * The shopping-mode choice and what the modes add to the page (modes.ts):
 *   - ModeChooser: the three options at the start, big tick boxes, also answered by voice ("one and three").
 *   - QuickControls: large Repeat / Slower / Faster / Stop / Help keys with icons (easy control, guided).
 *   - ShoppingGuide: the purchase steps, where the user is, and what to say next (guided).
 *   - SummaryCards / CompareCards: plain-language cards for every product and for a comparison, all at once (guided).
 * Every control here is a steady button: a second press within STEADY_MS is ignored, so a hand tremor's double tap
 * doesn't add two things or skip a step.
 */
import type { Item } from '@saarathi/extension-client';
import type { ShoppingMode } from '@saarathi/voice-client';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import {
  GUIDE,
  MODE_OPTIONS,
  chosenModes,
  compareSummary,
  guideStep,
  productSummary,
  type Modes,
} from '../modes';
import type { Table } from '../state/machine';
import type { Actions } from '../voice/controller';

// ─── Steady presses ───────────────────────────────────────────────────────────

/** A press this soon after the last accepted one is a tremor's double tap, not a new press. */
export const STEADY_MS = 800;
let lastPress = -Infinity;

/** Runs `fn` unless a steady button was pressed less than STEADY_MS ago (shared by every steady button). */
export function steady(fn: () => void, now = performance.now()) {
  if (now - lastPress < STEADY_MS) return;
  lastPress = now;
  fn();
}

/** A button that ignores a second press within STEADY_MS. */
export function SteadyButton({
  onPress,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { onPress: () => void }) {
  return <button type="button" {...rest} onClick={() => steady(onPress)} />;
}

// ─── Icons ────────────────────────────────────────────────────────────────────

const PATHS: Record<string, ReactNode> = {
  repeat: (
    <>
      <path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.7" />
      <path d="M20 3v5.7h-5.7" />
      <path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.3" />
      <path d="M4 21v-5.7h5.7" />
    </>
  ),
  slower: (
    <>
      <path d="M11 6 5 12l6 6" />
      <path d="M19 6l-6 6 6 6" />
    </>
  ),
  faster: (
    <>
      <path d="m13 6 6 6-6 6" />
      <path d="m5 6 6 6-6 6" />
    </>
  ),
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .9-1 1.6v.6" />
      <path d="M12 17.3v.2" />
    </>
  ),
  ear: (
    <>
      <path d="M7 9a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-5.4 1.8" />
      <path d="M10 9a2 2 0 0 1 4 0" />
    </>
  ),
  cart: (
    <>
      <path d="M3 4h2.5l2.2 10.2a1.5 1.5 0 0 0 1.5 1.2h7.7a1.5 1.5 0 0 0 1.5-1.1L20 8H6.3" />
      <circle cx="9.5" cy="19.5" r="1.4" />
      <circle cx="17" cy="19.5" r="1.4" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
      <path d="M12 17.5V21" />
    </>
  ),
  pause: (
    <>
      <path d="M9 6v12" />
      <path d="M15 6v12" />
    </>
  ),
  go: (
    <>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </>
  ),
};

/** A simple line icon, always next to words (never alone), so it is hidden from screen readers. */
export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}

// ─── The choice at the start ──────────────────────────────────────────────────

export function ModeChooser(props: {
  modes: Modes;
  onChange: (m: Modes) => void;
  act: Pick<Actions, 'finishChoosing'>;
}) {
  const { modes } = props;
  return (
    <section className="choose" aria-labelledby="h-choose">
      <h2 id="h-choose">How do you want to shop?</h2>
      <div className="choose-body">
        <p className="choose-lede">
          Choose one or more. Say the numbers, like <q>one and three</q>, or <q>all</q>. Or tick them and
          press <strong>Start shopping</strong>.
        </p>
        <fieldset className="modes">
          <legend className="vh">Shopping modes, choose one or more</legend>
          {MODE_OPTIONS.map((o) => (
            <label key={o.mode} className="mode" data-on={modes[o.mode]}>
              <input
                type="checkbox"
                checked={modes[o.mode]}
                onChange={(e) => {
                  const on = e.target.checked;
                  steady(() => props.onChange({ ...modes, [o.mode]: on }));
                }}
              />
              <span className="mode-n" aria-hidden="true">
                {o.n}
              </span>
              <span className="mode-text">
                <span className="mode-title">
                  <span className="vh">Option {o.n}: </span>
                  {o.title}
                </span>
                <span className="mode-in">
                  <span lang="te">{o.te}</span> · <span lang="hi">{o.hi}</span>
                </span>
                <span className="mode-detail">{o.detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <SteadyButton
          className="key key-go"
          onPress={() => props.act.finishChoosing(chosenModes(modes) as ShoppingMode[])}
        >
          <Icon name="go" /> Start shopping
        </SteadyButton>
      </div>
    </section>
  );
}

// ─── Large controls ───────────────────────────────────────────────────────────

/** Large keys for what the keyboard shortcuts do (R, + / −, Esc, ?), for people who can't use the keyboard well. */
export function QuickControls({ act }: { act: Pick<Actions, 'say' | 'stop'> }) {
  const keys: [keyof typeof PATHS, string, () => void][] = [
    ['repeat', 'Repeat', () => act.say('Repeat that')],
    ['slower', 'Slower', () => act.say('Slower')],
    ['faster', 'Faster', () => act.say('Faster')],
    ['stop', 'Stop', () => act.stop()],
    ['help', 'Help', () => act.say('What can you do?')],
  ];
  return (
    <section className="quick" aria-labelledby="h-quick">
      <h2 id="h-quick">Quick controls</h2>
      <ul>
        {keys.map(([icon, label, run]) => (
          <li key={label}>
            <SteadyButton className="key big" onPress={run}>
              <Icon name={icon} /> {label}
            </SteadyButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ─── The purchase guide ───────────────────────────────────────────────────────

export function ShoppingGuide({ lastIntent, act }: { lastIntent?: string; act: Pick<Actions, 'say'> }) {
  const at = guideStep(lastIntent);
  return (
    <section className="guide" aria-labelledby="h-guide">
      <h2 id="h-guide">Your steps to buy</h2>
      <ol className="guide-steps">
        {GUIDE.map((s, i) => (
          <li key={s.title} data-done={i < at} aria-current={i === at ? 'step' : undefined}>
            <span className="guide-n" aria-hidden="true">
              {i < at ? '✓' : i + 1}
            </span>
            <span className="guide-text">
              <span className="guide-title">
                {i < at && <span className="vh">Done: </span>}
                {i === at && <span className="vh">Now: </span>}
                {s.title}
              </span>
              {i === at && s.note && <span className="guide-note">{s.note}</span>}
              {i === at && s.say && (
                <SteadyButton className="key big" onPress={() => act.say(s.say!)}>
                  <Icon name="mic" /> Say: “{s.say}”
                </SteadyButton>
              )}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ─── Summary cards ────────────────────────────────────────────────────────────

/** Every product as a plain card, all on screen at once, each with large Hear more / Add to cart keys. */
export function SummaryCards({ items, act }: { items: Item[]; act: Pick<Actions, 'say'> }) {
  return (
    <ol className="cards">
      {items.map((it) => (
        <li key={it.asin} className="card">
          <h3>
            <span className="card-n">{it.rank}</span> {it.spokenTitle}
          </h3>
          <dl className="card-lines">
            {productSummary(it).map((l) => (
              <div key={l.label}>
                <dt>{l.label}</dt>
                <dd>{l.text}</dd>
              </div>
            ))}
          </dl>
          <div className="card-keys">
            <SteadyButton className="key big" onPress={() => act.say(`Tell me about number ${it.rank}`)}>
              <Icon name="ear" /> Hear more<span className="vh"> about {it.spokenTitle}</span>
            </SteadyButton>
            <SteadyButton className="key big" onPress={() => act.say(`Add number ${it.rank} to my cart`)}>
              <Icon name="cart" /> Add to cart<span className="vh">: {it.spokenTitle}</span>
            </SteadyButton>
          </div>
          <p className="card-note">Saarathi asks before adding anything.</p>
          <a className="card-link" href={it.url} target="_blank" rel="noopener noreferrer">
            Open on Amazon.in<span className="vh">: {it.spokenTitle} (opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ol>
  );
}

/** A comparison as plain cards: one per product, then the short verdict. The table stays below for detail. */
export function CompareCards({ table, act }: { table: Table; act: Pick<Actions, 'say'> }) {
  const { products, verdict } = compareSummary(table);
  const ordinal = ['first', 'second', 'third'];
  return (
    <div className="compare-cards">
      {verdict.length > 0 && (
        <div className="card verdict">
          <h3>In short</h3>
          <ul>
            {verdict.map((v) => (
              <li key={v}>{v}</li>
            ))}
          </ul>
        </div>
      )}
      <ol className="cards">
        {products.map((p, i) => (
          <li key={p.name} className="card">
            <h3>
              <span className="card-n">{i + 1}</span> {p.name}
            </h3>
            <dl className="card-lines">
              {p.lines.map((l) => (
                <div key={l.label}>
                  <dt>{l.label}</dt>
                  <dd>{l.text}</dd>
                </div>
              ))}
            </dl>
            <div className="card-keys">
              <SteadyButton
                className="key big"
                onPress={() => act.say(`Add the ${ordinal[i] ?? 'first'} one to my cart`)}
              >
                <Icon name="cart" /> Add to cart<span className="vh">: {p.name}</span>
              </SteadyButton>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
