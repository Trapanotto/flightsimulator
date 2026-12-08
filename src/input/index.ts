// Input system: keyboard, mouse (look / mouse yoke), gamepad and HOTAS -> ControlInput + actions + view axes.
import type { Engine } from '../engine/engine';
import type { FrameState, System } from '../engine/types';
import { PLAYER_SERVICE, type ControlInput, type PlayerService } from '../sim/types';
import { DEFAULT_BINDINGS, isContinuous, type Action, type AxisName, type Bindings, type InputContext } from './bindings';
import {
  cloneBindings, clamp, describeBindings, integrateThrottle, integrateTrim, isBindings, keyboardTarget,
  accumulateYoke, characterIntentFrom, edgeAllowed, rampAxis, resolveBinding, shapeStick, stepNotch,
  type CharacterIntentLike, type HeldMods,
} from './logic';
import { DEFAULT_PAD_OPTIONS, PadMapper, type PadLike, type PadOptions } from './mapping';

export { DEFAULT_BINDINGS } from './bindings';
export type { Action, AxisName, Bindings, InputContext, KeyBinding, Modifier, HoldControl, ToggleControl } from './bindings';
export type { CharacterIntentLike } from './logic';
export { DEFAULT_PAD_OPTIONS } from './mapping';
export type { PadOptions, PadFrame, PadLike } from './mapping';

export interface InputOptions {
  /** Initial bindings. Default: persisted bindings from localStorage, else DEFAULT_BINDINGS. */
  bindings?: Bindings;
  pad?: Partial<PadOptions>;
  /** Radians of view rotation per mouse pixel while right-dragging. Default 0.0035. */
  lookSensitivity?: number;
  /** Mouse yoke full deflection per pixel. Default 0.0025 (~400 px to full). */
  yokeSensitivity?: number;
}

