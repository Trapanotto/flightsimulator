import { angle, clamp, damp, RAD, DEG } from '../engine/math.js'

// Fictional two-axis controller. It moves the same yoke and control surfaces
// as the player. No direct changes to attitude, velocity, position or throttle.
const ft = 3.28084
const fpm = 60 * ft
const altitude = (f) => f.systems.c172.altitude(f.pos[1] * ft)
const hdg = (radians) => (Math.round(radians * DEG) + 360) % 360
const preset = (feet) => clamp(Math.round(feet / 100) * 100, 0, 20000)
const signed = (n) => (n >= 0 ? '+' : '') + n
const unsafe = (f) => {
  const s = f.systems
  if (!s.screens) return 'Avionik ohne Strom'
  if (f.onGround) return 'Am Boden gesperrt'
  if (!s.running) return 'Motor aus'
  if (s.c172.vacuum < 0.65) return 'Kreisel prüfen'
  if (f.pos[1] - f.ground < 90) return 'Zu wenig Bodenabstand'
  if (f.stall || f.speed * Math.exp(-f.pos[1] / 18400) < f.spec.stall * 1.12) return 'Fahrt zu gering'
  if (Math.abs(f.roll) > 0.79 || Math.abs(f.pitch) > 0.45) return 'Fluglage prüfen'
  return ''
}
export class SkyhawkPilot {
  constructor() {
    this.enabled = false
    this.heading = false
    this.mode = 'ALT'
    this.hold = 0
    this.selected = null
    this.vs = 0
    this.armed = false
    this.alert = ''
    this.flash = 0
  }
  takeAlert() {
    const alert = this.alert
    this.alert = ''
    return alert
  }
  disconnect(reason = '') {
    if (!this.enabled) return
    this.enabled = false
    this.armed = false
    this.flash = 3.2
    this.alert = reason && 'Autopilot aus · ' + reason
  }
  capture(feet) {
    this.mode = 'ALT'
    this.hold = feet
    this.armed = false
  }
  operate(id, f) {
    const sky = f.systems.c172
    const feet = altitude(f)
    if (id === 'c172-sync') {
      sky.hdg = hdg(f.heading)
      return 'Kursmarke synchronisiert · ' + (sky.hdg || 360) + '°'
    }
    if (id.startsWith('c172-level-')) {
      this.selected = preset((this.selected ?? preset(feet)) + (id.endsWith('minus') ? -100 : 100))
      if (this.armed) this.climb(feet)
      return 'Zielhöhe · ' + this.selected + ' ft' + (this.armed ? ' · ARM' : '')
    }
    if (id === 'c172-ap') {
      if (this.enabled) {
        this.disconnect()
        return 'Autopilot aus · Manuelle Steuerung'
      }
      const reason = unsafe(f)
      if (reason) return 'Autopilot · ' + reason
      this.enabled = true
      this.heading = false
      this.selected ??= preset(feet)
      this.flash = 0
      this.alert = ''
      this.capture(feet)
      this.rate = f.vs
      this.bias = 0
      return 'Autopilot · Flügel waagrecht · ' + Math.round(feet) + ' ft'
    }
    if (!this.enabled) return 'Zuerst AP einschalten'
    if (id === 'c172-track') {
      this.heading = !this.heading
      return this.heading ? 'Kurs halten · ' + (sky.hdg || 360) + '°' : 'Flügel waagrecht'
    }
    if (id === 'c172-hold') {
      this.capture(feet)
      return 'Höhe halten · ' + Math.round(feet) + ' ft'
    }
    if (id === 'c172-arm') {
      if (this.armed) {
        this.capture(feet)
        return 'Zielhöhe abgewählt · Höhe halten'
      }
      this.climb(feet)
      return (this.armed ? 'Zielhöhe vorgemerkt · ' : 'Höhe halten · ') + this.selected + ' ft'
    }
    if (this.mode === 'ALT') this.vs = clamp(Math.round((f.vs * fpm) / 100) * 100, -1000, 1000)
    this.mode = 'VS'
    if (id !== 'c172-vertical') {
      this.vs = clamp(this.vs + (id.endsWith('minus') ? -100 : 100), -1000, 1000)
      if ((this.selected - feet) * this.vs <= 0) this.armed = false
    }
    return 'Vertikalgeschwindigkeit · ' + signed(this.vs) + ' ft/min'
  }
  climb(feet) {
    const delta = this.selected - feet
    if (Math.abs(delta) < 15) return this.capture(this.selected)
    this.armed = true
    if (this.mode !== 'VS' || delta * this.vs <= 0) this.vs = delta > 0 ? 400 : -500
    this.mode = 'VS'
  }
  step(dt, f, input, settings) {
    this.flash = Math.max(0, this.flash - dt)
    if (!this.enabled) return input
    const reason = unsafe(f)
    if (
      reason ||
      Math.max(Math.abs(input.roll), Math.abs(input.yaw), Math.abs(input.pitch)) > 0.16 ||
      input.trim
    ) {
      this.disconnect(reason || 'Manuelle Steuerung')
      return input
    }
    const headingError = angle(f.systems.c172.hdg * RAD - f.heading)
    const bank = this.heading ? clamp(headingError * 0.96, -0.38, 0.38) : 0
    const assisted = settings?.assist !== false && !f.path
    const roll = clamp((bank - f.roll) * (assisted ? 1.24 : 1.45) - f.rollRate * 0.18, -0.5, 0.5)
    const feet = altitude(f)
    // Roll out of a climb early, even after crossing the target during a gust.
    if (
      this.armed &&
      (this.selected - feet) * Math.sign(this.vs) <= Math.max(15, Math.abs(this.vs) / 15)
    )
      this.capture(this.selected)
    const target =
      this.mode === 'ALT' ? clamp(((this.hold - feet) / ft) * 0.19, -3.5, 3.5) : this.vs / fpm
    this.rate = damp(this.rate, target, 1.65, dt)
    const error = this.rate - f.vs
    this.bias = clamp(this.bias + dt * error * 0.012, -0.32, 0.32)
    const pitch = clamp(
      this.bias + error * 0.081 - f.pitchRate * 0.38 + 0.14 * f.roll ** 2,
      -0.55,
      0.55,
    )
    return { roll, pitch, yaw: 0 }
  }
}
