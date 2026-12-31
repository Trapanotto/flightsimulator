// Keyboard, gamepad, touch and tilt merged into one ControlInput.
//
// Keys (by position, labels of a Swiss keyboard):
//   arrows / WASD  stick, S or down = nose up        Q / E       rudder
//   Shift, +, PageUp    more power                   Y (KeyZ), -, PageDown   less power
//   Space, B  brake   G gear   F flaps   C camera   R reset   P, Esc pause   H HUD   M sound
// Ctrl is deliberately unused: Ctrl+W and Ctrl+S belong to the browser.
import type { ControlInput, FlightState } from '../core/contracts.ts'
import { DEG, clamp } from '../core/math.ts'

export type Action =
  'camera' | 'pause' | 'reset' | 'gear' | 'flaps' | 'hud' | 'sound' | 'confirm' | 'previous' | 'next'

const ACTIONS: Record<string, Action> = {
  KeyC: 'camera',
  KeyP: 'pause',
  Escape: 'pause',
  KeyR: 'reset',
  KeyG: 'gear',
  KeyF: 'flaps',
  KeyH: 'hud',
  KeyM: 'sound',
}
const HELD: Record<string, string> = {
  ArrowUp: 'down',
  KeyW: 'down',
  ArrowDown: 'up',
  KeyS: 'up',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  KeyQ: 'yawLeft',
  KeyE: 'yawRight',
  ShiftLeft: 'more',
  ShiftRight: 'more',
  PageUp: 'more',
  NumpadAdd: 'more',
  KeyZ: 'less',
  PageDown: 'less',
  NumpadSubtract: 'less',
  Space: 'brake',
  KeyB: 'brake',
}
/** Standard mapping: B flaps, X gear, Y camera, View reset, Menu pause, d-pad up HUD, left sound. */
const PAD_ACTIONS: readonly (readonly [number, Action])[] = [
  [1, 'flaps'],
  [2, 'gear'],
  [3, 'camera'],
  [8, 'reset'],
  [9, 'pause'],
  [12, 'hud'],
  [14, 'sound'],
]
/** The same buttons in menus: A or Menu confirms, d-pad left and right change the place. */
const PAD_MENU: typeof PAD_ACTIONS = [
  [0, 'confirm'],
  [8, 'reset'],
  [9, 'confirm'],
  [14, 'previous'],
  [15, 'next'],
]

/** Dead zone and expo: fine around the centre, full travel at the edge. */
export function shape(v: number, dead = 0.1, expo = 0.45) {
  const m = clamp((Math.abs(v) - dead) / (1 - dead), 0, 1)
  return Math.sign(v) * (m * (1 - expo) + m * m * m * expo)
}
/** Moves a key-driven axis: quick to 85 %, then slowly to the stop, quick release. */
export function ramp(value: number, target: number, dt: number) {
  const back = !target || value * target < 0
  const rate = back ? 6 : Math.abs(value) < 0.85 ? 3.2 : 0.35
  const step = rate * dt
  return Math.abs(target - value) <= step ? target : value + Math.sign(target - value) * step
}

type TiltEvent = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> }

