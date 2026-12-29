import { Shape } from '../aircraft/aircraft.js'
import { texture } from '../engine/gl.js'
import { fleetPanel } from '../aircraft/fleet-panel.js'
import { add, modelMatrix, orient, RAD, clamp, PI } from '../engine/math.js'
import { bearing, course, ranges } from './fms.js'

const pale = '#dfe9f1',
  dim = '#91aab8',
  cyan = '#69dcf6',
  green = '#68efb0',
  amber = '#ffc264',
  magenta = '#f390ed'
const width = 960,
  height = 704
const nm = (m) => m / 1852
const nmText = (m) => nm(m).toFixed(m > 185200 ? 0 : 1)
const minutes = (s) =>
  s == null
    ? '– – : – –'
    : String(Math.floor(s / 3600)).padStart(2, '0') +
      ':' +
      String(Math.floor(s / 60) % 60).padStart(2, '0')
const tabs = [
  ['near', 'Flugplätze'],
  ['sites', 'Orte'],
  ['legs', 'Etappen'],
  ['data', 'Daten'],
]
function drawChart(c, app, hover, keys) {
  const f = app.flight,
    s = f.systems,
    n = s.fms
  const rect = (x, y, w, h, col, border, r = 5) => {
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    c.fillStyle = col
    c.fill()
    if (border) {
      c.lineWidth = 1.25
      c.strokeStyle = border
      c.stroke()
    }
  }
  const text = (label, x, y, size = 19, color = pale, align = 'center', weight = 610, max = 900) => {
    c.font = weight + ' ' + size + 'px "Inter Variable", Arial, sans-serif'
    c.textBaseline = 'middle'
    c.textAlign = align
    c.fillStyle = color
    c.fillText(String(label), x, y, max)
  }
  const line = (x, y, a, b, col = dim, w = 1.5) => {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(a, b)
    c.strokeStyle = col
    c.lineWidth = w
    c.stroke()
  }
  const circle = (x, y, r, col, w = 1.5) => {
    c.beginPath()
    c.arc(x, y, r, 0, PI * 2)
    c.strokeStyle = col
    c.lineWidth = w
    c.stroke()
  }
  const key = (id, label, x, y, w, h, on = false, tint = cyan, active = true) => {
    if (active) keys.push(['fms-' + id, x, y, w, h])
    const over = hover === 'fms-' + id && active
    rect(x, y, w, h, over ? '#24516a' : on ? '#16394c' : '#152635', over ? pale : on ? tint : '#334754')
    text(
      label,
      x + w / 2,
      y + h / 2,
      h > 45 ? 20 : 18,
      !active ? '#677888' : on || over ? tint : pale,
      'center',
      610,
      w - 17,
    )
  }
  c.fillStyle = '#071019'
  c.fillRect(0, 0, width, height)
  rect(0, 0, width, 59, '#15232e', null, 0)
  text('NAV', 21, 30, 23, cyan, 'left', 780)
  line(91, 12, 91, 46, '#476674')
  text(f.spec.reg, 109, 30, 20, pale, 'left')
  text(f.spec.name, 236, 30, 18, dim, 'left', 530, 340)
  text(s.screens ? 'GNSS   •   SIM' : 'AVIONIK AUS', 814, 30, 17, s.screens ? green : amber, 'right')
  key('close', '×   0', 855, 8, 87, 43)
  if (!s.screens) {
    text('Keine Verbindung zur Avionik', 480, 344, 29, amber)
    text('Bordnetz und Avionik einschalten', 480, 394, 21, dim)
    return
  }
  const target = n.active,
    selected = n.selected
  const stats = [
    [
      23,
      n.direct ? 'DIREKT' : n.legs.length ? 'AKTIVE ETAPPE' : 'STARTPLATZ',
      target.label,
      magenta,
      220,
    ],
    [264, 'PEILUNG', course(n.brg), pale, 125],
    [413, 'DISTANZ', nmText(n.distance) + ' NM', pale, 172],
    [610, 'TRACK', n.track == null ? '– – –' : course(n.track), cyan, 116],
    [747, 'GS', Math.round(nm(n.gs) * 3600) + ' KT', cyan, 163],
  ]
  for (const [x, k, v, col, w] of stats) {
    text(k, x, 84, 15, dim, 'left', 700)
    text(v, x, 118, 29, col, 'left', 680, w)
  }
  rect(18, 151, 478, 430, '#0b1b24', '#304652', 9)
  c.save()
  c.clip()
  const cx = 257,
    cy = 366
  const range = ranges[n.range]
  const scale = 184 / (1852 * range)
  const mapAngle = n.north ? 0 : f.heading,
    cos = Math.cos(mapAngle),
    sin = Math.sin(mapAngle)
  function screen(pt) {
    const x = pt.x - f.pos[0],
      z = pt.z - f.pos[2]
    return [cx + scale * (x * cos + z * sin), cy + scale * (z * cos - x * sin)]
  }
  // Airspace-independent route schematic. No tile service or hidden
  // geolocation requests are made for the cockpit navigation page.
  for (let i = 0; i <= 10; i++) {
    line(cx - 245 + i * 49, 151, cx - 245 + i * 49, 581, '#172b36', 1)
    line(18, cy - 245 + i * 49, 496, cy - 245 + i * 49, '#172b36', 1)
  }
  c.setLineDash([5, 6])
  circle(cx, cy, 92, '#385464')
  c.setLineDash([])
  circle(cx, cy, 184, '#547180')
  for (let k = 0; k < 36; k++) {
    const a = (k * PI) / 18 - mapAngle,
      x = Math.sin(a),
      y = -Math.cos(a)
    line(
      cx + 184 * x,
      cy + 184 * y,
      cx + (k % 3 ? 178 : 173) * x,
      cy + (k % 3 ? 178 : 173) * y,
      k % 3 ? '#48616c' : dim,
    )
    if (k % 9 === 0) text(['N', 'E', 'S', 'W'][k / 9], cx + 199 * x, cy + 199 * y, 16, k ? dim : amber)
  }
  const [ax, ay] = screen(n.start),
    [tx, ty] = screen(target)
  if (n.path) {
    for (const [i, q] of n.legs.entries()) {
      const from = screen(n.path.pts[i]),
        to = screen(q)
      line(...from, ...to, '#588193', 2)
      rect(to[0] - 3, to[1] - 3, 6, 6, pale)
    }
  }
  if (selected && selected !== target) {
    c.setLineDash([8, 6])
    const [sx, sy] = screen(selected)
    line(cx, cy, sx, sy, amber, 2)
    c.setLineDash([])
    circle(sx, sy, 10, amber, 2.5)
  }
  line(ax, ay, tx, ty, magenta, 3)
  if (n.vnav?.status === 'PRE-TOD' && n.vnav.todDistM > 0 && n.distance > 100) {
    const frac = clamp(1 - n.vnav.todDistM / Math.max(1, n.distance), 0.05, 0.95)
    const [todX, todY] = screen({
      x: f.pos[0] + (target.x - f.pos[0]) * frac,
      z: f.pos[2] + (target.z - f.pos[2]) * frac,
    })
    if (todX > 22 && todX < 492 && todY > 155 && todY < 575) {
      circle(todX, todY, 7, '#68efb0', 2.5)
      text('TOD', todX + 12, todY - 10, 14, '#68efb0', 'left', 700)
    }
  }
  if (Math.hypot(tx - cx, ty - cy) > 183) {
    const a = n.brg * RAD - mapAngle
    c.save()
    c.translate(cx + Math.sin(a) * 178, cy - Math.cos(a) * 178)
    c.rotate(a)
    line(-8, 6, 0, -8, magenta, 4)
    line(0, -8, 8, 6, magenta, 4)
    c.restore()
  } else circle(tx, ty, 10, magenta, 3)
  const labels = []
  for (const airport of n.airports) {
    const [x, y] = screen(airport)
    if (x < 10 || x > 498 || y < 143 || y > 586) continue
    const tint = airport === target ? magenta : airport === selected ? amber : cyan
    circle(x, y, 6, tint, 2)
    line(x - 4, y + 4, x + 4, y - 4, tint, 2)
    if (labels.some(([a, b]) => Math.abs(x - a) < 63 && Math.abs(y - b) < 22)) continue
    labels.push([x, y])
    text(airport.label, x, y - 18, 15, tint)
  }
  c.save()
  c.translate(cx, cy)
  c.rotate(f.heading - mapAngle)
  /** @type {Array<[string, number]>} */
  const strokes = [
    ['#061018', 8],
    [pale, 4],
  ]
  for (const [col, w] of strokes) {
    line(0, -17, 0, 15, col, w)
    line(-17, 0, 17, 0, col, w)
    line(-6, 12, 6, 12, col, w)
  }
  c.restore()
  c.restore()
  if (n.vnav?.status === 'DESCENT') {
    text(
      'VNAV ' + n.vnav.vsReqFpm + ' FPM',
      482,
      176,
      14,
      n.vnav.vsReqFpm < -1200 ? amber : cyan,
      'right',
      700,
    )
  }
  key('north', n.north ? 'N ↑' : 'HDG ↑', 28, 161, 89, 38)
  key('minus', '−', 350, 527, 61, 44)
  key('plus', '+', 422, 527, 62, 44)
  text(range + ' NM', 39, 548, 19, pale, 'left')
  tabs.forEach(([page, caption], i) => key(page, caption, 510 + i * 110, 151, 102, 48, page === n.page))
  if (n.page === 'data') {
    const [lon, lat] = app.world.grid.geo(f.pos)
    const t = n.ete
    const eta = t == null ? null : (app.settings.hour * 3600 + f.time + t) % 86400
    const vnav = n.vnav
    const vnavText =
      vnav?.status === 'PRE-TOD'
        ? 'TOD  ' + nmText(vnav.todDistM) + ' NM'
        : vnav?.status === 'DESCENT'
          ? vnav.vsReqFpm + ' FT/MIN'
          : 'ZIELHÖHE OK'
    const vnavColor = vnav?.status === 'DESCENT' && vnav.vsReqFpm < -1200 ? amber : cyan
    const rows = [
      ['Position', lat.toFixed(3) + '° N   ' + lon.toFixed(3) + '° E', cyan],
      ['Gesamtstrecke offen', nmText(n.remaining) + ' NM', cyan],
      ['Restzeit  h:mm', minutes(t), cyan],
      ['Ankunft  LT', minutes(eta), cyan],
      ['Zielhöhe der Etappe', Math.round((target.alt ?? 0) * 3.28084) + ' FT', cyan],
      ['Höhe aktuell', Math.round(f.pos[1] * 3.28084) + ' FT', cyan],
      ['VNAV  3° Profil', vnavText, vnavColor],
      [
        s.capacity ? 'Kraftstoff' : 'Fahrt',
        s.capacity ? Math.round(s.tank) + ' L' : Math.round(f.speed * 3.6) + ' KM/H',
        cyan,
      ],
    ]
    for (const [i, [name, value, col]] of rows.entries()) {
      const y = 224 + i * 44
      text(name, 524, y, 18, dim, 'left', 550)
      text(value, 926, y, 19, col, 'right', 640)
      line(522, y + 20, 928, y + 20, '#233848')
    }
  } else {
    if (!n.list.length) {
      text('Kein Flugplan aktiv', 726, 348, 22, pale)
      text('Wähle ein Ziel unter Flugplätze oder Orte.', 726, 383, 17, dim)
    }
    for (const [i, p] of n.rows.entries()) {
      const x = 510,
        y = 211 + i * 62,
        id = 'fms-row' + i
      const chosen = p === selected,
        over = hover === id
      keys.push([id, x, y, 433, 58])
      rect(
        x,
        y,
        433,
        58,
        over ? '#1d4557' : chosen ? '#2d2b24' : '#10202c',
        over ? cyan : chosen ? amber : '#243745',
      )
      const dx = p.x - f.pos[0],
        dz = p.z - f.pos[2]
      const desc = p.runway
        ? p.name + '  ·  RWY ' + p.runway
        : (p.name ?? 'Etappe ' + (n.offset + i + 1) + '  ·  ' + Math.round(p.alt * 3.28084) + ' FT')
      text(
        p.label,
        x + 14,
        y + 17,
        20,
        chosen ? amber : p === target ? magenta : pale,
        'left',
        700,
        270,
      )
      text(desc, x + 14, y + 41, 16, dim, 'left', 550, 270)
      text(nmText(Math.hypot(dx, dz)) + ' NM', 927, y + 17, 19, pale, 'right')
      text(course(bearing(dx, dz)), 927, y + 41, 17, cyan, 'right')
    }
    text(
      n.list.length ? n.offset + 1 + '–' + (n.offset + n.rows.length) + ' / ' + n.list.length : '–',
      520,
      548,
      18,
      dim,
      'left',
    )
    key('prev', '▲', 759, 526, 86, 45, false, cyan, n.offset > 0)
    key('next', '▼', 856, 526, 86, 45, false, cyan, n.offset + 5 < n.list.length)
  }
  line(19, 592, 942, 592, '#243d4f', 2)
  text('DTK  ' + course(n.dtk), 18, 624, 16, dim, 'left')
  text(
    'XTK  ' + (n.xte > 0 ? 'R ' : n.xte < 0 ? 'L ' : '') + nmText(Math.abs(n.xte)) + ' NM',
    249,
    624,
    16,
    pale,
    'right',
    610,
    135,
  )
  const dev = clamp(n.xte / 3704, -1, 1)
  for (let k = -2; k <= 2; k++) circle(130 + k * 46, 660, k ? 3 : 6, k ? dim : pale)
  line(130 - 92 * dev, 644, 130 - 92 * dev, 676, magenta, 4)
  if (s.c172 || s.cj4) key('hdg', 'HDG SET', 269, 612, 138, 61)
  key('plan', n.legs.length ? 'Flugplan' : 'Startplatz', 422, 612, 164, 61)
  key(
    'direct',
    selected && n.page !== 'data' ? 'D →   ' + selected.label.slice(0, 22) : 'D →',
    600,
    612,
    341,
    61,
    true,
    amber,
    !!selected && n.page !== 'data',
  )
}

