import { getSaarathiClient } from '@saarathi/extension-client/react';
import {
  createBackendApi,
  createEarcons,
  createPlayer,
  createPushToTalk,
  createVadListener,
  createVoiceAgent,
  type ShoppingMode,
} from '@saarathi/voice-client';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Ref,
} from 'react';
import { applyModes, largeControls, modesFrom, type Modes } from './modes';
import { loadSettings, saveSettings, speechRate, textScale, type Settings } from './settings';
import { SPEC, initialState, reduce, type AppState, type Event, type Lang } from './state/machine';
import { connectVoice, type Actions, type Voice } from './voice/controller';
import { ModeChooser, QuickControls, ShoppingGuide } from './ui/Access';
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

/** The backend's base URL: a URL, never a secret (VITE_ variables ship to the browser). */
const BACKEND = import.meta.env.VITE_BACKEND_URL ?? 'http://localhost:8000';

/** The voice stack. Made on the Start click: browsers allow audio and the microphone only after a gesture. */
function createVoice(
  dispatch: (e: Event) => void,
  onSettings: (p: Partial<Settings>) => void,
  onModes: (m: ShoppingMode[]) => void,
): Voice {
  const earcons = createEarcons();
  const extension = getSaarathiClient({ app: 'web', appVersion: '0.1.0' });
  let voice: Voice | undefined;
  const ptt = createPushToTalk({
    onLevel: (l) => document.documentElement.style.setProperty('--level', l.toFixed(2)),
    onLimit: () => voice?.talkUp(), // 18 s: send what we have
  });
  const agent = createVoiceAgent({
    api: createBackendApi(BACKEND),
    extension,
    player: createPlayer(),
    earcons,
    // Push to talk: greet once in te → hi → en, then wait for Space (hands-free keeps the BACKEND.md loop).
    greetingCycles: 1,
    greetingGapMs: 0,
    dormant: false,
    // Hands-free (easy control): the in-browser voice detector, switched on by the talk mode, not at start.
    listener: (events) => createVadListener({ ...events, assetPath: '/vad/' }),
    listenOnStart: false,
  });
  return (voice = connectVoice({
    agent,
    ptt,
    earcons,
    extension,
    dispatch,
    onSettings,
    chooseModes: true,
    onModes,
  }));
}

