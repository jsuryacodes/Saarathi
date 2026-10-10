import { describe, expect, it } from 'vitest';
import { DEFAULTS, loadSettings, saveSettings, textScale, type Settings } from './settings';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
const broken = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
};

describe('settings', () => {
  it('starts from the defaults', () => {
    expect(loadSettings(memory())).toEqual(DEFAULTS);
    expect(loadSettings(undefined)).toEqual(DEFAULTS);
  });

  it('round-trips through storage', () => {
    const store = memory();
    const s: Settings = {
      ...DEFAULTS,
      talkMode: 'handsfree',
      speed: 1.25,
      theme: 'dark',
      textSize: 1.5,
      language: 'te',
    };
    saveSettings(s, store);
    expect(loadSettings(store)).toEqual(s);
  });

  it('replaces bad or hand-edited values with defaults, field by field', () => {
    const store = memory();
    store.setItem(
      'saarathi.web.settings',
      JSON.stringify({
        speed: 9,
        theme: 'neon',
        textSize: '2',
        earconVolume: -1,
        showEnglish: 'yes',
        voice: 'male',
      }),
    );
    expect(loadSettings(store)).toEqual({ ...DEFAULTS, voice: 'male' });
    store.setItem('saarathi.web.settings', '{not json');
    expect(loadSettings(store)).toEqual(DEFAULTS);
  });

  it('never throws when storage is blocked', () => {
    expect(loadSettings(broken)).toEqual(DEFAULTS);
    expect(() => saveSettings(DEFAULTS, broken)).not.toThrow();
  });

  it('keeps text at 125% or more in older-adult mode', () => {
    expect(textScale({ ...DEFAULTS, ageing: true })).toBe(1.25);
    expect(textScale({ ...DEFAULTS, ageing: true, textSize: 1.5 })).toBe(1.5);
    expect(textScale(DEFAULTS)).toBe(1);
  });
});
