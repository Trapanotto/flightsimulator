import { describe, expect, it } from 'vitest';
import { TOUCH_BUTTON_COUNT, TOUCH_HINTS, TOUCH_MIN, leverKnobOffset, leverValue, stickVector, touchLayout } from '../touch';
import { inside, intersects, type Rect } from '../hudLayout';

describe('stickVector', () => {
  it('centre gives zero deflection', () => {
    expect(stickVector(0, 0, 50)).toEqual({ roll: 0, pitch: 0 });
  });

  it('scales linearly inside the radius', () => {
    const v = stickVector(25, -10, 50);
    expect(v.roll).toBeCloseTo(0.5, 9);
    expect(v.pitch).toBeCloseTo(-0.2, 9);
  });

  it('clamps to the unit circle keeping the direction', () => {
    const v = stickVector(300, 400, 50); // length 500 -> scaled to 50
    expect(Math.hypot(v.roll, v.pitch)).toBeCloseTo(1, 9);
    expect(v.roll / v.pitch).toBeCloseTo(0.75, 9);
  });

  it('screen up (negative dy) maps to negative pitch, i.e. nose down', () => {
    expect(stickVector(0, -50, 50).pitch).toBeCloseTo(-1, 9);
    expect(stickVector(0, 50, 50).pitch).toBeCloseTo(1, 9);
  });

  it('right is positive roll, left negative; the axes are independent', () => {
    expect(stickVector(50, 0, 50)).toEqual({ roll: 1, pitch: 0 });
    expect(stickVector(-50, 0, 50)).toEqual({ roll: -1, pitch: 0 });
    expect(stickVector(-20, 0, 50).pitch).toBe(0);
    expect(stickVector(0, 20, 50).roll).toBe(0);
  });

  it('exactly on the rim is full deflection without overshoot', () => {
    const v = stickVector(30, 40, 50);
    expect(Math.hypot(v.roll, v.pitch)).toBeCloseTo(1, 12);
    expect(v.roll).toBeCloseTo(0.6, 12);
    expect(v.pitch).toBeCloseTo(0.8, 12);
  });

  it('never leaves the unit circle, in any direction and at any distance', () => {
    for (let a = 0; a < 360; a += 7) for (const d of [1, 49.9, 50, 50.1, 500, 1e6]) {
      const v = stickVector(Math.cos((a * Math.PI) / 180) * d, Math.sin((a * Math.PI) / 180) * d, 50);
      expect(Math.hypot(v.roll, v.pitch)).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.abs(v.roll)).toBeLessThanOrEqual(1);
      expect(Math.abs(v.pitch)).toBeLessThanOrEqual(1);
    }
  });

  it('diagonal full deflection is shared between the axes (circular gate)', () => {
    const v = stickVector(1000, -1000, 40);
    expect(v.roll).toBeCloseTo(Math.SQRT1_2, 9);
    expect(v.pitch).toBeCloseTo(-Math.SQRT1_2, 9);
  });

  it('point symmetry: the opposite position gives the opposite deflection', () => {
    const a = stickVector(13, -37, 60), b = stickVector(-13, 37, 60);
    expect(b.roll).toBeCloseTo(-a.roll, 12);
    expect(b.pitch).toBeCloseTo(-a.pitch, 12);
  });

  it('degenerate input is neutral instead of NaN', () => {
    expect(stickVector(10, 10, 0)).toEqual({ roll: 0, pitch: 0 });
    expect(stickVector(10, 10, -5)).toEqual({ roll: 0, pitch: 0 });
    expect(stickVector(NaN, 10, 50)).toEqual({ roll: 0, pitch: 0 });
    expect(stickVector(10, Infinity, 50)).toEqual({ roll: 0, pitch: 0 });
  });
});

describe('Schubhebel', () => {
  // lever 220 px high starting at y = 100, knob 52 px
  it('Knopfmitte folgt dem Finger: unten 0, oben 1, linear dazwischen', () => {
    expect(leverValue(100 + 220 - 26, 100, 220, 52)).toBeCloseTo(0, 9);
    expect(leverValue(100 + 26, 100, 220, 52)).toBeCloseTo(1, 9);
    expect(leverValue(100 + 110, 100, 220, 52)).toBeCloseTo(0.5, 9);
  });
  it('ausserhalb wird begrenzt', () => {
    expect(leverValue(5000, 100, 220, 52)).toBe(0);
    expect(leverValue(-5000, 100, 220, 52)).toBe(1);
    expect(leverValue(NaN, 100, 220, 52)).toBe(0);
    expect(leverValue(150, 100, 40, 52)).toBe(0); // no travel
  });
  it('Knopfposition und Wert sind zueinander invers (Ist-Schub 38 % zeigt den Knopf bei 38 %)', () => {
    for (const v of [0, 0.38, 0.5, 0.9, 1]) {
      const off = leverKnobOffset(v, 220, 52);
      const fingerY = 100 + 220 - off - 26; // centre of the knob
      expect(leverValue(fingerY, 100, 220, 52)).toBeCloseTo(v, 9);
    }
    expect(leverKnobOffset(0.38, 220, 52)).toBeCloseTo(0.38 * 168, 9);
    expect(leverKnobOffset(2, 220, 52)).toBe(168);
    expect(leverKnobOffset(-1, 220, 52)).toBe(0);
    expect(leverKnobOffset(NaN, 220, 52)).toBe(0);
  });
});

