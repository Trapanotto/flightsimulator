import { clamp, damp } from '../engine/math.js'
import { FleetBus, control, dial, gauge, toggle } from './fleet-common.js'

export class GliderComputer extends FleetBus {
  constructor(s, start) {
    super(s)
    this.dials = ['spoiler', 'maccready', 'wind', 'field', 'safety', 'scale']
    this.toggles = ['compensate', 'net', 'fast', 'relative']
    this.spoiler = 0
    this.extension = 0
    this.maccready = 1.5
    this.wind = 0
    this.field = 0
    this.safety = 200
    this.compensate = true
    this.relative = this.net = this.fast = false
    this.scale = 5
    this.thermal = 0
    this.driftX = this.driftZ = 0
    this.mean = this.total = this.raw = this.netto = 0
    this.history = new Float32Array(120)
    this.index = this.count = this.elapsed = this.sum = 0
    this.glide = 32
    this.speed = 101
    this.previous = null
    this.fieldSet = false
    this.rangeKm = 0
    this.timing = start === 0 || start === 2
  }
  range(key) {
    return {
      spoiler: [0, 100, 10],
      maccready: [0, 5, 0.25],
      wind: [-40, 40, 5],
      field: [0, 4000, 10],
      safety: [0, 1000, 50],
      scale: [2, 10, 1],
    }[key]
  }
  action() {}
  step(dt, s, f, input, settings) {
    this.updateBus(dt, s, false)
    if (!this.fieldSet) {
      this.field = clamp(Math.round(f.ground / 10) * 10, 0, 4000)
      this.fieldSet = true
    }
    // The mechanical airbrake can be latched in intermediate positions. B
    // still provides immediate full braking and the wheel takes over on land.
    const target = Math.max(this.spoiler / 100, input.brake)
    this.extension += clamp(target - this.extension, -dt * 1.3, dt * 1.5)
    this.brake = f.onGround ? 0 : this.extension
    const air = Math.max(0, f.speed)
    const sink = 0.64 + 0.0025 * (air - 21) ** 2 + 0.9 * (1 - Math.cos(f.roll)) + this.extension * 3.5
    const energy = dt > 0 ? (air ** 2 - (this.previous ?? air) ** 2) / (2 * 9.81 * dt) : 0
    this.previous = air
    const response = this.fast ? 2.6 : 0.93
    this.total = damp(this.total, f.onGround ? 0 : f.vs + energy, response, dt)
    this.raw = damp(this.raw, f.vs, response, dt)
    this.netto = damp(this.netto, f.onGround ? 0 : f.vs + energy + sink, response, dt)
    // True 30-second moving mean at four samples per second, keeping the
    // same display response at every physics tick rate.
    this.elapsed += dt
    while (this.elapsed >= 0.25) {
      this.elapsed -= 0.25
      this.sum -= this.history[this.index]
      this.history[this.index] = this.total
      this.sum += this.history[this.index]
      this.index = (this.index + 1) % this.history.length
      this.count = Math.min(this.count + 1, this.history.length)
      this.mean = this.sum / this.count
    }
    this.glide = damp(
      this.glide,
      f.onGround ? 0 : clamp(air / Math.max(0.45, -this.total), 0, 99),
      0.25,
      dt,
    )
    // Maximum distance per time spent gliding and climbing, given the
    // configured headwind, estimated polar and the selected climb rate.
    const wind = this.wind / 3.6
    const optimal = wind + Math.sqrt((21 - wind) ** 2 + (this.maccready + 0.64) / 0.0025)
    this.speed = optimal * 3.6
    const expected = (optimal - wind) / (0.64 + 0.0025 * (optimal - 21) ** 2)
    this.rangeKm = (Math.max(0, f.pos[1] - this.field - this.safety) * expected) / 1000
    // Weak drifting cores sharpen the broad lift regions. No artificial
    // vertical boost on the ground or in the last metres before touchdown.
    const drift = dt * (settings.wind ?? 0) * 0.5
    this.driftX += drift * (settings.live?.axis?.[0] ?? 1)
    this.driftZ += drift * (settings.live?.axis?.[1] ?? 0.17)
    const x = f.pos[0] - this.driftX
    const z = f.pos[2] - this.driftZ
    const core = Math.max(0, Math.sin(x * 0.0013 + 0.7) * Math.cos(z * 0.00097))
    const base = clamp((f.pos[1] - f.ground - f.spec.clearance) / 6)
    this.thermal = core * (2.8 + 0.85 * core ** 4 * Math.cos(x * 0.006 + z * 0.004)) * base
  }
  panel(s, f) {
    const alerts = this.commonAlerts(s)
    const height = f.pos[1] - this.field
    const vario = this.net ? this.netto : this.compensate ? this.total : this.raw
    if (!f.onGround && this.extension > 0.12) alerts.push('AIRBRAKE')
    if (!f.onGround && height < this.safety) alerts.push('RESERVE')
    return {
      gauges: [
        gauge(
          this.net ? 'NETTO' : this.compensate ? 'VARIO TE' : 'VARIO',
          vario,
          'm/s',
          -this.scale,
          this.scale,
          Math.abs(vario) > this.scale,
        ),
        gauge(
          this.net ? 'VARIO TE' : 'NETTO',
          this.net ? this.total : this.netto,
          'm/s',
          -this.scale,
          this.scale,
        ),
        gauge('AVG 30s', this.mean, 'm/s', -5, 5),
        gauge('L/D', this.glide, ':1', 0, 60),
        gauge('STF', this.speed, 'km/h', 60, 220),
        gauge(
          this.relative ? 'REL ALT' : 'ALT',
          this.relative ? height : f.pos[1],
          'm',
          this.relative ? -500 : 0,
          5000,
          height < this.safety,
        ),
      ],
      controls: [
        dial(
          'spoiler',
          'AIR BRK',
          this.spoiler + '%',
          'Bremsklappen vorwählen · B für volle Bremsung',
          this.extension > 0.7,
        ),
        dial(
          'maccready',
          'MC',
          this.maccready + 'm/s',
          'MacCready · erwartetes Steigen im nächsten Aufwind',
        ),
        dial('wind', 'HEADWIND', this.wind + 'km/h', 'Gegenwind für Sollfahrt und Reichweite'),
        dial('field', 'FIELD', this.field + ' m', 'Bezugshöhe am Ziel'),
        dial('safety', 'RESERVE', this.safety + ' m', 'Höhenreserve am Ziel'),
        control(
          'relative',
          'REL ALT',
          this.rangeKm.toFixed(1) + ' km',
          this.relative,
          'Gleitreichweite · Höhe relativ zum Ziel anzeigen',
        ),
        toggle('compensate', 'TE', this.compensate, 'Totalenergiekompensation gegen Knüppelthermik'),
        toggle('net', 'NETTO', this.net, 'Geschätztes Luftmassensteigen auf Hauptvario legen'),
        control('fast', 'DAMP', this.fast ? 'FAST' : 'SLOW', this.fast, 'Dämpfung des Variometers'),
        dial('scale', 'SCALE', '±' + this.scale, 'Messbereich des Variometers'),
        this.clock(),
        control('reset', 'RESET', 'TIME', false, 'Stoppuhr zurücksetzen'),
      ],
      alerts,
    }
  }
}
