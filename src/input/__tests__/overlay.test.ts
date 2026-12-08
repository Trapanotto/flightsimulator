import { describe, expect, it } from 'vitest';
import { inUiOverlay } from '../index';

/** Minimal Element stand-in: closest() matches when the fake tree contains a matching ancestor. */
const el = (inOverlay: boolean) => ({ closest: (sel: string) => (inOverlay && sel.includes('.menu') ? {} : null) });

describe('input: UI overlays keep their keys', () => {
  it('menu and dialog targets are overlays', () => {
    expect(inUiOverlay(el(true) as unknown as EventTarget)).toBe(true);
  });
  it('game focus (body, canvas) is not', () => {
    expect(inUiOverlay(el(false) as unknown as EventTarget)).toBe(false);
    expect(inUiOverlay(null)).toBe(false);
  });
});
