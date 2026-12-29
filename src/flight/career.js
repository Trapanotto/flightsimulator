import { approach } from './performance.js'
import { airports, fleet } from './data.js'
import { clamp } from '../engine/math.js'
import { port, tour, departureSpot } from './voyage.js'

// Stars count once per assignment. Repeating a flight can improve its grade,
// but cannot earn the next rank by farming the same touchdown.
export const assignments = [
  [
    'licence',
    'Erster Alleinflug',
    'LSZH',
    'sport',
    0,
    13,
    0,
    0,
    'Den Aufsetzbereich anvisieren und auf der Piste zum Stillstand kommen.',
  ],
  [
    'valley',
    'Ins Engadin',
    'LSZS',
    'falcon',
    1,
    8.5,
    0,
    0,
    'Die höhere Platzlage und die kürzere Piste erfordern einen frühen Schubabbau.',
  ],
  [
    'dusk',
    'Letztes Licht',
    'LSGG',
    'jet',
    2,
    19,
    1,
    0,
    'Die Bahnbefeuerung am Genfersee im Blick behalten und den Jet sanft abfangen.',
  ],
  [
    'rain',
    'Regen über Zürich',
    'LSZH',
    'twin',
    3,
    14,
    3,
    2,
    'Auf nassem Belag verlängert sich der Bremsweg. Nach dem Aufsetzen die Mitte halten.',
  ],
  [
    'alpine',
    'Talwind',
    'LSZS',
    'sport',
    1,
    16,
    4,
    3,
    'Den seitlichen Versatz im Tal klein halten. Vor der Landung die Nase zur Piste ausrichten.',
  ],
  [
    'night',
    'Nachtpost',
    'LSZH',
    'liner',
    0,
    22.5,
    2,
    4,
    'Die lange Piste für den A320 nutzen. Restschub abbauen und kontrolliert verzögern.',
  ],
  [
    'zurich',
    'Zürcher Platzrunde',
    'LSZH',
    'falcon',
    1,
    10,
    0,
    2,
    'Am Stand E5 kalt starten, alle sechs Wegpunkte passieren und am Empfang wieder abstellen.',
    'circuit',
  ],
  [
    'engadin',
    'Bergplatz am Abend',
    'LSZS',
    'falcon',
    2,
    18,
    1,
    5,
    'Von S5 durch das Oberengadin fliegen, die Platzrunde abschliessen und am Stand parken.',
    'circuit',
  ],
  [
    'lakes',
    'Über vier Seen',
    'LSZC',
    'twin',
    1,
    12.5,
    0,
    6,
    'Ab Bern die Wegpunkte der Seenroute passieren. In Buochs landen und den Motor abstellen.',
    'trip',
    1,
  ],
  [
    'summit',
    'Alpenkurier',
    'LSZS',
    'falcon',
    1,
    15,
    0,
    9,
    'Kaltstart am Stand E5 in Zürich. Der Route über die Alpen folgen und in Samedan am Stand S5 abstellen.',
    'trip',
    0,
  ],
  [
    'wallis',
    'Walliser Kunstflug-Anflug',
    'LSGS',
    'extra',
    0,
    14,
    3,
    12,
    'Im Rhonetal den wendigen Kunstflieger sauber auf die Piste in Sion ausrichten.',
  ],
  [
    'meiringen',
    'Klassiker im Haslital',
    'LSMM',
    'bi',
    1,
    10.5,
    2,
    15,
    'Der Doppeldecker reagiert direkt auf jede Böe — stabil anfliegen und sanft aufsetzen.',
  ],
  [
    'glider',
    'Segelflug ins Aaretal',
    'LSZB',
    'sail',
    1,
    15,
    2,
    18,
    'Ohne Triebwerk zählt die Energieeinteilung. Bremsklappen gezielt dosieren und sicher landen.',
  ],
  [
    'lugano',
    'Südalpen-Anflug',
    'LSZA',
    'jet',
    2,
    17.5,
    5,
    21,
    'Steiler Talanflug auf die kurze Piste am Luganersee bei kräftigem Talwind.',
  ],
  [
    'mayday',
    'Notlandung Altenrhein',
    'LSZR',
    'falcon',
    3,
    16,
    4,
    25,
    'Triebwerksausfall im Endanflug auf St. Gallen-Altenrhein — Gleitzahl halten und sicher aufsetzen.',
    'landing',
    undefined,
    'engine',
  ],
].map(
  ([id, title, code, model, weather, hour, wind, need, task, kind = 'landing', route, failure]) => ({
    id,
    title,
    code,
    spec: fleet.find((a) => a.id === model),
    weather,
    hour,
    wind,
    need,
    task,
    kind,
    route,
    failure,
  }),
)
export const maxStars = assignments.length * 3
export /** @type {Array<[number, string]>} */
const ranks = [
  [0, 'Flugschüler'],
  [3, 'Privatpilot'],
  [8, 'Streckenpilot'],
  [15, 'Alpenpilot'],
  [23, 'Flugkapitän'],
  [30, 'Fluglehrer'],
  [36, 'Chefpilot'],
  [42, 'Alpenlegende'],
]
export const medals = (score) => (score >= 90 ? 3 : score >= 70 ? 2 : score > 0 ? 1 : 0)
export const careerKey = 'trapanotto-career-v1'
export const landingRecordsKey = 'trapanotto-landings-v1'

