import { indicatedAltitude, standard } from '../flight/pressure.js'
import { clamp, damp, RAD, DEG, angle } from '../engine/math.js'
import { SkyhawkPilot } from './c172-pilot.js'

// Original simulator tuning. The receivers use a fictional beacon at the
// selected runway threshold. Frequencies are internal, never real navaids.
export const c172Hints = {
  'c172-feed-left': 'Tankwahl · Nur links',
  'c172-feed-both': 'Tankwahl · Beide Tanks',
  'c172-feed-right': 'Tankwahl · Nur rechts',
  'c172-alt': 'Generator · ALT',
  'c172-pitot': 'Staurohrheizung · PITOT',
  'c172-baro-minus': 'Höhenmesser · −1 hPa',
  'c172-baro-plus': 'Höhenmesser · +1 hPa',
  'c172-hdg-minus': 'Kursmarke · −5°',
  'c172-hdg-plus': 'Kursmarke · +5°',
  'c172-obs-minus': 'VOR-Kurs · −5°',
  'c172-obs-plus': 'VOR-Kurs · +5°',
  'c172-com-minus': 'COM Bereitschaft · −25 kHz',
  'c172-com-plus': 'COM Bereitschaft · +25 kHz',
  'c172-nav-minus': 'NAV Bereitschaft · −50 kHz',
  'c172-nav-plus': 'NAV Bereitschaft · +50 kHz',
  'c172-com-swap': 'COM · Frequenzen tauschen',
  'c172-nav-swap': 'NAV · Frequenzen tauschen',
  'c172-xpdr': 'Transponder · STBY / ALT',
  'c172-trim-plus': 'Höhenrudertrimmung · Nase hoch',
  'c172-trim-minus': 'Höhenrudertrimmung · Nase tief',
  'c172-ap': 'AP · Autopilot ein / aus',
  'c172-track': 'HDG · Kursmarke folgen / Flügel waagrecht',
  'c172-sync': 'SYNC · Kursmarke auf Flugrichtung setzen',
  'c172-hold': 'ALT · Aktuelle Höhe halten',
  'c172-vertical': 'VS · Vertikalgeschwindigkeit halten',
  'c172-arm': 'ARM · Zielhöhe anfliegen und halten',
  'c172-level-minus': 'Zielhöhe · −100 ft · Mausrad',
  'c172-level-plus': 'Zielhöhe · +100 ft · Mausrad',
  'c172-rate-minus': 'VS · −100 ft/min · Mausrad',
  'c172-rate-plus': 'VS · +100 ft/min · Mausrad',
  'c172-timer': 'Flugzeitmesser · Start / Stopp / Null',
  'c172-test': 'Kontrolllampen prüfen',
  ...Object.fromEntries(
    Array.from({ length: 8 }, (_, n) => ['c172-code-' + n, 'Transponder · Ziffer ' + n]),
  ),
}
const modulo = (v, m) => ((v % m) + m) % m
const beacon = 113800
const padCourse = (v) => String(v || 360).padStart(3, '0') + '°'
const targetRPM = (power, speed) => clamp(690 + 1780 * power ** 0.72 + speed * 3.5, 690, 2700)
export class SkyhawkSystems {
  constructor(start, lever) {
    const cold = start === 3
    this.alt = !cold
    this.pitot = false
    this.generation = !cold
    this.amps = 0
    this.charge = 1
    this.volts = cold ? 0 : 28
    this.rpm = cold ? 0 : targetRPM(lever, start === 0 ? 51 : start === 2 ? 35 : 0)
    this.oilPressure = cold ? 0 : 55
    this.oilTemp = cold ? 18 : 84
    this.hobbs = 0
    this.vertical = 0
    this.turnRate = 0
    this.vacuum = cold ? 0 : 1
    this.gyroPitch = this.gyroRoll = this.gyroHeading = 0
    this.baro = this.qnh = standard
    this.hdg = 0
    this.obs = 0
    this.nav = [beacon, 112350]
    this.com = [122800, 121500]
    this.xpdr = !cold
    this.code = '7000'
    this.entry = ''
    this.entryTime = 0
    this.pilot = new SkyhawkPilot()
    this.timer = 0
    this.timing = false
    this.lampTest = 0
    this.flow = 0
    this.feed = 0
    this.balance = 0
    this.key = cold ? 0 : 1
  }
  // The parent system owns total fuel. Store half the difference between
  // wing tanks so refuelling or loading a flight cannot duplicate fuel.
  quantity(s, side = this.feed) {
    return side ? s.tank * 0.5 + side * this.balance : s.tank
  }
  distribute(s, burn) {
    const selectedBefore = (s.tank + burn) * 0.5 + this.feed * this.balance
    if (this.feed && burn > selectedBefore) {
      // Return any part of this frame's aggregate draw that the selected
      // tank could not deliver. Fuel in the other wing remains untouched.
      const surplus = burn - Math.max(0, selectedBefore)
      s.tank += surplus
      burn -= surplus
    }
    const limit = Math.max(0, Math.min(s.tank, s.capacity - s.tank) * 0.5)
    this.balance = clamp(this.balance - this.feed * burn * 0.5, -limit, limit)
    if (!this.feed || this.quantity(s) > 1e-8 || s.engine === 'off') return
    // A starved engine stops even if the opposite tank still has fuel.
    s.engine = 'off'
    this.flow = s.power = 0
  }
  step(dt, s, f) {
    this.flow = s.running ? s.flow * (0.132 + 0.868 * f.throttle) : 0
    this.distribute(s, (this.flow * dt) / 3600)
    const starting = s.engine === 'starting'
    const target = s.running ? targetRPM(f.throttle, f.speed) : starting ? 220 + 275 * s.spool : 0
    this.rpm = damp(this.rpm, target, s.running ? 3.8 : starting ? 6 : 2.55, dt)
    if (!target && this.rpm < 0.5) this.rpm = 0
    this.hobbs += (dt * this.rpm) / (2400 * 3600)
    if (this.timing) this.timer += dt
    this.lampTest = Math.max(0, this.lampTest - dt)
    this.entryTime = Math.max(0, this.entryTime - dt)
    if (!s.screens || !this.entryTime) this.entry = ''
    this.key = damp(this.key, starting ? 1.34 : s.running ? 1 : 0, 24, dt)
    this.oilPressure = damp(this.oilPressure, clamp(this.rpm / 850) * (71 + 4 * f.throttle), 2.3, dt)
    this.oilTemp = damp(
      this.oilTemp,
      s.running ? 73 + 26 * f.throttle : 18,
      s.running ? 0.025 : 0.006,
      dt,
    )
    this.vacuum = damp(this.vacuum, clamp(this.rpm / 750), s.running ? 0.78 : 0.14, dt)
    const engaged = clamp((this.vacuum - 0.25) * 1.55)
    this.gyroPitch = damp(this.gyroPitch, engaged * f.pitch, 15, dt)
    this.gyroRoll += angle(engaged * f.roll - this.gyroRoll) * damp(0, 1, 17, dt)
    this.gyroHeading += angle(f.heading - this.gyroHeading) * engaged * damp(0, 1, 18, dt)
    // Heading change also covers the assisted point-mass flight path, where
    // body yawRate alone does not include a banked turn. Wrap through north.
    const turn = dt > 0 ? angle(f.heading - (this.lastHeading ?? f.heading)) / dt : 0
    this.lastHeading = f.heading
    this.turnRate = damp(this.turnRate, clamp(turn + 0.054 * f.rollRate, -0.13, 0.13), 5.8, dt)
    this.vertical = damp(this.vertical, f.vs * 196.85, 1.3, dt)
    this.generation = s.master && this.alt && s.running && this.rpm > 615
    const live = s.master && (this.generation || this.charge > 0.004)
    const draw = live
      ? 3 +
        6 * s.avionics +
        3 * s.nav +
        8 * s.landing +
        9 * Number(this.pitot) +
        1.5 * Number(s.panel) +
        112 * Number(starting) +
        4 * Number(this.pilot.enabled)
      : 0
    this.amps = this.generation ? Math.min((1 - this.charge) * 105, 28) : -draw
    this.charge = clamp(this.charge + (dt * this.amps) / (24 * 3600))
    this.volts = damp(
      this.volts,
      this.generation ? 28.1 : live ? 21.6 + 3.7 * this.charge - draw * 0.042 : 0,
      13,
      dt,
    )
  }
  altitude(feet) {
    return indicatedAltitude(feet, this.baro, this.qnh)
  }
  receiver(f, runway) {
    const x = runway.x - f.pos[0],
      z = runway.z - f.pos[2]
    const bearing = Math.atan2(x, -z)
    const distance = Math.hypot(x, z) / 1852,
      offset = angle(bearing - this.obs * RAD)
    return {
      bearing,
      distance,
      on: f.systems.screens && this.nav[0] === beacon && distance < 80,
      to: Math.cos(offset) >= 0,
      deflection: clamp((Math.asin(Math.sin(offset)) * DEG) / 10, -1, 1),
    }
  }
  operate(id, s, f) {
    if (!Object.hasOwn(c172Hints, id)) return ''
    const [, name, action] = id.split('-'),
      step = action === 'minus' ? -1 : 1
    if (name === 'feed') {
      this.feed = action === 'left' ? -1 : action === 'right' ? 1 : 0
      return c172Hints[id] + ' · ' + this.quantity(s).toFixed(1) + ' l'
    }
    if (name === 'baro') {
      this.baro = clamp(this.baro + step, 950, 1050)
      return 'Höhenmesser · ' + this.baro + ' hPa'
    }
    if (name === 'obs' || name === 'hdg') {
      this[name] = modulo(this[name] + step * 5, 360)
      return (name === 'obs' ? 'VOR-Kurs' : 'Kursmarke') + ' · ' + padCourse(this[name])
    }
    if (name === 'trim') {
      this.pilot.disconnect('Trimmrad betätigt')
      f.trim = clamp(f.trim + step * 0.01, -0.15, 0.15)
      return 'Trimmung · ' + Math.round((f.trim / 0.15) * 100) + ' %'
    }
    if (!s.master) return 'Zuerst Batterie einschalten'
    if (name === 'test') {
      this.lampTest = 2.4
      return 'Kontrolllampen · Test'
    }
    if (name === 'alt' || name === 'pitot') {
      this[name] = !this[name]
      if (name === 'pitot' && this.pitot && f.failures?.active?.has('pitot')) {
        f.failures.clear('pitot', f)
        return 'Staurohrheizung ein · Pitot enteist'
      }
      return (name === 'alt' ? 'Generator' : 'Staurohrheizung') + (this[name] ? ' ein' : ' aus')
    }
    if (!s.screens) return 'Avionik ohne Strom'
    if (name === 'timer') {
      if (this.timing) {
        this.timing = false
        return 'Stoppuhr · ' + this.timer.toFixed(1) + ' s'
      }
      if (this.timer > 0) {
        this.timer = 0
        return 'Stoppuhr zurückgesetzt'
      }
      this.timing = true
      return 'Stoppuhr läuft'
    }
    if (name === 'code') {
      this.entry += action
      this.entryTime = 8
      if (this.entry.length < 4) return 'Transponder · ' + this.entry.padEnd(4, '–')
      this.code = this.entry
      this.entry = ''
      return 'Transponder · ' + this.code
    }
    if (name === 'xpdr') {
      this.entry = ''
      this.xpdr = !this.xpdr
      return this.xpdr ? 'Transponder · ALT' : 'Transponder · Bereitschaft'
    }
    if (name !== 'nav' && name !== 'com') return this.pilot.operate(id, f)
    const radio = this[name],
      com = name === 'com'
    if (action === 'swap') radio.reverse()
    else {
      const base = com ? 118000 : 108000
      radio[1] = base + modulo(radio[1] - base + step * (com ? 25 : 50), com ? 19000 : 10000)
    }
    return (
      name.toUpperCase() +
      (action === 'swap' ? ' · ' : ' STBY · ') +
      (radio[+(action !== 'swap')] / 1000).toFixed(com ? 3 : 2) +
      ' MHz'
    )
  }
}
