import { airports, places } from './data.js'
import { DEG, clamp } from '../engine/math.js'

// This navigator owns a private route cursor. Selecting a shortcut must
// never credit mission gates or silently change the planned destination.
export const fmsHints = {
  'fms-open': 'Bordnavigation · 0',
  'fms-map': 'Kartenmassstab · Mausrad',
  'fms-surface': 'Bordnavigation · 0 zum Schliessen',
  'fms-close': 'Bordnavigation schliessen · 0',
  'fms-near': 'Flugplätze nach Entfernung',
  'fms-legs': 'Etappen des aktuellen Flugplans',
  'fms-sites': 'Ausflugsziele im Simulator',
  'fms-data': 'Flug- und Ankunftsdaten',
  'fms-prev': 'Vorherige Ziele · Mausrad',
  'fms-next': 'Weitere Ziele · Mausrad',
  'fms-plus': 'Karte vergrössern · Mausrad',
  'fms-minus': 'Karte verkleinern · Mausrad',
  'fms-direct': 'Direktkurs zum markierten Ziel aktivieren',
  'fms-plan': 'Direktkurs löschen und der aktuellen Etappe folgen',
  'fms-hdg': 'Peilung in die Kursmarke übernehmen',
  'fms-north': 'Karte nach Norden oder Flugrichtung ausrichten',
  ...Object.fromEntries(
    Array.from({ length: 5 }, (_, i) => ['fms-row' + i, 'Ziel zur Vorschau wählen']),
  ),
}
export const ranges = [2, 5, 10, 20, 40, 80, 160]
export const bearing = (x, z) => (Math.atan2(x, -z) * DEG + 360) % 360
export const course = (n) => String(Math.round(n) % 360 || 360).padStart(3, '0') + '°'
const GLIDE_TAN = Math.tan((3 * Math.PI) / 180)

/**
 * Compute a simple 3° VNAV / Top-of-Descent advisory to the active FMS target.
 * @param {number} altM
 * @param {number} targetAltM
 * @param {number} distM
 * @param {number} gsMs
 * @param {number} [patternOffsetM=300]
 */