function loadLandingRecords(storage) {
  try {
    const saved = JSON.parse((storage ?? localStorage).getItem(landingRecordsKey))
    const data = {}
    if (saved && typeof saved === 'object') {
      for (const [key, r] of Object.entries(saved)) {
        if (
          r &&
          [r.best, r.last, r.landings].every(Number.isInteger) &&
          r.best >= 1 &&
          r.best <= 100 &&
          r.last >= 1 &&
          r.last <= r.best &&
          r.landings >= 1 &&
          Number.isFinite(r.bestSink) &&
          r.bestSink >= 0
        ) {
          data[key] = {
            best: r.best,
            last: r.last,
            landings: r.landings,
            bestSink: Math.round(r.bestSink),
          }
        }
      }
    }
    return data
  } catch {
    return {}
  }
}

export class LandingRecords {
  constructor(storage) {
    this.storage = storage
    this.data = loadLandingRecords(storage)
    this.memoryOnly = false
  }
  keyFor(code, model) {
    return `${code}:${model}`
  }
  get(code, model) {
    return this.data[this.keyFor(code, model)] ?? null
  }
  record(result) {
    if (!result?.success || !result.code || !result.model || !(result.score >= 1)) return null
    const key = this.keyFor(result.code, result.model)
    const old = this.data[key] ?? null
    const score = Math.min(100, Math.round(result.score))
    const sink = Math.max(0, Math.round(result.sink ?? 0))
    const next = {
      best: Math.max(score, old?.best ?? 0),
      last: score,
      landings: (old?.landings ?? 0) + 1,
      bestSink: old ? Math.min(old.bestSink, sink) : sink,
    }
    this.data[key] = next
    try {
      ;(this.storage ?? localStorage).setItem(landingRecordsKey, JSON.stringify(this.data))
      this.memoryOnly = false
    } catch {
      this.memoryOnly = true
    }
    return {
      best: next.best,
      previousBest: old?.best ?? null,
      previousLast: old?.last ?? null,
      isNewBest: !old || score > old.best,
      landings: next.landings,
      bestSink: next.bestSink,
    }
  }
  entries() {
    return Object.entries(this.data)
      .map(([key, r]) => {
        const [code, model] = key.split(':')
        return { key, code, model, ...r }
      })
      .sort((a, b) => b.best - a.best || a.bestSink - b.bestSink || a.code.localeCompare(b.code))
  }
  summary() {
    const list = this.entries()
    if (!list.length) {
      return {
        totalLandings: 0,
        airportsCount: 0,
        bestScore: 0,
        smoothestSink: null,
        entriesCount: 0,
      }
    }
    const codes = new Set()
    let totalLandings = 0
    let bestScore = 0
    let smoothestSink = Infinity
    for (const r of list) {
      codes.add(r.code)
      totalLandings += r.landings
      if (r.best > bestScore) bestScore = r.best
      if (r.bestSink < smoothestSink) smoothestSink = r.bestSink
    }
    return {
      totalLandings,
      airportsCount: codes.size,
      bestScore,
      smoothestSink,
      entriesCount: list.length,
    }
  }
}
export function sortie(m) {
  const plan =
    m.kind === 'trip' ? { ...tour(m.route), start: m.route === 0 ? 3 : 0, apron: m.route === 0 } : null
  return {
    spec: m.spec,
    practice: m.kind === 'circuit',
    plan,
    start: plan?.start ?? (m.kind === 'circuit' ? 3 : 2),
    apron: plan?.apron ?? m.kind === 'circuit',
    place: plan ? departureSpot(plan) : port(m.code),
  }
}
export function missionWeather(m) {
  return { weather: m.weather, hour: m.hour, wind: m.wind, cloudDepth: 1, baseShift: 0, frontOffset: 3 }
}

