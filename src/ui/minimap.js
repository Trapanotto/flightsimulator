import { airports, places } from '../flight/data.js'
import { lakeCandidates } from '../world/lakes.js'

// North-up chart. Reuse the road and lake vectors already held by surface
// traffic. No map requests compete with the landscape or the full M chart.
const size = 344
const airportEntries = Object.entries(airports)
const topPlaces = places.slice(0, 10)
const rangeRings = [1, 2, 3]
const dash54 = [5, 4]
const dashNone = []
const defaultAxis = [1, 0.17]
function background(chart, network, grid, lon, lat, scale, res = 2) {
  const c = chart.getContext('2d')
  c.setTransform(res, 0, 0, res, 0, 0)
  c.fillStyle = '#102536'
  c.fillRect(0, 0, size, size)
  c.translate(size / 2, size / 2)
  const east = grid.east * scale,
    north = grid.north * scale
  const bounds = {
    west: lon - size / (2 * east),
    east: lon + size / (2 * east),
    north: lat + size / (2 * north),
    south: lat - size / (2 * north),
  }
  for (const lake of lakeCandidates(network?.lakes ?? [], bounds)) {
    c.beginPath()
    for (const ring of lake.rings) {
      c.moveTo((ring[0] - lon) * east, (lat - ring[1]) * north)
      for (let i = 2; i < ring.length; i += 2)
        c.lineTo((ring[i] - lon) * east, (lat - ring[i + 1]) * north)
      c.closePath()
    }
    c.fillStyle = '#176996'
    c.fill('evenodd')
    c.strokeStyle = '#52bbde'
    c.lineWidth = 0.78
    c.stroke()
  }
  const seen = new Set()
  const roads = [new Path2D(), new Path2D(), new Path2D()]
  for (let x = Math.floor(bounds.west * 10); x <= Math.floor(bounds.east * 10); x++)
    for (let y = Math.floor(bounds.south * 10); y <= Math.floor(bounds.north * 10); y++) {
      for (const r of network?.tiles?.get(x + 1000 * y) ?? []) {
        if (
          !roads[r.kind] ||
          seen.has(r) ||
          r.east < bounds.west ||
          r.west > bounds.east ||
          r.north < bounds.south ||
          r.south > bounds.north
        )
          continue
        seen.add(r)
        const path = roads[r.kind]
        let a = r.bytes.getInt32(r.start - 8, true),
          b = r.bytes.getInt32(r.start - 4, true)
        path.moveTo((a * 1e-5 - lon) * east, (lat - b * 1e-5) * north)
        for (let i = 1, at = r.start; i < r.n; i++, at += 4) {
          a += r.bytes.getInt16(at, true)
          b += r.bytes.getInt16(at + 2, true)
          path.lineTo((a * 1e-5 - lon) * east, (lat - b * 1e-5) * north)
        }
      }
    }
  roads.forEach((road, i) => {
    c.lineWidth = [0.48, 0.8, 1.25][i]
    c.strokeStyle = ['#526778', '#78919f', '#c7ab74'][i]
    c.stroke(road)
  })
  return chart
}
export class MiniMap {
  constructor() {
    this.grid = null
    this.scale = null
    this.tiles = null
    this.lon = 0
    this.lat = 0
    this.own = null
    this.chart = null
    this.res = 0
  }
  draw(c, app, width, height, { box, line, txt, circle }) {
    const f = app.flight,
      grid = app.world.grid,
      network = app.network
    const [lon, lat] = grid.geo(f.pos)
    const scale = f.onGround ? 0.035 : f.speed > 150 ? 0.006 : 0.009
    const res = !app.settings?.quality || app.settings?.touch ? 1 : 2
    const px = (a) => (a - lon) * grid.east * scale
    const py = (b) => (lat - b) * grid.north * scale
    if (
      !this.chart ||
      this.res !== res ||
      this.grid !== grid ||
      this.scale !== scale ||
      this.tiles !== network?.tiles ||
      Math.abs(px(this.lon)) > 42 ||
      Math.abs(py(this.lat)) > 42
    ) {
      if (!this.chart) this.chart = new OffscreenCanvas(res * size, res * size)
      else if (this.res !== res) {
        this.chart.width = res * size
        this.chart.height = res * size
      }
      background(this.chart, network, grid, lon, lat, scale, res)
      this.res = res
      Object.assign(this, { lon, lat, scale, grid, tiles: network?.tiles })
    }
    const factor = Math.min(1, width / 865, height / 598)
    c.save()
    c.translate(width - 34 - 120 * factor, Math.max(91, factor * 87) + 81 * factor)
    c.scale(factor, factor)
    box(-120, -81, 240, 190, 15, '#091824ec', '#d3e5ff80')
    c.clip()
    c.drawImage(this.chart, px(this.lon) - size / 2, py(this.lat) - size / 2, size, size)
    const range = f.onGround ? 1000 : 5000
    for (const r of rangeRings) circle(0, 0, r * range * scale, null, '#b9e2ec30', 0.85)
    const code = app.circuit?.plan?.to ?? app.place.airport
    const [, , lng, lt] = airports[code]
    const trip = app.plan && app.circuit && !app.circuit.result ? app.circuit : null
    const fix = trip?.path.pts[trip.index + 1]
    const x = px(fix?.lon ?? lng),
      y = py(fix?.lat ?? lt)
    if (trip) {
      for (let i = 1; i < trip.path.pts.length; i++) {
        const a = trip.path.pts[i - 1],
          b = trip.path.pts[i]
        line(px(a.lon), py(a.lat), px(b.lon), py(b.lat), '#cc92ff', 1.7)
      }
    }
    c.setLineDash(dash54)
    line(0, 0, x, y, '#ff75da', 2)
    c.setLineDash(dashNone)
    const inside = (x, y, margin) =>
      Math.abs(x) < 119 - margin && Math.abs(y) < 80 - margin && Math.hypot(x, y) > 16
    for (const place of topPlaces) {
      const x = px(place.lon),
        y = py(place.lat)
      if (Math.abs(x) > 80 || Math.abs(y) > 58) continue
      txt(place.name, x, y + (y > 13 ? 13 : -21), 11, '#d9eaf2')
    }
    for (const [key, [, , a, b]] of airportEntries) {
      const x = px(a),
        y = py(b)
      if (!inside(x, y, 17)) continue
      circle(x, y, 5, '#162539', key === code ? '#ff75da' : '#a4ceff', 1.7)
      box(x - 20, y - 20, 40, 13, 3, '#071721da')
      txt(key, x, y - 13, 10)
    }
    const drawTargets = (list) => {
      if (!list) return
      for (const t of list) {
        const x = (t.pos[0] - f.pos[0]) * scale,
          y = (t.pos[2] - f.pos[2]) * scale
        if (!inside(x, y, 6)) continue
        c.save()
        c.translate(x, y)
        c.rotate(t.heading)
        line(-4, 4, 0, -5, '#6feaff', 2.2)
        line(0, -5, 4, 4, '#6feaff', 2.2)
        c.restore()
      }
    }
    drawTargets(app.traffic.targets)
    drawTargets(app.circuit?.fieldTraffic?.mapTargets)
    c.save()
    c.rotate(f.heading)
    line(0, -14, 0, -49, '#ffffffad', 1.3)
    c.fillStyle = 'white'
    c.strokeStyle = '#05213b'
    c.lineWidth = 2.3
    this.own ??= new Path2D(
      'M0 -14Q2 -13 2 -5L12 2V5L2 2L1.6 8L5 11V13L0 11L-5 13V11L-1.6 8L-2 2L-12 5V2L-2 -5Q-2 -13 0 -14',
    )
    c.stroke(this.own)
    c.fill(this.own)
    c.restore()
    box(-114, -75, 23, 23, 6, '#04111bd9')
    txt('N', -102, -63, 12)
    const wind = Number(app.settings?.wind ?? 0)
    const axis = app.settings?.live?.axis ?? defaultAxis
    const windKt = Math.round(Math.abs(wind) * 1.94384)
    box(58, -75, 56, 23, 6, '#04111bd9')
    if (windKt >= 1) {
      c.save()
      c.translate(70, -63.5)
      c.rotate(Math.atan2(wind * axis[0], -(wind * axis[1])))
      line(0, 5, 0, -5, '#6feaff', 1.6)
      line(-2.6, -2.2, 0, -5, '#6feaff', 1.5)
      line(2.6, -2.2, 0, -5, '#6feaff', 1.5)
      c.restore()
      txt(windKt + ' kt', 95, -63, 9.5, '#d9f4ff')
    } else {
      txt('0 kt', 86, -63, 9.5, '#9cc6d8')
    }
    const d = range * scale
    line(106 - d, 68, 106, 68, 'white', 1.7)
    for (const x of [106 - d, 106]) line(x, 64, x, 68, 'white', 1.7)
    txt(range / 1000 + ' km', 106 - d * 0.5, 57, 10)
    box(-120, 81, 240, 28, 0, '#081523')
    txt(code, -108, 95, 12, '#fa91de', 'left', 720)
    txt((Math.hypot(px(lng), py(lt)) / scale / 1000).toFixed(1) + ' km', -52, 95, 12, '#eff8ff', 'left')
    if (!app.settings.touch) txt('M   Karte', 106, 95, 11, '#9cc6d8', 'right')
    c.restore()
  }
}
