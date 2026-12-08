// Gamepad / joystick mapping. DOM-free: takes Gamepad-like snapshots, returns intents.
import type { Action } from './bindings';
import { decodeHat, shapeStick, throttleFromAxis } from './logic';

/** Subset of the Gamepad interface used here (so tests can pass plain objects). */
export interface PadLike {
  readonly id?: string;
  readonly mapping?: string;
  readonly axes: ArrayLike<number>;
  readonly buttons: ArrayLike<{ readonly pressed: boolean; readonly value: number }>;
}

export interface PadOptions {
  deadzone: number;
  /** Response curve exponent, 0 = linear, 1 = cubic. */
  expo: number;
  /** Generic joysticks: axis index for yaw (twist). 'auto' = axis 5 if it moves, else axis 2. */
  yawAxis: number | 'auto' | 'none';
  /** Generic joysticks: throttle lever axis (absolute once it has moved). */
  throttleAxis: number | 'none';
  invertThrottle: boolean;
  /** Generic joysticks: invert pitch (default: pull back = nose up). */
  invertPitch: boolean;
  /** Generic joysticks: axis carrying a POV hat (drives look). */
  hatAxis: number | 'none';
}

export const DEFAULT_PAD_OPTIONS: PadOptions = {
  deadzone: 0.06,
  expo: 0.3,
  yawAxis: 'auto',
  throttleAxis: 3,
  invertThrottle: false,
  invertPitch: false,
  hatAxis: 9,
};

/** Per-frame intents from the pad. Stick values are null when inside the deadzone (keyboard value is used). */
export interface PadFrame {
  pitch: number | null;
  roll: number | null;
  yaw: number | null;
  lookX: number | null;
  lookY: number | null;
  /** Absolute throttle from a generic throttle lever, only once it has moved. */
  throttle: number | null;
  /** Actions active while held (brakes, throttle/trim ramps). */
  readonly held: Action[];
  /** Actions fired on button press. */
  readonly edges: Action[];
}

const HOLD_BRAKE: Action = { type: 'hold', control: 'brake' };
const THR_UP: Action = { type: 'throttle', dir: 1 };
const THR_DOWN: Action = { type: 'throttle', dir: -1 };
const TRIM_UP: Action = { type: 'trim', dir: 1 };
const TRIM_DOWN: Action = { type: 'trim', dir: -1 };
const TOGGLE_GEAR: Action = { type: 'toggle', control: 'gearDown' };
const FLAP_DOWN: Action = { type: 'flaps', dir: 'down' };
const FLAP_UP: Action = { type: 'flaps', dir: 'up' };
const CAM_NEXT: Action = { type: 'event', name: 'camera.next' };
const PAUSE: Action = { type: 'event', name: 'pause' };
const INTERACT: Action = { type: 'event', name: 'character.interact' };

/** [button index, held action, edge action]. */
const STANDARD_BUTTONS: ReadonlyArray<readonly [number, Action | null, Action | null]> = [
  [0, HOLD_BRAKE, null], // A
  [1, null, TOGGLE_GEAR], // B
  [2, null, FLAP_DOWN], // X
  [3, null, FLAP_UP], // Y
  [4, THR_DOWN, null], // LB
  [5, THR_UP, null], // RB
  [8, null, CAM_NEXT], // Back
  [9, null, PAUSE], // Start
  [10, null, INTERACT], // L3: exit / enter aircraft, parachute
  [12, TRIM_UP, null], // D-pad up
  [13, TRIM_DOWN, null], // D-pad down
  [14, null, CAM_NEXT], // D-pad left
  [15, null, CAM_NEXT], // D-pad right
];

const GENERIC_BUTTONS: ReadonlyArray<readonly [number, Action | null, Action | null]> = [
  [0, HOLD_BRAKE, null],
  [1, null, TOGGLE_GEAR],
  [2, null, FLAP_DOWN],
  [3, null, FLAP_UP],
];

const THROTTLE_LATCH_DELTA = 0.05;