describe('touchLayout', () => {
  const sizes: [number, number][] = [[812, 375], [375, 812], [667, 375], [375, 667], [844, 390], [360, 640], [640, 360], [320, 568], [568, 320], [1024, 768], [768, 1024], [1366, 1024]];
  it('nichts überlappt, alles im Viewport, Tasten mindestens 44 px', () => {
    for (const [W, H] of sizes) for (const ui of [0.8, 1, 1.25, 1.5]) {
      const l = touchLayout(W, H, ui);
      const screen: Rect = { x: 0, y: 0, w: W, h: H };
      const all = [l.stick, l.lever, ...l.buttons];
      expect(l.buttons).toHaveLength(TOUCH_BUTTON_COUNT);
      all.forEach((r, i) => {
        expect(inside(r, screen), `${W}x${H}@${ui} #${i} ${JSON.stringify(r)}`).toBe(true);
        for (let j = 0; j < i; j++) expect(intersects(r, all[j]), `${W}x${H}@${ui} #${i}×#${j}`).toBe(false);
      });
      for (const b of l.buttons) {
        expect(b.w).toBeGreaterThanOrEqual(TOUCH_MIN);
        expect(b.h).toBeGreaterThanOrEqual(TOUCH_MIN);
        expect(inside(b, l.bar)).toBe(true);
      }
      // the bottom strip (>= 20 px) stays free for the source credit
      for (const r of all) expect(r.y + r.h).toBeLessThanOrEqual(H - 20 + 0.01);
    }
  });
  it('Querformat: Leiste unten mittig zwischen Stick und Hebel, 48 px hoch', () => {
    const l = touchLayout(812, 375);
    expect(l.mode).toBe('between');
    expect(l.bar.x).toBeGreaterThan(l.stick.x + l.stick.w);
    expect(l.bar.x + l.bar.w).toBeLessThan(l.lever.x);
    expect(l.bar.h).toBe(48);
    expect(l.bar.y + l.bar.h).toBe(l.stick.y + l.stick.h);
    expect((l.bar.x + l.bar.w / 2)).toBeCloseTo((l.stick.x + l.stick.w + l.lever.x) / 2, 6);
  });
  it('Hochformat: eine Zeile über Stick und Hebel', () => {
    const l = touchLayout(375, 812);
    expect(l.mode).toBe('above');
    expect(l.bar.y + l.bar.h).toBeLessThan(Math.min(l.stick.y, l.lever.y));
    expect(l.bar.x + l.bar.w).toBeCloseTo(l.lever.x + l.lever.w, 6);
  });
  it('Stick links unten, Hebel rechts unten; Safe-Area-Insets rücken alles nach innen', () => {
    const a = touchLayout(812, 375), b = touchLayout(812, 375, 1, TOUCH_BUTTON_COUNT, { l: 44, t: 0, r: 44, b: 21 });
    expect(a.stick.x).toBe(16);
    expect(a.lever.x + a.lever.w).toBe(812 - 16);
    expect(b.stick.x).toBe(52);
    expect(b.lever.x + b.lever.w).toBe(812 - 52);
    expect(b.stick.y + b.stick.h).toBe(a.stick.y + a.stick.h - 21);
  });
  it('skaliert mit der Oberflächengrösse, die Knöpfe passen in ihre Bahn', () => {
    const a = touchLayout(1366, 1024, 1), b = touchLayout(1366, 1024, 1.5);
    expect(b.stick.w).toBeCloseTo(a.stick.w * 1.5, 6);
    expect(b.lever.w).toBeCloseTo(a.lever.w * 1.5, 6);
    for (const l of [a, b]) {
      expect(l.stickKnob).toBeLessThan(l.stick.w / 2);
      expect(l.leverKnob).toBeLessThan(l.lever.w);
      expect(l.leverKnob).toBeLessThan(l.lever.h / 2);
    }
  });
});

describe('Touch-Tipps', () => {
  it('nennen Stick und Hebel, aber keine Tastaturtasten', () => {
    expect(TOUCH_HINTS[0]).toContain('Stick links: steuern · Hebel rechts: Schub');
    for (const t of TOUCH_HINTS) {
      expect(t.startsWith('Tipp:')).toBe(true); // same form as the keyboard hints
      expect(t).not.toMatch(/[{}]/); // no key markup
      expect(t).not.toMatch(/\b(W A S D|Pfeiltasten|Esc|F1|Bild|Taste)\b/);
      expect(t).not.toContain('ß');
    }
  });
});
