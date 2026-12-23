import { indicatedAltitude, standard } from '../flight/pressure.js'
import { clamp, damp } from '../engine/math.js'
import { CitationPilot } from './cj4-pilot.js'

export const cj4Hints = {
  'cj4-l-start': 'Linkes Triebwerk · Start / Stop',
  'cj4-r-start': 'Rechtes Triebwerk · Start / Stop',
  'cj4-l-fuel': 'Kraftstoff links · RUN / CUT',
  'cj4-r-fuel': 'Kraftstoff rechts · RUN / CUT',
  'cj4-l-gen': 'Generator links',
  'cj4-r-gen': 'Generator rechts',
  'cj4-nav': 'Navigationskarte',
  'cj4-check': 'Checkliste am Bildschirm',
  'cj4-bus': 'Bordnetz und Verbrauch',
  'cj4-baro-minus': 'Höhenmesser · −1 hPa',
  'cj4-baro-plus': 'Höhenmesser · +1 hPa',
  'cj4-hdg-minus': 'Kursmarke · −5°',
  'cj4-hdg-plus': 'Kursmarke · +5°',
  'cj4-alt-minus': 'Höhenmarke · −500 ft',
  'cj4-alt-plus': 'Höhenmarke · +500 ft',
  'cj4-timer': 'Stoppuhr · Start / Stop / Null',
  'cj4-sync': 'Kurs und Höhe als Marken übernehmen',
  'cj4-fd': 'FD · Flugführungsbalken ein / aus',
  'cj4-ap': 'AP · Autopilot ein / aus',
  'cj4-track': 'HDG · Kursmarke folgen / Flügel waagrecht',
  'cj4-hold': 'ALT · Aktuelle Höhe halten',
  'cj4-arm': 'ARM · Zielhöhe anfliegen und halten',
  'cj4-rate-plus': 'VS · +100 ft/min · Mausrad',
  'cj4-rate-minus': 'VS · −100 ft/min · Mausrad',
  'cj4-dim': 'Helligkeit der Anzeigen',
  'cj4-com-swap': 'COM 1 · Frequenzen tauschen',
  'cj4-com-plus': 'Standby · +25 kHz',
  'cj4-com-minus': 'Standby · −25 kHz',
}

