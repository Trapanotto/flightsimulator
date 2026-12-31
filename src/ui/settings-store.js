import { restoreControls } from '../flight/flight-controls.js'
import { handheld } from '../engine/pacing.js'
import { DEFAULT_KEYBINDS, DEFAULT_INPUT_CONFIG, normalizeKeybinds } from '../flight/gamepad.js'

export const SETTINGS_KEY = 'alpine-flight-v1'

const PERSISTED_KEYS = [
  'quality',
  'economy',
  'wingAssist',
  'rotorAssist',
  'autoChute',
  'debug',
  'sound',
  'buildings',
  'lightning',
  'motionBlur',
  'adaptive',
  'touch',
  'traffic',
  'trails',
  'minimap',
  'roadTraffic',
  'ships',
  'volume',
  'motor',
  'environment',
  'callouts',
  'atc',
  'failureMode',
  'headShake',
  'timeCycle',
  'hudMode',
  'liveries',
  'keybinds',
  'gamepadDeadzone',
  'gamepadSensitivity',
  'invertPitch',
  'invertYaw',
]

export function createSettings(getSpecId, weak = handheld()) {
  const settings = {
    weather: 1,
    frontOffset: 3,
    frontEpoch: 0,
    baseShift: 0,
    cloudDepth: 1,
    lightning: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    // Fewer pixels, then a lighter setting when the device cannot keep up.
    adaptive: true,
    touch: handheld(),
    motionBlur: !weak && !matchMedia('(prefers-reduced-motion: reduce)').matches,
    hour: 14.5,
    quality: weak ? 0 : 1,
    buildings: true,
    traffic: true,
    trails: true,
    minimap: false,
    roadTraffic: !weak,
    ships: !weak,
    ...restoreControls(),
    get assist() {
      return getSpecId() === 'heli' ? this.rotorAssist : this.wingAssist
    },
    set assist(active) {
      if (getSpecId() === 'heli') this.rotorAssist = active
      else this.wingAssist = active
    },
    wind: 0,
    sound: true,
    volume: 0.75,
    motor: 1,
    environment: 0.86,
    callouts: 0.9,
    atc: true,
    failureMode: 'off',
    headShake: true,
    timeCycle: false,
    hudMode: 'compact',
    liveries: {},
    keybinds: { ...DEFAULT_KEYBINDS },
    gamepadDeadzone: DEFAULT_INPUT_CONFIG.deadzone,
    gamepadSensitivity: DEFAULT_INPUT_CONFIG.sensitivity,
    invertPitch: DEFAULT_INPUT_CONFIG.invertPitch,
    invertYaw: DEFAULT_INPUT_CONFIG.invertYaw,
    economy: false,
    debug: false,
  }
  loadSettings(settings)
  return settings
}

export function loadSettings(settings) {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    const prefs = raw ? JSON.parse(raw) : null
    if ([0, 1, 2, 3].includes(prefs?.quality)) {
      const { assist: _assist, keybinds, ...current } = prefs
      // Earlier versions stored this switch as off without having been asked.
      if (!prefs.pacing) delete current.adaptive
      if (!prefs.minimalUi) {
        delete current.hudMode
        delete current.minimap
      }
      delete current.pacing
      delete current.minimalUi
      Object.assign(settings, current, restoreControls(prefs))
      settings.keybinds = normalizeKeybinds(keybinds)
      if (!['full', 'compact', 'off'].includes(settings.hudMode)) settings.hudMode = 'compact'
      const cleanLiveries = {}
      if (prefs.liveries && typeof prefs.liveries === 'object' && !Array.isArray(prefs.liveries)) {
        for (const [id, val] of Object.entries(prefs.liveries)) {
          if (val === 0 || val === 1 || val === 2) cleanLiveries[id] = val
        }
      }
      settings.liveries = cleanLiveries
    }
  } catch {}
  return settings
}

export function saveSettings(settings) {
  /** @type {Record<string, any>} */
  const payload = { pacing: 2, minimalUi: 1 }
  for (const key of PERSISTED_KEYS) payload[key] = settings[key]
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(payload))
  } catch {}
}
