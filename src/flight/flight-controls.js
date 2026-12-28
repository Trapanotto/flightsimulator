import { clamp } from '../engine/math.js'
import { DEFAULT_KEYBINDS } from './gamepad.js'

// The old single flag was written even when the player had only changed
// sound or graphics. Only an explicit new fixed-wing preference opts in.
export function restoreControls(prefs = {}) {
  return {
    wingAssist: prefs.wingAssist === true,
    rotorAssist: (prefs.rotorAssist ?? prefs.assist) !== false,
    autoChute: (prefs.autoChute ?? prefs.assist) !== false,
  }
}

// Key presses emulate stick travel. Sample from simulation time so an
// identical press drives the surfaces the same way at different frame rates.
/**
 * Merge keyboard, pointer-drag, and optional Web Gamepad input into normalized flight controls.
 * @param {any} f
 * @param {Map<string, number>} keys
 * @param {any} drag
 * @param {boolean} assist
 * @param {any} [keybinds=DEFAULT_KEYBINDS]
 * @param {any} [gamepad=null]
 */
export function pilotInput(f, keys, drag, assist, keybinds = DEFAULT_KEYBINDS, gamepad = null) {
  const b = keybinds ?? DEFAULT_KEYBINDS
  const manual = !assist && f.spec.id !== 'heli'
  const axis = (plus, minus, travel = 0) => {
    const sign = Number(keys.has(plus)) - Number(keys.has(minus))
    if (!sign || !manual || !travel) return sign
    const t = clamp((f.time - (keys.get(sign > 0 ? plus : minus) ?? f.time)) / travel)
    return sign * (0.24 + 0.76 * t * t * (3 - 2 * t))
  }
  const stick = (px) => {
    if (!drag?.steer) return 0
    const u = clamp(px / 70, -1, 1)
    return manual ? u * (0.48 + 0.52 * u * u) : u
  }
  const lateral = stick(drag?.dx)
  const steer = f.onGround && f.spec.id !== 'heli' ? clamp((32 - f.speed) / 17) : 0
  const keyPower = axis(b.powerUp, b.powerDown)
  const power =
    keyPower !== 0
      ? keyPower
      : gamepad?.throttleAxis != null
        ? clamp((gamepad.throttleAxis - f.throttle) * 4, -1, 1)
        : 0
  const brakeKey = Number(keys.has(b.brake) || keys.has('Space'))
  return {
    roll: clamp(axis(b.rollRight, b.rollLeft, 0.22) + lateral + (gamepad?.roll ?? 0), -1, 1),
    pitch: clamp(axis(b.pitchUp, b.pitchDown, 0.32) + stick(drag?.dy) + (gamepad?.pitch ?? 0), -1, 1),
    power,
    yaw: clamp(axis(b.yawRight, b.yawLeft, 0.24) + lateral * steer + (gamepad?.yaw ?? 0), -1, 1),
    trim: axis(b.trimUp, b.trimDown),
    brake: clamp(Math.max(brakeKey, gamepad?.brake ?? 0), 0, 1),
  }
}
