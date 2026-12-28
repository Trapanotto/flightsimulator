import { levelThrottle } from './performance.js'
import { airports, pad } from './data.js'
import { localGrid, clamp, DEG } from '../engine/math.js'
import { runway } from '../world/runway.js'
import { TaxiRoute } from './taxi.js'
import { JourneyFields } from '../world/field-traffic-slots.js'
import { profiles } from '../aircraft/systems.js'

// Fictional sightseeing routes for the game. Geographic coordinates allow
// a change of runway, map zoom or aircraft without moving any intermediate fix.
export const tours = [
  [
    'Über die Alpen',
    'LSZH',
    'LSZS',
    3950,
    [
      ['Zürichsee', 8.615, 47.27],
      ['Zugersee', 8.493, 47.098],
      ['Urnersee', 8.628, 46.928],
      ['Oberalp', 8.665, 46.66],
      ['Lukmanier', 8.806, 46.56],
      ['San Bernardino', 9.166, 46.46],
      ['Bergell', 9.437, 46.302],
      ['Maloja', 9.697, 46.399],
      ['Silvaplana', 9.792, 46.459],
    ],
  ],
  [
    'Seen des Mittellands',
    'LSZB',
    'LSZC',
    2450,
    [
      ['Thun', 7.632, 46.75],
      ['Interlaken', 7.853, 46.685],
      ['Brienz', 8.012, 46.743],
      ['Sarnen', 8.234, 46.891],
    ],
  ],
  [
    'Genfersee und Wallis',
    'LSGG',
    'LSGS',
    2950,
    [
      ['Nyon', 6.257, 46.368],
      ['Lausanne', 6.64, 46.48],
      ['Montreux', 6.901, 46.414],
      ['Aigle', 6.94, 46.32],
      ['Martigny', 7.08, 46.122],
    ],
  ],
  [
    'Zug und Vierwaldstättersee',
    'LSZH',
    'LSZC',
    2250,
    [
      ['Zürich', 8.547, 47.365],
      ['Zug', 8.483, 47.159],
      ['Luzern', 8.318, 47.053],
      ['Alpnach', 8.282, 46.96],
    ],
  ],
]
export function tour(i = 0) {
  const [, from, to, level, points] =
    /** @type {[string, string, string, number, Array<[string, number, number]>]} */ (tours[i])
  return {
    from,
    to,
    level,
    via: points.map(([label, lon, lat]) => ({ label, lon, lat })),
    fuel: 100,
    payload: 0,
    start: 0,
    apron: false,
  }
}
export function validPlan(p) {
  return !!(
    p &&
    Object.hasOwn(airports, p.from) &&
    Object.hasOwn(airports, p.to) &&
    p.from !== p.to &&
    [0, 1, 3].includes(p.start) &&
    typeof p.apron === 'boolean' &&
    Number.isFinite(p.level) &&
    p.level >= 500 &&
    p.level <= 10500 &&
    Number.isFinite(p.payload) &&
    p.payload >= 0 &&
    p.payload <= 100 &&
    Number.isFinite(p.fuel) &&
    p.fuel >= 5 &&
    p.fuel <= 100 &&
    Array.isArray(p.via) &&
    p.via.length <= 24 &&
    p.via.every(
      (t) =>
        t &&
        typeof t.label === 'string' &&
        t.label.length <= 32 &&
        Number.isFinite(t.lon) &&
        t.lon >= 5.2 &&
        t.lon <= 11.35 &&
        Number.isFinite(t.lat) &&
        t.lat >= 45.45 &&
        t.lat <= 48.1,
    )
  )
}
export const apronAircraft = (spec) => spec.id === 'falcon' || spec.id === 'sport'
export function standAt(code) {
  return code === 'LSZH' ? 'E5' : code === 'LSZS' ? 'S5' : null
}
export function port(code) {
  const [name, number, lon, lat, , alt] = airports[code]
  return { name, number, lon, lat, alt, label: code, airport: code }
}
export function track(plan, grid = localGrid(...airports[plan.from].slice(2, 4))) {
  const origin = port(plan.from),
    end = port(plan.to)
  const dest = runway(grid, plan.to)
  const off = plan.to === 'LSZS' ? 3900 : 5100
  const offset = plan.to === 'LSZS' ? -390 : 0
  const [lon, lat] = grid.geo([
    dest.x - off * dest.dx - offset * dest.dz,
    0,
    dest.z - off * dest.dz + offset * dest.dx,
  ])
  let total = 0
  const departure = runway(grid, plan.from)
  const lead = departure.length + 1100
  const [u, v] = grid.geo([departure.x + lead * departure.dx, 0, departure.z + lead * departure.dz])
  const pts = [
    origin,
    { lon: u, lat: v, label: 'Abflug ' + origin.number },
    ...plan.via,
    { lon, lat, label: 'Anflug ' + end.number },
    end,
  ]
  for (const [i, p] of pts.entries()) {
    const [x, , z] = grid.pos(p.lon, p.lat)
    const prev = pts[i - 1]
    const d = i ? Math.hypot(x - prev.x, z - prev.z) : 0
    const bearing = i ? Math.atan2(x - prev.x, prev.z - z) : departure.heading
    total += d
    pts[i] = { ...p, x, z, d, at: total, bearing }
  }
  const startAlt = plan.start ? origin.alt : Math.max(origin.alt + 500, plan.level)
  const altitude = (d) =>
    Math.min(
      plan.level,
      startAlt + Math.max(0, d - Math.min(650, departure.length * 0.2)) * 0.113,
      end.alt + Math.max(0, total - d) * 0.073,
    )
  for (const p of pts) p.alt = altitude(p.at)
  return { pts, total, altitude, grid, departure, dest }
}
export const payloadMax = {
  falcon: 430,
  sport: 160,
  jet: 940,
  twin: 690,
  liner: 9100,
  extra: 80,
  bi: 72,
  heli: 380,
  sail: 82,
}
export function estimate(plan, spec, route, wind = 0, hour = 12) {
  const [capacity, flow] = profiles[spec.id]
  const speed = spec.id === 'heli' ? 42 : spec.cruise * 0.84
  const hours =
    route.pts.reduce(
      (v, p) =>
        v + p.d / Math.max(8, speed + wind * (Math.sin(p.bearing) - 0.17 * Math.cos(p.bearing))),
      0,
    ) / 3600
  const load = (payloadMax[spec.id] * plan.payload) / 100
  const burnRate =
    flow *
    (0.132 + 0.868 * (spec.id === 'heli' ? 0.54 : levelThrottle(spec, speed, plan.level ?? 2500)))
  const need = hours * burnRate
  const litres = (capacity * plan.fuel) / 100
  const isNight = hour < 6 || hour >= 20
  const reserveHours = isNight ? 0.75 : 0.5
  const reserveLitres = spec.thrust ? burnRate * reserveHours : 0
  const totalNeed = need + reserveLitres
  const reserveMinutes = burnRate > 0 ? Math.round(((litres - need) / burnRate) * 60) : 0
  const fuelStatus = !spec.thrust
    ? 'glider'
    : litres < need
      ? 'insufficient'
      : litres < totalNeed
        ? 'tight'
        : 'ok'
  return {
    hours,
    need,
    load,
    capacity,
    litres,
    speed,
    burnRate,
    reserveLitres,
    totalNeed,
    reserveMinutes,
    fuelStatus,
  }
}
export function departureSpot(plan) {
  const path = track(plan),
    p = port(plan.from)
  return {
    ...p,
    name: p.name + ' → ' + port(plan.to).name,
    region: 'Flugplan  ·  ' + plan.from + '  →  ' + plan.to,
    alt: path.altitude(0),
    heading: path.pts[1].bearing * DEG,
  }
}
export const bookKey = 'alpine-log-v1'
export function journal() {
  try {
    const rows = JSON.parse(localStorage.getItem(bookKey))
    return Array.isArray(rows)
      ? rows
          .filter(
            (r) =>
              r &&
              validPlan(r.plan) &&
              typeof r.spec === 'string' &&
              Number.isFinite(r.total) &&
              Number.isFinite(r.time) &&
              Number.isFinite(r.fuel) &&
              Number.isFinite(r.sink) &&
              Number.isFinite(r.date),
          )
          .slice(0, 40)
      : []
  } catch {
    return []
  }
}
export function saveFlight(record) {
  try {
    localStorage.setItem(bookKey, JSON.stringify([record, ...journal()].slice(0, 40)))
    return true
  } catch {
    return false
  }
}