function loadProgress(storage) {
  try {
    const saved = JSON.parse((storage ?? localStorage).getItem(careerKey))
    const data = {}
    for (const { id } of assignments) {
      const r = saved?.[id]
      if (
        r &&
        [r.best, r.last, r.flights].every(Number.isInteger) &&
        r.best >= 1 &&
        r.best <= 100 &&
        r.last >= 1 &&
        r.last <= r.best &&
        r.flights >= 1
      )
        data[id] = { best: r.best, last: r.last, flights: r.flights }
    }
    return data
  } catch {
    return {}
  }
}
export class Career {
  constructor(storage) {
    this.storage = storage
    this.data = loadProgress(storage)
    this.memoryOnly = false
  }
  get total() {
    return assignments.reduce((n, m) => n + medals(this.data[m.id]?.best), 0)
  }
  get rank() {
    return ranks.filter((r) => /** @type {number} */ (r[0]) <= this.total).at(-1)[1]
  }
  get next() {
    return (
      assignments.find((m) => Number(m.need) <= this.total && !this.data[m.id]) ??
      assignments.find((m) => this.data[m.id]?.best < 90) ??
      assignments[0]
    )
  }
  complete(m, flight, circuit) {
    if (
      !m ||
      m.need > this.total ||
      flight.award ||
      !flight.success ||
      flight.code !== m.code ||
      flight.model !== m.spec.id
    )
      return
    if (m.kind !== 'landing' && (!circuit?.finished || !circuit.record || circuit.awarded)) return
    if (
      m.kind === 'trip' &&
      (circuit.alternateFrom ||
        circuit.plan.to !== m.code ||
        circuit.record.visited < circuit.record.fixes)
    )
      return
    if (circuit) circuit.awarded = true
    const old = this.data[m.id],
      before = this.total,
      rank = this.rank
    this.data[m.id] = {
      best: Math.max(flight.score, old?.best || 0),
      last: flight.score,
      flights: (old?.flights || 0) + 1,
    }
    try {
      ;(this.storage ?? localStorage).setItem(careerKey, JSON.stringify(this.data))
      this.memoryOnly = false
    } catch {
      this.memoryOnly = true
    }
    flight.award = {
      best: this.data[m.id].best,
      previous: old?.last,
      earned: this.total - before,
      rank: rank !== this.rank ? this.rank : null,
      unlocked: assignments
        .filter((a) => Number(a.need) > before && Number(a.need) <= this.total)
        .map((a) => a.title),
    }
  }
}

