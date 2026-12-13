import { clamp, damp } from './math.js'

// A simplified, fictional electrical network and governor for this game.
// The single power lever commands a target, the shaft has its own inertia.
export class Turboprop {
  constructor(cold, throttle) {
    this.page = 'map'
    this.generator = true
    this.charge = 1
    this.rpm = cold ? 0 : this.reference(throttle)
    this.volts = cold ? 0 : 28
    this.amps = 0
    this.generation = !cold
    this.essential = !cold
    this.instruments = !cold
    this.load = 0
    this.rate = 0
  }
  reference(lever) {
    return 915 + 1010 * Math.sqrt(clamp(lever))
  }
  step(dt, sys, f) {
    const starting = sys.engine === 'starting'
    const target = sys.running ? this.reference(f.throttle) : starting ? 820 * sys.spool : 0
    this.rpm = damp(this.rpm, target, sys.running ? 3.74 : starting ? 5.2 : 1.86, dt)
    if (!target && this.rpm < 0.4) this.rpm = 0
    this.generation = sys.master && this.generator && sys.running && sys.spool > 0.92
    const base = sys.master && (this.charge > 0.006 || this.generation)
    const available = base && (this.charge > 0.055 || this.generation)
    const avio = available && sys.avionics
    this.load = base
      ? 6 +
        8 * Number(avio) +
        4 * Number(sys.nav) +
        14 * Number(sys.landing) +
        2 * Number(sys.panel) +
        113 * Number(starting)
      : 0
    this.amps = this.generation ? Math.min(27, (1 - this.charge) * 84) : -this.load
    this.charge = clamp(this.charge + (dt * this.amps) / (29 * 3600))
    const rail = this.generation ? 28.2 : base ? 22.5 + this.charge * 2.8 - this.load * 0.026 : 0
    this.volts = damp(this.volts, rail, 12, dt)
    this.essential = base && this.volts > 18
    this.instruments = available && this.volts > 21 && !starting
    this.rate = sys.running ? sys.flow * (0.132 + 0.868 * f.throttle) : 0
  }
}
export const tbmScreens = [253, 720, 1187]
export const tbmModes = ['map', 'engine', 'electric', 'check']
export const tbmHints = {
  'tbm-map': 'Karte und Triebwerkswerte',
  'tbm-engine': 'Triebwerk und Kraftstoff',
  'tbm-electric': 'Elektrisches Bordnetz',
  'tbm-check': 'Aktuelle Checkliste',
  'tbm-gen': 'Generator ein- oder ausschalten',
  powerLever: 'Leistungshebel · Zum Verstellen ziehen',
}
export function tbmControl(x, y, sys) {
  if (!sys?.tbm || !sys.screens || x < 515 || x >= 925) return null
  if (y >= 299 && y < 360) return 'tbm-' + tbmModes[Math.floor((x - 515) / 102.5)]
  if (sys.tbm.page === 'electric' && x >= 536 && x <= 693 && y >= 94 && y <= 166) return 'tbm-gen'
  return null
}
export function tbmAction(command, sys) {
  if (!sys?.tbm || !sys.screens || !tbmHints[command]) return ''
  if (command === 'tbm-gen') {
    sys.tbm.generator = !sys.tbm.generator
    return sys.tbm.generator ? 'Generator zugeschaltet' : 'Generator getrennt · Batteriebetrieb'
  }
  const page = command.slice(4)
  if (!tbmModes.includes(page)) return ''
  sys.tbm.page = page
  return tbmHints[command]
}
export const leverPivot = [0, -0.776, -0.439]
export const leverAngle = (value) => -0.5 + clamp(value) * 1.31
export function leverPoint(value) {
  const a = leverAngle(value)
  return [0, leverPivot[1] + 0.157 * Math.cos(a), leverPivot[2] - 0.157 * Math.sin(a)]
}