export class Voyage {
  constructor(plan, f, grid) {
    this.plan = plan
    this.path = track(plan, grid)
    this.strip = this.path.departure
    this.points = this.path.pts.slice(1)
    this.index = 0
    this.visible = true
    this.full = true
    // Skyhawk flights opt into the stand-to-stand procedure with an apron start.
    this.useStands = f.spec.id === 'falcon' || (f.spec.id === 'sport' && plan.apron)
    this.stand = this.useStands && standAt(plan.to)
    this.taxi =
      plan.apron && plan.start === 3 && apronAircraft(f.spec) && standAt(plan.from)
        ? new TaxiRoute(this.strip)
        : null
    this.phase = this.taxi ? 'outbound' : f.onGround ? 'departure' : 'flight'
    this.initial = estimate(plan, f.spec, this.path)
    f.systems.tank = this.initial.litres
    f.payload = this.initial.load
    this.visited = 0
    this.airborne = 0
    this.line = []
    this.maxAltitude = 0
    this.nextSample = 0
    this.clock = f.time
    this.fields = new JourneyFields()
    this.alternateFrom = null
  }
  get fieldTraffic() {
    return this.fields.current ?? null
  }
  get trafficStatus() {
    return this.fieldTraffic?.snapshot ?? null
  }
  get target() {
    return this.points[this.index]
  }
  get final() {
    return this.index === this.points.length - 1
  }
  divert(f, to) {
    if (
      f.onGround ||
      this.result ||
      this.finished ||
      to === this.plan.from ||
      to === this.plan.to ||
      !Object.hasOwn(airports, to)
    )
      return false
    // Pin the change to the current geographic position. Keep the live
    // flight, weight, elapsed time, weather origin and travelled track.
    const grid = this.path.grid
    const [lon, lat] = grid.geo(f.pos)
    const via = this.plan.via.slice(0, Math.min(23, Math.max(0, this.index - 1)))
    via.push({ label: 'Umleitung', lon, lat })
    const revised = { ...this.plan, to, via, level: Math.max(this.plan.level, airports[to][5] + 500) }
    if (!validPlan(revised)) return false
    this.fields.leave(this.taxi)
    this.alternateFrom ??= this.plan.to
    this.plan = revised
    this.path = track(revised, grid)
    this.points = this.path.pts.slice(1)
    this.index = this.points.length - 2
    this.stand = this.useStands && standAt(to)
    this.strip = this.path.dest
    this.visible = true
    return true
  }
  checklist(f) {
    if (this.taxi?.arrival && !this.taxi.ready) {
      const t = this.taxi
      return {
        title: 'Zum Stand ' + this.stand,
        items: [
          ['Klappen einfahren', 'flaps', f.systems.flapPosition < 0.02],
          ...(t.crossing && !t.cleared
            ? [
                ['Halt S2', 'Z', t.holding],
                ...(t.occupied ? [[t.traffic.status, 'Warten', false]] : []),
                ['Piste ' + t.strip.number + ' queren', 'Z', false],
              ]
            : []),
          ['Rollweg folgen', 'M', t.distance < 6.25],
          ['Am Stand halten', 'B', t.distance < 6.25 && f.speed < 0.7 && !t.assist],
        ],
      }
    }
    return f.systems.checklist(f, !this.result && this.index >= this.points.length - 2)
  }
  guidance(f) {
    const [x, , z] = f.pos
    const { along, side } = this.path.dest.relative(x, z)
    const pt = this.target
    const dx = pt.x - x,
      dz = pt.z - z
    const distance = this.final ? Math.max(0, -along) : Math.hypot(dx, dz)
    const goal = this.plan.to === 'LSZS' ? clamp((along + 660) * 0.12, -390, 0) : 0
    const direction = this.final
      ? this.path.dest.heading - Math.atan2(side - goal, 620)
      : Math.atan2(dx, -dz)
    const remaining = distance + this.path.total - pt.at
    const alongPlan = this.path.total - remaining
    // During the departure point the guidance bug ahead of the aircraft, not
    // at the runway elevation beneath the wheels.
    const altitude = this.path.altitude(
      this.index === 0 ? Math.min(pt.at, alongPlan + 1300) : alongPlan,
    )
    return {
      heading: pad(direction * DEG),
      direction,
      side,
      along,
      altitude,
      distance: distance / 1000,
      remaining,
    }
  }
  update(f, traffic = false) {
    if (f.crashed) return
    if (this.finished) {
      this.fields.update(this, f, traffic)
      return
    }
    const dt = f.time - this.clock
    this.clock = f.time
    if (!f.onGround) this.airborne += dt
    this.maxAltitude = Math.max(this.maxAltitude, f.pos[1])
    if (f.time >= this.nextSample) {
      this.nextSample = f.time + 3
      const [lon, lat] = this.path.grid.geo(f.pos)
      this.line.push([+lon.toFixed(5), +lat.toFixed(5)])
      if (this.line.length > 4800) this.line.splice(0, 1200)
    }
    const [x, , z] = f.pos,
      { dest, departure } = this.path
    const to = Math.hypot(dest.x - x, dest.z - z),
      from = Math.hypot(departure.x - x, departure.z - z)
    if (to + 2400 < from) this.strip = dest
    if (from + 2400 < to) this.strip = departure
    this.taxi?.update(f)
    this.fields.update(this, f, traffic)
    if (this.taxi && !this.taxi.arrival && (!f.onGround || (this.taxi.ready && !this.taxi.assist))) {
      this.taxi = null
      this.phase = 'departure'
    }
    if (!f.onGround) {
      this.result = null
      this.taxi = null
      this.phase = 'flight'
      const p = this.target
      const distance = Math.hypot(x - p.x, z - p.z)
      const cross = Math.abs((x - p.x) * Math.cos(p.bearing) + (z - p.z) * Math.sin(p.bearing))
      const beyond = (x - p.x) * Math.sin(p.bearing) - (z - p.z) * Math.cos(p.bearing)
      const lead =
        this.index === this.points.length - 2 ? 460 : clamp(0.14 * f.speed * f.speed, 430, 2100)
      if (
        !this.final &&
        (distance < Math.min(p.d * 0.38, lead) || (beyond > 0 && beyond < 1700 && cross < lead))
      ) {
        this.visited++
        this.index++
      }
      // A direct approach still receives runway guidance even when fixes were skipped.
      const { along, side } = dest.relative(x, z)
      if (along < 0 && along > -3300 && Math.abs(side) < 290 && to < from)
        this.index = this.points.length - 1
      return
    }
    if (!f.touchdown || this.airborne < 1) return
    if (!this.result) {
      const t = dest.relative(f.touchdown.x, f.touchdown.z)
      if (!t.inside) {
        this.phase = 'outside'
        return
      }
      this.strip = dest
      this.result = { ...t, success: true, sink: Math.abs(f.touchdown.vs) * 196.85 }
      this.phase = 'parking'
      if (this.stand) {
        this.taxi = new TaxiRoute(dest, true, t)
        this.taxi.update(f, t)
        this.phase = 'inbound'
      }
    }
    const s = f.systems
    if (f.speed > 0.7 || (this.taxi && !this.taxi.ready) || !s.parking || s.running) return
    this.finished = true
    this.record = {
      plan: this.plan,
      alternateFrom: this.alternateFrom,
      spec: f.spec.name,
      date: Date.now(),
      time: f.time,
      airborne: this.airborne,
      total: f.distance,
      fuel: this.initial.litres - s.tank,
      sink: this.result.sink,
      side: this.result.side,
      parking: this.taxi?.distance ?? null,
      maxAltitude: this.maxAltitude,
      visited: this.visited,
      fixes: this.points.length - 1,
      traffic: this.fields.report(),
    }
    this.taxi = null
  }
}
