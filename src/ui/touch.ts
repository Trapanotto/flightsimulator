// Touch controls for devices with a coarse primary pointer: virtual stick (bottom left), throttle lever (bottom
// right) and a labelled button bar (gear, flaps, brake, camera). The menu is opened with the ☰ button of the UI.
// Feeds the same intents as keys via the input system. Touch is a HUD mode of its own: UiSystem sets .fsui.touch
// and hands the rectangles from touchLayout() to the HUD layout, so panels and tapes keep clear of the controls.
import type { Action } from '../input/bindings';
import { h } from './dom';
import { NO_INSETS, type Insets, type Rect } from './hudLayout';

/** Input methods used by the overlay (added to the input system for touch). */
export interface TouchInput {
  setTouchStick(roll: number | null, pitch: number | null): void;
  setTouchThrottle(v: number | null): void;
  touchButton(a: Action, down: boolean, id: string): void;
}

const COARSE = '(pointer: coarse)';

/** True on devices whose primary pointer is coarse (touch). */
export function isTouchDevice(): boolean {
  return typeof matchMedia === 'function' && matchMedia(COARSE).matches;
}

/**
 * Calls back whenever the primary pointer changes between coarse and fine (tablet keyboard attached/detached,
 * device emulation, …). Returns the unsubscribe function.
 */
export function watchTouchDevice(cb: (coarse: boolean) => void): () => void {
  if (typeof matchMedia !== 'function') return () => {};
  const mq = matchMedia(COARSE);
  const on = (e: MediaQueryListEvent) => cb(e.matches);
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }
  mq.addListener?.(on); // Safari < 14
  return () => mq.removeListener?.(on);
}

/** Flight hints for touch (no keyboard keys). */
export const TOUCH_HINTS = [
  'Tipp: Stick links: steuern · Hebel rechts: Schub',
  'Tipp: Tasten unten: Fahrwerk, Klappen, Bremse, Kamera',
  'Tipp: ☰ oben links öffnet das Menü',
];

// ------------------------------------------------------------------ pure mapping and layout

/** Stick deflection from a pointer position relative to the stick centre, clamped to the unit circle. */
export function stickVector(dx: number, dy: number, radius: number): { roll: number; pitch: number } {
  if (!(radius > 0) || !Number.isFinite(dx) || !Number.isFinite(dy)) return { roll: 0, pitch: 0 };
  const len = Math.hypot(dx, dy);
  const k = len > radius ? radius / len : 1;
  // screen up (dy < 0) = stick forward = nose down (pitch -1), same sign convention as the keyboard
  return { roll: (dx * k) / radius, pitch: (dy * k) / radius };
}

/**
 * Lever value (0 bottom .. 1 top) for a pointer at clientY. The knob centre follows the finger, so the usable
 * travel is the lever height minus one knob.
 */
export function leverValue(clientY: number, top: number, height: number, knob: number): number {
  const travel = height - knob;
  if (!(travel > 0)) return 0;
  const v = 1 - (clientY - top - knob / 2) / travel;
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

/** Distance (px) of the knob's lower edge from the lever's lower edge for a value 0..1. */
export function leverKnobOffset(v: number, height: number, knob: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0)) * Math.max(0, height - knob);
}

export interface TouchLayout {
  stick: Rect; lever: Rect;
  /** Bounding box of the button bar and the single buttons. */
  bar: Rect; buttons: Rect[];
  /** 'between': bottom centre between stick and lever; 'above': one row above stick and lever (narrow screens). */
  mode: 'between' | 'above';
  stickKnob: number; leverKnob: number;
}

/** Minimum size of a touch target (px, never scaled below). */
export const TOUCH_MIN = 44;

/**
 * Positions of the touch controls in a W×H viewport. `ui` is the surface factor (--ui), `safe` the safe-area insets.
 * Buttons are 48·ui px high (never below 44 px) and at least 44 px wide; the bar sits at the bottom centre between
 * stick and lever when at least 60 px per button fit there, otherwise in one row above them.
 */
