// Pure, DOM-free input logic: ramps, shaping, notches, integration, binding resolution.
import type { Action, AxisName, Bindings, InputContext, KeyBinding, Modifier } from './bindings';

export const KEY_DEFLECTION_NORMAL = 0.6;
export const RAMP_RISE = 2.5;
export const RAMP_RETURN = 4;
export const THROTTLE_RATE = 0.4;
export const THROTTLE_RATE_FAST = 1.0;
export const TRIM_RATE = 0.15;
export const FLAP_NOTCHES: readonly number[] = [0, 1 / 3, 2 / 3, 1];

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/**
 * Move `current` towards `target` at `rise` units/s when deflecting further from centre,
 * or at `ret` units/s when returning (reducing deflection, or reversing sign). Never overshoots.
 */
export function rampAxis(current: number, target: number, dt: number, rise = RAMP_RISE, ret = RAMP_RETURN): number {
  if (dt <= 0 || current === target) return current;
  const deflecting =
    target !== 0 && (current === 0 || Math.sign(target) === Math.sign(current)) && Math.abs(target) > Math.abs(current);
  const step = (deflecting ? rise : ret) * dt;
  const diff = target - current;
  if (Math.abs(diff) <= step) return target;
  return current + Math.sign(diff) * step;
}

/** Symmetric deadzone, rescaled so the output still reaches +-1. */
export function applyDeadzone(x: number, deadzone: number): number {
  const ax = Math.abs(x);
  if (ax <= deadzone) return 0;
  const s = (ax - deadzone) / (1 - deadzone);
  return x < 0 ? -s : s;
}

/** out = (1-e)*x + e*x^3 */
export function applyExpo(x: number, expo: number): number {
  return (1 - expo) * x + expo * x * x * x;
}

export function shapeStick(x: number, deadzone: number, expo: number): number {
  return clamp(applyExpo(applyDeadzone(x, deadzone), expo), -1, 1);
}

/** Keyboard target for an axis given the summed held directions. */
export function keyboardTarget(sum: number, axis: AxisName, shift: boolean): number {
  const max = axis === 'zoom' ? 1 : shift ? 1 : KEY_DEFLECTION_NORMAL;
  return clamp(sum * max, -1, 1);
}

/** Step one notch from the nearest notch to `current`. delta +1 = more flaps (down). */
export function stepNotch(current: number, delta: 1 | -1, notches: readonly number[] = FLAP_NOTCHES): number {
  let best = 0;
  for (let i = 1; i < notches.length; i++) {
    if (Math.abs(notches[i] - current) < Math.abs(notches[best] - current)) best = i;
  }
  const next = clamp(best + delta, 0, notches.length - 1);
  return notches[next];
}

export function integrateThrottle(current: number, dir: number, dt: number, fast: boolean): number {
  return clamp(current + dir * (fast ? THROTTLE_RATE_FAST : THROTTLE_RATE) * dt, 0, 1);
}

export function integrateTrim(current: number, dir: number, dt: number): number {
  return clamp(current + dir * TRIM_RATE * dt, -1, 1);
}

/** Joystick throttle lever: -1 (forward/full) .. +1 (back/idle) -> 1..0 (or inverted). */
export function throttleFromAxis(v: number, invert = false): number {
  const x = invert ? -v : v;
  return clamp((1 - x) / 2, 0, 1);
}

/** Accumulate mouse movement into a yoke position, clamped to -1..1. */
export function accumulateYoke(pos: number, delta: number, sensitivity: number): number {
  return clamp(pos + delta * sensitivity, -1, 1);
}

const HAT_DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0.7071, 0.7071],
  [1, 0],
  [0.7071, -0.7071],
  [0, -1],
  [-0.7071, -0.7071],
  [-1, 0],
  [-0.7071, 0.7071],
];

/**
 * Decode a Windows/HID hat encoded on one axis (Chrome convention: -1 = up, steps of 2/7 clockwise,
 * values above 1 = centred). Writes x (right +) / y (up +) into `out`; returns false when centred.
 */
export function decodeHat(v: number, out: { x: number; y: number }): boolean {
  if (!(v >= -1.0001 && v <= 1.0001)) return false;
  const idx = Math.round((v + 1) * 3.5) % 8;
  out.x = HAT_DIRS[idx][0];
  out.y = HAT_DIRS[idx][1];
  return true;
}

export interface HeldMods {
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
}

/**
 * Pick the binding for a key given held modifiers. A binding matches when all its listed mods are held
 * and no Ctrl/Alt is held beyond those listed. Shift is ignored unless listed. Most specific wins.
 */