function fitting(gl, solid, w, h, tab) {
  const part = new Shape()
  solid(part, [0, 0, -0.002], w + 0.031, h + 0.03, 0.021, 0.012, [0.069, 0.078, 0.091])
  solid(part, [0, 0, -0.0015], w + 0.014, h + 0.014, 0.009, 0.006, [0.28, 0.317, 0.33, 3])
  solid(part, [0, 0, -0.0009], w + 0.01, h + 0.01, 0.008, 0.004, [0.017, 0.02, 0.026])
  for (const side of [-1, 1])
    for (const vertical of [-1, 1]) {
      const x = side * (w * 0.5 + 0.009),
        y = vertical * (h * 0.5 + 0.0085)
      part.oval([x, y, -0.0013], [0.0023, 0.0023, 0.0009], [0.58, 0.604, 0.63, 3], 10)
      part.tube(
        [x - 0.0014, y - 0.0005, -0.0005],
        [x + 0.0014, y + 0.0005, -0.0005],
        0.00036,
        [0.024, 0.026, 0.03],
        0.00036,
        5,
      )
    }
  if (tab) solid(part, [0, -0.024, -0.01], w + 0.009, 0.017, 0.039, 0.006, [0.104, 0.109, 0.114])
  part.surface(
    1,
    1,
    (u, v) => [(u - 0.5) * w, (0.5 - v) * h, 0],
    [1, 1, 1, 15],
    (u, v) => [u * 2048, v * 2048],
  )
  return part.build(gl)
}
const tabW = 0.106,
  tabH = 0.027
