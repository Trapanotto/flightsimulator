import { clamp } from '../engine/math.js'

export const DEFAULT_KEYBINDS = {
  rollLeft: 'ArrowLeft',
  rollRight: 'ArrowRight',
  pitchUp: 'ArrowDown',
  pitchDown: 'ArrowUp',
  powerUp: 'KeyW',
  powerDown: 'KeyS',
  yawLeft: 'KeyA',
  yawRight: 'KeyD',
  trimUp: 'KeyE',
  trimDown: 'KeyQ',
  brake: 'KeyB',
}

export const KEYBIND_LABELS = [
  ['rollLeft', 'Querruder links'],
  ['rollRight', 'Querruder rechts'],
  ['pitchUp', 'Ziehen (Höhe auf)'],
  ['pitchDown', 'Drücken (Höhe ab)'],
  ['powerUp', 'Schub erhöhen'],
  ['powerDown', 'Schub reduzieren'],
  ['yawLeft', 'Seitenruder links'],
  ['yawRight', 'Seitenruder rechts'],
  ['trimUp', 'Trimmung hoch'],
  ['trimDown', 'Trimmung tief'],
  ['brake', 'Radbremsen'],
]

export const DEFAULT_INPUT_CONFIG = {
  deadzone: 0.08,
  sensitivity: 1.0,
  invertPitch: false,
  invertYaw: false,
  invertThrottle: false,
}

/**
 * Find the first connected gamepad/joystick descriptor.
 * @param {ArrayLike<Gamepad | null> | null | undefined} gamepads
 * @returns {{ index: number, id: string, axesCount: number, buttonsCount: number } | null}
 */
export function detectGamepad(gamepads) {
  if (!gamepads) return null
  for (let i = 0; i < gamepads.length; i++) {
    const pad = gamepads[i]
    if (pad && pad.connected !== false) {
      return {
        index: pad.index ?? i,
        id: pad.id || `Gamepad ${i + 1}`,
        axesCount: pad.axes?.length ?? 0,
        buttonsCount: pad.buttons?.length ?? 0,
      }
    }
  }
  return null
}

/**
 * Apply deadzone, sensitivity, and a smooth cubic response curve to an axis in [-1, 1].
 * @param {number} value
 * @param {number} [deadzone=0.08]
 * @param {number} [sensitivity=1.0]
 * @returns {number}
 */
export function applyDeadzone(value, deadzone = 0.08, sensitivity = 1.0) {
  const dz = clamp(deadzone, 0, 0.45)
  const abs = Math.abs(value)
  if (abs <= dz) return 0
  const scaled = clamp(((abs - dz) / (1 - dz)) * clamp(sensitivity, 0.25, 2.5), 0, 1)
  return Math.sign(value) * clamp(scaled * (0.48 + 0.52 * scaled * scaled), 0, 1)
}

/**
 * @param {GamepadButton | number | undefined} btn
 * @returns {number}
 */
function btnValue(btn) {
  if (typeof btn === 'number') return clamp(btn, 0, 1)
  if (!btn) return 0
  return typeof btn.value === 'number' ? clamp(btn.value, 0, 1) : btn.pressed ? 1 : 0
}

/**
 * @param {GamepadButton | number | undefined} btn
 * @returns {boolean}
 */
function btnPressed(btn) {
  if (typeof btn === 'number') return btn > 0.5
  return !!(btn?.pressed || (typeof btn?.value === 'number' && btn.value > 0.5))
}

/**
 * Read flight axes and buttons from the first connected Web Gamepad/joystick.
 * Pure function accepting an optional `gamepads` array for Node unit testing.
 *
 * @param {ArrayLike<Gamepad | null> | null | undefined} gamepads
 * @param {Partial<typeof DEFAULT_INPUT_CONFIG>} [config]
 */
export function readGamepadInput(gamepads, config = DEFAULT_INPUT_CONFIG) {
  if (!gamepads) return null
  /** @type {Gamepad | null} */
  let pad = null
  for (let i = 0; i < gamepads.length; i++) {
    const candidate = gamepads[i]
    if (candidate && candidate.connected !== false) {
      pad = candidate
      break
    }
  }
  if (!pad) return null

  const dz = config.deadzone ?? DEFAULT_INPUT_CONFIG.deadzone
  const sens = config.sensitivity ?? DEFAULT_INPUT_CONFIG.sensitivity
  const axes = pad.axes ?? []
  const buttons = pad.buttons ?? []

  const roll = applyDeadzone(axes[0] ?? 0, dz, sens)
  const rawPitch = applyDeadzone(axes[1] ?? 0, dz, sens)
  const pitch = config.invertPitch ? -rawPitch : rawPitch

  // Prefer twist/rudder axis[2] when present and moved; otherwise support analog triggers RT-LT.
  const triggerYaw = btnValue(buttons[7]) - btnValue(buttons[6])
  const axisYaw = axes.length >= 3 ? applyDeadzone(axes[2] ?? 0, dz, sens) : 0
  const rawYaw = Math.abs(axisYaw) > 0.001 ? axisYaw : applyDeadzone(triggerYaw, dz, sens)
  const yaw = config.invertYaw ? -rawYaw : rawYaw

  // Dedicated HOTAS throttle slider on axis[3] when non-standard mapping or displaced beyond deadzone.
  /** @type {number | null} */
  let throttleAxis = null
  if (axes.length >= 4 && typeof axes[3] === 'number') {
    const isHotas = pad.mapping !== 'standard' || Math.abs(axes[3]) > Math.max(dz, 0.12)
    if (isHotas) {
      const t = clamp((1 - axes[3]) * 0.5, 0, 1)
      throttleAxis = config.invertThrottle ? 1 - t : t
    }
  }

  const brake = Math.max(btnPressed(buttons[0]) ? 1 : 0, btnValue(buttons[6]) > 0.7 ? 1 : 0)

  return {
    roll,
    pitch,
    yaw,
    throttleAxis,
    brake,
    gear: btnPressed(buttons[2]),
    flaps: btnPressed(buttons[1]),
    camera: btnPressed(buttons[3]),
    pause: btnPressed(buttons[9]),
    id: pad.id || 'Gamepad',
  }
}

/**
 * Normalize a persisted keybinds object against defaults so partial/legacy prefs stay valid.
 * @param {any} raw
 */
export function normalizeKeybinds(raw) {
  const out = { ...DEFAULT_KEYBINDS }
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(DEFAULT_KEYBINDS)) {
      if (typeof raw[key] === 'string' && raw[key].length > 0) out[key] = raw[key]
    }
  }
  return out
}
