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
import { loadSettings, saveSettings, SPEED, speechRate, textScale, type Settings } from './settings';
import {
  initialState,
  reduce,
  specFor,
  type AppState,
  type Event,
  type Lang,
  type Phase,
} from './state/machine';
import { connectVoice, type Actions, type Voice } from './voice/controller';
import { ModeChooser, QuickControls, ShoppingGuide } from './ui/Access';
import { Now } from './ui/Now';
import { BehindTheScenes, Conversation, Results, Shortcuts, Suggestions, TypedInput } from './ui/Sections';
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
  settings: Settings,
  onModes: (m: ShoppingMode[]) => void,
): Voice {
  const earcons = createEarcons();
  const extension = getSaarathiClient({ app: 'web', appVersion: '0.1.0' });
  let voice: Voice | undefined;
  const onLevel = (l: number) => document.documentElement.style.setProperty('--level', l.toFixed(2));
  const ptt = createPushToTalk({
    onLevel,
    onLimit: () => voice?.talkUp(), // 18 s: send what we have
  });
  // Hands-free greets as BACKEND.md §5 says: te → hi → en with 5 s of listening after each, twice, then "I am still
  // here". Push to talk (or a screen reader reading the lines) greets once, straight on, and waits for Space.
  const loop = settings.talkMode === 'handsfree' && !settings.srReadsReplies;
  const agent = createVoiceAgent({
    api: createBackendApi(BACKEND),
    extension,
    player: createPlayer(),
    earcons,
    ...(!loop && { greetingCycles: 1, greetingGapMs: 0, dormant: false }),
  });
  return (voice = connectVoice({
    agent,
    ptt,
    earcons,
    extension,
    dispatch,
    onSettings,
    // Served by voiceAssets() in vite.config.ts.
    vad: (events) => createVadListener({ ...events, assetPath: '/vad/', onLevel }),
    // Every session starts with the shopping-mode choice (modes.ts); a spoken choice comes back here.
    chooseModes: true,
    onModes,
  }));
}

/** What ? says, in the session language (the list itself is on the page, under "Keyboard shortcuts"). */
const HELP_SAID = {
  push: 'Here are the keys. Hold Space and talk, then let go. Escape stops me. R repeats my last answer. Plus and minus make me faster or slower. Y or N answers yes or no. D shows what happens behind the scenes. With a screen reader, hold Alt with these keys.',
  handsfree:
    'Here are the keys. Just talk, I am listening. Space or Escape stops me. R repeats my last answer. Plus and minus make me faster or slower. Y or N answers yes or no. D shows what happens behind the scenes. With a screen reader, hold Alt with these keys.',
};

type Shortcut = 'repeat' | 'faster' | 'slower' | 'yes' | 'no' | 'panel' | 'help';
const SHORTCUTS: Record<string, Shortcut> = {
  KeyR: 'repeat',
  Equal: 'faster',
  NumpadAdd: 'faster',
  Minus: 'slower',
  NumpadSubtract: 'slower',
  KeyY: 'yes',
  KeyN: 'no',
  KeyD: 'panel',
};
const MODIFIERS = ['Tab', 'Shift', 'Alt', 'Control', 'Meta'];
/** Shows a section opened from the keyboard (it is far down the page). */
const reveal = (id: string) =>
  requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));

