import { FleetDisplay } from './fleet-display.js'
import { tbmPlate, tbmDisplay } from './tbm-display.js'
import { SkyhawkDisplay } from './c172-display.js'
import { CitationDisplay } from './cj4-display.js'
import { angle, clamp, RAD, DEG, PI, step } from '../engine/math.js'
import { pad, clock, airports } from '../flight/data.js'
import { switches } from './systems.js'
import { request, photoURL } from '../world/world.js'

export const panelWidth = 1440,
  panelHeight = 526,
  buttonY = 438
export const switchX = (i) => 207 + i * 114
const W = '#f7fbff',
  mint = '#5df7b3',
  sky = '#72e5ff',
  amber = '#ffb739',
  silver = '#bdcbd3',
  night = '#09121f'

function tools(c) {
  const text = (s, x, y, size = 17, color = W, align = 'center', weight = 620) => {
    c.fillStyle = color
    c.textAlign = align
    c.textBaseline = 'middle'
    c.font = weight + ' ' + size + 'px "Inter Variable", Arial,sans-serif'
    c.fillText(s, x, y)
  }
  const rect = (x, y, w, h, r, col, border) => {
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    if (col) {
      c.fillStyle = col
      c.fill()
    }
    if (border) {
      c.strokeStyle = border
      c.lineWidth = 1.6
      c.stroke()
    }
  }
  const arc = (x, y, r, a, b, col, thick = 2) => {
    c.beginPath()
    c.arc(x, y, r, a, b)
    c.strokeStyle = col
    c.lineWidth = thick
    c.stroke()
  }
  const line = (x1, y1, x2, y2, col = W, thick = 1.7) => {
    c.beginPath()
    c.moveTo(x1, y1)
    c.lineTo(x2, y2)
    c.lineWidth = thick
    c.strokeStyle = col
    c.stroke()
  }
  const disk = (x, y, r, col) => {
    c.fillStyle = col
    c.beginPath()
    c.arc(x, y, r, 0, 2 * PI)
    c.fill()
  }
  return { text, rect, arc, line, disk }
}
function flightDisplay(c, f, settings, route) {
  const { text, rect, line, arc, disk } = tools(c)
  const width = 439,
    h = 262,
    cx = width / 2,
    cy = 116
  c.save()
  rect(0, 0, width, h, 7, night)
  c.clip()
  c.save()
  c.translate(cx, cy)
  c.rotate(-f.roll)
  c.translate(0, f.pitch * 335)
  let air = c._fdAir
  if (!air) {
    air = c.createLinearGradient(0, -159, 0, 0)
    air.addColorStop(0, '#114997')
    air.addColorStop(1, '#299ee3')
    c._fdAir = air
  }
  let earth = c._fdEarth
  if (!earth) {
    earth = c.createLinearGradient(0, 0, 0, 180)
    earth.addColorStop(0, '#ae7134')
    earth.addColorStop(1, '#543015')
    c._fdEarth = earth
  }
  rect(-600, -800, 1200, 800, 0, air)
  rect(-600, 0, 1200, 800, 0, earth)
  line(-600, 0, 600, 0, W, 2.4)
  for (let i = -75; i <= 75; i += 5) {
    if (!i) continue
    const y = -i * RAD * 335,
      len = i % 10 ? 21 : 42
    line(-len, y, len, y)
    if (!(i % 10)) {
      for (const sign of [-1, 1]) text(Math.abs(i), sign * (len + 16), y, 14)
    }
  }
  c.restore()
  c.save()
  c.translate(cx, cy)
  arc(0, 0, 81, PI * 1.2, PI * 1.8, W, 1)
  for (let i = -45; i <= 45; i += 5) {
    const a = i * RAD
    const r = i % 15 === 0 ? 92 : 86
    line(Math.sin(a) * 81, -Math.cos(a) * 81, Math.sin(a) * r, -Math.cos(a) * r, W, 2)
  }
  c.save()
  c.rotate(-f.roll)
  c.fillStyle = amber
  c.beginPath()
  c.moveTo(0, -80)
  c.lineTo(-7, -68)
  c.lineTo(7, -68)
  c.fill()
  c.restore()
  for (const side of [-1, 1]) {
    for (const [col, weight] of /** @type {Array<[string, number]>} */ ([
      ['#191515', 9],
      [amber, 5],
    ])) {
      line(side * 17, 0, side * 70, 0, col, weight)
      line(side * 17, 0, side * 17, 14, col, weight)
    }
  }
  disk(0, 0, 6, night)
  disk(0, 0, 3.9, amber)
  c.restore()
  // Match the simulated indicated speed used by the airliner's autothrust.
  const airliner = f.spec.id === 'liner' ? f.systems.fleet : null
  const speed = f.indicated * 1.94384
  for (const left of [true, false]) {
    const x = left ? 0 : width - 93
    const n = left ? speed : f.pos[1] * 3.28084
    const delta = left ? 10 : 100
    rect(x, 0, 93, h, 0, '#111f32c9')
    for (let i = Math.floor(n / delta) - 5; i < Math.floor(n / delta) + 7; i++) {
      if (i < 0) continue
      const y = cy + (n / delta - i) * 32
      text(i * delta, x + 46, y, 17, W)
      line(x + (left ? 82 : 0), y, x + (left ? 93 : 11), y)
      line(x + (left ? 88 : 0), y + 16, x + (left ? 93 : 5), y + 16)
    }
    rect(x, cy - 19, 93, 38, 3, '#030910', W)
    text(Math.round(n), x + 46, cy, 26, W, 'center', 720)
  }
  rect(0, 0, width, 26, 0, night)
  text(airliner ? 'IAS KT' : 'KT', 46, 13, 16, sky)
  if (airliner) {
    const y = clamp(cy + (speed - airliner.speed) * 3.2, 34, 191)
    const selected = airliner.autothrust ? mint : sky
    line(93, y, 103, y - 7, selected, 3)
    line(93, y, 103, y + 7, selected, 3)
  }
  text('FT', width - 46, 13, 16, sky)
  text(settings.assist ? 'STAB' : 'MAN', 125, 13, 16, mint)
  text('HDG  ' + pad(f.heading * DEG) + '°', cx, 13, 17, W)
  text(airliner ? (airliner.autothrust ? 'A/THR' : 'MAN') : 'VFR', 313, 13, 16, mint)
  rect(0, 201, width, 61, 0, '#081525ef')
  const heading = f.heading * DEG
  for (let i = Math.floor(heading / 5) * 5 - 50; i <= heading + 50; i += 5) {
    const x = cx + (i - heading) * 4.1
    line(x, 203, x, i % 10 ? 209 : 214, silver, 1.6)
    if (!(i % 10)) text({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[(i + 360) % 360] || pad(i), x, 223, 15)
  }
  line(cx, 201, cx, 218, amber, 4)
  if (route?.visible && !route.result && !route.taxi) {
    const { direction, altitude, side } = route.guidance(f)
    // A magenta heading bug and altitude bug, clamped to the tape edges.
    const x = cx + clamp(angle(direction - f.heading) * DEG * 4.1, -207, 207)
    const y = clamp(cy + (f.pos[1] - altitude) * 3.28084 * 0.32, 35, 193)
    const bug = (x, y) => {
      c.save()
      c.translate(x, y)
      c.rotate(PI / 4)
      rect(-5, -5, 10, 10, 0, '#fd5df3', '#300739')
      c.restore()
    }
    bug(x, 207)
    bug(width - 93, y)
    if (route.plan ? route.final : route.index >= 4) {
      rect(cx - 64, 172, 128, 23, 5, '#0a101cb0')
      for (let i = -2; i <= 2; i++) disk(cx + 25 * i, 183, i ? 2 : 4, W)
      bug(cx - clamp(side * 0.8, -56, 56), 183)
      if (f.gearPos < 0.96) {
        rect(cx - 42, 48, 84, 23, 4, '#981714')
        text('GEAR', cx, 59, 16, W)
      }
    }
  }
  rect(0, 236, width, 26, 0, '#05101a')
  text('AGL  ' + Math.round((f.pos[1] - f.ground) * 3.28084) + ' FT', 12, 249, 16, sky, 'left')
  text('V/S   ' + Math.round(f.vs * 196.85) + ' FT/MIN', width - 12, 249, 16, mint, 'right')
  c.restore()
}

function engine(c, app) {
  const { flight: f, settings } = app
  const s = f.systems
  const { rect, text, line } = tools(c)
  rect(0, 0, 119, 261, 4, '#0b1621')
  text(clock(settings.hour) + ' LT', 59, 14, 16, sky)
  const entries = [
    ['PWR', Math.round(s.power * 100), '%', s.power],
    ['RPM', Math.round(s.tbm.rpm), '', s.tbm.rpm / 1925],
    ['ITT', Math.round(s.temperature), '°C', s.temperature / 850],
    ['FUEL', Math.round(s.tank), ' L', s.tank / s.capacity],
  ]
  for (let i = 0; i < entries.length; i++) {
    const [name, n, unit, t] = entries[i],
      y = 41 + i * 56
    text(name, 11, y, 14, silver, 'left')
    text(n + unit, 108, y + 17, 19, W, 'right')
    line(12, y + 33, 106, y + 33, '#36495b', 6)
    line(12, y + 33, 12 + 94 * t, y + 33, mint, 6)
    line(12 + 94 * t, y + 25, 12 + 94 * t, y + 39, W, 2)
  }
}
function substrate(c, sys) {
  const spec = sys.spec
  const { rect, text, line } = tools(c)
  const g = c.createLinearGradient(0, 0, 0, 526)
  for (const [n, col] of [
    [0, '#11151a'],
    [0.13, '#393e43'],
    [0.68, '#272d31'],
    [1, '#1a1d21'],
  ])
    g.addColorStop(n, col)
  rect(0, 0, panelWidth, panelHeight, 0, g)
  const tile = document.createElement('canvas')
  tile.width = tile.height = 128
  const tc = tile.getContext('2d')
  let seed = 53
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) | 0
    return (seed >>> 0) / 4294967296
  }
  for (let i = 0; i < 650; i++) {
    tc.fillStyle = i % 2 ? '#ffffff0b' : '#00000013'
    tc.fillRect(random() * 128, random() * 128, 1.3, 0.9)
  }
  const pat = c.createPattern(tile, 'repeat')
  if (pat) {
    c.fillStyle = pat
    c.fillRect(0, 0, panelWidth, panelHeight)
  }
  tbmPlate(c, tools(c))
  rect(18, 368, 1404, 141, 13, '#14181d', '#4c5257')
  rect(142, 378, 1150, 120, 6, '#272c31', '#050606')
  for (let i = 1; i < 10; i++) {
    const x = switchX(i) - 57
    line(x, 384, x, 492, '#0b0e11', 2)
    line(x + 1, 384, x + 1, 492, '#464c52', 0.9)
  }
  rect(33, 391, 95, 85, 6, '#080b0e', '#818688')
  text(spec.reg, 80, 414, 18, W)
  text('TBM', 80, 439, 13, silver)
  text('960', 80, 456, 12, silver)
  rect(1308, 385, 99, 106, 7, '#0c0f14', '#595e64')
  text('RANGE', 1357, 402, 15, silver)
  text('−           +', 1357, 461, 17, W)
  for (let i = 0; i < 10; i++) {
    const x = switchX(i)
    if (!sys.has(switches[i][0])) {
      rect(x - 45, 393, 90, 86, 5, '#10161c', '#3e454e')
      for (let j = 0; j < 7; j++) line(x - 31, 410 + j * 8, x + 31, 410 + j * 8, '#30383e', 3)
      continue
    }
    text(switches[i][1], x, 398, 19, W)
    const on = ['2', '7'].includes(switches[i][3])
    if (on) line(x - 18, 413, x + 18, 413, '#808792', 1)
  }
}
export class CockpitDisplay {
  constructor() {
    this.canvas = document.createElement('canvas')
    this.canvas.width = panelWidth
    this.canvas.height = panelHeight
    this.fleet = null
    this.citation = null
    this.skyhawk = null
    this.ctx = this.canvas.getContext('2d', { alpha: false })
    this.plate = document.createElement('canvas')
    this.plate.width = panelWidth
    this.plate.height = panelHeight
    this.plateFor = null
    this.maps = new Map()
    document.fonts.ready.then(() => {
      this.plateFor = null
    })
  }
  map(c, app) {
    const { world, flight: f } = app
    const [lon, lat] = world.grid.geo(f.pos),
      z = f.systems.mapZoom,
      d = step(z)
    const { rect, text, disk, line } = tools(c)
    c.save()
    const w = 313,
      h = 261
    rect(0, 0, w, h, 4, '#152830')
    c.clip()
    const cx = w / 2,
      cy = h / 2,
      sx = 293 * Math.cos(lat * RAD),
      sy = 293
    const u = (lon + 180) / d,
      v = (90 - lat) / d
    for (let i = Math.floor(u - cx / sx); i <= Math.floor(u + cx / sx); i++) {
      for (let j = Math.floor(v - cy / sy); j <= Math.floor(v + cy / sy); j++) {
        const key = [z, i, j].join('/')
        if (!this.maps.has(key) && !world.blocked) {
          const maps = this.maps
          maps.set(key, null)
          request(photoURL(z, i, j, 'pixelkarte-farbe'))
            .then((r) => r.blob())
            .then((b) => createImageBitmap(b))
            .then((img) => {
              if (maps.has(key)) maps.set(key, img)
              else img.close()
            })
            .catch(() => setTimeout(() => maps.delete(key), 30000))
          if (maps.size > 48) {
            const old = maps.keys().next().value
            maps.get(old)?.close()
            maps.delete(old)
          }
        }
        const tile = this.maps.get(key)
        if (tile) c.drawImage(tile, cx + (i - u) * sx, cy + (j - v) * sy, sx + 0.5, sy + 0.5)
      }
    }
    rect(0, 0, w, h, 0, '#02163329')
    const code = app.circuit?.plan?.to ?? app.place.airport,
      [, num, lng, lt] = airports[code]
    const direct = f.systems?.fms?.direct
    const [toLon, toLat] = direct ? world.grid.geo([direct.x, 0, direct.z]) : [lng, lt]
    const tx = cx + ((toLon - lon) / d) * sx,
      ty = cy + ((lat - toLat) / d) * sy
    const route = !direct && app.circuit?.visible && !app.circuit.result ? app.circuit : null
    if (route) {
      const points = route.points.map((p) => {
        const [x, y] = world.grid.geo([p.x, 0, p.z])
        return [cx + ((x - lon) / d) * sx, cy + ((lat - y) / d) * sy]
      })
      c.setLineDash([6, 4])
      points.forEach(([x, y], i) => {
        if (!route.plan || i < points.length - 1)
          line(
            x,
            y,
            .../** @type {[number, number]} */ (points[(i + 1) % points.length]),
            '#152044',
            2.7,
          )
      })
      c.setLineDash([])
      if (route.index !== points.length - 1 || route.guidance(f).distance > 0)
        line(cx, cy, .../** @type {[number, number]} */ (points[route.index]), '#ab006a', 4)
      points.forEach(([x, y], i) => {
        disk(x, y, 10, W)
        disk(x, y, 8.5, i === route.index ? '#ab006a' : '#122338')
        text(i + 1, x, y, 13)
      })
    } else {
      line(cx, cy, tx, ty, '#781274', 3.3)
      disk(tx, ty, 8, '#790570')
      disk(tx, ty, 4, W)
    }
    c.save()
    c.translate(cx, cy)
    c.rotate(f.heading)
    c.beginPath()
    for (const [x, y] of [
      [0, -21],
      [3, -16],
      [3, -4],
      [17, 4],
      [17, 8],
      [3, 5],
      [2, 14],
      [7, 18],
      [7, 20],
      [0, 18],
      [-7, 20],
      [-7, 18],
      [-2, 14],
      [-3, 5],
      [-17, 8],
      [-17, 4],
      [-3, -4],
      [-3, -16],
    ])
      c.lineTo(x, y)
    c.closePath()
    c.fillStyle = '#152338'
    c.fill()
    c.strokeStyle = W
    c.lineWidth = 2
    c.stroke()
    c.restore()
    rect(0, 0, w, 27, 0, '#061721ef')
    text(
      direct
        ? 'D → ' + direct.label.slice(0, 18)
        : route
          ? route.index + 1 + '  ' + route.target.label
          : code + '  /  RWY ' + num,
      9,
      13,
      16,
      W,
      'left',
    )
    const dist = direct
      ? f.systems.fms.distance / 1000
      : route
        ? route.guidance(f).distance
        : (Math.hypot(tx - cx, ty - cy) / sy) * d * 111.15
    text(dist.toFixed(1) + ' km', w - 9, 13, 16, sky, 'right')
    rect(0, h - 26, w, 26, 0, '#071420f5')
    text('N ↑', 10, h - 13, 16, W, 'left')
    text(lat.toFixed(3) + '° N    ' + lon.toFixed(3) + '° E', w - 9, h - 13, 15, sky, 'right')
    c.restore()
  }
  update(app, hover) {
    const c = this.ctx,
      f = app.flight,
      s = f.systems
    if (s.fleet) {
      this.fleet ??= new FleetDisplay(tools, flightDisplay, (ctx, sim) => this.map(ctx, sim))
      return this.fleet.update(app, hover)
    }
    if (s.cj4) {
      this.citation ??= new CitationDisplay(tools)
      return this.citation.update(app, hover)
    }
    if (s.c172) {
      this.skyhawk ??= new SkyhawkDisplay()
      return this.skyhawk.update(app, hover)
    }
    const { rect, text, disk } = tools(c)
    if (this.plateFor !== f.spec.id) {
      substrate(this.plate.getContext('2d'), s)
      this.plateFor = f.spec.id
    }
    c.drawImage(this.plate, 0, 0)
    if (s.panel) rect(0, 0, panelWidth, panelHeight, 0, '#ed852521')
    tbmDisplay(c, app, hover, tools(c), flightDisplay, engine, () => this.map(c, app))
    const glow = !!app.settings?.quality && !app.settings?.touch
    for (let i = 0; i < 10; i++) {
      const [id] = switches[i]
      if (!s.has(id)) continue
      const x = switchX(i),
        on = s.active(id, f)
      const color = id === 'parking' ? '#ffaa3f' : id === 'engine' && !s.running ? '#ffa232' : mint
      if (hover === id) rect(x - 51, 380, 102, 116, 5, '#74ceff27', sky)
      const led = on && s.master
      if (led && glow) {
        c.shadowBlur = 7
        c.shadowColor = color
      }
      disk(x + 34, 435, 5.5, led ? color : '#0a1114')
      if (led && glow) c.shadowBlur = 0
      const value =
        id === 'flaps'
          ? String(f.flaps)
          : id === 'gear'
            ? Math.abs(f.gearPos - Number(f.gear)) > 0.04
              ? '…'
              : on
                ? 'DOWN'
                : 'UP'
            : id === 'engine'
              ? s.running
                ? 'RUN'
                : on
                  ? 'START'
                  : 'OFF'
              : on
                ? 'ON'
                : 'OFF'
      text(value, x + (i < 5 ? 20 : -20), 481, 15, led ? color : silver)
    }
    if (hover === 'range') rect(1308, 385, 99, 106, 7, '#74ceff1d', sky)
    return this.canvas
  }
}
