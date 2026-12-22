import { clamp, damp } from '../engine/math.js'
import {
  FleetBus,
  ambient,
  control,
  dial,
  feet,
  gauge,
  knots,
  percent,
  toggle,
} from './fleet-common.js'

const pressure = (metres) => 14.696 * Math.exp(-metres / 8350)
const side = (idx) => (idx ? 'R' : 'L')

function turbine(running, demand, jet) {
  return {
    phase: 0,
    pneumatic: false,
    state: running ? 'RUN' : 'OFF',
    shaft: +running,
    n1: running ? 21 + 78 * demand : 0,
    output: demand,
    temp: running ? (jet ? 397 : 451) + demand * 320 : 20,
    rpm: running && !jet ? 1100 + 600 * Math.sqrt(demand) : 0,
    flow: 0,
    feather: false,
    generator: true,
  }
}

export class TwinTurbines extends FleetBus {
  constructor(s, start) {
    super(s)
    this.jet = s.spec.id === 'liner'
    const demand = start === 0 ? 0.61 : start === 2 ? 0.27 : 0
    this.engines = [turbine(s.running, demand, this.jet), turbine(s.running, demand, this.jet)]
    this.dials = this.jet ? ['speed'] : ['prop']
    this.toggles = this.jet ? ['ice', 'packs', 'spoilers'] : ['ice', 'sync', 'condition', 'damper']
    this.prop = 1700
    this.condition = false
    this.sync = this.damper = true
    this.ice = false
    this.accretion = 0
    this.reverse = false
    this.apu = false
    this.apuSpeed = 0
    this.packs = true
    this.cabin = null
    this.dp = 0
    this.spoilers = this.autothrust = false
    this.autobrake = 0
    this.speed = 240
    this.lever = demand
    this.deployment = 0
    this.brakeHeat = 20
    this.reverseForce = 0
  }
  range() {
    return this.jet ? [115, 330, 5] : [1450, 1700, 50]
  }
  syncState(s) {
    s.engine = this.engines.some((e) => e.state === 'RUN')
      ? 'running'
      : this.engines.some((e) => e.state === 'START')
        ? 'starting'
        : 'off'
    s.spool = Math.max(this.engines[0].shaft, this.engines[1].shaft)
    if (!s.running) s.power = 0
  }
  startStop(s, f, index) {
    const selection = index == null ? this.engines : [this.engines[index]]
    const stop = selection.some((e) => e.state !== 'OFF')
    if (stop) {
      if (index == null && (!f.onGround || !s.parking || f.speed > 1))
        return 'Zum Abstellen anhalten und Parkbremse setzen'
      if (f.onGround && (f.speed > 1 || !s.parking)) return 'Anhalten und Parkbremse setzen'
      if ((index == null || f.onGround) && f.throttle > 0.05) return 'Schub mit S auf Leerlauf stellen'
    } else {
      const blocked = this.startCheck(s, f, !f.onGround && index != null)
      if (blocked) return blocked
      if (selection.some((e) => e.feather)) return 'Segelstellung lösen'
      // A single keyboard command handles the starting air supply. The
      // independent selectors also allow starting the auxiliary unit first.
      if (this.jet && f.onGround && !s.running && (!this.apu || this.apuSpeed < 0.95) && index != null)
        return 'Zuerst APU starten und Hochlauf abwarten'
    }
    for (const e of selection) {
      e.state = stop ? 'OFF' : 'START'
      e.pneumatic = !stop && this.jet && f.onGround && index != null
      if (!stop) e.shaft = Math.min(e.shaft, 0.32)
    }
    this.syncState(s)
    return (
      (index == null ? 'Beide Triebwerke' : 'Triebwerk ' + side(index)) + (stop ? ' aus' : ' · Start')
    )
  }
  interlock(id, s, f) {
    if (id === 'engine') return this.startStop(s, f)
    if (id === 'master' && this.apu) return 'Zuerst APU abstellen'
    if (id === 'fuel' && this.apu) return 'APU benötigt Kraftstoff'
    if (id === 'parking' && s.parking && this.engines.some((e) => e.state === 'START'))
      return 'Hochlauf abwarten'
    return super.interlock(id, s, f)
  }
  action(key, s, f) {
    const i = +key.endsWith('R')
    const e = this.engines[i]
    if (key === 'engL' || key === 'engR') return this.startStop(s, f, i)
    if (key === 'genL' || key === 'genR') e.generator = !e.generator
    else if (key === 'reverse') {
      if (!this.reverse && (!f.onGround || f.speed < 6 || f.throttle > 0.1 || !s.running))
        return 'Umkehrschub nur beim Ausrollen im Leerlauf'
      this.reverse = !this.reverse
    } else if (this.jet) {
      if (key === 'apu') {
        if (!this.apu && (!s.master || !s.fuel || !s.tank || this.charge < 0.04))
          return 'APU · Batterie und Kraftstoff prüfen'
        this.apu = !this.apu
      } else if (key === 'brakes') this.autobrake = (this.autobrake + 1) % 4
      else if (key === 'athr') {
        if (!this.autothrust && (f.onGround || !s.running || !s.screens))
          return 'A/THR · nur mit Avionik im Flug'
        this.autothrust = !this.autothrust
      }
    } else if (key === 'featherL' || key === 'featherR') {
      if (e.state !== 'OFF') return 'Triebwerk ' + side(i) + ' läuft noch'
      e.feather = !e.feather
    }
  }
  step(dt, s, f, input, settings) {
    const jet = this.jet
    const oat = ambient(f, settings)
    const wet = settings.airMass?.wet ?? +[3, 5].includes(settings.weather)
    const icing = oat < 2 && oat > -22 && wet > 0.2
    this.accretion = clamp(
      this.accretion + dt * (this.ice && this.powered ? -0.045 : icing ? 0.006 : -0.01),
    )
    if (
      f.onGround ||
      !s.running ||
      !s.screens ||
      Math.abs(input.power) > 0.05 ||
      Math.abs(f.throttle - this.lever) > 0.012
    )
      this.autothrust = false
    if (this.autothrust) {
      const ias = f.speed * knots * Math.exp(-Math.max(0, f.pos[1]) / 18400)
      const target = clamp(0.58 + (this.speed - ias) * 0.045 + f.gamma * 2)
      f.throttle += clamp(target - f.throttle, -dt * 0.22, dt * 0.19)
    }
    this.lever = f.throttle
    if (!f.onGround || !s.running || f.speed < 5 || f.throttle > 0.12) this.reverse = false
    if (!s.master || !s.tank || !s.fuel) this.apu = false
    this.apuSpeed = damp(this.apuSpeed, +this.apu, this.apu ? 0.58 : 0.32, dt)
    this.flow = this.apu ? 100 * this.apuSpeed : 0
    let generator = this.apuSpeed > 0.95 && this.apu
    const startAir = generator || s.running
    let starters = this.apu && this.apuSpeed < 0.95 ? 1 : 0
    for (const [i, e] of this.engines.entries()) {
      if (!s.fuel || s.tank === 0 || (e.state === 'START' && this.charge < 0.012 && !this.generating))
        e.state = 'OFF'
      if (e.state === 'START' && e.pneumatic && !startAir && e.shaft < 0.55) e.state = 'OFF'
      if (e.state === 'START') {
        starters++
        e.shaft = Math.min(1, e.shaft + (dt * (1 - i * 0.04)) / s.startTime)
        if (e.shaft >= 1) e.state = 'RUN'
      } else if (e.state === 'OFF') e.shaft = Math.max(0, e.shaft - dt / (jet ? 9 : 6))
      const run = e.state === 'RUN'
      generator ||= run && e.generator
      const n = run ? f.throttle : 0
      const hot = Math.max(0, oat - 28) * 0.0025
      const bleed = this.ice && this.powered ? (jet ? 0.04 : 0.03) : 0
      const efficiency =
        (jet ? 1 + 0.014 * Number(!this.packs) : this.prop / 1700) *
        (1 - hot - bleed - this.accretion * 0.17)
      e.output = damp(e.output, n * efficiency, run ? (jet ? 1.55 : 2.35) : 1.9, dt)
      e.n1 = damp(e.n1, 21 * e.shaft + 78 * Math.sqrt(this.reverse && run ? 0.58 : e.output), 3, dt)
      const idle = this.condition ? 0.215 : 0.132
      const demand = this.reverse ? 0.67 : n
      e.flow =
        s.flow *
        0.5 *
        (run ? idle + demand * (1 - idle) + bleed * 0.32 : e.state === 'START' ? 0.09 * e.shaft : 0)
      this.flow += e.flow
      const fire = run ? 1 : e.state === 'START' ? clamp((e.shaft - 0.22) * 2.2) : 0
      const heat =
        (jet ? 380 : this.condition ? 479 : 427) +
        (jet ? 423 : 324) * demand +
        (run ? 0 : 202) +
        i * 4 +
        bleed * 380
      e.temp = damp(e.temp, oat + heat * fire, fire ? 0.85 : 0.065, dt)
      if (!jet) {
        const atIdle = this.condition ? 1360 : 1010
        const windmill = e.feather ? 0 : clamp(f.speed * 9, 0, 1220)
        const rpm = run
          ? Math.min(this.prop, atIdle + Math.sqrt(demand) * 920) + (i && !this.sync ? 17 : 0)
          : windmill
        e.rpm = damp(e.rpm, rpm, run ? 2.1 : 0.6, dt)
      }
      e.phase = (e.phase + dt * Math.PI * (jet ? 1.42 * e.n1 : e.rpm / 30)) % (2 * Math.PI)
    }
    s.tank = Math.max(0, s.tank - (dt * this.flow) / 3600)
    if (s.tank === 0) {
      for (const e of this.engines) {
        e.state = 'OFF'
        e.output = e.flow = 0
      }
      this.apu = generator = false
      this.flow = 0
    }
    this.syncState(s)
    this.updateBus(dt, s, generator, starters * 58 + (this.ice ? 7 : 0))
    const [l, r] = this.engines
    s.temperature = Math.max(l.temp, r.temp)
    this.rpm = jet ? 21.3 * (l.n1 + r.n1) : 0.5 * (l.rpm + r.rpm)
    const windmilling = (e) =>
      !jet && e.state === 'OFF' && !e.feather ? 0.045 * clamp(f.speed / 60) : 0
    this.yaw = (l.output - r.output - windmilling(l) + windmilling(r)) * (jet ? 0.35 : 0.57)
    if (!jet && this.damper && this.powered && !f.onGround)
      this.yaw -= clamp((f.yawRate ?? 0) * 0.24 + this.yaw * 0.35, -0.16, 0.16)
    s.power = s.running ? 0.5 * (l.output + r.output) : 0
    this.brake = windmilling(l) + windmilling(r) + this.accretion * 0.025
    this.reverseForce = damp(
      this.reverseForce,
      this.reverse ? ((jet ? 1.85 : 2.25) * (+(l.state === 'RUN') + +(r.state === 'RUN'))) / 2 : 0,
      2,
      dt,
    )
    if (jet) this.airliner(dt, s, f, input, oat)
  }
  airliner(dt, s, f, input, oat) {
    const alt = Math.max(0, f.pos[1])
    // Retain departure pressure reference over mountains. Blend into the
    // local field only when actually configured for a low approach.
    if (this.field == null || f.onGround) this.field = f.onGround ? alt : 0
    const arrival = f.gear && f.flaps >= 2 ? clamp(1 - (alt - f.ground) / 700) : 0
    const field = this.field * (1 - arrival) + arrival * f.ground
    const target =
      this.packs && (s.running || this.apuSpeed > 0.95)
        ? Math.min(alt, Math.max(field, alt * 0.205))
        : alt
    this.cabin ??= target
    const relief = Math.max(0, -8350 * Math.log((pressure(alt) + 8.55) / 14.696))
    this.cabin = clamp(
      this.cabin + clamp(target - this.cabin, -dt * 3, dt * (this.packs ? 3.6 : 38)),
      relief,
      alt,
    )
    this.dp = Math.max(0, pressure(this.cabin) - pressure(alt))
    const touchdown = f.onGround && !!f.touchdown
    const deploy =
      this.spoilers && this.powered && (touchdown || (!f.onGround && f.throttle < 0.08 && f.flaps < 2))
    this.deployment = damp(this.deployment, +deploy, 3, dt)
    if (!f.onGround) this.brake += this.deployment * 0.29
    else if (touchdown && f.throttle < 0.12) {
      if (input.brake || f.speed < 3) this.autobrake = 0
      this.brake += this.deployment * clamp(f.speed / 65) ** 2 * 0.13
      if (this.powered) this.brake += [0, 0.32, 0.61, 0.94][this.autobrake]
      this.brake = clamp(this.brake)
    }
    this.brakeHeat +=
      dt *
      (0.42 * Math.max(input.brake, this.brake) * f.speed * f.onGround - 0.003 * (this.brakeHeat - oat))
  }
  panel(s, f) {
    const alerts = this.commonAlerts(s)
    const [l, r] = this.engines
    if (this.accretion > 0.1) alerts.push('ICE DETECT')
    if (this.jet && this.cabin * feet > 9800) alerts.push('CAB ALT')
    if (this.brakeHeat > 300) alerts.push('BRAKES HOT')
    const gauges = []
    const start = [],
      gen = [],
      feather = []
    for (const [i, e] of this.engines.entries()) {
      const tag = side(i)
      const stopped = e.state === 'OFF'
      if (stopped && !f.onGround) alerts.push('ENG ' + tag + ' OFF')
      const torque = (100 * e.output * 1700) / Math.max(1200, e.rpm)
      gauges.push(
        this.jet
          ? gauge('N1 ' + tag, e.n1, '%', 0, 110, e.n1 > 101)
          : gauge('TRQ ' + tag, torque, '%', 0, 120, torque > 102),
      )
      start.push(
        control(
          'eng' + tag,
          'ENG ' + tag,
          e.state,
          e.state === 'RUN',
          'Triebwerk ' + tag + ' starten oder abstellen',
          stopped && !f.onGround,
        ),
      )
      gen.push(
        toggle(
          'gen' + tag,
          'GEN ' + tag,
          e.generator,
          'Generator ' + tag + ' auf Bordnetz schalten',
          !e.generator,
        ),
      )
      if (!this.jet)
        feather.push(
          toggle(
            'feather' + tag,
            'FTHR ' + tag,
            e.feather,
            'Segelstellung ' + tag + ' nach Abstellen gegen Windmühleneffekt',
          ),
        )
    }
    for (const [i, e] of this.engines.entries())
      gauges.push(
        gauge(
          (this.jet ? 'EGT ' : 'ITT ') + side(i),
          e.temp,
          '°C',
          0,
          this.jet ? 950 : 900,
          e.temp > (this.jet ? 880 : 790),
        ),
      )
    const controls = [
      ...start,
      ...gen,
      toggle(
        'ice',
        this.jet ? 'ENG ICE' : 'DE-ICE',
        this.ice,
        'Vereisung abbauen · kostet Leistung',
        this.accretion > 0.1 && !this.ice,
      ),
      toggle(
        'reverse',
        this.jet ? 'REV' : 'BETA',
        this.reverse,
        'Umkehrschub beim Ausrollen im Leerlauf',
      ),
    ]
    if (this.jet) {
      gauges.push(
        gauge(
          'CAB ALT',
          (this.cabin ?? Math.max(0, f.ground)) * feet,
          'ft',
          0,
          12000,
          this.cabin * feet > 9800,
        ),
        gauge('ΔP', this.dp, 'psi', 0, 9, this.dp > 8.45),
      )
      controls.push(
        control(
          'apu',
          'APU',
          this.apu ? percent(this.apuSpeed) : 'OFF',
          this.apu,
          'Hilfstriebwerk für Startluft, Kabinendruck und Strom',
        ),
        toggle('packs', 'PACKS', this.packs, 'Druckkabine versorgen', !this.packs),
        control(
          'spoilers',
          'SPLR',
          this.deployment > 0.5 ? 'OUT' : this.spoilers ? 'ARM' : 'OFF',
          this.spoilers,
          'Störklappen bei Leerlauf und nach dem Aufsetzen',
        ),
        control(
          'brakes',
          'AUTO BRK',
          ['OFF', 'LO', 'MED', 'MAX'][this.autobrake],
          this.autobrake,
          'Automatisches Bremsen nach dem Aufsetzen',
          this.brakeHeat > 300,
        ),
        dial('speed', 'SPD', this.speed + ' kt', 'Sollfahrt für automatische Schubregelung'),
        toggle('athr', 'A/THR', this.autothrust, 'Schub auf Sollfahrt regeln · W/S übernimmt'),
      )
    } else {
      gauges.push(
        gauge('PROP L', l.rpm, 'rpm', 0, 1900, l.rpm > 1750),
        gauge('PROP R', r.rpm, 'rpm', 0, 1900, r.rpm > 1750),
      )
      controls.push(
        ...feather,
        dial('prop', 'PROP', this.prop, 'Solldrehzahl beider Propeller'),
        control(
          'condition',
          'COND',
          this.condition ? 'HIGH' : 'LOW',
          this.condition,
          'Leerlaufdrehzahl und Treibstoffbedarf',
        ),
        toggle('sync', 'SYNC', this.sync, 'Propellerdrehzahlen synchronisieren'),
        toggle('damper', 'YAW DMP', this.damper, 'Gierbewegung und asymmetrischen Schub dämpfen'),
      )
    }
    return { gauges, controls, alerts }
  }
}
