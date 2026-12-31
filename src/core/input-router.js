import { clamp } from '../engine/math.js'
import { readGamepadInput } from '../flight/gamepad.js'
import { keyCommands } from '../aircraft/switch-defs.js'

/**
 * Two-finger pinch zoom state machine for touch devices.
 */
export function createPinchTracker() {
  /** @type {Map<number, [number, number]>} */
  const fingers = new Map()
  /** @type {{ zoom: number, reach: number } | null} */
  let pinch = null

  function spread() {
    const iter = fingers.values()
    const a = iter.next().value
    const b = iter.next().value
    if (!a || !b) return 20
    return Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1]))
  }

  return {
    /**
     * @param {number} id
     * @param {number} x
     * @param {number} y
     * @param {number} currentZoom
     */
    down(id, x, y, currentZoom) {
      fingers.set(id, [x, y])
      if (fingers.size === 2) {
        pinch = { zoom: currentZoom, reach: spread() }
        return true
      }
      return fingers.size > 1
    },
    /**
     * @param {number} id
     * @param {number} x
     * @param {number} y
     * @returns {number | null}
     */
    move(id, x, y) {
      if (!fingers.has(id)) return null
      fingers.set(id, [x, y])
      if (pinch && fingers.size > 1) {
        return clamp((pinch.zoom * pinch.reach) / Math.max(20, spread()), 0.61, 1.77)
      }
      return null
    },
    /** @param {number} id */
    up(id) {
      fingers.delete(id)
      if (!fingers.size) pinch = null
    },
    get active() {
      return pinch !== null
    },
  }
}

/**
 * Edge-triggered gamepad button polling paired with analog flight axes.
 */
export function createGamepadPoller() {
  const lastPad = { gear: false, flaps: false, camera: false, pause: false }
  /**
   * @param {any} settings
   * @param {any} app
   * @param {boolean} panelOpen
   * @param {{ operate: (id: string) => void, camera: () => void, pause: () => void }} actions
   */
  return function pollGamepad(settings, app, panelOpen, actions) {
    const gp = readGamepadInput(typeof navigator !== 'undefined' ? navigator.getGamepads?.() : null, {
      deadzone: settings.gamepadDeadzone,
      sensitivity: settings.gamepadSensitivity,
      invertPitch: settings.invertPitch,
      invertYaw: settings.invertYaw,
      invertThrottle: settings.invertThrottle,
    })
    if (!gp) {
      lastPad.gear = lastPad.flaps = lastPad.camera = lastPad.pause = false
      return null
    }
    if (app.state === 'flight' && !panelOpen) {
      if (gp.gear && !lastPad.gear && !app.walk && keyCommands.KeyG) actions.operate(keyCommands.KeyG)
      if (gp.flaps && !lastPad.flaps && !app.walk && keyCommands.KeyF) actions.operate(keyCommands.KeyF)
      if (gp.camera && !lastPad.camera) actions.camera()
      if (gp.pause && !lastPad.pause) actions.pause()
    }
    lastPad.gear = gp.gear
    lastPad.flaps = gp.flaps
    lastPad.camera = gp.camera
    lastPad.pause = gp.pause
    return gp
  }
}
