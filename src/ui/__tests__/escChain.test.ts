import { describe, expect, it } from 'vitest';
import { escStep, type EscState } from '../escChain';

const base: EscState = { popover: false, confirm: false, results: false, menuOpen: false, menuSub: false, started: false, photo: false, mapLarge: false };
const s = (p: Partial<EscState>): EscState => ({ ...base, ...p });

describe('escStep', () => {
  it('closes the innermost layer first: popover, confirm, results', () => {
    expect(escStep(s({ popover: true, confirm: true, results: true, mapLarge: true }))).toBe('popover');
    expect(escStep(s({ confirm: true, results: true, mapLarge: true }))).toBe('confirm');
    expect(escStep(s({ results: true, mapLarge: true }))).toBe('results');
  });

  it('menu: sub panel goes back to home, home resumes the flight', () => {
    expect(escStep(s({ menuOpen: true, menuSub: true, started: true }))).toBe('menuBack');
    expect(escStep(s({ menuOpen: true, menuSub: false, started: true }))).toBe('menuResume');
    expect(escStep(s({ menuOpen: true, menuSub: false, started: false }))).toBe('none');
  });

  it('photo mode ends on Escape, large map closes last', () => {
    expect(escStep(s({ photo: true }))).toBe('photoExit');
    expect(escStep(s({ mapLarge: true }))).toBe('mapClose');
  });

  it('nothing open gives none', () => {
    expect(escStep(base)).toBe('none');
  });

  it('a map search with an open popover never also closes the map in the same press', () => {
    const step = escStep(s({ popover: true, results: true, mapLarge: true }));
    expect(step).not.toBe('mapClose');
  });
});