// Original, time-compressed simulation curves. A starter turns the core
// first. Fuel is admitted after rotation, then the fan catches up.
const fan = (t) => 23.4 + 75.5 * Math.sqrt(t)
const core = (t) => 57.2 + 41.8 * Math.sqrt(t)
const heat = (t) => 401 + 348 * t
const running = (e) => e.state === 'run'
const active = (e) => e.state !== 'off'
const starting = (e) => active(e) && !running(e)
const side = (i) => (i ? 'Rechts' : 'Links')
function nacelle(cold, t) {
  return {
    state: cold ? 'off' : 'run',
    fuel: !cold,
    generator: true,
    generating: !cold,
    n1: cold ? 0 : fan(t),
    n2: cold ? 0 : core(t),
    itt: cold ? 20 : heat(t),
    oil: cold ? 0 : 57 + 31 * t,
    power: cold ? 0 : t,
    ff: 0,
    elapsed: 0,
    phase: 0,
  }
}
function stop(e) {
  e.state = 'off'
  e.generating = false
  e.power = e.ff = 0
}
function spin(e, sys, f, dt) {
  if (!sys.tank || !e.fuel || (starting(e) && !sys.master)) stop(e)
  const t = f.throttle,
    previousPower = e.power,
    previousFan = e.n1
  if (starting(e)) {
    e.elapsed += dt
    const p = clamp((e.elapsed + 1e-9) / sys.startTime)
    e.state = p < 0.24 ? 'crank' : p < 0.63 ? 'light' : p < 1 ? 'accel' : 'run'
    e.n2 = core(0) * (p + 0.042 * Math.sin(Math.PI * p))
    e.n1 = fan(0) * p ** 1.5
    e.itt = damp(e.itt, p < 0.24 ? 20 : 404 + 239 * Math.exp(-(((p - 0.47) / 0.22) ** 2)), 2.6, dt)
    e.ff = p < 0.24 ? 0 : sys.flow * 0.066
  } else if (running(e)) {
    // Model a slower fan than gas generator. Net thrust tracks fan speed
    // squared above idle, with independent inertia on each side.
    e.n2 = damp(e.n2, core(t), 3.45, dt)
    e.n1 = damp(e.n1, fan(t), t > e.power ? 1.76 : 2.27, dt)
    e.power = clamp((e.n1 - fan(0)) / 75.5) ** 2
    e.ff = sys.flow * (0.066 + 0.434 * clamp((e.n2 - core(0)) / 41.8) ** 2)
    // A midpoint sample of the surge reduces thermal drift at low tick rates.
    e.itt = damp(e.itt, heat(t) + Math.max(0, t - (e.power + previousPower) * 0.5) * 88, 1.18, dt)
  } else {
    e.n1 = damp(e.n1, 0, 0.82, dt)
    e.n2 = damp(e.n2, 0, 0.68, dt)
    e.itt = damp(e.itt, 20, 0.047, dt)
    if (e.n2 < 0.05) e.n2 = e.n1 = 0
  }
  e.oil = damp(e.oil, 0.99 * Math.min(57, e.n2) + 15.5 * (previousPower + e.power), 2, dt)
  e.phase = (e.phase + dt * Math.PI * 1.53 * (previousFan + e.n1)) % (2 * Math.PI)
  e.generating = sys.master && e.generator && running(e)
}
export class CitationSystems {
  constructor(start, t) {
    this.engines = [nacelle(start === 3, t), nacelle(start === 3, t)]
    this.volts = start === 3 ? 0 : 28.2
    this.charge = 1
    this.amps = this.load = this.clock = this.yaw = 0
    this.sequence = false
    this.timer = 'reset'
    this.page = 'nav'
    this.hdg = 0
    this.alt = 10000
    this.baro = this.qnh = standard
    this.brightness = 1
    this.com = [118700, 121500]
    this.pilot = new CitationPilot()
  }
  get instruments() {
    return this.volts > 17
  }
  get starting() {
    return this.engines.some(starting) || this.sequence
  }
  sync(s) {
    s.engine = this.engines.some(running) ? 'running' : this.engines.some(starting) ? 'starting' : 'off'
    s.fuel = this.engines.some((e) => e.fuel)
    const [l, r] = this.engines
    s.power = (l.power + r.power) * 0.5
    s.spool = (clamp(l.n2 / core(0)) + clamp(r.n2 / core(0))) * 0.5
    s.temperature = Math.max(l.itt, r.itt)
    this.yaw = (l.power - r.power) * 0.21
  }
  altitude(feet) {
    return indicatedAltitude(feet, this.baro, this.qnh)
  }
  step(dt, s, f) {
    const list = this.engines
    if (this.starting && f.onGround) f.throttle = 0
    if (this.sequence && running(list[0])) {
      this.sequence = false
      if (s.master && s.parking && s.tank && list[1].fuel && f.throttle <= 0.05) this.start(1)
    }
    for (const e of list) spin(e, s, f, dt)
    s.tank = Math.max(0, s.tank - ((list[0].ff + list[1].ff) * dt) / 3600)
    if (!s.tank) {
      this.sequence = false
      list.forEach(stop)
    }
    const generation = list.some((e) => e.generating)
    this.load = s.master
      ? 10 +
        21 * s.avionics +
        7 * s.nav +
        18 * s.landing +
        3 * s.panel +
        149 * Number(list.some(starting)) +
        5 * Number(this.pilot.enabled)
      : 0
    this.amps = generation ? Math.min((1 - this.charge) * 110, 47) : -this.load
    this.charge = clamp(this.charge + (dt * this.amps) / (36 * 3600))
    const v = generation
      ? 28.2
      : this.charge > 0.004 && s.master
        ? 22.7 + 2.8 * this.charge - 0.022 * this.load
        : 0
    this.volts = damp(this.volts, v, 12, dt)
    if (this.timer === 'running' && s.screens) this.clock += dt
    this.sync(s)
  }
  start(i) {
    const e = this.engines[i]
    e.elapsed = Math.min(0.9, e.n2 / 15)
    e.state = 'crank'
  }
  operate(id, s, f) {
    const list = this.engines
    const [, channel, command] = id.split('-')
    const pair = id === 'engine' || id === 'fuel'
    const index = channel === 'r' ? 1 : 0
    const selected = pair ? list : [list[index]]
    const title = pair ? 'Beide' : side(index)
    if (command === 'gen') {
      const e = list[index]
      e.generator = !e.generator
      return title + ' · Generator ' + (e.generator ? 'ein' : 'aus')
    }
    if (command === 'fuel' || id === 'fuel') {
      if (selected.some(active) || this.sequence) return 'Zuerst das Triebwerk abstellen'
      const open = !selected.some((e) => e.fuel)
      selected.forEach((e) => {
        e.fuel = open
      })
      this.sync(s)
      return title + ' · Kraftstoff ' + (open ? 'offen' : 'zu')
    }
    if (command === 'start' || id === 'engine') {
      if (!s.master) return 'Zuerst Batterie einschalten'
      if (!f.onGround || f.speed > 1 || !s.parking)
        return 'Zum Starten oder Abstellen Parkbremse setzen'
      if (f.throttle > 0.05) return 'Schub mit S auf Leerlauf stellen'
      if (selected.some(active)) {
        this.sequence = false
        selected.forEach(stop)
        this.sync(s)
        return title + ' · Triebwerk aus'
      }
      if (list.some(starting)) return 'Hochlauf des ersten Triebwerks abwarten'
      if (!s.tank || selected.some((e) => !e.fuel)) return title + ' · Kraftstoffversorgung prüfen'
      if (this.charge < 0.025 && !list.some((e) => e.generating)) return 'Batteriespannung zu niedrig'
      if (selected.some((e) => e.n2 > 12)) return 'Auslaufen abwarten · N2 über 12 %'
      this.start(index)
      this.sequence = pair
      this.sync(s)
      return pair ? 'Startfolge · Links, dann rechts' : title + ' · Hochlauf'
    }
    if (!s.screens) return 'Zuerst Avionik einschalten'
    const delta = command === 'plus' ? 1 : -1
    switch (channel) {
      case 'fd':
      case 'ap':
      case 'hold':
      case 'arm':
      case 'rate':
      case 'track':
        return this.pilot.operate(id, f)
      case 'bus':
      case 'nav':
      case 'check':
        this.page = channel
        break
      case 'baro':
        this.baro = clamp(this.baro + delta, 940, 1060)
        break
      case 'hdg':
        this.hdg = (this.hdg + delta * 5 + 360) % 360
        break
      case 'alt':
        this.alt = clamp(this.alt + delta * 500, 0, 45000)
        if (this.pilot.armed) this.pilot.arm(f)
        break
      case 'dim':
        this.brightness = this.brightness === 1 ? 0.7 : this.brightness === 0.7 ? 0.44 : 1
        break
      case 'sync':
        this.hdg = (Math.round((f.heading * 180) / Math.PI) + 360) % 360
        this.alt = Math.round(this.altitude(f.pos[1] * 3.28084) / 100) * 100
        if (this.pilot.armed) this.pilot.arm(f)
        break
      case 'timer':
        this.timer = this.timer === 'reset' ? 'running' : this.timer === 'running' ? 'stop' : 'reset'
        if (this.timer === 'reset') this.clock = 0
        break
      case 'com':
        if (command === 'swap') this.com.reverse()
        else this.com[1] = 118000 + ((this.com[1] - 118000 + 25 * delta + 19000) % 19000)
        break
      default:
        return ''
    }
    return cj4Hints[id]
  }
  departure(s, f) {
    return {
      title: 'Citation · Triebwerkstart',
      items: [
        ['Batterie · BAT', 'master', s.master],
        ['Kraftstoff L + R', 'fuel', this.engines.every((e) => e.fuel)],
        [
          this.starting ? 'Hochlauf abwarten' : 'Triebwerke L + R · START',
          this.starting ? '…' : 'engine',
          this.engines.every(running),
        ],
        ['Avionik · AVIO', 'avionics', s.screens],
        ['Positionslichter', 'nav', s.nav],
        ['Landescheinwerfer', 'landing', s.landing],
        ['Klappen auf Stufe 1', 'flaps', f.flaps === 1],
        ['Parkbremse lösen', 'parking', !s.parking],
      ],
    }
  }
}
