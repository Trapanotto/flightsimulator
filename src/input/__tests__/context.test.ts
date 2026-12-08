import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS, type Action } from '../bindings';
import { characterIntentFrom, edgeAllowed, resolveBinding } from '../logic';
import { InputSystem } from '../index';
import { defaultControls, PLAYER_SERVICE } from '../../sim/types';
import type { FrameState } from '../../engine/types';

const NONE = { shift: false, ctrl: false, alt: false };

describe('input context logic', () => {
  it('Enter / NumpadEnter fire character.interact', () => {
    expect(resolveBinding(DEFAULT_BINDINGS.Enter, NONE)?.action).toEqual({ type: 'event', name: 'character.interact' });
    expect(resolveBinding(DEFAULT_BINDINGS.NumpadEnter, NONE)?.action).toEqual({ type: 'event', name: 'character.interact' });
  });
  it('only events pass in the character context', () => {
    const gear: Action = { type: 'toggle', control: 'gearDown' };
    const flaps: Action = { type: 'flaps', dir: 'down' };
    const cam: Action = { type: 'event', name: 'camera.next' };
    expect(edgeAllowed(gear, 'aircraft')).toBe(true);
    expect(edgeAllowed(gear, 'character')).toBe(false);
    expect(edgeAllowed(flaps, 'character')).toBe(false);
    expect(edgeAllowed({ type: 'throttleSet', value: 1 }, 'character')).toBe(false);
    expect(edgeAllowed(cam, 'character')).toBe(true);
  });
  it('maps flight axes to character movement (pad overrides keys)', () => {
    const out = { moveX: 0, moveY: 0, turn: 0, run: false, jump: false };
    characterIntentFrom({ pitch: -1, roll: 1, yaw: 0 }, true, true, null, out);
    expect(out).toEqual({ moveX: 1, moveY: 1, turn: 0, run: true, jump: true });
    characterIntentFrom({ pitch: -1, roll: 0, yaw: 1 }, false, false, { pitch: 0.5, roll: null, yaw: null }, out);
    expect(out.moveY).toBe(-0.5);
    expect(out.turn).toBe(1);
  });
});

describe('InputSystem context switching', () => {
  function setup() {
    const sys = new InputSystem({ bindings: DEFAULT_BINDINGS });
    const controls = defaultControls();
    const services = new Map<string, unknown>([[PLAYER_SERVICE, { controls }]]);
    const frame = { dt: 1 / 60, engine: { services } } as unknown as FrameState;
    const internals = sys as unknown as { held: Map<string, Action>; pending: Action[] };
    return { sys, controls, frame, internals };
  }
  it('flight keys move the stick in the aircraft context only', () => {
    const { sys, controls, frame, internals } = setup();
    internals.held.set('KeyW', { type: 'axis', axis: 'pitch', dir: -1 });
    internals.held.set('Space', { type: 'hold', control: 'brake' });
    for (let i = 0; i < 30; i++) sys.update(frame);
    expect(controls.pitch).toBeLessThan(-0.3);
    expect(controls.brake).toBe(1);
    expect(sys.character.moveY).toBe(0);

    sys.setContext('character');
    expect(sys.context).toBe('character');
    expect(controls.pitch).toBe(0);
    expect(controls.brake).toBe(0);
    for (let i = 0; i < 30; i++) sys.update(frame);
    expect(controls.pitch).toBe(0);
    expect(controls.brake).toBe(0);
    expect(sys.character.moveY).toBe(1);
    expect(sys.character.jump).toBe(true);

    sys.setContext('aircraft');
    expect(sys.character.moveY).toBe(0);
    sys.update(frame);
    expect(controls.pitch).toBeLessThan(0);
  });
  it('aircraft toggles are ignored on foot but events still fire', () => {
    const { sys, controls, frame, internals } = setup();
    let interact = 0;
    sys.on('character.interact', () => interact++);
    sys.setContext('character');
    const gear0 = controls.gearDown;
    internals.pending.push({ type: 'toggle', control: 'gearDown' }, { type: 'event', name: 'character.interact' }, { type: 'throttleSet', value: 1 });
    sys.update(frame);
    expect(controls.gearDown).toBe(gear0);
    expect(controls.throttle).toBe(0);
    expect(interact).toBe(1);
  });
});