export function computeVnav(altM, targetAltM, distM, gsMs, patternOffsetM = 300) {
  const goalM = (targetAltM ?? 0) + patternOffsetM
  const deltaM = altM - goalM
  const todFromTargetM = deltaM > 15 ? deltaM / GLIDE_TAN : 0
  const todDistM = distM - todFromTargetM
  const hasProfile = distM > 50 && gsMs > 5 && Math.abs(deltaM) > 15
  const vsReqFpm = hasProfile ? Math.round(((-deltaM * gsMs) / distM) * 196.8504) : 0
  const angleDeg = hasProfile ? Math.atan2(-deltaM, distM) * DEG : 0
  const status = deltaM <= 15 ? 'LEVEL' : todDistM > 500 ? 'PRE-TOD' : 'DESCENT'
  return {
    goalFt: Math.round(goalM * 3.28084),
    deltaFt: Math.round(deltaM * 3.28084),
    todDistM,
    vsReqFpm,
    angleDeg,
    status,
  }
}
const distance = (p, q) => Math.hypot(p.x - q.x, p.z - q.z)
const position = (f) => ({ x: f.pos[0], z: f.pos[2] })
function project(grid, label, name, lon, lat, alt, runway = '') {
  const [x, , z] = grid.pos(lon, lat)
  return { label, name, x, z, alt, runway }
}
export class Navigator {
  constructor() {
    this.change = 0
    this.open = false
    this.page = 'near'
    this.range = 3
    this.offset = 0
    this.north = true
    this.direct = null
    this.selected = null
    this.rows = []
    this.gs = 0
    this.track = null
    this.vnav = null
  }
  bind(app) {
    const {
      flight: f,
      circuit: route,
      world: { grid },
    } = app
    if (!grid) return
    if (grid !== this.grid) {
      this.grid = grid
      this.airports = Object.entries(airports).map(([code, [name, rwy, lon, lat, , alt]]) =>
        project(grid, code, name, lon, lat, alt, String(rwy)),
      )
      this.sites = places.map((p) => project(grid, p.name, p.region, p.lon, p.lat, p.alt))
      this.origin = position(f)
      this.home =
        this.airports.find((p) => p.label === app.place?.airport) ??
        this.airports.reduce((a, b) => (distance(a, this.origin) <= distance(b, this.origin) ? a : b))
      this.direct = null
      this.selected = null
      this.last = null
      this.track = null
      this.gs = 0
    }
    if (route?.path !== this.path) {
      this.path = route?.path
      this.legs = this.path?.pts?.slice(1) ?? []
      this.offset = 0
      this.selected = null
    }
    this.route = route
    this.legs ??= []
    this.refresh(f)
  }
  sample(dt, f) {
    if (!this.grid || dt <= 0) return
    const [x, , z] = f.pos
    if (this.last) {
      const dx = x - this.last[0],
        dz = z - this.last[1]
      const d = Math.hypot(dx, dz)
      const blend = 1 - Math.exp(-dt * 2.6)
      this.gs += blend * (d / dt - this.gs)
      if (d / dt > 1) this.track = bearing(dx, dz)
      else this.track = null
    } else {
      this.gs = f.speed
      this.last = [0, 0]
    }
    this.last[0] = x
    this.last[1] = z
  }
  refresh(f) {
    const here = position(f)
    const index = this.route?.index ?? 0
    const leg = this.legs[index]
    const active = this.direct ?? leg ?? this.home
    const origin = this.direct ? this.origin : leg ? this.path.pts[index] : this.origin
    this.active = active
    this.start = origin
    const x = active.x - here.x,
      z = active.z - here.z
    const dx = active.x - origin.x,
      dz = active.z - origin.z
    const length = Math.hypot(dx, dz)
    this.brg = bearing(x, z)
    this.dtk = length > 1 ? bearing(dx, dz) : this.brg
    this.xte = length > 1 ? (dz * x - dx * z) / length : 0
    this.distance = Math.hypot(x, z)
    this.remaining = this.distance
    if (!this.direct && leg)
      for (let k = index + 1; k < this.legs.length; k++) this.remaining += this.legs[k].d
    this.ete = this.gs > 1 ? this.remaining / this.gs : null
    this.vnav = computeVnav(f.pos[1], active.alt ?? 0, this.distance, this.gs, active.runway ? 300 : 0)
    if (!this.open) return
    this.list =
      this.page === 'legs'
        ? this.legs
        : [...(this.page === 'sites' ? (this.sites ?? []) : (this.airports ?? []))].sort(
            (a, b) => distance(a, here) - distance(b, here),
          )
    this.offset = clamp(this.offset, 0, Math.max(0, this.list.length - 5))
    this.rows = this.list.slice(this.offset, this.offset + 5)
    if (!this.selected)
      this.selected = this.page === 'legs' && this.rows.includes(leg) ? leg : this.rows[0]
  }
  operate(id, s, f) {
    if (id === 'fms-surface' || id === 'fms-map') return ''
    this.change++
    if (id === 'fms-close' || id === 'fms-open') {
      this.open = id === 'fms-open' && !this.open
      return this.open
        ? s.screens
          ? 'Bordnavigation · 0 zum Schliessen'
          : 'Bordnavigation · Avionik ohne Strom'
        : 'Bordnavigation geschlossen'
    }
    if (!this.open || !s.screens || !this.grid) return 'Bordnavigation ohne Verbindung'
    const key = id.slice(4)
    if (['near', 'sites', 'legs', 'data'].includes(key)) {
      this.page = key
      this.selected = null
      this.offset = key === 'legs' ? (this.route?.index ?? 0) : 0
    } else if (key.startsWith('row')) {
      const target = this.rows[+key.slice(3)]
      if (!target) return ''
      this.selected = target
    } else if (key === 'prev' || key === 'next') {
      this.offset += key === 'prev' ? -1 : 1
      this.selected = null
    } else if (key === 'north') this.north = !this.north
    else if (key === 'plus' || key === 'minus')
      this.range = clamp(this.range + (key === 'plus' ? -1 : 1), 0, ranges.length - 1)
    else if (key === 'plan') {
      this.direct = null
      this.origin = position(f)
      this.selected = null
    } else if (key === 'direct' && this.selected) {
      this.direct = this.selected
      this.origin = position(f)
    } else if (key === 'hdg') {
      const deck = s.cj4 ?? s.c172
      if (!deck) return 'Sollkurs · ' + course(this.brg ?? 0)
      deck.hdg = Math.round(this.brg ?? 0) % 360
      return 'Kursmarke · ' + course(deck.hdg)
    }
    this.refresh(f)
    if (key === 'direct') return 'Direktkurs · ' + this.active.label + ' · ' + course(this.brg)
    if (key === 'plan')
      return this.legs.length ? 'Aktuelle Flugplanetappe' : 'Zurück zum Startflugplatz'
    return ''
  }
}