export class Input {
  readonly control: ControlInput = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    brake: false,
    gear: true,
    flaps: 0,
  }
  /** Accumulated look in radians [right, up]; Cameras.update consumes and clears it. */
  readonly look: [number, number] = [0, 0]
  /** false in menus: only pause and reset are heard and no default action is prevented. */
  enabled = true
  /** Aviation style by default: pulling down raises the nose. true = up raises it. */
  invert = false
  onAction: ((a: Action) => void) | null = null

  private readonly target: HTMLElement
  private readonly down = new Set<string>()
  private readonly keys = { pitch: 0, roll: 0, yaw: 0 }
  private readonly touch = { x: 0, y: 0, active: false }
  /** The thumb let go: the wings level by themselves until another control is used. */
  private level = false
  private brake = false
  private seen = -1e9
  /** The gear works by itself until G is pressed. */
  private autoGear = true
  private pads = false
  private padButtons = 0
  private drag = -1
  private tilt = false
  private readonly tiltRaw = { x: 0, y: 0, x0: NaN, y0: NaN }
  private readonly listeners = new AbortController()

  constructor(target: HTMLElement) {
    this.target = target
    const { signal } = this.listeners
    addEventListener('keydown', this.keydown, { signal })
    addEventListener('keyup', (e) => this.down.delete(e.code), { signal })
    addEventListener('blur', this.release, { signal })
    document.addEventListener('visibilitychange', () => document.hidden && this.release(), { signal })
    addEventListener('gamepadconnected', () => (this.pads = true), { signal })
    target.addEventListener('pointerdown', this.pointerdown, { signal })
    target.addEventListener('pointermove', this.pointermove, { signal })
    target.addEventListener('pointerup', this.pointerup, { signal })
    target.addEventListener('pointercancel', this.pointerup, { signal })
    target.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
  }

  private keydown = (e: KeyboardEvent) => {
    // On macOS key-ups are lost while Cmd is held.
    if (e.metaKey) return this.release()
    if (e.ctrlKey || e.altKey) return
    const el = e.target as HTMLElement | null
    const tag = el?.tagName
    if (tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return
    if (tag === 'INPUT' && (el as HTMLInputElement).type !== 'range') return
    if (tag === 'INPUT' && e.code.startsWith('Arrow')) return
    if ((tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') && e.code === 'Space') return
    const action = ACTIONS[e.code]
    if (action) {
      if (e.repeat || (!this.enabled && action !== 'pause' && action !== 'reset')) return
      return this.act(action)
    }
    // Without recent updates a menu is open: arrows and space belong to it.
    if (!this.enabled || performance.now() - this.seen > 1000) return
    let code = e.code
    // '+' and '-' move around between layouts.
    if (!HELD[code] && (e.key === '+' || e.key === '-')) HELD[code] = e.key === '+' ? 'more' : 'less'
    if (!HELD[code]) return
    this.down.add(code)
    e.preventDefault()
  }

  private act(a: Action) {
    const { control } = this
    if (a === 'gear') {
      control.gear = !control.gear
      this.autoGear = false
    } else if (a === 'flaps') control.flaps = control.flaps >= 1 ? 0 : control.flaps + 0.5
    this.onAction?.(a)
  }

  private held(name: string) {
    for (const code of this.down) if (HELD[code] === name) return 1
    return 0
  }

  private pointerdown = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || !this.enabled) return
    this.drag = e.pointerId
    this.target.setPointerCapture?.(e.pointerId)
  }
  private pointermove = (e: PointerEvent) => {
    if (e.pointerId !== this.drag) return
    this.look[0] += e.movementX * 0.005
    this.look[1] -= e.movementY * 0.005
  }
  private pointerup = (e: PointerEvent) => {
    if (e.pointerId === this.drag) this.drag = -1
  }

  private release = () => {
    this.down.clear()
    this.touch.active = this.brake = false
    this.touch.x = this.touch.y = 0
    this.drag = -1
  }

  /** x right, y down (as dragged on screen), both -1..1: pulling down raises the nose. */
  setTouchStick(x: number, y: number, active: boolean) {
    this.touch.x = active ? clamp(x, -1, 1) : 0
    this.touch.y = active ? clamp(y, -1, 1) : 0
    this.touch.active = active
    this.level = !active
  }
  setThrottle(v: number) {
    this.control.throttle = clamp(v, 0, 1)
  }
  setBrake(b: boolean) {
    this.brake = b
  }

  /** Neutral stick, clean aircraft, automatic gear. */
  reset(throttle: number) {
    this.release()
    const { control: c, keys } = this
    c.pitch = c.roll = c.yaw = c.flaps = 0
    c.brake = false
    this.autoGear = true
    c.throttle = clamp(throttle, 0, 1)
    keys.pitch = keys.roll = keys.yaw = 0
    this.look[0] = this.look[1] = 0
    this.level = false
    this.recentreTilt()
  }

  update(dt: number, state: FlightState) {
    const { keys, control: c, touch } = this
    this.seen = performance.now()
    const h = Math.min(dt, 0.1)
    keys.pitch = ramp(keys.pitch, this.held('up') - this.held('down'), h)
    keys.roll = ramp(keys.roll, this.held('right') - this.held('left'), h)
    keys.yaw = ramp(keys.yaw, this.held('yawRight') - this.held('yawLeft'), h)
    let pitch = keys.pitch
    let roll = keys.roll
    let yaw = keys.yaw
    let power = this.held('more') - this.held('less')
    let brake = this.brake || this.held('brake') > 0
    if (touch.active) {
      pitch += shape(touch.y, 0.06, 0.5)
      roll += shape(touch.x, 0.06, 0.5)
    } else if (this.tilt && !Number.isNaN(this.tiltRaw.x0)) {
      pitch += shape((this.tiltRaw.y - this.tiltRaw.y0) / 28, 0.07, 0.4)
      roll += shape((this.tiltRaw.x - this.tiltRaw.x0) / 32, 0.07, 0.4)
    }
    const pad = this.poll()
    if (pad) {
      roll += shape(pad.axes[0] ?? 0)
      pitch += shape(pad.axes[1] ?? 0)
      this.look[0] += shape(pad.axes[2] ?? 0, 0.15) * 2.4 * h
      this.look[1] -= shape(pad.axes[3] ?? 0, 0.15) * 1.8 * h
      const value = (i: number) => pad.buttons[i]?.value ?? 0
      yaw += value(5) - value(4)
      power += shape(value(7), 0.05, 0) - shape(value(6), 0.05, 0)
      brake ||= value(0) > 0.5
    }
    if (roll || yaw) this.level &&= touch.active
    if (this.level && !state.onGround && Math.abs(state.pitch) < 0.7)
      roll = clamp(-state.bank * 0.6, -0.3, 0.3)
    if (this.invert) pitch = -pitch
    const live = this.enabled && !state.crashed ? 1 : 0
    c.pitch = clamp(pitch, -1, 1) * live
    c.roll = clamp(roll, -1, 1) * live
    c.yaw = clamp(yaw, -1, 1) * live
    c.brake = brake && live > 0
    if (this.autoGear) {
      // Down for a slow, low approach, up again on the climb-out.
      if (state.onGround || (state.agl < 250 && state.airspeed < 105 && c.throttle < 0.6)) c.gear = true
      else if (state.agl > 400 || state.airspeed > 125 || (state.agl > 25 && c.throttle > 0.75))
        c.gear = false
    }
    if (live) c.throttle = clamp(c.throttle + clamp(power, -1, 1) * 0.55 * h, 0, 1)
  }

  /** Reports pressed gamepad buttons. update() includes it; menus call it alone once per frame. */
  poll(): Gamepad | null {
    if (!this.pads) return null
    const pad = navigator.getGamepads().find((p) => p?.connected && p.mapping === 'standard')
    if (!pad) return null
    const before = this.padButtons
    this.padButtons = 0
    // First the state, then the actions: one of them can switch between menu and flight.
    pad.buttons.forEach((b, i) => (this.padButtons |= b.value > 0.5 ? 1 << i : 0))
    const fresh = this.padButtons & ~before
    for (const [button, action] of this.enabled ? PAD_ACTIONS : PAD_MENU)
      if (fresh & (1 << button)) this.act(action)
    return pad
  }

  /** Must run inside a user gesture on iOS. Resolves to false when unavailable or denied. */
  async enableTilt(): Promise<boolean> {
    const type = (globalThis as { DeviceOrientationEvent?: TiltEvent }).DeviceOrientationEvent
    if (!type) return false
    try {
      if (type.requestPermission && (await type.requestPermission()) !== 'granted') return false
    } catch {
      return false
    }
    if (!this.tilt)
      addEventListener('deviceorientation', this.orient, { signal: this.listeners.signal })
    this.tilt = true
    this.recentreTilt()
    return true
  }
  disableTilt() {
    this.tilt = false
    removeEventListener('deviceorientation', this.orient)
  }
  /** Takes the way the phone is held now as neutral. */
  recentreTilt() {
    this.tiltRaw.x0 = this.tiltRaw.y0 = NaN
  }
  private orient = (e: DeviceOrientationEvent) => {
    if (e.beta === null || e.gamma === null) return
    const t = this.tiltRaw
    // Gravity in screen axes, independent of how the device is rotated.
    const b = e.beta * DEG
    const g = e.gamma * DEG
    const gx = Math.cos(b) * Math.sin(g)
    const gy = -Math.sin(b)
    const gz = Math.cos(b) * Math.cos(g)
    const a = (screen.orientation?.angle ?? (window as { orientation?: number }).orientation ?? 0) * DEG
    const sx = gx * Math.cos(a) - gy * Math.sin(a)
    const sy = gx * Math.sin(a) + gy * Math.cos(a)
    // Screen lean sideways and top edge towards the pilot, in degrees.
    t.x = Math.asin(clamp(sx, -1, 1)) / DEG
    t.y = Math.atan2(-sy, gz) / DEG
    if (Number.isNaN(t.x0)) {
      t.x0 = t.x
      t.y0 = t.y
    }
    // Wrapped difference for phones held beyond vertical.
    if (t.y - t.y0 > 180) t.y -= 360
    else if (t.y - t.y0 < -180) t.y += 360
  }

  dispose() {
    this.listeners.abort()
    this.release()
    this.onAction = null
  }
}
