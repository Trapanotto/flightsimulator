import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS, type Bindings } from '../bindings';
import {
  FLAP_NOTCHES, accumulateYoke, applyDeadzone, applyExpo, cloneBindings, decodeHat, describeBindings, describeKeys,
  integrateThrottle, integrateTrim, isBindings, keyboardTarget, rampAxis, resolveBinding, shapeStick, stepNotch,
  throttleFromAxis,
} from '../logic';

const NONE = { shift: false, ctrl: false, alt: false };

describe('axis ramping', () => {
  it('rises at 2.5/s when deflecting', () => {
    expect(rampAxis(0, 0.6, 0.1)).toBeCloseTo(0.25, 6);
  });
  it('returns to centre at 4/s', () => {
    expect(rampAxis(0.6, 0, 0.1)).toBeCloseTo(0.2, 6);
  });
  it('never overshoots the target', () => {
    expect(rampAxis(0, 0.1, 1)).toBe(0.1);
    expect(rampAxis(0.5, -0.5, 10)).toBe(-0.5);
  });
  it('uses the return rate when reducing deflection or reversing', () => {
    expect(rampAxis(0.8, 0.6, 0.05)).toBeCloseTo(0.6, 6);
    expect(rampAxis(0.5, -1, 0.1)).toBeCloseTo(0.1, 6);
  });
  it('keyboard target is capped at 0.6 without shift, full with shift', () => {
    expect(keyboardTarget(1, 'pitch', false)).toBe(0.6);
    expect(keyboardTarget(1, 'pitch', true)).toBe(1);
    expect(keyboardTarget(-2, 'roll', false)).toBe(-1);
    expect(keyboardTarget(0, 'yaw', true)).toBe(0);
  });
});

describe('stick shaping', () => {
  it('deadzone zeroes small input and rescales the rest', () => {
    expect(applyDeadzone(0.05, 0.06)).toBe(0);
    expect(applyDeadzone(1, 0.06)).toBeCloseTo(1, 9);
    expect(applyDeadzone(-1, 0.06)).toBeCloseTo(-1, 9);
    expect(applyDeadzone(0.53, 0.06)).toBeCloseTo(0.5, 6);
    expect(applyDeadzone(-0.53, 0.06)).toBeCloseTo(-0.5, 6);
  });
  it('expo curve is out = (1-e)x + e x^3', () => {
    expect(applyExpo(1, 0.3)).toBeCloseTo(1, 9);
    expect(applyExpo(0.5, 0.3)).toBeCloseTo(0.3875, 6);
    expect(applyExpo(0.5, 0)).toBe(0.5);
  });
  it('shapeStick combines deadzone and expo and stays in range', () => {
    expect(shapeStick(0.03, 0.06, 0.3)).toBe(0);
    expect(shapeStick(1, 0.06, 0.3)).toBeCloseTo(1, 9);
    expect(shapeStick(-1, 0.06, 0.3)).toBeCloseTo(-1, 9);
  });
});

describe('notches, throttle and trim', () => {
  it('steps flaps through 0, 1/3, 2/3, 1 and clamps', () => {
    expect(FLAP_NOTCHES).toEqual([0, 1 / 3, 2 / 3, 1]);
    expect(stepNotch(0, 1)).toBeCloseTo(1 / 3, 9);
    expect(stepNotch(1 / 3, 1)).toBeCloseTo(2 / 3, 9);
    expect(stepNotch(1, 1)).toBe(1);
    expect(stepNotch(0, -1)).toBe(0);
  });
  it('snaps to the nearest notch before stepping', () => {
    expect(stepNotch(0.7, -1)).toBeCloseTo(1 / 3, 9);
    expect(stepNotch(0.2, 1)).toBeCloseTo(2 / 3, 9);
  });
  it('integrates throttle at 0.4/s, 1.0/s when fast, clamped to 0..1', () => {
    expect(integrateThrottle(0.5, 1, 1, false)).toBeCloseTo(0.9, 9);
    expect(integrateThrottle(0.5, 1, 1, true)).toBe(1);
    expect(integrateThrottle(0.1, -1, 1, false)).toBe(0);
  });
  it('integrates trim at 0.15/s, clamped to -1..1', () => {
    expect(integrateTrim(0, 1, 2)).toBeCloseTo(0.3, 9);
    expect(integrateTrim(0.95, 1, 1)).toBe(1);
    expect(integrateTrim(-0.95, -1, 1)).toBe(-1);
  });
  it('maps a joystick lever -1..1 to throttle 1..0', () => {
    expect(throttleFromAxis(-1)).toBe(1);
    expect(throttleFromAxis(1)).toBe(0);
    expect(throttleFromAxis(0)).toBe(0.5);
    expect(throttleFromAxis(-1, true)).toBe(0);
  });
});

