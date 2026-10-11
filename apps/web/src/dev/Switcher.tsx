/**
 * Dev-only state switcher (`pnpm --filter @saarathi/web dev`): ?state=<name>&lang=te|hi|en&theme=light|dark puts the
 * screen in any state with sample data; &shot hides this bar for screenshots. Lazy-loaded behind
 * import.meta.env.DEV, so production builds don't contain it.
 */
import { useEffect, type Dispatch } from 'react';
import type { Event, Lang } from '../state/machine';
import { NO_MODES, type Modes } from '../modes';
import { STATES, fixture, type DevState } from './fixtures';
import './switcher.css';

const q = new URLSearchParams(location.search);
const state = STATES.find((s) => s === q.get('state'));
const lang = (['te', 'hi', 'en'] as const).find((l) => l === q.get('lang')) ?? 'te';

export default function Switcher(props: {
  dispatch: Dispatch<Event>;
  openPanel: (open: boolean) => void;
  openHelp: (open: boolean) => void;
  openSettings: () => void;
  setModes: (m: Modes) => void;
}) {
  const { dispatch, openPanel, openHelp, openSettings, setModes } = props;
  useEffect(() => {
    if (!state) return; // no ?state: the real flow from Start
    const f = fixture(state, lang);
    dispatch({ type: 'DEV_SET', state: f.state });
    setModes(f.modes ?? { ...NO_MODES, voice: true });
    if (f.panel) openPanel(true);
    if (f.help) openHelp(true);
    if (f.settings) openSettings();
    document.documentElement.dataset.dev = state; // the screenshot script waits for this
  }, [dispatch, openPanel, openHelp, openSettings, setModes]);

  if (q.has('shot')) return null;
  const link = (key: string, value: string, current: string) => {
    const p = new URLSearchParams(location.search);
    p.set(key, value);
    return (
      <a key={value} href={`?${p}`} aria-current={value === current ? 'page' : undefined}>
        {value}
      </a>
    );
  };
  return (
    <nav className="dev-switcher" aria-label="Development state switcher">
      <p>State: {STATES.map((s: DevState) => link('state', s, state ?? ''))}</p>
      <p>Language: {(['te', 'hi', 'en'] as Lang[]).map((l) => link('lang', l, lang))}</p>
      <p>Theme: {['system', 'light', 'dark'].map((t) => link('theme', t, q.get('theme') ?? 'system'))}</p>
    </nav>
  );
}
