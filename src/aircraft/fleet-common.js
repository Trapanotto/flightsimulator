import { clamp } from '../engine/math.js'

export const gauge = (label, value, unit, min, max, warn = false) => ({
  label,
  value,
  unit,
  min,
  max,
  warn: !!warn,
})
export const control = (id, label, value, active, hint, warn = false) => ({
  id: 'fleet-' + id,
  label,
  value: String(value),
  active: !!active,
  hint,
  warn: !!warn,
})
export const toggle = (id, label, on, hint, warn) =>
  control(id, label, on ? 'ON' : 'OFF', on, hint, warn)
export const dial = (id, label, value, hint, warn) =>
  control(id, label, value, false, hint + ' · Mausrad oder Klick', warn)
export const percent = (n) => Math.round(100 * n) + '%'
export const feet = 3.28084
export const knots = 1.94384
export const ambient = (f, settings) =>
  settings.airMass?.temperature ??
  (settings.live?.temperature ?? 15) - 0.0065 * Math.max(0, f.pos[1] - (settings.live?.elevation ?? 0))

// Secondary systems share a DC bus. Engines can keep turning on a discharged
// battery, while electronic instruments and actuators require bus voltage.
export class FleetBus {
  constructor(s) {
    this.volts = !s.master ? 0 : s.running ? 28 : 25
    this.charge = 1
    this.generating = s.running
    this.brake = 0
    this.rpm = 0
    this.yaw = 0
    this.flow = 0
    this.timer = 0
    this.timing = false
    /** @type {string[]} */
    this.dials = []
    /** @type {string[]} */
    this.toggles = []
  }
  /** @param {any} _s @param {any} _f @returns {{ controls: any[] }} */
  panel(_s, _f) {
    return { controls: [] }
  }
  /** @param {string} _key @returns {number[]} */
  range(_key) {
    return [0, 1, 1]
  }
  /** @param {string} _key @param {any} _s @param {any} _f @returns {any} */
  action(_key, _s, _f) {
    return undefined
  }
  get powered() {
    return this.volts > 20
  }
  wheelAction(id, delta) {
    const key = id.slice(6)
    return this.dials.includes(key) ? id + (delta < 0 ? '-plus' : '-minus') : null
  }
  // Ordinary clicks wrap to allow operation on touch screens. Wheel changes
  // stop at either limit and do not jump from minimum to maximum.
  command(id, s, f) {
    const key = id.slice(6).replace(/-(plus|minus)$/, '')
    if (!this.panel(s, f).controls.some((c) => c.id === 'fleet-' + key)) return ''
    if (id !== 'fleet-' + key && !this.dials.includes(key)) return ''
    if (this.dials.includes(key)) {
      const value = this[key]
      const [lo, hi, step] = this.range(key)
      const next = value + (id.endsWith('-minus') ? -step : step)
      this[key] = Number((next > hi && id === 'fleet-' + key ? lo : clamp(next, lo, hi)).toFixed(3))
    } else if (key === 'timer') this.timing = !this.timing
    else if (key === 'reset') this.timer = 0
    else if (this.toggles.includes(key)) this[key] = !this[key]
    else {
      const message = this.action(key, s, f)
      if (message != null) return message
    }
    const ctl = this.panel(s, f).controls.find((o) => o.id === 'fleet-' + key)
    return ctl ? ctl.label + ' · ' + ctl.value : ''
  }
  clock() {
    const t = Math.floor(this.timer)
    return control(
      'timer',
      'CHRONO',
      Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'),
      this.timing,
      'Stoppuhr starten oder anhalten',
    )
  }
  updateBus(dt, s, generator, amps = 0) {
    if (this.timing) this.timer += dt
    this.generating = s.master && generator
    const load = 1.2 + 4 * s.avionics + 2 * s.nav + 8 * s.landing + s.panel + amps
    const capacity = s.capacity ? 28 : 12
    this.charge = clamp(
      this.charge + (dt * (!s.master ? 0 : generator ? 18 : -load)) / (capacity * 3600),
    )
    const ocv = 21 + 4 * this.charge - 6 * clamp(1 - this.charge * 20)
    this.volts = !s.master ? 0 : generator ? 28.2 : Math.max(0, ocv - 0.018 * load)
    if (!s.master) this.timing = false
  }
  startCheck(s, f, inFlightRestart = false) {
    if (!s.master) return 'Zuerst Batterie einschalten'
    if (!s.fuel || s.tank <= 0) return 'Kraftstoffversorgung prüfen'
    if (!this.generating && this.charge < 0.04) return 'Batteriespannung zu niedrig'
    if (f.onGround && !s.parking) return 'Zuerst Parkbremse setzen'
    if (!inFlightRestart && f.throttle > 0.05) return 'Schub mit S auf Leerlauf stellen'
    return ''
  }
  commonAlerts(s) {
    const alerts = []
    if (!s.master) return alerts
    if (!this.powered) alerts.push('DC BUS LOW')
    else if (s.running && !this.generating) alerts.push('BAT DISCH')
    if (s.capacity && s.tank < 0.12 * s.capacity) alerts.push('FUEL LOW')
    return alerts
  }
  // Model a single starter, including spool-down and an actual flow in L/h.
  singleEngine(dt, s, f, rate, spoolDown = 0.48) {
    if (!s.fuel || !s.tank || (s.engine === 'starting' && !this.powered)) s.engine = 'off'
    if (s.engine === 'starting') {
      s.spool = Math.min(1, s.spool + dt / s.startTime)
      if (s.spool >= 1) s.engine = 'running'
    } else if (!s.running) s.spool = Math.max(0, s.spool - dt * spoolDown)
    this.flow = s.running ? s.flow * rate : s.engine === 'starting' ? s.flow * 0.07 * s.spool : 0
    s.tank = Math.max(0, s.tank - (dt * this.flow) / 3600)
    if (!s.tank) {
      s.engine = 'off'
      this.flow = 0
    }
    s.power = s.running ? f.throttle : 0
  }
  // Override only model-specific actions. Returning undefined defers to the
  // shared keyboard interlocks and guarantees consistent start/stop behaviour.
  /** @param {string} id @param {any} s @param {any} f @returns {string | undefined} */
  interlock(id, s, f) {
    if (id === 'engine' && s.engine === 'off') return this.startCheck(s, f) || undefined
    if (id === 'parking' && s.parking && s.engine === 'starting') return 'Hochlauf abwarten'
  }
}