export function touchLayout(W: number, H: number, ui = 1, count = 5, safe: Insets = NO_INSETS): TouchLayout {
  const s = ui > 0 ? ui : 1;
  const edgeL = Math.max(16 * s, safe.l + 8), edgeR = Math.max(16 * s, safe.r + 8);
  const bottom = Math.max(20, 16 * s) + safe.b; // >= 20 px: the strip below stays free for the source credit
  const d = Math.max(96, Math.min(150 * s, 0.42 * Math.min(W, H)));
  const lw = Math.min(64 * s, 0.2 * W);
  const lh = Math.max(Math.min(140 * s, H - bottom - safe.t - 16), Math.min(220 * s, H * 0.45));
  const stick: Rect = { x: edgeL, y: H - bottom - d, w: d, h: d };
  const lever: Rect = { x: W - edgeR - lw, y: H - bottom - lh, w: lw, h: lh };
  const gap = 6 * s, bh = Math.max(TOUCH_MIN, 48 * s), maxBw = 96 * s;
  const fit = (avail: number) => Math.min(maxBw, (avail - (count - 1) * gap) / count);
  const pad = 12 * s;
  const between = lever.x - (stick.x + stick.w) - 2 * pad;
  let mode: TouchLayout['mode'] = 'between';
  let bw = fit(between), bx: number, by: number;
  if (bw >= 60) {
    const total = count * bw + (count - 1) * gap;
    bx = (stick.x + stick.w + lever.x) / 2 - total / 2;
    by = H - bottom - bh;
  } else {
    mode = 'above';
    bw = Math.max(TOUCH_MIN, fit(W - edgeL - edgeR));
    const total = count * bw + (count - 1) * gap;
    bx = Math.max(edgeL, W - edgeR - total); // right-aligned: above the throttle lever
    by = Math.min(stick.y, lever.y) - 8 * s - bh;
  }
  const buttons: Rect[] = [];
  for (let i = 0; i < count; i++) buttons.push({ x: bx + i * (bw + gap), y: by, w: bw, h: bh });
  const bar: Rect = { x: bx, y: by, w: count * bw + (count - 1) * gap, h: bh };
  return { stick, lever, bar, buttons, mode, stickKnob: Math.round(d * 0.37), leverKnob: Math.round(lw - 12 * s) };
}

/** Safe-area insets (notch, home indicator) in px, read through a probe element. */
export function readSafeInsets(host: HTMLElement): Insets {
  try {
    const p = document.createElement('div');
    p.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;'
      + 'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
    host.appendChild(p);
    const cs = getComputedStyle(p);
    const n = (v: string) => { const f = parseFloat(v); return Number.isFinite(f) && f > 0 ? f : 0; };
    const out = { l: n(cs.paddingLeft), t: n(cs.paddingTop), r: n(cs.paddingRight), b: n(cs.paddingBottom) };
    p.remove();
    return out;
  } catch { return { ...NO_INSETS }; }
}

// ------------------------------------------------------------------ overlay

