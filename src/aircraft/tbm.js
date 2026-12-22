import { clamp, damp } from '../engine/math.js'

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
    this.bleed = true
    this.field = null
    this.cabin = null
    this.cabinVS = this.delta = 0
    this.supply = this.ground = false
    this.temp = cold ? 14 : 21
    this.setTemp = 21
    this.oat = 15
    this.compressor = 0
  }
  reference(lever) {
    return 915 + 1010 * Math.sqrt(clamp(lever))
  }
  // Compressed game model. Work in pressure altitude for cabin scheduling,
  // with a separate pressure relief limit and a slow thermal response.
  environment(dt, sys, f, available) {
    const feet = Math.max(0, (f.pos?.[1] ?? 0) * 3.28084)
    this.ground = !!f.onGround
    this.field ??= this.ground ? clamp(Math.round(feet / 100) * 100, 0, 10000) : 1500
    const ambient = 14.696 * Math.exp(-feet / 26700)
    const minimum = -26700 * Math.log((ambient + 6.2) / 14.696)
    this.supply = this.bleed && sys.running && sys.spool > 0.8 && available
    const active = this.supply && !this.ground
    const goal = active
      ? Math.min(feet, Math.max(minimum, this.field + 0.145 * Math.max(0, feet - this.field)))
      : feet
    this.cabin ??= goal
    const previous = this.cabin
    const change = (goal - this.cabin) * (active ? 0.094 : this.ground ? 0.15 : 0.025)
    const limit = active ? 10 : this.ground ? 36 : 48
    this.cabin = clamp(this.cabin + clamp(change, -limit, limit) * dt, minimum, feet)
    this.cabinVS = damp(this.cabinVS, dt > 0 ? ((this.cabin - previous) * 60) / dt : 0, 1.5, dt)
    this.delta = Math.max(0, 14.696 * Math.exp(-this.cabin / 26700) - ambient)
    this.oat = Math.max(-56, 15 - feet * 0.00198)
    this.compressor = this.supply ? clamp(Math.abs(this.setTemp - this.temp) * 0.23) : 0
    this.temp = damp(this.temp, this.supply ? this.setTemp : this.oat, this.supply ? 0.09 : 0.004, dt)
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
    this.environment(dt, sys, f, available)
    this.load = base
      ? 6 +
        (this.supply ? 2 + this.compressor * 11 : 0) +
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
export const tbmModes = ['map', 'engine', 'air', 'electric', 'check']
/** @type {any[]} */
export const tbmKeys = [
  // x,y,w,h in the central 410 × 242 display. Shared render and ray targets.
  [10, 177, 88, 53, 'tbm-bleed'],
  [108, 177, 42, 53, 'tbm-field-minus'],
  [207, 177, 42, 53, 'tbm-field-plus'],
  [261, 177, 42, 53, 'tbm-temp-minus'],
  [358, 177, 42, 53, 'tbm-temp-plus'],
]
export const tbmHints = {
  'tbm-map': 'Karte und Triebwerkswerte',
  'tbm-engine': 'Triebwerk und Kraftstoff',
  'tbm-electric': 'Elektrisches Bordnetz',
  'tbm-air': 'Kabinenhöhe, Druck und Temperatur',
  'tbm-bleed': 'Zapfluft und Klimaregelung ein oder aus',
  'tbm-field-minus': 'Zielplatzhöhe · −100 ft · Mausrad',
  'tbm-field-plus': 'Zielplatzhöhe · +100 ft · Mausrad',
  'tbm-temp-minus': 'Kabinentemperatur · −1 °C · Mausrad',
  'tbm-temp-plus': 'Kabinentemperatur · +1 °C · Mausrad',
  'tbm-check': 'Aktuelle Checkliste',
  'tbm-gen': 'Generator ein- oder ausschalten',
  powerLever: 'Leistungshebel · Zum Verstellen ziehen',
}
export function tbmControl(x, y, sys) {
  if (!sys?.tbm || !sys.screens || x < 515 || x >= 925) return null
  if (y >= 304 && y < 360) return 'tbm-' + tbmModes[Math.floor(((x - 515) * tbmModes.length) / 410)]
  if (sys.tbm.page === 'air') {
    for (const [left, top, w, h, id] of /** @type {Array<[number, number, number, number, string]>} */ (
      tbmKeys
    ))
      if (x >= 515 + left && x < 515 + left + w && y >= 60 + top && y < 60 + top + h) return id
  }
  if (sys.tbm.page === 'electric' && x >= 536 && x <= 693 && y >= 94 && y <= 166) return 'tbm-gen'
  return null
}
export function tbmAction(command, sys) {
  if (!sys?.tbm || !sys.screens || !tbmHints[command]) return ''
  if (command === 'tbm-gen') {
    sys.tbm.generator = !sys.tbm.generator
    return sys.tbm.generator ? 'Generator zugeschaltet' : 'Generator getrennt · Batteriebetrieb'
  }
  const t = sys.tbm
  if (command === 'tbm-bleed') {
    t.bleed = !t.bleed
    return 'Zapfluft · ' + (t.bleed ? 'Automatik' : 'Aus')
  }
  const delta = command.endsWith('plus') ? 1 : -1
  if (command.startsWith('tbm-field-')) {
    t.field = clamp((t.field ?? 1500) + delta * 100, 0, 10000)
    return 'Zielplatzhöhe · ' + t.field + ' ft'
  }
  if (command.startsWith('tbm-temp-')) {
    t.setTemp = clamp(t.setTemp + delta, 16, 28)
    return 'Kabinentemperatur · ' + t.setTemp + ' °C'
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
