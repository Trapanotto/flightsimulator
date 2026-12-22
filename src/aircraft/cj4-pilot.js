import { angle, clamp, damp, RAD } from '../engine/math.js'

// Game-only command bars and two independent servos. The director can be
// flown by hand. Engaging AP couples the same guidance to the physical yoke.
const ft = 3.28084
const fpm = 60 * ft
const indicated = (f) => f.pos[1] * ft + (f.systems.cj4.baro - 1013) * 27
const safeFlight = (f) => {
  if (!f.systems.screens) return 'Avionik ohne Strom'
  if (f.onGround) return 'Am Boden gesperrt'
  if (f.systems.cj4.engines.some((e) => e.state !== 'run')) return 'Beide Triebwerke prüfen'
  if (f.pos[1] - f.ground < 100) return 'Zu wenig Bodenabstand'
  if (f.stall || f.speed * Math.exp(-f.pos[1] / 18400) < f.spec.stall * 1.16) return 'Fahrt zu gering'
  if (Math.abs(f.roll) > 0.81 || Math.abs(f.pitch) > 0.46) return 'Fluglage prüfen'
  return ''
}
export class CitationPilot {
  constructor() {
    this.enabled = this.director = this.heading = this.armed = false
    this.mode = 'ALT'
    this.vs = this.altitude = this.rate = this.trim = 0
    this.pitchBar = this.rollBar = this.flash = 0
    this.alert = ''
  }
  takeAlert() {
    const message = this.alert
    this.alert = ''
    return message
  }
  disconnect(reason = '') {
    if (this.enabled) {
      this.flash = 3.5
      this.alert = reason && 'Autopilot aus · ' + reason
    }
    this.enabled = false
    if (reason) this.director = this.armed = false
  }
  capture(height) {
    this.altitude = height
    this.armed = false
    this.mode = 'ALT'
  }
  arm(f) {
    const delta = f.systems.cj4.alt - indicated(f)
    if (Math.abs(delta) < 20) return this.capture(f.systems.cj4.alt)
    if (this.mode !== 'VS' || this.vs * delta <= 0) this.vs = delta > 0 ? 1400 : -1200
    this.mode = 'VS'
    this.armed = true
  }
  operate(id, f) {
    if (id === 'cj4-fd' && this.director) {
      this.disconnect()
      this.director = this.armed = false
      return 'Flugführung und Autopilot aus'
    }
    if (id === 'cj4-ap' && this.enabled) {
      this.disconnect()
      return 'Autopilot aus · Flugführung bleibt aktiv'
    }
    const reason = safeFlight(f)
    if (reason) return 'Flugführung · ' + reason
    if (!this.director) {
      if (id !== 'cj4-ap' && id !== 'cj4-fd') return 'Zuerst FD oder AP einschalten'
      this.director = true
      this.heading = false
      this.rate = f.vs
      this.vs = this.pitchBar = this.rollBar = 0
      this.capture(indicated(f))
    }
    if (id === 'cj4-fd') return 'Flugführung · Von Hand den Balken folgen'
    if (id === 'cj4-ap') {
      this.enabled = true
      this.trim = this.flash = 0
      this.alert = ''
      return 'Autopilot ein · ' + (this.heading ? 'HDG' : 'ROL') + ' / ' + this.mode
    }
    if (id === 'cj4-track') {
      this.heading = !this.heading
      return this.heading
        ? 'Kursmarke folgen · ' + (f.systems.cj4.hdg || 360) + '°'
        : 'Flügel waagrecht'
    }
    if (id === 'cj4-arm' && !this.armed) {
      this.arm(f)
      return 'Zielhöhe · ' + f.systems.cj4.alt + ' ft'
    }
    if (id === 'cj4-hold' || id === 'cj4-arm') {
      this.capture(indicated(f))
      return 'Höhe halten · ' + Math.round(this.altitude) + ' ft'
    }
    if (this.mode !== 'VS') this.vs = Math.round((f.vs * fpm) / 100) * 100
    this.vs = clamp(this.vs + (id.endsWith('minus') ? -100 : 100), -3000, 3000)
    this.mode = 'VS'
    if ((f.systems.cj4.alt - indicated(f)) * this.vs <= 0) this.armed = false
    return 'Vertikalgeschwindigkeit · ' + this.vs + ' ft/min'
  }
  step(dt, f, input, settings) {
    this.flash = Math.max(0, this.flash - dt)
    if (!this.director) return input
    const reason = safeFlight(f)
    const override =
      Math.max(Math.abs(input.roll), Math.abs(input.yaw), Math.abs(input.pitch)) > 0.16 || input.trim
    if (reason || (this.enabled && override)) {
      this.disconnect(reason || 'Manuelle Steuerung')
      return input
    }
    const j = f.systems.cj4
    const feet = indicated(f)
    if (this.armed && (j.alt - feet) * Math.sign(this.vs) <= Math.max(18, Math.abs(this.vs) / 11))
      this.capture(j.alt)
    const vertical = this.mode === 'ALT' ? clamp((this.altitude - feet) * 0.057, -6, 6) : this.vs / fpm
    this.rate = damp(this.rate, vertical, 1.12, dt)
    const error = this.rate - f.vs
    const bank = this.heading ? clamp(angle(j.hdg * RAD - f.heading) * 2.6, -0.432, 0.432) : 0
    this.rollBar = damp(this.rollBar, clamp((bank - f.roll) * 2.2, -1, 1), 6, dt)
    this.pitchBar = damp(this.pitchBar, clamp(error * 0.11, -1, 1), 6, dt)
    if (!this.enabled) return input
    // The jet responds more strongly at cruise. At slower speeds increase
    // the loop gain. Integral feedback cancels a steady trim offset.
    const gain = clamp(110 / f.speed, 0.52, 1)
    this.trim = clamp(this.trim + dt * error * gain * 0.009, -0.29, 0.29)
    const pitch = clamp(
      this.trim + error * gain * 0.065 - f.pitchRate * 0.46 + 0.06 * f.roll ** 2,
      -0.49,
      0.49,
    )
    const roll = clamp(
      (bank - f.roll) * (settings?.assist ? 1.42 : 1.56) - 0.24 * f.rollRate,
      -0.56,
      0.56,
    )
    return { roll, pitch, yaw: 0 }
  }
}