export function App() {
  const [state, dispatch] = useReducer(reduce, initialState);
  const [settings, setSettings] = useState(loadSettings);
  const [panelOpen, setPanelOpen] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const voice = useRef<Voice | null>(null);

  const openSettings = useCallback(() => dialog.current?.showModal(), []);
  const patchSettings = useCallback((p: Partial<Settings>) => setSettings((s) => ({ ...s, ...p })), []);
  /** A shopping-mode choice (ticked, or said: "one and three"); [] = keep what is ticked, and apply it. */
  const setModes = useCallback((m: Modes) => setSettings((s) => applyModes(s, m)), []);
  const saidModes = useCallback(
    (list: ShoppingMode[]) => setSettings((s) => applyModes(s, list.length ? modesFrom(list) : s.modes)),
    [],
  );
  useEffect(() => {
    saveSettings(settings);
    voice.current?.apply(settings);
  }, [settings]);

  const start = useCallback(() => {
    voice.current ??= createVoice(dispatch, patchSettings, saidModes);
    voice.current.apply(settings);
    void voice.current.start();
  }, [settings, patchSettings, saidModes]);

  // Without a voice stack (the dev state switcher), the controls still move the screen through its states.
  const act = useMemo<Actions>(
    () => ({
      talkDown: () => (voice.current ? voice.current.talkDown() : dispatch({ type: 'TALK_DOWN' })),
      talkUp: () => (voice.current ? voice.current.talkUp() : dispatch({ type: 'TALK_UP' })),
      stop: () => (voice.current ? voice.current.stop() : dispatch({ type: 'STOP' })),
      say: (text) => (voice.current ? voice.current.say(text) : dispatch({ type: 'TEXT', text })),
      finishChoosing: (m) =>
        voice.current ? voice.current.finishChoosing(m) : dispatch({ type: 'CHOOSING', on: false }),
      toggleListening: () => voice.current?.toggleListening(),
    }),
    [],
  );

  const theme = (import.meta.env.DEV && new URLSearchParams(location.search).get('theme')) || settings.theme;
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
    else delete root.dataset.theme;
    root.style.setProperty('--text-scale', String(textScale(settings)));
  }, [theme, settings]);

  // Esc stops everything from anywhere; any key skips the greeting; Y / N answer the cart question, outside the text
  // box or with Alt from anywhere (screen readers take plain letters in browse mode). The rest arrives with W5.
  const greeting = state.phase === 'greeting';
  const confirming = state.phase === 'confirming';
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog.current?.open || e.code === 'Space') return; // Space belongs to the talk key
      const yesNo = e.code === 'KeyY' || e.code === 'KeyN';
      if (
        confirming &&
        yesNo &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.altKey || !(e.target instanceof HTMLInputElement))
      ) {
        e.preventDefault();
        return act.say(e.code === 'KeyY' ? 'yes' : 'no');
      }
      if (e.key === 'Escape' || (greeting && !['Tab', 'Shift', 'Alt', 'Control', 'Meta'].includes(e.key)))
        act.stop();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [act, greeting, confirming]);

  const started = state.phase !== 'start';
  const announce = SPEC[state.phase].announce + (state.problem ? `: ${state.problem.title}` : '');
  const large = largeControls(settings);
  const guided = settings.modes.guided;

  return (
    <div
      className="app"
      data-state={state.phase}
      data-large={large || undefined}
      data-guided={guided || undefined}
    >
      <a className="skip" href={started ? '#talk' : '#start'}>
        {started ? 'Skip to the talk button' : 'Skip to Start'}
      </a>
      <StatusBar state={state} settings={settings} onSettings={openSettings} buttonRef={settingsButton} />
      <main id="main">
        {started ? (
          <>
            {state.choosing && <ModeChooser modes={settings.modes} onChange={setModes} act={act} />}
            <Now state={state} settings={settings} act={act} large={large} />
            {large && <QuickControls act={act} />}
            <Suggestions
              phrases={state.suggestions.slice(0, settings.ageing && !state.choosing ? 2 : 3)}
              act={act}
              large={large}
            />
            {guided && !state.choosing && <ShoppingGuide lastIntent={state.lastIntent} act={act} />}
            {state.results && <Results results={state.results} plain={guided} act={act} />}
            {state.turns.length > 0 && (
              <Conversation turns={state.turns} showEnglish={settings.showEnglish} />
            )}
            <TypedInput act={act} />
            <BehindTheScenes
              pipeline={state.pipeline}
              open={panelOpen}
              onToggle={() => setPanelOpen((o) => !o)}
            />
          </>
        ) : (
          <Start onStart={start} />
        )}
        <p className="vh" role="status">
          {announce}
        </p>
      </main>
      <SettingsDialog
        ref={dialog}
        settings={settings}
        onChange={setSettings}
        onClose={() => settingsButton.current?.focus()}
      />
      {DevSwitcher && (
        <Suspense>
          <DevSwitcher
            dispatch={dispatch}
            openPanel={setPanelOpen}
            openSettings={openSettings}
            setModes={setModes}
          />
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
          <span className="k">Speed</span> <span className="v">{+speechRate(settings).toFixed(2)}×</span>
        </li>
        <li>
          <span className="k">Talk</span>{' '}
          <span className="v">{settings.talkMode === 'push' ? 'Push to talk' : 'Hands-free'}</span>
        </li>
      </ul>
    </header>
  );
}

function Start({ onStart }: { onStart: () => void }) {
  return (
    <section className="start" aria-labelledby="h-start">
      <h2 id="h-start" className="vh">
        Start
      </h2>
      <p className="lede">Shop on Amazon.in by talking, in Telugu, Hindi or English.</p>
      {/* A click is needed before the browser allows audio and the microphone. Focus starts here (brief §6). */}
      <button id="start" className="key key-start" type="button" autoFocus onClick={onStart}>
        <span className="start-en">Start Saarathi</span>
        <span lang="te">సారథిని ప్రారంభించండి</span>
        <span lang="hi">सारथी शुरू करें</span>
      </button>
      <p className="hint">
        Next, you choose how you want to shop: by voice, with easy hands-free control, or with a guide and
        large text. Saarathi will ask to use your microphone. Nothing is bought without your yes.
      </p>
    </section>
  );
}