export function App() {
  const [state, dispatch] = useReducer(reduce, initialState);
  const [settings, setSettings] = useState(loadSettings);
  const [panelOpen, setPanelOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  /** A shortcut's result for the status region ("Speed 1.25 times"), until the phase changes. */
  const [notice, setNotice] = useState<string>();
  const [noticePhase, setNoticePhase] = useState<Phase>(state.phase);
  if (noticePhase !== state.phase) {
    setNoticePhase(state.phase);
    setNotice(undefined);
  }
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
    voice.current ??= createVoice(dispatch, patchSettings, settings, saidModes);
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

  // Brief §6 and DESIGN.md "States": Esc stops everything from anywhere and any key skips the greeting. The other
  // shortcuts work as plain keys outside the text box, and with Alt from anywhere, because screen readers take plain
  // letters in browse mode. Space belongs to the talk key.
  const { phase } = state;
  const handsfree = state.handsfree;
  useEffect(() => {
    if (phase === 'start') return;
    const onKey = (e: KeyboardEvent) => {
      if (dialog.current?.open || e.ctrlKey || e.metaKey || e.code === 'Space') return;
      if (e.key === 'Escape') return act.stop();
      if (phase === 'greeting' && !MODIFIERS.includes(e.key)) act.stop();
      const typing =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement;
      const key = e.key === '?' || (e.code === 'Slash' && e.shiftKey) ? 'help' : SHORTCUTS[e.code];
      if (!key || (typing && !e.altKey)) return;
      if ((key === 'yes' || key === 'no') && phase !== 'confirming') return;
      e.preventDefault();
      const tell = setNotice;
      if (key === 'yes' || key === 'no') return act.say(key);
      if (key === 'repeat') return voice.current?.repeat();
      if (key === 'faster' || key === 'slower') {
        const step = key === 'faster' ? 0.25 : -0.25;
        const speed = Math.min(SPEED.max, Math.max(SPEED.min, settings.speed + step));
        patchSettings({ speed });
        return tell(`Speed ${+speechRate({ ...settings, speed }).toFixed(2)} times`);
      }
      if (key === 'panel') {
        if (!panelOpen) reveal('h-bts');
        setPanelOpen(!panelOpen);
        return tell(panelOpen ? 'Behind the scenes hidden' : 'Behind the scenes shown');
      }
      // ?: show the list and have Saarathi say it (no status notice: that would talk over it).
      if (!helpOpen) reveal('h-keys');
      setHelpOpen(true);
      voice.current?.tell(HELP_SAID[handsfree ? 'handsfree' : 'push']);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [act, phase, handsfree, settings, patchSettings, panelOpen, helpOpen]);

  const started = phase !== 'start';
  const quiet = settings.srReadsReplies;
  const large = largeControls(settings);
  const guided = settings.modes.guided;
  // The status region says the state in a few words. When the screen reader reads replies, the announcer below says
  // Saarathi's lines, so the status region leaves those moments alone and reads Amazon's progress instead.
  const status = notice
    ? { text: notice }
    : quiet && phase === 'working' && state.progress
      ? { text: state.progress.message, lang: state.progress.lang }
      : quiet && (phase === 'speaking' || phase === 'idle')
        ? { text: '' }
        : { text: specFor(phase, handsfree).announce + (state.problem ? `: ${state.problem.title}` : '') };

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
            <Shortcuts open={helpOpen} onToggle={() => setHelpOpen((o) => !o)} handsfree={handsfree} />
            <BehindTheScenes
              pipeline={state.pipeline}
              open={panelOpen}
              onToggle={() => setPanelOpen((o) => !o)}
            />
          </>
        ) : (
          <Start onStart={start} />
        )}
        <p className="vh" role="status" lang={status.lang}>
          {status.text}
        </p>
        {/* "Let my screen reader read replies": Saarathi is silent and its lines are announced here instead. */}
        <div className="vh" aria-live="polite">
          {quiet &&
            state.said.map((l, i) => (
              <p key={i} lang={l.lang}>
                {l.text}
              </p>
            ))}
        </div>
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
            openHelp={setHelpOpen}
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
  const talk = state.handsfree
    ? 'Hands-free'
    : settings.talkMode === 'push'
      ? 'Push to talk'
      : state.phase === 'start'
        ? 'Hands-free'
        : 'Hands-free (not listening)';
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
          <span className="k">Talk</span> <span className="v">{talk}</span>
        </li>
        {settings.srReadsReplies && (
          <li>
            <span className="k">Voice</span> <span className="v">off, your screen reader reads replies</span>
          </li>
        )}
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
