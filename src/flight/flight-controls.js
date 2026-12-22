import { clamp } from '../engine/math.js'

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
export function pilotInput(f, keys, drag, assist) {
  const manual = !assist && f.spec.id !== 'heli'
  const axis = (plus, minus, travel = 0) => {
    const sign = Number(keys.has(plus)) - Number(keys.has(minus))
    if (!sign || !manual || !travel) return sign
    const t = clamp((f.time - keys.get(sign > 0 ? plus : minus)) / travel)
    return sign * (0.24 + 0.76 * t * t * (3 - 2 * t))
  }
  const stick = (px) => {
    if (!drag?.steer) return 0
    const u = clamp(px / 70, -1, 1)
    return manual ? u * (0.48 + 0.52 * u * u) : u
  }
  const lateral = stick(drag?.dx)
  const steer = f.onGround && f.spec.id !== 'heli' ? clamp((32 - f.speed) / 17) : 0
  return {
    roll: clamp(axis('ArrowRight', 'ArrowLeft', 0.22) + lateral, -1, 1),
    pitch: clamp(axis('ArrowDown', 'ArrowUp', 0.32) + stick(drag?.dy), -1, 1),
    power: axis('KeyW', 'KeyS'),
    yaw: clamp(axis('KeyD', 'KeyA', 0.24) + lateral * steer, -1, 1),
    trim: axis('KeyE', 'KeyQ'),
    brake: Number(keys.has('KeyB') || keys.has('Space')),
  }
}