export class PadMapper {
  readonly frame: PadFrame = { pitch: null, roll: null, yaw: null, lookX: null, lookY: null, throttle: null, held: [], edges: [] };
  private prev: boolean[] = [];
  private padKey: string | null = null;
  private baseline = NaN;
  private latched = false;
  private readonly hat = { x: 0, y: 0 };

  /** Returns the reused frame, or null when no pad is connected. */
  read(pad: PadLike | null | undefined, o: PadOptions): PadFrame | null {
    const f = this.frame;
    f.pitch = f.roll = f.yaw = f.lookX = f.lookY = f.throttle = null;
    f.held.length = 0;
    f.edges.length = 0;
    if (!pad) {
      this.reset();
      return null;
    }
    const key = `${pad.id ?? ''}|${pad.mapping ?? ''}`;
    if (key !== this.padKey) {
      this.reset();
      this.padKey = key;
    }
    if (pad.mapping === 'standard') this.readStandard(pad, o, f);
    else this.readGeneric(pad, o, f);
    return f;
  }

  reset(): void {
    this.prev.length = 0;
    this.padKey = null;
    this.baseline = NaN;
    this.latched = false;
  }

  private readStandard(pad: PadLike, o: PadOptions, f: PadFrame): void {
    const ax = pad.axes;
    f.roll = deflect(num(ax, 0), o);
    f.pitch = deflect(num(ax, 1), o); // stick back (+) = nose up
    const rt = pad.buttons[7]?.value ?? 0;
    const lt = pad.buttons[6]?.value ?? 0;
    f.yaw = deflect(rt - lt, o);
    f.lookX = deflect(num(ax, 2), o);
    f.lookY = deflect(-num(ax, 3), o); // stick up (-) = look up (+)
    this.buttons(pad, STANDARD_BUTTONS, f);
  }

  private readGeneric(pad: PadLike, o: PadOptions, f: PadFrame): void {
    const ax = pad.axes;
    f.roll = deflect(num(ax, 0), o);
    f.pitch = deflect(o.invertPitch ? -num(ax, 1) : num(ax, 1), o);

    if (o.yawAxis === 'auto') {
      f.yaw = ax.length >= 6 && Math.abs(num(ax, 5)) > o.deadzone ? deflect(num(ax, 5), o) : ax.length >= 3 ? deflect(num(ax, 2), o) : null;
    } else if (o.yawAxis !== 'none' && o.yawAxis < ax.length) {
      f.yaw = deflect(num(ax, o.yawAxis), o);
    }

    if (o.throttleAxis !== 'none' && o.throttleAxis < ax.length) {
      const v = num(ax, o.throttleAxis);
      if (Number.isNaN(this.baseline)) this.baseline = v;
      if (!this.latched && Math.abs(v - this.baseline) > THROTTLE_LATCH_DELTA) this.latched = true;
      if (this.latched) f.throttle = throttleFromAxis(v, o.invertThrottle);
    }

    if (o.hatAxis !== 'none' && o.hatAxis < ax.length && decodeHat(num(ax, o.hatAxis), this.hat)) {
      f.lookX = this.hat.x;
      f.lookY = this.hat.y;
    }
    this.buttons(pad, GENERIC_BUTTONS, f);
  }

  private buttons(pad: PadLike, table: ReadonlyArray<readonly [number, Action | null, Action | null]>, f: PadFrame): void {
    for (const [index, held, edge] of table) {
      const pressed = pad.buttons[index]?.pressed === true;
      const was = this.prev[index] === true;
      if (pressed && !was && edge) f.edges.push(edge);
      if (pressed && held) f.held.push(held);
      this.prev[index] = pressed;
    }
  }
}

function num(ax: ArrayLike<number>, i: number): number {
  const v = ax[i];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** Null inside the deadzone (so the keyboard value is used), shaped stick value outside it. */
function deflect(raw: number, o: PadOptions): number | null {
  return Math.abs(raw) > o.deadzone ? shapeStick(raw, o.deadzone, o.expo) : null;
}
