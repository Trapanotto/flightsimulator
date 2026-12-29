import { clamp, damp } from '../engine/math.js'
import { density } from '../flight/performance.js'
import { FleetBus, ambient, dial, gauge, knots, toggle } from './fleet-common.js'

// Horizontal momentum is persistent in world coordinates. A pedal turn changes
// the projection onto the skids, never the direction of the velocity vector.
export class RotorSystem extends FleetBus {
  constructor(s, start) {
    super(s)
    this.dials = ['alt', 'pedal', 'limit']
    this.toggles = ['sas', 'comp', 'hyd', 'gen', 'filter']
    this.nr = this.ng = +s.running
    this.rpm = this.nr * 390
    this.torque = s.running ? (start === 1 ? 0.18 : 0.58) : 0
    this.t4 = s.running ? 570 : 20
    this.limit = 100
    this.alt = 500
    this.pedal = 0
    this.sas = this.comp = this.hyd = this.gen = this.gov = true
    this.hold = this.hover = this.rotorBrake = this.filter = false
    this.forward = start === 0 ? 42 : start === 2 ? 23 : 0
    this.lateral = 0
    this.vx = this.vz = null
    this.collective = this.lever = start === 0 || start === 2 ? 0.54 : 0
    this.vortex = 0
  }
  range(key) {
    return key === 'alt' ? [0, 6000, 10] : key === 'limit' ? [70, 100, 5] : [-15, 15, 1]
  }
  interlock(id, s, f) {
    if (id === 'engine' && this.rotorBrake) return 'Rotorbremse lösen'
    return super.interlock(id, s, f)
  }
  action(key, s, f) {
    if (key === 'gov') this.gov = !this.gov
    if (key === 'rotorBrake') {
      if (!this.rotorBrake && (!f.onGround || s.engine !== 'off' || this.nr > 0.44))
        return 'Rotor am Boden unter 44 % auslaufen lassen'
      this.rotorBrake = !this.rotorBrake
    }
    if (key === 'hold' || key === 'hover') {
      if (!this[key] && (!s.screens || !s.running || f.onGround || !this.hyd))
        return 'Flug, Avionik und Hydraulik erforderlich'
      if (key === 'hover' && !this.hover && f.speed > 13) return 'Für Schwebeflug unter 25 kt verzögern'
      this[key] = !this[key]
      if (this[key]) {
        this.alt = clamp(Math.round(f.pos[1]), 0, 6000)
        this.hold = true
        if (key === 'hover') {
          this.x = f.pos[0]
          this.z = f.pos[2]
        }
      } else if (key === 'hold') this.hover = false
    }
  }
  step(dt, s, f, input, settings) {
    if (
      !this.hyd ||
      !s.screens ||
      !s.running ||
      f.onGround ||
      Math.abs(input.power) > 0.03 ||
      Math.abs(f.throttle - this.lever) > 0.01
    )
      this.hold = this.hover = false
    if (Math.abs(input.pitch) + Math.abs(input.roll) > 0.04) this.hover = false
    const oat = ambient(f, settings)
    const desired = this.hold
      ? clamp((Math.max(this.alt, f.ground + f.spec.clearance + 0.5) - f.pos[1]) * 0.58, -3.5, 5.5)
      : 0
    if (this.hold) {
      const demand = clamp(0.54 + (desired - f.vs) * 0.067 + 0.022 * desired + 0.13 * Math.abs(f.roll))
      f.throttle = damp(f.throttle, demand, 3.5, dt)
    }
    this.lever = f.throttle
    this.collective = damp(this.collective, f.throttle, this.hyd ? 6 : 2.2, dt)
    this.singleEngine(dt, s, f, 0.26 + this.torque * 0.74, this.rotorBrake ? 0.4 : 0.055)
    this.updateBus(dt, s, s.running && this.gen, s.engine === 'starting' ? 90 : 0)
    const critical = clamp((f.pos[1] - 3000) / 12000 + Math.max(0, oat - 25) * 0.003)
    const available =
      (this.limit * 0.01 - critical - 0.028 * Number(this.filter)) * (this.gov ? 1 : 0.9)
    const request = 0.16 + 0.82 * this.collective
    this.torque = damp(this.torque, s.running ? Math.min(available, request) : 0, 3.1, dt)
    this.ng = damp(this.ng, s.running ? 0.64 + 0.36 * Math.sqrt(this.torque) : 0.66 * s.spool, 2.8, dt)
    const autorotate =
      !s.running && !f.onGround ? clamp((-f.vs + f.speed * 0.12) * 0.093 - this.collective * 0.5) : 0
    const target = s.running
      ? (this.gov ? 1 : 1.03 - 0.12 * this.collective) - 0.47 * Math.max(0, request - this.torque)
      : Math.max(autorotate, s.spool)
    this.nr = damp(this.nr, target, s.running ? 2.8 : 3.4, dt)
    this.rpm = this.nr * 390
    this.t4 = damp(
      this.t4,
      oat + (s.running ? 416 + 345 * this.torque : s.engine === 'starting' ? 490 * s.spool : 0),
      s.running ? 0.85 : 0.22,
      dt,
    )
    s.temperature = this.t4
    s.power = this.collective * this.nr ** 2
    this.yaw = this.pedal * 0.01 + (this.comp && this.powered ? 0 : (this.torque - 0.22) * 0.34)
  }
  integrate(dt, f, input, settings, windUp, gust, loading, agl) {
    const h = f.heading
    const sin = Math.sin(h),
      cos = Math.cos(h)
    this.vx ??= sin * this.forward
    this.vz ??= -cos * this.forward
    if (f.onGround) this.vx = this.vz = this.forward = this.lateral = 0
    const sas = this.sas && this.powered && settings.assist
    const authority = (this.hyd ? 1 : 0.48) * this.nr
    const trim = (sas ? -clamp(this.forward, -12, 65) / 260 : 0) + f.trim
    let pitch = trim + 0.39 * input.pitch * authority
    if (this.hover) {
      const wx = settings.wind * (settings.live?.axis?.[0] ?? 1)
      const wz = settings.wind * (settings.live?.axis?.[1] ?? 0.17)
      const x = (this.x - f.pos[0]) * 0.34 - this.vx - wx
      const z = (this.z - f.pos[2]) * 0.34 - this.vz - wz
      pitch = clamp((z * cos - x * sin) * 0.061, -0.29, 0.29)
      f.roll = damp(f.roll, clamp((x * cos + z * sin) * 0.061, -0.3, 0.3), 3.5, dt)
    } else if (sas && Math.abs(input.roll) < 0.03) {
      f.roll = damp(f.roll, clamp(-this.lateral * 0.061, -0.32, 0.32), 4.3, dt)
    }
    f.pitch = damp(f.pitch, f.onGround ? 0 : pitch, this.hyd ? 2.6 : 1.4, dt)
    const braking = clamp(input.brake) * 0.29
    const longitudinal = this.forward < 0 ? 0.008 : 0.00137
    const ax =
      -Math.sin(f.pitch) * 15 * this.nr -
      this.forward * (Math.abs(this.forward) * longitudinal + braking)
    const ay = Math.sin(f.roll) * 11 * this.nr - this.lateral * (0.27 + braking)
    if (!f.onGround) {
      this.vx += dt * (ax * sin + ay * cos)
      this.vz += dt * (-ax * cos + ay * sin)
    }
    this.forward = this.vx * sin - this.vz * cos
    this.lateral = this.vx * cos + this.vz * sin
    f.speed = Math.hypot(this.forward, this.lateral)
    const translift = 0.028 * (clamp(f.speed / 18) - 1)
    const cushion = 0.052 * clamp(1 - agl / 7) * clamp(1 - f.speed / 14)
    this.vortex = damp(
      this.vortex,
      clamp((-f.vs - 3.5) * 0.22) *
        clamp(1 - f.speed / 11) *
        clamp(this.collective * 2) *
        clamp(agl / 12),
      1.2,
      dt,
    )
    const rho = density(f.pos[1])
    const rhoScale = clamp(0.72 + 0.28 * (rho / density(1600)), 0.72, 1.06)
    const lift =
      f.systems.power *
      loading *
      rhoScale *
      (1 + translift + cushion - 0.39 * this.vortex) *
      Math.cos(f.roll) *
      Math.cos(f.pitch)
    const force = Math.max(-9.81, (lift - 0.54) * 23) - 0.55 * (f.vs - windUp) + gust * 5
    f.load = f.onGround ? 1 : 1 + force / 9.81
    f.vs += force * dt
    f.gamma = Math.atan2(f.vs, f.speed)
    const turn = sas ? clamp(this.forward / 30) * f.roll * 0.42 : 0
    return turn
  }
  panel(s, f) {
    const alerts = this.commonAlerts(s)
    if (!f.onGround && this.nr < 0.91) alerts.push('LOW ROTOR')
    if (!this.hyd) alerts.push('HYD OFF')
    if (this.vortex > 0.28) alerts.push('VORTEX')
    if (this.t4 > 785) alerts.push('T4 HIGH')
    return {
      gauges: [
        gauge('NR', this.nr * 100, '%', 0, 110, !f.onGround && this.nr < 0.91),
        gauge('NG', this.ng * 100, '%', 0, 110, this.ng > 1.01),
        gauge('T4', this.t4, '°C', 0, 850, this.t4 > 785),
        gauge('TRQ', this.torque * 100, '%', 0, 110, this.torque > 0.97),
        gauge('FWD', this.forward * knots, 'kt', -50, 160),
        gauge('LAT', this.lateral * knots, 'kt', -40, 40, Math.abs(this.lateral) > 14),
      ],
      controls: [
        toggle('gov', 'GOV', this.gov, 'Drehzahlregler der freien Turbine', !this.gov),
        toggle('hyd', 'HYD', this.hyd, 'Hydraulische Steuerhilfe', !this.hyd),
        toggle('gen', 'GEN', this.gen, 'Generator ans Bordnetz schalten'),
        toggle('filter', 'FILTER', this.filter, 'Ansaugfilter · reduziert Leistungsreserve'),
        toggle('sas', 'SAS', this.sas, 'Seitenstabilisierung mit Flughelfern'),
        toggle('comp', 'TQ COMP', this.comp, 'Drehmoment mit Heckrotor ausgleichen'),
        dial('pedal', 'PED TRIM', this.pedal + '%', 'Seitensteuerung trimmen'),
        dial('limit', 'TQ LIM', this.limit + '%', 'Drehmoment begrenzen'),
        toggle('hover', 'HOVER', this.hover, 'Schwebeposition halten · Steuerknüppel übernimmt'),
        toggle('hold', 'ALT HOLD', this.hold, 'Aktuelle Höhe halten · W/S übernimmt'),
        dial('alt', 'ALT SEL', this.alt + ' m', 'Zielhöhe über Meer'),
        toggle('rotorBrake', 'RTR BRK', this.rotorBrake, 'Rotorbremse nach dem Abstellen unter 44 %'),
      ],
      alerts,
    }
  }
}
