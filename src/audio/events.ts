// Pure event-detection state machines (edge detection of sim state changes).
import type { ControlInput } from '../sim/types';

export type ActuatorEvent = 'start' | 'stop' | 'mark-out' | 'mark-in' | 'at-0' | 'at-1';

/**
 * Tracks a 0..1 actuator (gear, flaps): emits when it starts/stops moving, crosses a mark (door position)
 * and reaches its end stops.
 */
export class ActuatorTracker {
  private prev = NaN;
  private idle = 0;
  moving = false;
  /** Direction of the last movement: +1 = towards 1. */
  dir = 0;
  private readonly out: ActuatorEvent[] = [];
  constructor(private readonly mark = 0.1, private readonly eps = 1e-5, private readonly stopDelay = 0.12) {}
  /** Returns a reused array (valid until next update). */
  update(v: number, dt: number): ActuatorEvent[] {
    const out = this.out; out.length = 0;
    if (Number.isNaN(this.prev)) { this.prev = v; return out; }
    const d = v - this.prev;
    if (Math.abs(d) > this.eps) {
      if (!this.moving) { this.moving = true; out.push('start'); }
      this.idle = 0; this.dir = d > 0 ? 1 : -1;
      if (this.prev < this.mark && v >= this.mark) out.push('mark-out');
      if (this.prev > this.mark && v <= this.mark) out.push('mark-in');
      if (this.prev < 0.995 && v >= 0.995) out.push('at-1');
      if (this.prev > 0.005 && v <= 0.005) out.push('at-0');
    } else if (this.moving) {
      this.idle += dt;
      if (this.idle >= this.stopDelay) { this.moving = false; out.push('stop'); }
    }
    this.prev = v;
    return out;
  }
  reset() { this.prev = NaN; this.moving = false; this.idle = 0; }
}

/** Rising / falling edge detector for booleans. Returns +1 rising, -1 falling, 0 none. */
export class EdgeDetector {
  private prev: boolean | null = null;
  update(v: boolean): -1 | 0 | 1 {
    const p = this.prev; this.prev = v;
    if (p === null || p === v) return 0;
    return v ? 1 : -1;
  }
  reset() { this.prev = null; }
}

/** Threshold crossing with hysteresis for a scalar (e.g. afterburner ignition, Mach 1). */
export class CrossDetector {
  private state: boolean | null = null;
  constructor(private readonly hi: number, private readonly lo: number = hi) {}
  update(v: number): -1 | 0 | 1 {
    const s = this.state;
    if (s === null) { this.state = v > this.hi; return 0; }
    if (!s && v > this.hi) { this.state = true; return 1; }
    if (s && v < this.lo) { this.state = false; return -1; }
    return 0;
  }
  get above() { return this.state === true; }
  reset() { this.state = null; }
}

export type SwitchEvent = 'gear' | 'flaps' | 'navLights' | 'landingLights' | 'strobes' | 'parkingBrake' | 'autopilot' | 'engine' | 'speedBrake';

/** Detects cockpit switch changes in ControlInput (player toggles). */
export class SwitchTracker {
  private last: Partial<Record<string, number | boolean>> | null = null;
  private readonly out: SwitchEvent[] = [];
  constructor(private readonly flapDetents = 4) {}
  update(c: ControlInput): SwitchEvent[] {
    const out = this.out; out.length = 0;
    const cur: Record<string, number | boolean> = (this.last ?? {}) as Record<string, number | boolean>;
    const first = this.last === null;
    const chk = (k: SwitchEvent, v: number | boolean) => { if (!first && cur[k] !== v) out.push(k); cur[k] = v; };
    chk('gear', c.gearDown);
    chk('flaps', Math.round(c.flaps * this.flapDetents));
    chk('navLights', c.navLights);
    chk('landingLights', c.landingLights);
    chk('strobes', c.strobes);
    chk('parkingBrake', c.parkingBrake);
    chk('autopilot', c.autopilot);
    chk('engine', c.engineOn);
    chk('speedBrake', c.speedBrake > 0.5);
    this.last = cur;
    return out;
  }
}

export interface Touchdown { sink: number }
/** Detects airborne -> ground transitions; remembers the last airborne vertical speed. */
export class TouchdownDetector {
  private wasGround: boolean | null = null;
  private lastVs = 0;
  update(onGround: boolean, verticalSpeed: number): Touchdown | null {
    const was = this.wasGround; this.wasGround = onGround;
    if (!onGround) { this.lastVs = verticalSpeed; return null; }
    if (was === false) return { sink: Math.max(0, -this.lastVs) };
    return null;
  }
  reset() { this.wasGround = null; }
}

/** Mach-1 crossing detector with position capture is done by caller; this wraps hysteresis. */
export const makeMachDetector = () => new CrossDetector(1.02, 0.98);