// A recorder belongs to one sortie and one target runway. Keep only the
// most recent minute at 5 Hz, even on multi-hour flights.
export class LandingRecorder {
  constructor(runway) {
    this.rwy = runway
    this.aim = Math.min(315, runway.length * 0.18)
    this.elevation = airports[runway.code][5]
    this.next = 0
    this.trace = []
  }
  point(f) {
    const { along, side } = this.rwy.relative(f.pos[0], f.pos[2])
    const height = f.pos[1] - f.spec.clearance - this.elevation
    return {
      along,
      side,
      height,
      time: f.time,
      speed: f.speed,
      vs: f.vs,
      roll: f.roll,
      heading: f.heading,
      pitch: f.pitch,
      spin: f.spin,
      wheelAngle: f.wheelAngle,
      gearPos: f.gearPos,
      ground: f.ground,
      pos: f.pos.slice(),
      systems: {
        roll: f.systems.roll,
        pitch: f.systems.pitch,
        yaw: f.systems.yaw,
        compression: f.systems.compression,
        spool: f.systems.spool,
        flapPosition: f.systems.flapPosition,
        nav: f.systems.nav,
        landing: f.systems.landing,
      },
    }
  }
  capture(f) {
    if (f.time < this.next) return
    this.next = f.time + 0.199
    if (this.trace.length >= 300) this.trace.shift()
    this.trace.push(this.point(f))
  }
  // Call after the physics step. Take a sample at contact independently
  // of the sampling cadence, so even a very short touchdown is recorded.
  update(f, wasAirborne) {
    if (!f.onGround) {
      if (this.result) {
        this.result = null
        this.trace = []
      }
      this.capture(f)
      return
    }
    if (wasAirborne && f.touchdown) {
      if (this.trace.at(-1)?.time === f.time) this.trace.pop()
      this.trace.push({ ...this.point(f), vs: f.touchdown.vs })
      this.result = assess(f, this.rwy, this.aim)
      this.result.trace = this.trace.slice()
      this.result.roll = []
      this.next = f.time + 0.033
    }
    const r = this.result
    if (!r || r.finished) return
    if (f.time >= this.next && f.time - f.touchdown.time <= 8) {
      r.roll.push(this.point(f))
      this.next = f.time + 0.033
    }
    const p = this.rwy.relative(f.pos[0], f.pos[2])
    r.rollout = Math.max(r.rollout, p.along - r.along)
    if (!p.inside && f.speed > 12.2 && r.success) {
      r.success = false
      r.score = 0
      r.advice = 'Beim Ausrollen die Piste verlassen. Schub früher abbauen und mit B bremsen.'
    }
    if (f.speed <= 2 && f.time - f.touchdown.time > 1) {
      r.finished = true
      r.stop = p.along
    }
  }
  guidance(f) {
    const p = this.point(f)
    const path = (this.aim - p.along) * 0.058
    const error = p.height - path
    return { ...p, error, distance: -p.along, target: Math.round(approach(f.spec) * 1.94384) }
  }
}
export function assess(f, strip, aim) {
  const t = f.touchdown
  const { along, side, inside } = strip.relative(t.x, t.z)
  const sink = Math.max(0, -t.vs) * 196.85
  const alignment =
    (Math.abs(Math.atan2(Math.sin(f.heading - strip.heading), Math.cos(f.heading - strip.heading))) *
      180) /
    Math.PI
  const bank = (Math.abs(f.roll) * 180) / Math.PI
  const zone = Math.abs(along - aim)
  const success = inside && alignment < 65 && !f.crashed
  /** @type {Array<[number, string]>} */
  const errors = [
    [
      32 * clamp((sink - 95) / 560),
      'Vor Bodenkontakt die Nase sanfter anheben und die Sinkrate reduzieren.',
    ],
    [
      28 * clamp(Math.abs(side) / (strip.width * 0.5)),
      'Früher zur Mittellinie zurückkehren und seitliche Drift ausgleichen.',
    ],
    [
      24 * clamp((zone - 35) / (strip.length * 0.23)),
      along < aim
        ? 'Die Schwelle etwas höher überfliegen.'
        : 'Früher Schub abbauen, um näher an den Zielmarkierungen aufzusetzen.',
    ],
    [10 * clamp(alignment / 12), 'Kurz vor dem Aufsetzen mit dem Seitenruder zur Piste ausrichten.'],
    [6 * clamp(bank / 9), 'Die Tragflächen beim Aufsetzen waagrecht halten.'],
  ]
  const worst = errors.sort((a, b) => b[0] - a[0])[0]
  const score = success
    ? Math.max(1, 100 - Math.round(errors.reduce((v, [penalty]) => v + penalty, 0)))
    : 0
  const advice = !inside
    ? 'Ausserhalb der Piste aufgesetzt. Bei grosser Abweichung durchstarten.'
    : !success
      ? 'Die markierte Pistenrichtung für den Anflug verwenden.'
      : score >= 96
        ? 'Präzise Landung. Probiere die nächste Wetterlage.'
        : worst[1]
  return {
    code: strip.code,
    model: f.spec.id,
    aim,
    side,
    along,
    sink,
    bank,
    speed: f.speed,
    alignment,
    success,
    advice,
    score,
    rollout: 0,
    finished: false,
  }
}
