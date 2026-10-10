import { useId, type Ref } from 'react';
import { SPEED, type Settings } from '../settings';

type Options<T> = [value: T, label: string, hint?: string, lang?: string][];

/**
 * Settings (brief §7) in a native modal <dialog>: focus stays inside, Esc closes, the page behind is inert.
 * Changes apply at once and are saved; "Done" just closes.
 */
export function SettingsDialog({
  ref,
  settings: s,
  onChange,
  onClose,
}: {
  ref: Ref<HTMLDialogElement>;
  settings: Settings;
  onChange: (s: Settings) => void;
  onClose: () => void;
}) {
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => onChange({ ...s, [key]: value });
  return (
    <dialog ref={ref} className="settings" aria-labelledby="h-settings" onClose={onClose}>
      <form method="dialog">
        <div className="settings-head">
          <h2 id="h-settings">Settings</h2>
          <button className="btn" type="submit">
            Done
          </button>
        </div>

        <h3>Talking</h3>
        <Choice
          legend="Talk mode"
          value={s.talkMode}
          onChange={(v) => set('talkMode', v)}
          options={[
            ['push', 'Push to talk', 'Hold Space, or click once to start and again to send.'],
            ['handsfree', 'Hands-free', 'Always listening. Talk any time, even over Saarathi.'],
          ]}
        />
        <Choice
          legend="Language"
          value={s.language}
          onChange={(v) => set('language', v)}
          options={[
            [
              'auto',
              'Automatic',
              'Saarathi works it out from how you speak. You can also say “Telugu” or “Hindi”.',
            ],
            ['te', 'తెలుగు', 'Telugu', 'te'],
            ['hi', 'हिन्दी', 'Hindi', 'hi'],
            ['en', 'English'],
          ]}
        />

        <h3>Voice</h3>
        <Slider
          label="Speech speed"
          min={SPEED.min}
          max={SPEED.max}
          step={0.05}
          value={s.speed}
          text={`${+s.speed.toFixed(2)}×`}
          spoken={`${+s.speed.toFixed(2)} times`}
          onChange={(v) => set('speed', v)}
        />
        <Choice
          legend="Voice"
          value={s.voice}
          onChange={(v) => set('voice', v)}
          options={[
            ['female', 'Female'],
            ['male', 'Male'],
          ]}
        />
        <Check
          label="Simpler words"
          hint="Very simple words in every answer."
          checked={s.simpler}
          onChange={(v) => set('simpler', v)}
        />
        <Check
          label="Older-adult mode"
          hint="Fewer options, shorter sentences, slower speech and larger text."
          checked={s.ageing}
          onChange={(v) => set('ageing', v)}
        />

        <h3>Screen</h3>
        <Choice
          legend="Text size"
          value={s.textSize}
          onChange={(v) => set('textSize', v)}
          options={[
            [1, 'Normal'],
            [1.25, 'Large'],
            [1.5, 'Largest'],
          ]}
        />
        <Choice
          legend="Theme"
          value={s.theme}
          onChange={(v) => set('theme', v)}
          options={[
            ['system', 'Same as this computer'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ]}
        />
        <Check
          label="Show the English line"
          hint="Under each Telugu or Hindi caption, for helpers and judges."
          checked={s.showEnglish}
          onChange={(v) => set('showEnglish', v)}
        />
        <Check
          label="Let my screen reader read replies"
          hint="Saarathi’s own voice goes quiet and your screen reader reads the captions instead."
          checked={s.srReadsReplies}
          onChange={(v) => set('srReadsReplies', v)}
        />

        <h3>Sounds</h3>
        <Slider
          label="Sound effects volume"
          min={0}
          max={1}
          step={0.1}
          value={s.earconVolume}
          text={`${Math.round(s.earconVolume * 100)}%`}
          spoken={`${Math.round(s.earconVolume * 100)} percent`}
          onChange={(v) => set('earconVolume', v)}
        />
      </form>
    </dialog>
  );
}

function Choice<T extends string | number>(props: {
  legend: string;
  value: T;
  options: Options<T>;
  onChange: (v: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="choice">
      <legend>{props.legend}</legend>
      {props.options.map(([value, label, hint, lang]) => (
        <label key={String(value)}>
          <input
            type="radio"
            name={name}
            checked={props.value === value}
            onChange={() => props.onChange(value)}
          />
          <span>
            <span lang={lang}>{label}</span>
            {hint && <span className="opt-hint">{hint}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function Check(props: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span>
        <span>{props.label}</span>
        <span className="opt-hint">{props.hint}</span>
      </span>
    </label>
  );
}

function Slider(props: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  text: string;
  spoken: string;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div className="slider">
      <div className="slider-head">
        <label htmlFor={id}>{props.label}</label>
        {/* The slider's own value text (aria-valuetext) is what screen readers hear; this is for the eye. */}
        <output htmlFor={id} aria-hidden="true">
          {props.text}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        aria-valuetext={props.spoken}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </div>
  );
}