export const BINDINGS_STORAGE_KEY = 'fsim.bindings.v1';
const YOKE_DEADZONE = 0.02;
const AXIS_NAMES: readonly AxisName[] = ['pitch', 'roll', 'yaw', 'look.x', 'look.y', 'zoom'];
const TEXT_INPUT_TYPES = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function loadStoredBindings(): Bindings | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(BINDINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isBindings(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Keyboard events from inside a UI overlay (menu, pause, photo panel, dialogs) are left to that overlay. */
const UI_OVERLAY_SELECTOR = '.menu,.confirm,.photobar,.crash,[role="dialog"],[role="alertdialog"]';
export function inUiOverlay(target: EventTarget | null): boolean {
  const el = target as Element | null;
  return !!el && typeof el.closest === 'function' && el.closest(UI_OVERLAY_SELECTOR) !== null;
}

function textFocused(): boolean {
  const el = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
  if (!el) return false;
  return TEXT_INPUT_TYPES.has(el.tagName) || el.isContentEditable === true;
}

export class InputSystem implements System {
  readonly name = 'input';

  private engine: Engine | null = null;
  private bindings: Bindings;
  private readonly lookSens: number;
  private readonly yokeSens: number;
  private padOptions: PadOptions;

  /** Keyboard/pad actions currently held (keyed by key code; pad entries are per frame). */
  private readonly held = new Map<string, Action>();
  private readonly mods: HeldMods = { shift: false, ctrl: false, alt: false };
  /** Discrete actions queued by key presses, drained in update(). */
  private readonly pending: Action[] = [];
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly pad = new PadMapper();
  private readonly unsubs: Array<() => void> = [];

  /** Ramped keyboard axis state. */
  private readonly kb: Record<AxisName, number> = { pitch: 0, roll: 0, yaw: 0, 'look.x': 0, 'look.y': 0, zoom: 0 };
  /** Per-frame summed held directions. */
  private readonly axisSum: Record<AxisName, number> = { pitch: 0, roll: 0, yaw: 0, 'look.x': 0, 'look.y': 0, zoom: 0 };
  private throttleSum = 0;
  private trimSum = 0;
  private brakeHeld = false;
  private speedBrakeHeld = false;
  private speedBrakeLatched = false;

  /** Final view axes for the current frame. */
  private lookX = 0;
  private lookY = 0;
  private zoom = 0;

  private lookDxPx = 0;
  private lookDyPx = 0;
  private zoomSteps = 0;
  private rmbDown = false;
  private readonly yoke = { active: false, x: 0, y: 0 };
  /** Touch overlay intents (src/ui/touch.ts): stick and throttle overrides, held buttons. */
  private readonly touch: { roll: number | null; pitch: number | null; throttle: number | null; held: Map<string, Action> } = { roll: null, pitch: null, throttle: null, held: new Map() };
  private ctx: InputContext = 'aircraft';
  private lastControls: ControlInput | null = null;
  /** Character movement intent, valid after update() while the context is 'character' (zero otherwise). */
  readonly character: CharacterIntentLike = { moveX: 0, moveY: 0, turn: 0, run: false, jump: false };

  constructor(options: InputOptions = {}) {
    this.bindings = cloneBindings(options.bindings ?? loadStoredBindings() ?? DEFAULT_BINDINGS);
    this.padOptions = { ...DEFAULT_PAD_OPTIONS, ...options.pad };
    this.lookSens = options.lookSensitivity ?? 0.0035;
    this.yokeSens = options.yokeSensitivity ?? 0.0025;
  }

  init(engine: Engine): void {
    this.engine = engine;
    engine.services.set('input', this);
    const canvas = engine.canvas;
    const win = window;
    const doc = document;
    this.listen(win, 'keydown', this.onKeyDown);
    this.listen(win, 'keyup', this.onKeyUp);
    this.listen(win, 'blur', this.clearHeld);
    this.listen(doc, 'visibilitychange', () => { if (doc.visibilityState !== 'visible') this.clearHeld(); });
    this.listen(canvas, 'mousedown', this.onMouseDown);
    this.listen(win, 'mouseup', this.onMouseUp);
    this.listen(win, 'mousemove', this.onMouseMove);
    this.listen(canvas, 'wheel', this.onWheel as EventListener, { passive: false });
    this.listen(canvas, 'contextmenu', (e) => e.preventDefault());
    this.listen(doc, 'pointerlockchange', () => {
      if (doc.pointerLockElement !== canvas) this.disableYoke();
    });
  }

  dispose(): void {
    for (const u of this.unsubs.splice(0)) u();
    this.listeners.clear();
    this.held.clear();
    this.pending.length = 0;
    if (this.engine?.services.get('input') === this) this.engine.services.delete('input');
    this.engine = null;
  }

  /** Writes pilot controls into the player's ControlInput and refreshes view axes. */
  update(frame: FrameState): void {
    const dt = frame.dt;
    const player = frame.engine.services.get(PLAYER_SERVICE) as PlayerService | undefined;
    const c: ControlInput | undefined = player?.controls;
    const padF = this.pad.read(this.findPad(), this.padOptions);

    // 1. Discrete edges (keyboard presses, then pad buttons).
    this.lastControls = c ?? null;
    for (const a of this.pending) if (edgeAllowed(a, this.ctx)) this.applyEdge(a, c);
    this.pending.length = 0;
    if (padF) for (const a of padF.edges) if (edgeAllowed(a, this.ctx)) this.applyEdge(a, c);

    // 2. Sum continuous holds.
    this.throttleSum = 0;
    this.trimSum = 0;
    this.brakeHeld = false;
    this.speedBrakeHeld = false;
    for (const k of AXIS_NAMES) this.axisSum[k] = 0;
    this.held.forEach((a) => this.accumulate(a));
    if (padF) for (const a of padF.held) this.accumulate(a);
    this.touch.held.forEach((a) => this.accumulate(a));

    // 3. Keyboard analog axes: ramp towards target.
    const shift = this.mods.shift;
    for (const k of AXIS_NAMES) {
      this.kb[k] = rampAxis(this.kb[k], keyboardTarget(this.axisSum[k], k, shift), dt);
    }

    // 4. Mouse yoke (pitch/roll) and pad overrides. Priority: pad stick > mouse yoke > keyboard.
    const yokeRoll = this.yoke.active ? shapeStick(this.yoke.x, YOKE_DEADZONE, 0) : 0;
    const yokePitch = this.yoke.active ? shapeStick(this.yoke.y, YOKE_DEADZONE, 0) : 0;
    const tPitch = this.touch.pitch ?? 0, tRoll = this.touch.roll ?? 0;
    const pitch = clamp(padF?.pitch ?? (tPitch !== 0 ? tPitch : yokePitch !== 0 ? yokePitch : this.kb.pitch), -1, 1);
    const roll = clamp(padF?.roll ?? (tRoll !== 0 ? tRoll : yokeRoll !== 0 ? yokeRoll : this.kb.roll), -1, 1);
    const yaw = clamp(padF?.yaw ?? this.kb.yaw, -1, 1);

    this.lookX = padF?.lookX ?? this.kb['look.x'];
    this.lookY = padF?.lookY ?? this.kb['look.y'];
    this.zoom = this.kb.zoom;

    const ch = this.character;
    if (this.ctx === 'character') {
      // Same keys/axes drive the character; the aircraft's ControlInput is left alone.
      characterIntentFrom(this.axisSum, this.brakeHeld, shift, padF, ch);
      if (padF && Math.hypot(padF.pitch ?? 0, padF.roll ?? 0) > 0.92) ch.run = true;
      return;
    }
    ch.moveX = ch.moveY = ch.turn = 0;
    ch.run = ch.jump = false;

    if (c) {
      c.pitch = pitch;
      c.roll = roll;
      c.yaw = yaw;
      c.brake = this.brakeHeld ? 1 : 0;
      c.speedBrake = this.speedBrakeHeld || this.speedBrakeLatched ? 1 : 0;
      if (this.throttleSum !== 0) c.throttle = integrateThrottle(c.throttle, clamp(this.throttleSum, -1, 1), dt, shift);
      if (this.trimSum !== 0) c.trim = integrateTrim(c.trim, clamp(this.trimSum, -1, 1), dt);
      if (padF?.throttle != null) c.throttle = padF.throttle;
      else if (this.touch.throttle != null) c.throttle = this.touch.throttle;
    }
  }

  // ---------------------------------------------------------------- public API

  /** Touch stick in -1..1 (roll, pitch); null releases it to keyboard / pad / yoke. */
  setTouchStick(roll: number | null, pitch: number | null): void {
    this.touch.roll = roll;
    this.touch.pitch = pitch;
  }

  /** Touch throttle lever 0..1; null releases it to the keyboard / pad. */
  setTouchThrottle(v: number | null): void {
    this.touch.throttle = v;
  }

  /** Touch button: continuous actions apply while down, discrete actions fire once per press. */
  touchButton(a: Action, down: boolean, id: string): void {
    if (isContinuous(a)) {
      if (down) this.touch.held.set(id, a);
      else this.touch.held.delete(id);
    } else if (down && edgeAllowed(a, this.ctx)) {
      this.pending.push(a);
    }
  }

  /** Subscribe to a discrete action (e.g. 'camera.next', 'pause'). Returns unsubscribe. */
  on(action: string, cb: () => void): () => void {
    let set = this.listeners.get(action);
    if (!set) {
      set = new Set();
      this.listeners.set(action, set);
    }
    const s = set;
    s.add(cb);
    return () => { s.delete(cb); };
  }

  /** Continuous view axes: 'look.x', 'look.y' (-1..1, +y = up), 'zoom' (-1..1, +1 = in). Valid after update(). */
  axis(name: string): number {
    if (name === 'look.x') return this.lookX;
    if (name === 'look.y') return this.lookY;
    if (name === 'zoom') return this.zoom;
    return 0;
  }

  /** Accumulated right-drag look since the last call, radians: [right +, up +]. */
  consumeLookDelta(): [number, number] {
    const dx = this.lookDxPx * this.lookSens;
    const dy = -this.lookDyPx * this.lookSens;
    this.lookDxPx = 0;
    this.lookDyPx = 0;
    return [dx, dy];
  }

  /** Wheel steps since the last call (positive = zoom in). */
  consumeZoomDelta(): number {
    const s = this.zoomSteps;
    this.zoomSteps = 0;
    return s;
  }

  /** Current routing context. */
  get context(): InputContext { return this.ctx; }

  /**
   * Switch between flying ('aircraft') and character control ('character'). Entering 'character' centres the
   * stick/rudder/brakes of the last controlled aircraft so it is not left with a deflection.
   */
  setContext(ctx: InputContext): void {
    if (ctx === this.ctx) return;
    this.ctx = ctx;
    this.kb.pitch = this.kb.roll = this.kb.yaw = 0;
    const c = this.lastControls;
    if (ctx === 'character' && c) { c.pitch = 0; c.roll = 0; c.yaw = 0; c.brake = 0; }
    const ch = this.character;
    ch.moveX = ch.moveY = ch.turn = 0;
    ch.run = ch.jump = false;
  }

  getBindings(): Bindings {
    return cloneBindings(this.bindings);
  }

  /** Validates, activates and persists bindings. Throws on invalid data. */
  setBindings(b: Bindings): void {
    if (!isBindings(b)) throw new Error('InputSystem.setBindings: invalid bindings object');
    this.bindings = cloneBindings(b);
    this.clearHeld();
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(BINDINGS_STORAGE_KEY, JSON.stringify(this.bindings));
    } catch {
      /* storage unavailable: keep in memory only */
    }
  }

  resetBindings(): void {
    this.setBindings(DEFAULT_BINDINGS);
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(BINDINGS_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  describeBindings(): { action: string; keys: string[] }[] {
    return describeBindings(this.bindings);
  }

  setPadOptions(o: Partial<PadOptions>): void {
    this.padOptions = { ...this.padOptions, ...o };
  }

  // ---------------------------------------------------------------- internals

  private accumulate(a: Action): void {
    switch (a.type) {
      case 'axis': this.axisSum[a.axis] += a.dir; break;
      case 'throttle': this.throttleSum += a.dir; break;
      case 'trim': this.trimSum += a.dir; break;
      case 'hold':
        if (a.control === 'brake') this.brakeHeld = true;
        else this.speedBrakeHeld = true;
        break;
      default: break;
    }
  }

  private applyEdge(a: Action, c: ControlInput | undefined): void {
    switch (a.type) {
      case 'toggle': {
        const ctl = a.control;
        if (ctl === 'speedBrake') {
          this.speedBrakeLatched = !this.speedBrakeLatched;
        } else if (c) {
          c[ctl] = !c[ctl];
        }
        break;
      }
      case 'flaps':
        if (c) c.flaps = stepNotch(c.flaps, a.dir === 'down' ? 1 : -1);
        break;
      case 'throttleSet':
        if (c) c.throttle = clamp(a.value, 0, 1);
        break;
      case 'event':
        this.emit(a.name);
        break;
      default: break;
    }
  }

  private emit(name: string): void {
    const set = this.listeners.get(name);
    if (!set) return;
    for (const cb of set) {
      try {
        cb();
      } catch (err) {
        console.error(`[input] listener for '${name}' threw`, err);
      }
    }
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    this.syncMods(e);
    if (textFocused()) return;
    // UI overlays (menu, photo panel, dialogs) keep their own keys: Tab/arrows/Enter/Space must reach the controls
    if (inUiOverlay(e.target)) return;
    const entries = Object.prototype.hasOwnProperty.call(this.bindings, e.code) ? this.bindings[e.code] : undefined;
    const b = resolveBinding(entries, this.mods);
    if (!b) return;
    e.preventDefault();
    const a = b.action;
    if (a.type === 'mouseYoke') {
      if (!e.repeat) this.toggleYoke();
      return;
    }
    if (isContinuous(a)) {
      this.held.set(e.code, a);
      return;
    }
    if (!e.repeat) this.pending.push(a);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.syncMods(e);
    this.held.delete(e.code);
  };

  private syncMods(e: KeyboardEvent): void {
    this.mods.shift = e.shiftKey;
    this.mods.ctrl = e.ctrlKey;
    this.mods.alt = e.altKey;
  }

  private clearHeld = (): void => {
    this.held.clear();
    this.pending.length = 0;
    this.mods.shift = this.mods.ctrl = this.mods.alt = false;
    this.rmbDown = false;
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (e.button === 2 && !this.yoke.active) this.rmbDown = true;
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 2) this.rmbDown = false;
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.yoke.active && this.ctx === 'character') {
      // pointer lock on foot / skydiving = free mouse look
      if (this.engine && document.pointerLockElement === this.engine.canvas) {
        this.lookDxPx += e.movementX;
        this.lookDyPx += e.movementY;
      }
      return;
    }
    if (this.yoke.active) {
      if (this.engine && document.pointerLockElement === this.engine.canvas) {
        this.yoke.x = accumulateYoke(this.yoke.x, e.movementX, this.yokeSens);
        this.yoke.y = accumulateYoke(this.yoke.y, e.movementY, this.yokeSens);
      }
      return;
    }
    if (this.rmbDown) {
      this.lookDxPx += e.movementX;
      this.lookDyPx += e.movementY;
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (e.deltaY < 0) this.zoomSteps += 1;
    else if (e.deltaY > 0) this.zoomSteps -= 1;
  };

  private toggleYoke(): void {
    if (this.yoke.active) {
      this.disableYoke();
      document.exitPointerLock?.();
      return;
    }
    if (!this.engine) return;
    this.yoke.active = true;
    this.yoke.x = 0;
    this.yoke.y = 0;
    const r = this.engine.canvas.requestPointerLock() as unknown;
    if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => this.disableYoke());
  }

  private disableYoke(): void {
    this.yoke.active = false;
    this.yoke.x = 0;
    this.yoke.y = 0;
  }

  private findPad(): PadLike | null {
    const list = typeof navigator !== 'undefined' ? navigator.getGamepads?.() : undefined;
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const gp = list[i];
      if (gp && gp.connected) return gp;
    }
    return null;
  }

  private listen(target: EventTarget, type: string, fn: (e: any) => void, opts?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, opts);
    this.unsubs.push(() => target.removeEventListener(type, fn, opts));
  }
}
