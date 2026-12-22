import { clamp, damp } from '../engine/math.js'
import { FleetBus, ambient, control, dial, gauge, toggle } from './fleet-common.js'

export class AerobaticSystem extends FleetBus {
  constructor(s, start) {
    super(s)
    this.pitts = s.spec.id === 'bi'
    this.dials = ['prop', 'mixture', 'limit']
    this.toggles = ['pump', 'alternator', 'exhaust']
    this.limit = this.pitts ? 6 : 8
    this.prop = 2700
    this.mixture = 100
    this.magL = this.magR = this.alternator = true
    this.pump = this.exhaust = false
    this.rpm = !s.running ? 0 : start === 1 ? 710 : this.prop
    this.map = !s.running ? 29 : start === 0 ? 21 : 11
    this.cht = s.running ? 159 : 18
    this.oil = s.running ? 80 : 18
    this.psi = s.running ? 77 : 0
    this.egt = s.running ? 684 : 18
    this.gMin = this.gMax = 1
    this.g = 1
    this.fuelPressure = +s.running
    this.inverted = 0
    this.selector = 0
    this.header = 1
  }
  range(name) {
    if (name === 'limit') return [3, this.pitts ? 6 : 10, 0.5]
    if (name === 'prop') return [1950, 2700, 50]
    return [40, 100, 5]
  }
  interlock(id, s, f) {
    if (id === 'engine' && s.engine === 'off' && this.mixture < 55)
      return 'Gemisch zu mager für Motorstart'
    return super.interlock(id, s, f)
  }
  action(key, _s, _f) {
    if (key === 'magL' || key === 'magR') {
      if (this[key] && !(key === 'magR' ? this.magL : this.magR))
        return 'Mindestens einen Zündkreis aktiv lassen'
      this[key] = !this[key]
    }
    if (key === 'peak') this.gMin = this.gMax = this.g
    if (key === 'selector') this.selector = (this.selector + 1) % 3
  }
  step(dt, s, f, input, settings) {
    const density = Math.exp(-Math.max(0, f.pos[1]) / 9200)
    const oat = ambient(f, settings)
    const mix = this.mixture * 0.01
    const optimum = clamp(0.95 - (1 - density) * 0.46, 0.6, 1)
    const lean = clamp((optimum - mix) * 3.1)
    const rich = clamp((mix - optimum - 0.17) * 4)
    this.inverted = clamp(this.inverted + dt * (f.load < -0.15 ? 1 : -3))
    // A small header is replenished by positive G. Locked ACRO draws from
    // it permanently, AUTO only when the main pickup becomes uncovered.
    const inverted = this.inverted > 0.65
    const acro = this.selector === 2 || (this.selector === 0 && inverted)
    const boost = this.pump && this.powered
    const draw = s.running && acro ? (0.132 + 0.868 * f.throttle) / (this.pitts ? 20 : 30) : 0
    const refill = s.fuel && s.tank && !inverted ? (boost ? 0.1 : 0.024) : 0
    this.header = clamp(this.header + dt * (refill - draw))
    const starved = acro ? this.header === 0 : inverted
    this.fuelPressure = damp(
      this.fuelPressure,
      s.fuel && s.tank && !starved && (s.running || (this.pump && this.powered)) ? 1 : 0,
      starved ? 1.7 : 3,
      dt,
    )
    this.singleEngine(dt, s, f, (0.132 + 0.868 * f.throttle) * mix * (0.86 + 0.14 * density))
    this.updateBus(
      dt,
      s,
      this.alternator && s.running,
      (this.pump ? 4 : 0) + (s.engine === 'starting' ? 105 : 0),
    )
    const oneMag = !this.magL || !this.magR
    const engine = s.running
      ? (1 - 0.93 * lean * lean - 0.12 * rich) * (oneMag ? 0.91 : 1) * this.fuelPressure
      : 0
    const overheat = clamp((this.cht - 230) / 65)
    s.power *= engine * (1 - 0.34 * overheat) * (0.28 + (0.72 * this.prop) / 2700)
    const windmill = clamp(f.speed * 14, 0, 1500)
    const rpm = s.running
      ? Math.min(this.prop, (this.pitts ? 710 : 765) + 3300 * f.throttle * engine) - (oneMag ? 95 : 0)
      : s.spool * 450
    this.rpm = damp(this.rpm, Math.max(windmill, rpm), s.running ? 4.2 : 1.4, dt)
    this.map = damp(this.map, (s.running ? 10.2 + 19.4 * f.throttle : 29.8) * density, 4, dt)
    const cooling = clamp(f.speed / 65) * 54
    const heat = s.running ? 102 + 157 * s.power + 44 * lean - cooling - 14 * rich : 0
    this.cht = damp(this.cht, oat + heat, this.pitts ? 0.047 : 0.033, dt)
    this.oil = damp(this.oil, oat + (s.running ? 62 + 54 * s.power - 0.39 * cooling : 0), 0.018, dt)
    this.psi = damp(
      this.psi,
      clamp(this.rpm * 0.035, 0, 84) * clamp(1.3 - this.oil * 0.004, 0.46, 1.1),
      4,
      dt,
    )
    this.egt = damp(
      this.egt,
      oat + (s.running ? 443 + 295 * s.power + 119 * lean + 24 * Number(oneMag) - rich * 28 : 0),
      0.8,
      dt,
    )
    s.temperature = this.cht
    this.g = damp(this.g, f.onGround ? 1 : f.load, 11, dt)
    this.gMax = Math.max(this.gMax, this.g)
    this.gMin = Math.min(this.gMin, this.g)
  }
  panel(s) {
    const alerts = this.commonAlerts(s)
    const high = this.g > this.limit || this.g < -this.limit * (this.pitts ? 0.83 : 1)
    if (high) alerts.push('G LIMIT')
    if (s.running && this.fuelPressure < 0.55) alerts.push('FUEL PRESS')
    if (this.header < 0.2) alerts.push('ACRO FUEL LOW')
    if (this.cht > 227) alerts.push('CHT HIGH')
    if (s.running && this.psi < 20) alerts.push('OIL PRESS')
    if (s.running && (!this.magL || !this.magR)) alerts.push('SINGLE MAG')
    return {
      gauges: [
        gauge('RPM', this.rpm, 'rpm', 0, 3000, this.rpm > 2750),
        gauge('MAP', this.map, 'inHg', 0, 32),
        this.exhaust
          ? gauge('EGT', this.egt, '°C', 0, 950, this.egt > 830)
          : gauge('CHT', this.cht, '°C', 0, 260, this.cht > 227),
        gauge('OIL T', this.oil, '°C', 0, 140, this.oil > 117),
        gauge('OIL P', this.psi, 'psi', 0, 110, s.running && this.psi < 20),
        gauge('G', this.g, 'g', this.pitts ? -6 : -10, this.pitts ? 7 : 10, high),
      ],
      controls: [
        dial(
          'mixture',
          'MIX',
          this.mixture + '%',
          'Gemisch · verändert Verbrauch und Temperatur',
          this.mixture < 55,
        ),
        dial('prop', 'PROP', this.prop, 'Regler für Propellerdrehzahl'),
        toggle('magL', 'MAG L', this.magL, 'Linken Zündkreis testen', !this.magL),
        toggle('magR', 'MAG R', this.magR, 'Rechten Zündkreis testen', !this.magR),
        toggle('pump', 'BOOST', this.pump, 'Elektrische Kraftstoffpumpe'),
        toggle('alternator', 'ALT', this.alternator, 'Generator ans Bordnetz schalten'),
        control(
          'selector',
          'FEED',
          ['AUTO', 'NORMAL', 'ACRO'][this.selector],
          this.selector === 2,
          'Kraftstoffzufuhr · Rückenflugreserve ' + Math.round(this.header * 100) + ' %',
          (this.selector === 1 && this.inverted > 0.5) || this.header < 0.2,
        ),
        control(
          'exhaust',
          'TEMP',
          this.exhaust ? 'EGT' : 'CHT',
          this.exhaust,
          'Abgas- oder Zylinderkopftemperatur anzeigen',
        ),
        dial('limit', 'G LIMIT', this.limit + ' g', 'G-Warnung einstellen'),
        control(
          'peak',
          'G PEAK',
          Math.round(this.gMin) + '/' + Math.round(this.gMax),
          false,
          'G-Minimum ' +
            this.gMin.toFixed(1) +
            ' und Maximum ' +
            this.gMax.toFixed(1) +
            ' zurücksetzen',
          this.gMax > this.limit,
        ),
        this.clock(),
        control('reset', 'RESET', 'TIME', false, 'Stoppuhr zurücksetzen'),
      ],
      alerts,
    }
  }
}