export function navMount(spec) {
  const p = fleetPanel(spec.id)
  if (p) return [p.shift + p.width * p.scale * 0.216, p.top + 0.052, p.z + 0.059]
  if (spec.id === 'sport') return [-0.087, -0.083, -0.687]
  if (spec.id === 'jet') return [0.242, -0.108, -0.846]
  return [0.233, -0.152, -0.722]
}
// The open, hand-held display stays within the viewport as the pilot
// changes seat, viewing angle or zoom. Its unfolded face remains planar.
export function navFrame(aspect) {
  const h = Math.min(0.794, (0.89 * aspect * height) / width)
  const w = (h * width) / height / aspect
  return { w, h, x: 0.895 - w }
}
export function navPick(n, keys, cam, head, ray, spec, x, y) {
  if (n.open) {
    const a = navFrame(cam.aspect)
    const u = ((x - a.x) / a.w + 1) * width * 0.5,
      v = (1 - y / a.h) * height * 0.5
    if (u < -40 || u > width + 40 || v < -40 || v > height + 40) return null
    return (
      keys.find(([, dx, dy, w, h]) => u >= dx && u <= dx + w && v >= dy && v <= dy + h)?.[0] ??
      (keys.length > 1 && u >= 18 && u <= 496 && v >= 151 && v <= 581 ? 'fms-map' : 'fms-surface')
    )
  }
  const [tx, ty, tz] = navMount(spec),
    t = (tz - head[2]) / ray[2]
  if (
    t > 0 &&
    Math.abs(head[0] + t * ray[0] - tx) < 0.066 &&
    Math.abs(head[1] + t * ray[1] - ty) < 0.027
  )
    return 'fms-open'
  return null
}
export class FmsDisplay {
  constructor(gl, solid) {
    this.keys = []
    this.gl = gl
    this.solid = solid
    this.tab = fitting(gl, solid, tabW, tabH, true)
    this.strip = document.createElement('canvas')
    this.strip.width = 424
    this.strip.height = 108
    this.small = texture(gl, this.strip)
  }
  draw(app, shader, cam, head, hover, ts) {
    const gl = this.gl,
      f = app.flight,
      n = f.systems.fms
    const strip = n.direct ? n.active.label.slice(0, 8) + '  ' + course(n.brg) : 'NAV    •    0'
    const status = strip + hover + f.systems.screens
    if (n.open) {
      if (!this.screen) {
        this.panel = fitting(gl, this.solid, 0.384, 0.2816, false)
        this.screen = document.createElement('canvas')
        this.screen.width = width
        this.screen.height = height
        this.large = texture(gl, this.screen)
      }
      gl.bindTexture(gl.TEXTURE_2D, this.large)
      if (
        this.open !== n ||
        this.hover !== hover ||
        this.next <= ts ||
        this.change !== n.change ||
        this.power !== f.systems.screens
      ) {
        this.keys.length = 0
        drawChart(this.screen.getContext('2d', { alpha: false }), app, hover, this.keys)
        this.next = ts + 90
        this.open = n
        this.hover = hover
        this.change = n.change
        this.power = f.systems.screens
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.screen)
        gl.generateMipmap(gl.TEXTURE_2D)
      }
      const area = navFrame(cam.aspect),
        d = 0.22
      const size = (d * cam.tan * area.h) / 0.1408
      shader.set(
        'rotation',
        modelMatrix(cam).map((k) => k * size),
      )
      shader.set('offset', add(head, orient(cam, [d * cam.tan * cam.aspect * area.x, 0, -d])))
      this.panel.draw()
    } else {
      this.open = null
      gl.bindTexture(gl.TEXTURE_2D, this.small)
      if (status !== this.status) {
        const c = this.strip.getContext('2d')
        c.fillStyle = hover === 'fms-open' ? '#274759' : '#0b1722'
        c.fillRect(0, 0, 424, 108)
        c.fillStyle = f.systems.screens ? cyan : '#96a6ad'
        c.font = '700 60px Arial'
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.fillText(f.systems.screens ? strip : 'NAV    •    0', 212, 55, 390)
        this.status = status
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.strip)
        gl.generateMipmap(gl.TEXTURE_2D)
      }
      shader.set('offset', navMount(f.spec))
      this.tab.draw()
    }
  }
}
