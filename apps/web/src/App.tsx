import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type Ref,
} from 'react';
import { loadSettings, saveSettings, textScale, type Settings } from './settings';
import { SPEC, initialState, reduce, type AppState, type Event, type Lang } from './state/machine';
import { Now } from './ui/Now';
import { BehindTheScenes, Conversation, Results, Suggestions, TypedInput } from './ui/Sections';
import { SettingsDialog } from './ui/SettingsDialog';

// Dev only: a switcher that puts the screen in any state with sample data. Not part of the production bundle.
const DevSwitcher = import.meta.env.DEV ? lazy(() => import('./dev/Switcher')) : null;

export const LANG_NAME: Record<Lang, string> = { te: 'Telugu', hi: 'Hindi', en: 'English' };
const EXTENSION_TEXT: Record<AppState['extension'], string> = {
  checking: 'checking…',
  connected: 'connected',
  missing: 'not installed',
  reload: 'reload needed',
};

export function App() {
  const [state, dispatch] = useReducer(reduce, initialState);
  const [settings, setSettings] = useState(loadSettings);
  const [panelOpen, setPanelOpen] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const changeSettings = useCallback((s: Settings) => {
    setSettings(s);
    saveSettings(s);
  }, []);
  const openSettings = useCallback(() => dialog.current?.showModal(), []);

  const theme = (import.meta.env.DEV && new URLSearchParams(location.search).get('theme')) || settings.theme;
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
    else delete root.dataset.theme;
    root.style.setProperty('--text-scale', String(textScale(settings)));
  }, [theme, settings]);

  // Esc stops everything from anywhere (the full shortcut set arrives with W5).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dialog.current?.open) dispatch({ type: 'STOP' });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const started = state.phase !== 'start';
  const announce = SPEC[state.phase].announce + (state.problem ? `: ${state.problem.title}` : '');

  return (
    <div className="app" data-state={state.phase}>
      <a className="skip" href={started ? '#talk' : '#start'}>
        {started ? 'Skip to the talk button' : 'Skip to Start'}
      </a>
      <StatusBar state={state} settings={settings} onSettings={openSettings} buttonRef={settingsButton} />
      <main id="main">
        {started ? (
          <>
            <Now state={state} settings={settings} dispatch={dispatch} />
            <Suggestions phrases={state.suggestions.slice(0, settings.ageing ? 2 : 3)} dispatch={dispatch} />
            {state.results && <Results results={state.results} />}
            {state.turns.length > 0 && (
              <Conversation turns={state.turns} showEnglish={settings.showEnglish} />
            )}
            <TypedInput dispatch={dispatch} />
            <BehindTheScenes
              pipeline={state.pipeline}
              open={panelOpen}
              onToggle={() => setPanelOpen((o) => !o)}
            />
          </>
        ) : (
          <Start dispatch={dispatch} />
        )}
        <p className="vh" role="status">
          {announce}
        </p>
      </main>
      <SettingsDialog
        ref={dialog}
        settings={settings}
        onChange={changeSettings}
        onClose={() => settingsButton.current?.focus()}
      />
      {DevSwitcher && (
        <Suspense>
          <DevSwitcher dispatch={dispatch} openPanel={setPanelOpen} openSettings={openSettings} />
        </Suspense>
      )}
    </div>
  );
}

function StatusBar({
  state,
  settings,
  onSettings,
  buttonRef,
}: {
  state: AppState;
  settings: Settings;
  onSettings: () => void;
  buttonRef: Ref<HTMLButtonElement>;
}) {
  const language =
    settings.language !== 'auto'
      ? `${LANG_NAME[settings.language]}, chosen`
      : state.langLocked
        ? `${LANG_NAME[state.lang]}, locked`
        : 'Automatic';
  return (
    <header className="bar">
      <h1 className="mark">
        <span className="mark-en">Saarathi</span>
        <span className="mark-in">
          <span lang="te">సారథి</span> <span lang="hi">सारथी</span>
        </span>
      </h1>
      <button ref={buttonRef} className="btn quiet settings" type="button" onClick={onSettings}>
        Settings
      </button>
      <ul className="status" aria-label="Status">
        <li>
          <span className="k">Extension</span> <span className="v">{EXTENSION_TEXT[state.extension]}</span>
        </li>
        {state.phase === 'offline' && (
          <li>
            <span className="k">Server</span> <span className="v">not answering</span>
          </li>
        )}
        <li>
          <span className="k">Language</span> <span className="v">{language}</span>
        </li>
        <li>
          <span className="k">Speed</span> <span className="v">{+settings.speed.toFixed(2)}×</span>
        </li>
        <li>
          <span className="k">Talk</span>{' '}
          <span className="v">{settings.talkMode === 'push' ? 'Push to talk' : 'Hands-free'}</span>
        </li>
      </ul>
    </header>
  );
}

function Start({ dispatch }: { dispatch: Dispatch<Event> }) {
  return (
    <section className="start" aria-labelledby="h-start">
      <h2 id="h-start" className="vh">
        Start
      </h2>
      <p className="lede">Shop on Amazon.in by talking, in Telugu, Hindi or English.</p>
      {/* A click is needed before the browser allows audio and the microphone. Focus starts here (brief §6). */}
      <button
        id="start"
        className="key key-start"
        type="button"
        autoFocus
        onClick={() => dispatch({ type: 'START' })}
      >
        <span className="start-en">Start Saarathi</span>
        <span lang="te">సారథిని ప్రారంభించండి</span>
        <span lang="hi">सारथी शुरू करें</span>
      </button>
      <p className="hint">Saarathi will ask to use your microphone. Nothing is bought without your yes.</p>
    </section>
  );
}