describe('hats and yoke', () => {
  it('decodes hat positions (-1 = up, clockwise)', () => {
    const o = { x: 0, y: 0 };
    expect(decodeHat(-1, o)).toBe(true);
    expect(o.x).toBe(0);
    expect(o.y).toBe(1);
    expect(decodeHat(-0.428, o)).toBe(true);
    expect(o.x).toBe(1);
    expect(o.y).toBe(0);
    expect(decodeHat(1, o)).toBe(true);
    expect(o.x).toBeCloseTo(-0.7071, 3);
    expect(o.y).toBeCloseTo(0.7071, 3);
  });
  it('reports centre (values above 1) as no hat', () => {
    expect(decodeHat(1.2857, { x: 0, y: 0 })).toBe(false);
  });
  it('clamps the mouse yoke position', () => {
    expect(accumulateYoke(0.9, 100, 0.01)).toBe(1);
    expect(accumulateYoke(-0.9, -100, 0.01)).toBe(-1);
    expect(accumulateYoke(0, 50, 0.01)).toBeCloseTo(0.5, 9);
  });
});

describe('binding resolution', () => {
  const b: Bindings = {
    KeyF: [{ action: { type: 'flaps', dir: 'down' } }, { action: { type: 'flaps', dir: 'up' }, mods: ['shift'] }],
    KeyB: [{ action: { type: 'hold', control: 'brake' } }, { action: { type: 'toggle', control: 'parkingBrake' }, mods: ['ctrl'] }],
    ArrowUp: [{ action: { type: 'axis', axis: 'pitch', dir: -1 } }, { action: { type: 'axis', axis: 'look.y', dir: 1 }, mods: ['alt'] }],
  };

  it('prefers the most specific modifier set', () => {
    expect(resolveBinding(b.KeyF, NONE)?.action).toEqual({ type: 'flaps', dir: 'down' });
    expect(resolveBinding(b.KeyF, { ...NONE, shift: true })?.action).toEqual({ type: 'flaps', dir: 'up' });
  });
  it('ctrl and alt held but not listed prevent a plain match', () => {
    expect(resolveBinding(b.KeyB, { ...NONE, ctrl: true })?.action).toEqual({ type: 'toggle', control: 'parkingBrake' });
    expect(resolveBinding(b.ArrowUp, { ...NONE, alt: true })?.action).toEqual({ type: 'axis', axis: 'look.y', dir: 1 });
    expect(resolveBinding([{ action: { type: 'event', name: 'x' } }], { ...NONE, ctrl: true })).toBeUndefined();
  });
  it('returns undefined for unbound codes', () => {
    expect(resolveBinding(undefined, NONE)).toBeUndefined();
  });
  it('shift is ignored unless listed', () => {
    expect(resolveBinding(b.ArrowUp, { ...NONE, shift: true })?.action).toEqual({ type: 'axis', axis: 'pitch', dir: -1 });
  });
});

describe('bindings data', () => {
  it('default bindings are valid and every code/modifier pair is unique', () => {
    expect(isBindings(DEFAULT_BINDINGS)).toBe(true);
    const seen = new Set<string>();
    for (const code of Object.keys(DEFAULT_BINDINGS)) {
      for (const e of DEFAULT_BINDINGS[code]) {
        const key = code + '|' + [...(e.mods ?? [])].sort().join(',');
        expect(seen.has(key), key).toBe(false);
        seen.add(key);
      }
    }
  });
  it('rejects malformed data', () => {
    expect(isBindings(null)).toBe(false);
    expect(isBindings([])).toBe(false);
    expect(isBindings({ KeyA: 'x' })).toBe(false);
    expect(isBindings({ KeyA: [{ action: { type: 'bogus' } }] })).toBe(false);
    expect(isBindings({ KeyA: [{ action: { type: 'event', name: 'x' }, mods: ['meta'] }] })).toBe(false);
  });
  it('clones deeply', () => {
    const c = cloneBindings(DEFAULT_BINDINGS);
    expect(c).toEqual(DEFAULT_BINDINGS);
    expect(c.KeyF).not.toBe(DEFAULT_BINDINGS.KeyF);
  });
  it('describes keys and groups them by action', () => {
    expect(describeKeys('KeyB', ['ctrl'])).toBe('Ctrl+B');
    expect(describeKeys('KeyF', ['shift'])).toBe('Shift+F');
    const d = describeBindings(DEFAULT_BINDINGS);
    const brake = d.find((x) => x.action === 'Wheel brakes (hold)');
    expect(brake?.keys).toEqual(['B', 'Space']);
  });
});