export function resolveBinding(entries: readonly KeyBinding[] | undefined, mods: HeldMods): KeyBinding | undefined {
  if (!entries) return undefined;
  let best: KeyBinding | undefined;
  let bestScore = -1;
  for (const b of entries) {
    const req = b.mods ?? [];
    let ok = true;
    for (const m of req) {
      if (!mods[m]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (mods.ctrl && !req.includes('ctrl')) continue;
    if (mods.alt && !req.includes('alt')) continue;
    if (req.length > bestScore) {
      best = b;
      bestScore = req.length;
    }
  }
  return best;
}

const ACTION_TYPES = ['axis', 'throttle', 'trim', 'hold', 'toggle', 'flaps', 'throttleSet', 'event', 'mouseYoke'];
const MODS: readonly Modifier[] = ['shift', 'ctrl', 'alt'];

/** Structural validation of persisted / user-supplied bindings. */
export function isBindings(x: unknown): x is Bindings {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  for (const entries of Object.values(x as Record<string, unknown>)) {
    if (!Array.isArray(entries)) return false;
    for (const e of entries as unknown[]) {
      if (typeof e !== 'object' || e === null) return false;
      const b = e as { action?: { type?: unknown }; mods?: unknown };
      if (typeof b.action !== 'object' || b.action === null) return false;
      if (typeof b.action.type !== 'string' || !ACTION_TYPES.includes(b.action.type)) return false;
      if (b.mods !== undefined && (!Array.isArray(b.mods) || !b.mods.every((m) => MODS.includes(m as Modifier)))) return false;
    }
  }
  return true;
}

export function cloneBindings(b: Bindings): Bindings {
  return JSON.parse(JSON.stringify(b)) as Bindings;
}

const KEY_LABELS: Record<string, string> = {
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  PageUp: 'PgUp', PageDown: 'PgDn', Equal: '=', Minus: '-', BracketLeft: '[', BracketRight: ']',
  Slash: '/', Comma: ',', Period: '.', Space: 'Space', Escape: 'Esc', Backspace: 'Backspace', Tab: 'Tab',
  Home: 'Home', End: 'End',
};

export function labelKey(code: string): string {
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}

const MOD_LABELS: Record<Modifier, string> = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' };

export function describeKeys(code: string, mods: readonly Modifier[] = []): string {
  const parts: string[] = [];
  for (const m of ['ctrl', 'alt', 'shift'] as const) if (mods.includes(m)) parts.push(MOD_LABELS[m]);
  parts.push(labelKey(code));
  return parts.join('+');
}

const AXIS_TEXT: Record<AxisName, [string, string]> = {
  // [dir -1, dir +1]
  pitch: ['Nose down', 'Nose up'],
  roll: ['Roll left', 'Roll right'],
  yaw: ['Rudder left', 'Rudder right'],
  'look.x': ['Look left', 'Look right'],
  'look.y': ['Look down', 'Look up'],
  zoom: ['Zoom out', 'Zoom in'],
};

export function describeAction(a: Action): string {
  switch (a.type) {
    case 'axis': return AXIS_TEXT[a.axis][a.dir > 0 ? 1 : 0];
    case 'throttle': return a.dir > 0 ? 'Throttle up' : 'Throttle down';
    case 'trim': return a.dir > 0 ? 'Trim nose up' : 'Trim nose down';
    case 'hold': return a.control === 'brake' ? 'Wheel brakes (hold)' : 'Speed brake (hold)';
    case 'toggle': return `Toggle ${a.control}`;
    case 'flaps': return a.dir === 'down' ? 'Flaps one notch down' : 'Flaps one notch up';
    case 'throttleSet': return a.value <= 0 ? 'Throttle idle' : a.value >= 1 ? 'Throttle full (mil)' : `Throttle ${Math.round(a.value * 100)}%`;
    case 'event': return a.name;
    case 'mouseYoke': return 'Mouse yoke (pointer lock)';
  }
}

export function describeBindings(b: Bindings): { action: string; keys: string[] }[] {
  const map = new Map<string, string[]>();
  for (const code of Object.keys(b)) {
    for (const entry of b[code]) {
      const label = describeAction(entry.action);
      const keys = map.get(label) ?? [];
      keys.push(describeKeys(code, entry.mods));
      map.set(label, keys);
    }
  }
  return [...map.entries()].map(([action, keys]) => ({ action, keys }));
}

// ---------------------------------------------------------------- input contexts

/** Discrete actions that may fire in a context. In 'character' only events (camera, pause, interact …) pass. */
export function edgeAllowed(a: Action, ctx: InputContext): boolean {
  if (ctx === 'aircraft') return true;
  return a.type === 'event' || a.type === 'mouseYoke';
}

/** Character intent (see src/character/types.ts CharacterIntent). */
export interface CharacterIntentLike {
  moveX: number;
  moveY: number;
  turn: number;
  run: boolean;
  jump: boolean;
}

/**
 * Character movement from the same keys/axes as flying: W/S (pitch) → forward/back, A/D (roll) → strafe/turn,
 * Q/E (yaw) → turn, Shift → run, Space (brake hold) → jump / flare. Pad sticks override keys outside their deadzone.
 * Keyboard values are digital (no ramp). `sum` = summed held key directions per axis.
 */
export function characterIntentFrom(
  sum: { pitch: number; roll: number; yaw: number },
  jumpHeld: boolean,
  shift: boolean,
  pad: { pitch: number | null; roll: number | null; yaw: number | null } | null,
  out: CharacterIntentLike,
): CharacterIntentLike {
  out.moveY = clamp(-(pad?.pitch ?? sum.pitch), -1, 1);
  out.moveX = clamp(pad?.roll ?? sum.roll, -1, 1);
  out.turn = clamp(pad?.yaw ?? sum.yaw, -1, 1);
  out.run = shift;
  out.jump = jumpHeld;
  return out;
}