const svg = (body: string) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
interface ButtonDef { id: string; label: string; aria: string; icon: string; action: Action; hold?: boolean }
const BUTTONS: ButtonDef[] = [
  { id: 'gear', label: 'Fahrwerk', aria: 'Fahrwerk ein- oder ausfahren', icon: svg('<path d="M7 3h10M12 3v9"/><circle cx="12" cy="16.5" r="4.5"/>'), action: { type: 'toggle', control: 'gearDown' } as Action },
  { id: 'flaps-down', label: 'Klappen ▼', aria: 'Klappen eine Stufe ausfahren', icon: svg('<path d="M2 7h11l7 6"/><path d="M6 13v7M3.5 17.5 6 20l2.5-2.5"/>'), action: { type: 'flaps', dir: 'down' } as Action },
  { id: 'flaps-up', label: 'Klappen ▲', aria: 'Klappen eine Stufe einfahren', icon: svg('<path d="M2 16h18"/><path d="M6 11V4M3.5 6.5 6 4l2.5 2.5"/>'), action: { type: 'flaps', dir: 'up' } as Action },
  { id: 'brake', label: 'Bremse', aria: 'Radbremse (halten)', icon: svg('<circle cx="12" cy="12" r="4.5"/><path d="M5.5 5a10 10 0 0 0 0 14M18.5 5a10 10 0 0 1 0 14"/>'), action: { type: 'hold', control: 'brake' } as Action, hold: true },
  { id: 'camera', label: 'Kamera', aria: 'Nächste Kamera', icon: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'), action: { type: 'event', name: 'camera.next' } as Action },
];
export const TOUCH_BUTTON_COUNT = BUTTONS.length;

const place = (el: HTMLElement, r: Rect) => {
  el.style.left = `${r.x}px`; el.style.top = `${r.y}px`; el.style.width = `${r.w}px`; el.style.height = `${r.h}px`;
};

export class TouchControls {
  readonly el: HTMLElement;
  private stick: HTMLElement;
  private knob: HTMLElement;
  private lever: HTMLElement;
  private leverKnob: HTMLElement;
  private btns: HTMLButtonElement[] = [];
  /** Releases every held button (used when the overlay hides or is disposed). */
  private releases: Array<() => void> = [];
  private stickRadius = 56;
  private stickId: number | null = null;
  private leverId: number | null = null;
  private centre = { x: 0, y: 0 };
  private lay: TouchLayout | null = null;
  private visible = false;
  /** Lever value currently shown by the knob (0..1), -1 = not drawn yet. */
  private shown = -1;
  /** Frames until the throttle override is handed back after the finger lifts (the input system must see the last value once). */
  private releaseIn = 0;
  private overriding = false;

  constructor(parent: HTMLElement, private input: TouchInput) {
    this.knob = h('i', { class: 'tknob', 'aria-hidden': 'true' });
    this.stick = h('div', { class: 'tstick', role: 'application', 'aria-label': 'Steuerknüppel (berühren und ziehen)' }, this.knob);
    this.leverKnob = h('i', { class: 'tlknob', 'aria-hidden': 'true' });
    this.lever = h('div', { class: 'tlever', role: 'slider', 'aria-label': 'Schub', 'aria-orientation': 'vertical', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' },
      h('span', { class: 'tlmark', 'aria-hidden': 'true' }), this.leverKnob);
    for (const def of BUTTONS) this.btns.push(this.button(def));
    this.el = h('div', { class: 'touch', role: 'group', 'aria-label': 'Touch-Steuerung' }, this.stick, this.lever, ...this.btns);
    parent.appendChild(this.el);
    // one finger per control: each control captures its own pointer, so stick, lever and buttons work together
    const bind = (el: HTMLElement, down: (e: PointerEvent) => void, move: (e: PointerEvent) => void, up: (e: PointerEvent) => void) => {
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
    };
    bind(this.stick, (e) => this.stickDown(e), (e) => this.stickMove(e), (e) => this.stickUp(e));
    bind(this.lever, (e) => this.leverDown(e), (e) => this.leverMove(e), (e) => this.leverUp(e));
    // no long-press menu, no text selection, no browser gestures on the controls
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private button(def: ButtonDef): HTMLButtonElement {
    const held = new Set<number>();
    const b: HTMLButtonElement = h('button', { class: 'tbtn', type: 'button', 'aria-label': def.aria, dataset: { k: `touch-${def.id}` } },
      h('span', { class: 'tico', innerHTML: def.icon }), h('span', { class: 'tlbl' }, def.label));
    const fire = (down: boolean) => this.input.touchButton(def.action, down, def.id);
    const release = () => {
      if (!held.size) return;
      held.clear();
      b.classList.remove('on');
      if (def.hold) fire(false);
    };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (held.has(e.pointerId)) return;
      try { b.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      held.add(e.pointerId);
      if (held.size === 1) { b.classList.add('on'); fire(true); }
    });
    const up = (e: PointerEvent) => { if (held.delete(e.pointerId) && !held.size) { b.classList.remove('on'); if (def.hold) fire(false); } };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
    // keyboard / switch access: a click without a pointer (detail 0) acts as one short press
    b.addEventListener('click', (e) => { if ((e as MouseEvent).detail === 0) { fire(true); if (def.hold) fire(false); } });
    this.releases.push(release);
    return b;
  }

  /** Positions the controls for the viewport; returns the layout (also available as `rects` for the HUD). */
  layout(W: number, H: number, ui: number, safe: Insets = NO_INSETS): TouchLayout {
    const l = touchLayout(W, H, ui, BUTTONS.length, safe);
    this.lay = l;
    place(this.stick, l.stick);
    place(this.lever, l.lever);
    l.buttons.forEach((r, i) => place(this.btns[i], r));
    this.el.style.setProperty('--tk', `${l.stickKnob}px`);
    this.el.style.setProperty('--tlk', `${l.leverKnob}px`);
    this.el.classList.toggle('compact', l.buttons[0].w < 72);
    this.stickRadius = Math.max(24, l.stick.w / 2 - l.stickKnob * 0.46);
    const v = Math.max(0, this.shown);
    this.shown = -1;
    this.drawLever(v);
    return l;
  }

  /** Rectangles the HUD has to keep clear of, or null while the overlay is hidden. */
  get rects(): { stick: Rect; lever: Rect; bar: Rect } | null {
    return this.visible && this.lay ? { stick: this.lay.stick, lever: this.lay.lever, bar: this.lay.bar } : null;
  }

  setVisible(on: boolean) {
    if (on === this.visible) return;
    this.visible = on;
    this.el.style.display = on ? 'block' : 'none';
    if (!on) this.releaseAll();
  }

  /** Follows the actual throttle (0..1) every frame, except while a finger drags the lever. */
  syncThrottle(v: number) {
    if (this.leverId !== null) return;
    if (this.releaseIn > 0) {
      if (--this.releaseIn === 0) this.endOverride();
      return;
    }
    if (Number.isFinite(v)) this.drawLever(Math.max(0, Math.min(1, v)));
  }

  dispose() {
    this.releaseAll();
    this.el.remove();
  }

  private releaseAll() {
    for (const r of this.releases) r();
    if (this.stickId !== null) { this.stickId = null; this.knob.style.transform = ''; }
    this.input.setTouchStick(null, null);
    this.leverId = null; this.releaseIn = 0;
    this.endOverride();
    this.stick.classList.remove('on'); this.lever.classList.remove('on');
  }
  private endOverride() {
    if (!this.overriding) return;
    this.overriding = false;
    this.input.setTouchThrottle(null);
  }

  private stickDown(e: PointerEvent) {
    e.preventDefault();
    if (this.stickId !== null) return; // a second finger on the stick is ignored
    const r = this.stick.getBoundingClientRect();
    this.centre = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    this.stickId = e.pointerId;
    try { this.stick.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    this.stick.classList.add('on');
    this.stickMove(e);
  }
  private stickMove(e: PointerEvent) {
    if (e.pointerId !== this.stickId) return;
    e.preventDefault();
    const v = stickVector(e.clientX - this.centre.x, e.clientY - this.centre.y, this.stickRadius);
    this.knob.style.transform = `translate(${(v.roll * this.stickRadius).toFixed(1)}px, ${(v.pitch * this.stickRadius).toFixed(1)}px)`;
    this.input.setTouchStick(v.roll, v.pitch);
  }
  private stickUp(e: PointerEvent) {
    if (e.pointerId !== this.stickId) return;
    this.stickId = null;
    this.knob.style.transform = '';
    this.stick.classList.remove('on');
    this.input.setTouchStick(null, null);
  }

  private drawLever(v: number) {
    if (Math.abs(v - this.shown) < 0.002) return;
    this.shown = v;
    const l = this.lay;
    this.leverKnob.style.bottom = `${l ? leverKnobOffset(v, l.lever.h, l.leverKnob).toFixed(1) : 0}px`;
    this.lever.style.setProperty('--tv', v.toFixed(3));
    this.lever.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    this.lever.setAttribute('aria-valuetext', `${Math.round(v * 100)} %`);
  }
  private applyLever(clientY: number) {
    const r = this.lever.getBoundingClientRect();
    const v = leverValue(clientY, r.top, r.height, this.lay?.leverKnob ?? 52);
    this.drawLever(v);
    this.overriding = true;
    this.input.setTouchThrottle(v);
  }
  private leverDown(e: PointerEvent) {
    e.preventDefault();
    if (this.leverId !== null) return;
    this.leverId = e.pointerId;
    this.releaseIn = 0;
    try { this.lever.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    this.lever.classList.add('on');
    this.applyLever(e.clientY);
  }
  private leverMove(e: PointerEvent) {
    if (e.pointerId !== this.leverId) return;
    e.preventDefault();
    this.applyLever(e.clientY);
  }
  private leverUp(e: PointerEvent) {
    if (e.pointerId !== this.leverId) return;
    this.leverId = null;
    this.lever.classList.remove('on');
    // Hand the throttle back after two frames: the input system reads the last lever value first, then keyboard and
    // gamepad work again and the knob follows the actual throttle (syncThrottle).
    this.releaseIn = 2;
  }
}
