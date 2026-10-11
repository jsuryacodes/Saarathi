import { useState, type CSSProperties } from 'react';
import { MODE_OPTIONS, type Modes } from '../modes';
import type { PipelineTurn, Results as ResultsData, Turn } from '../state/machine';
import type { Actions } from '../voice/controller';

const count = (n: number) => n.toLocaleString('en-IN');

/** The shopping-mode choice at the start of a session (BACKEND.md §2): tick, or say the numbers. */
export function ModeChoice(props: { modes: Modes; onChange: (m: Modes) => void; act: Actions }) {
  const { modes, onChange, act } = props;
  return (
    <section className="modes" aria-labelledby="h-modes">
      <h2 id="h-modes">How do you want to shop?</h2>
      <div>
        <p>Choose one or more, or say the numbers: “one and three”.</p>
        <ul className="mode-list">
          {MODE_OPTIONS.map((o) => (
            <li key={o.mode}>
              <label>
                <input
                  type="checkbox"
                  checked={modes[o.mode]}
                  onChange={(e) => onChange({ ...modes, [o.mode]: e.target.checked })}
                />
                <span>
                  {o.n}. {o.title}{' '}
                  <span className="mode-in">
                    <span lang="te">{o.te}</span> · <span lang="hi">{o.hi}</span>
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <button
          className="btn"
          type="button"
          onClick={() => act.finishChoosing(MODE_OPTIONS.filter((o) => modes[o.mode]).map((o) => o.mode))}
        >
          Start shopping
        </button>
      </div>
    </section>
  );
}

/** "You can say…": up to 3 phrases for this moment; clicking one sends it as a typed turn. */
export function Suggestions({ phrases, act }: { phrases: string[]; act: Actions }) {
  if (!phrases.length) return null;
  return (
    <section className="say" aria-labelledby="h-say">
      <h2 id="h-say">You can say</h2>
      <ul>
        {phrases.map((p) => (
          <li key={p}>
            <button type="button" className="phrase" onClick={() => act.say(p)}>
              “{p}”
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Search results as a numbered list (one h3 per product), or a comparison as a real table. */
export function Results({ results }: { results: ResultsData }) {
  return (
    <section className="results" aria-labelledby="h-results">
      <h2 id="h-results">{results.heading}</h2>
      {results.kind === 'bullets' ? (
        <Bullets bullets={results.bullets} links={results.links} />
      ) : results.kind === 'list' ? (
        <ol className="items">
          {results.items.map((it) => (
            <li key={it.asin}>
              <h3>
                <span className="n">{it.rank}</span> {it.spokenTitle}
              </h3>
              <p className="facts">
                {it.price && <span className="price">{it.price.display}</span>}
                {it.rating !== undefined && <span>{it.rating.toFixed(1)} stars</span>}
                {it.reviewCount !== undefined && <span>{count(it.reviewCount)} reviews</span>}
              </p>
              {it.reasons.length > 0 && <p className="why">{it.reasons.join(' · ')}</p>}
              <a href={it.url} target="_blank" rel="noopener noreferrer">
                Open on Amazon.in<span className="vh">: {it.spokenTitle} (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ol>
      ) : (
        <div className="table-wrap" role="region" aria-labelledby="cmp-cap" tabIndex={0}>
          <table>
            <caption id="cmp-cap">{results.table.caption}</caption>
            <thead>
              <tr>
                {results.table.columns.map((c, i) =>
                  i === 0 && !c ? (
                    <td key={i} />
                  ) : (
                    <th key={i} scope="col">
                      {c}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {results.table.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, i) =>
                    i === 0 ? (
                      <th key={i} scope="row">
                        {cell}
                      </th>
                    ) : (
                      <td key={i}>{cell}</td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {results.table.summary_en && <p className="why">{results.table.summary_en}</p>}
        </div>
      )}
    </section>
  );
}

/**
 * The conversation as a transcript, newest last. aria-live is off: Saarathi's own voice reads every reply, so the
 * screen reader shouldn't read it a second time (brief §6). The headings let screen-reader users jump through it.
 */
export function Conversation({ turns, showEnglish }: { turns: Turn[]; showEnglish: boolean }) {
  return (
    <section className="conv" aria-labelledby="h-conv">
      <h2 id="h-conv">Conversation</h2>
      <div className="log" role="log" aria-live="off">
        {turns.map((t, i) => (
          <article key={i} className="turn">
            <h3>{t.who === 'user' ? 'You said' : 'Saarathi said'}</h3>
            <p className="said" lang={t.lang}>
              {t.text}
            </p>
            {showEnglish && t.who === 'saarathi' && t.textEn && t.lang !== 'en' && (
              <p className="said-en" lang="en">
                {t.textEn}
              </p>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

/** For users with speech or hearing impairments, and for testing: sent as `text` to /api/understand. */
export function TypedInput({ act }: { act: Actions }) {
  const [text, setText] = useState('');
  return (
    <form
      className="typed"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        act.say(text);
        setText('');
      }}
    >
      <label htmlFor="typed">Type instead of speaking</label>
      <div className="typed-row">
        <input
          id="typed"
          type="text"
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn" type="submit">
          Send
        </button>
      </div>
    </form>
  );
}

/** The keyboard shortcuts (?), and why screen-reader users add Alt. */
export function Shortcuts(props: { open: boolean; onToggle: () => void; handsfree: boolean }) {
  const keys: [string, string][] = [
    [
      'Space',
      props.handsfree
        ? 'Hands-free: stops Saarathi talking. To talk, just talk.'
        : 'Hold, talk, let go to send. Or tap once to start and again to send.',
    ],
    ['Esc', 'Stop everything: Saarathi’s voice and the task on Amazon.'],
    ['R', 'Repeat the last answer.'],
    ['+ / −', 'Faster or slower.'],
    ['Y / N', 'Yes or no, when Saarathi asks before adding to your cart.'],
    ['D', 'Show or hide Behind the scenes.'],
    ['?', 'This list, spoken by Saarathi.'],
  ];
  return (
    <section className="keys" aria-labelledby="h-keys">
      <h2 id="h-keys">
        <button
          type="button"
          className="disclose"
          aria-expanded={props.open}
          aria-controls="keys-body"
          onClick={props.onToggle}
        >
          Keyboard shortcuts
        </button>
      </h2>
      <div id="keys-body" hidden={!props.open}>
        <dl className="keylist">
          {keys.map(([k, what]) => (
            <div key={k}>
              <dt>
                <kbd>{k}</kbd>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <p>
          Single keys work when the talk button has focus (it does when the page opens), or anywhere outside
          the text box. Screen readers use single letters to move around a page, so with NVDA, JAWS or
          VoiceOver hold <kbd>Alt</kbd> (<kbd>Option</kbd> on a Mac) as well: <kbd>Alt</kbd>+<kbd>R</kbd>,{' '}
          <kbd>Alt</kbd>+<kbd>D</kbd>, <kbd>Alt</kbd>+<kbd>?</kbd>. With <kbd>Alt</kbd> they work from
          anywhere, the text box too.
        </p>
      </div>
    </section>
  );
}

/** Per turn: every step and how long it took, and the English the model wrote beside what the user heard. */
export function BehindTheScenes(props: { pipeline: PipelineTurn[]; open: boolean; onToggle: () => void }) {
  return (
    <section className="bts" aria-labelledby="h-bts">
      <h2 id="h-bts">
        <button
          type="button"
          className="disclose"
          aria-expanded={props.open}
          aria-controls="bts-body"
          aria-keyshortcuts="D Alt+D"
          onClick={props.onToggle}
        >
          Behind the scenes
        </button>
      </h2>
      <div id="bts-body" hidden={!props.open}>
        {!props.pipeline.length && (
          <p>Nothing yet. After your first request, each step and its timing appears here.</p>
        )}
        {props.pipeline.map((t) => {
          const max = Math.max(1, ...t.steps.map((s) => s.ms));
          return (
            <div key={t.n} className="bts-turn">
              <h3>
                Turn {t.n}: <span lang={t.heard.lang}>{t.heard.text}</span>
              </h3>
              <table className="timeline">
                <caption className="vh">Steps for turn {t.n}, with how long each took</caption>
                <thead>
                  <tr>
                    <th scope="col">Step</th>
                    <th scope="col">Time</th>
                    <th scope="col">What happened</th>
                  </tr>
                </thead>
                <tbody>
                  {t.steps.map((s, i) => (
                    <tr key={i} style={{ '--ms': s.ms, '--max': max } as CSSProperties}>
                      <th scope="row">{s.label}</th>
                      <td>{(s.ms / 1000).toFixed(1)} s</td>
                      <td>{s.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {t.pairs.length > 0 && (
                <>
                  <h4>What Saarathi thought, and what you heard</h4>
                  <dl className="pairs">
                    {t.pairs.map((p, i) => (
                      <div key={i}>
                        <dt lang="en">{p.en}</dt>
                        <dd lang={p.lang}>{p.text}</dd>
                      </div>
                    ))}
                  </dl>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The backend's display without structured items: options, key specs, cart lines, plus links to Amazon. */
function Bullets({ bullets, links }: { bullets: string[]; links: { href: string; label: string }[] }) {
  const List = bullets.every((b) => /^Option \d/.test(b)) ? 'ol' : 'ul';
  return (
    <>
      {bullets.length > 0 && (
        <List className="bullets">
          {bullets.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </List>
      )}
      {links.length > 0 && (
        <ul className="links">
          {links.map((l) => (
            <li key={l.href}>
              <a href={l.href} target="_blank" rel="noopener noreferrer">
                Open {l.label} on Amazon.in<span className="vh"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
