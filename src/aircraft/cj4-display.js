import { clamp, angle, DEG, RAD, PI } from '../engine/math.js'
import { airports, ends, clock, pad } from '../flight/data.js'
import {
  width,
  height,
  screens,
  screenW,
  screenH,
  screenY,
  rockers,
  starters,
  buttons,
  knobs,
  isOn,
} from './cj4-layout.js'

const white = '#eff7fc',
  aqua = '#69e2ff',
  lime = '#61f690',
  amber = '#ffb547',
  rose = '#fc64fc',
  red = '#fc5747',
  silver = '#becad5',
  dark = '#050a11',
  band = '#111f31'
const two = (n) => String(Math.floor(n) % 60).padStart(2, '0')
const frequency = (n) => (n / 1000).toFixed(3)
const arrow = (c, x, y, s, col) => {
  c.beginPath()
  c.moveTo(x - s, y)
  c.lineTo(x, y + s)
  c.lineTo(x + s, y)
  c.closePath()
  c.fillStyle = col
  c.fill()
}
const clip = (c, x, y, w, h) => {
  c.save()
  c.beginPath()
  c.rect(x, y, w, h)
  c.clip()
}
function attitude(c, t, app) {
  const f = app.flight,
    j = f.systems.cj4,
    { rect, line, text, arc } = t
  const x = 198,
    y = 110,
    hdg = f.heading * DEG
  const route = app.circuit,
    guide = route?.visible && !route.result && !route.taxi ? route.guidance(f) : null
  const ft = j.altitude(f.pos[1] * 3.28084),
    kt = f.airspeed * 1.94384
  const indicator = f.indicated * 1.94384
  let sky = c._cj4Sky
  if (!sky) {
    sky = c.createLinearGradient(0, -183, 0, 0)
    sky.addColorStop(0, '#062d76')
    sky.addColorStop(0.66, '#1272c7')
    sky.addColorStop(1, '#6abde4')
    c._cj4Sky = sky
  }
  let earth = c._cj4Earth
  if (!earth) {
    earth = c.createLinearGradient(0, 0, 0, 186)
    earth.addColorStop(0, '#9d693d')
    earth.addColorStop(1, '#4a2d23')
    c._cj4Earth = earth
  }
  c.save()
  c.translate(x, y)
  c.rotate(-f.roll)
  c.translate(0, f.pitch * 329)
  rect(-1000, -1500, 2000, 1500, 0, sky)
  rect(-1000, 0, 2000, 1500, 0, earth)
  line(-600, 0, 600, 0, white, 1.9)
  for (let a = -85; a <= 85; a += 2.5) {
    if (!a) continue
    const dy = -a * RAD * 329,
      len = a % 5 ? 9 : a % 10 ? 19 : 35
    line(-len, dy, len, dy, white, 1.5)
    if (!(a % 10)) {
      for (const s of [-1, 1]) {
        text(Math.abs(a), s * 49, dy, 12)
        line(s * len, dy, s * len, dy + Math.sign(a) * 5, white, 1.6)
      }
    }
  }
  c.restore()
  c.save()
  c.translate(x, y)
  for (const a of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) {
    const sn = Math.sin(a * RAD),
      cs = Math.cos(a * RAD),
      r = a % 30 === 0 ? 80 : 74
    line(68 * sn, -68 * cs, r * sn, -r * cs, white, 2)
  }
  arrow(c, 0, -78, 7, white)
  c.save()
  c.rotate(-f.roll)
  arrow(c, 0, -58, -7, white)
  const slip = clamp((f.beta || 0) * 60, -18, 18)
  rect(-7 + slip, -56, 14, 3, 0, white)
  c.restore()
  const p = j.pilot
  if (p.director) {
    const dx = p.rollBar * 80,
      dy = -p.pitchBar * 49
    for (const [tint, thickness] of [
      ['#280636', 5.5],
      [rose, 3],
    ]) {
      line(dx, -43, dx, 43, tint, thickness)
      line(-60, dy, 60, dy, tint, thickness)
    }
  }
  for (const [col, w] of [
    ['#161516', 6],
    [amber, 3],
  ]) {
    for (const s of [-1, 1]) {
      line(s * 76, 0, s * 34, 0, col, w)
      line(s * 34, 0, s * 34, 11, col, w)
      line(s * 18, 8, 0, 0, col, w)
    }
  }
  c.restore()
  const speed = indicator
  for (const left of [true, false]) {
    const origin = left ? 2 : 314,
      w = left ? 65 : 78,
      value = left ? speed : ft,
      unit = left ? 10 : 100,
      tick = left ? 29 : 22
    clip(c, origin, 23, w, 166)
    rect(origin, 20, w, 170, 0, '#06182bbc')
    for (let i = Math.floor(value / unit) - 5; i < Math.floor(value / unit) + 6; i++) {
      if (i < 0) continue
      const yy = y + (value / unit - i) * tick
      if (left && i === Math.floor((f.spec.stall * 1.944) / 10)) {
        line(62, yy, 62, 191, red, 5)
      }
      line(origin + (left ? w - 8 : 0), yy, origin + (left ? w : 9), yy, white, 1.7)
      line(
        origin + (left ? w - 4 : 0),
        yy + tick / 2,
        origin + (left ? w : 4),
        yy + tick / 2,
        white,
        1.3,
      )
      text(i * unit, origin + w * 0.5 + (left ? -4 : 4), yy, 15, white)
    }
    if (!left) {
      for (const [target, colour] of [
        [j.alt, aqua],
        [guide?.altitude * 3.28084, rose],
      ])
        if (Number.isFinite(target)) {
          const yy = clamp(y + ((ft - target) * tick) / unit, 29, 183)
          c.save()
          c.translate(origin, yy)
          c.rotate(-PI / 2)
          arrow(c, 0, 0, 7, colour)
          c.restore()
        }
    }
    c.restore()
    rect(origin + 1, y - 15, w - 1, 30, 2, dark, white)
    text(Math.round(value), origin + w / 2, y + 1, left ? 23 : 19, white, 'center', 710)
  }
  rect(392, 23, 38, 167, 0, '#0a1423bd')
  const vs = f.vs * 196.85
  for (let k = -3; k <= 3; k++) {
    const yy = y - k * 21
    line(394, yy, 399, yy, white)
    if (k) text(Math.abs(k), 407, yy, 11)
  }
  line(425, y, 394, y - clamp(vs * 0.021, -73, 73), lime, 2.6)
  rect(0, 0, 430, 23, 0, band)
  text('IAS', 32, 12, 13, aqua)
  text(
    p.enabled
      ? 'AP'
      : p.flash > 0
        ? 'AP OFF'
        : p.director
          ? 'FD'
          : app.settings.assist
            ? 'STAB'
            : 'MAN',
    94,
    12,
    14,
    !p.enabled && p.flash > 0 ? amber : lime,
  )
  if (p.director) {
    line(128, 4, 128, 19, silver)
    text(p.heading ? 'HDG' : 'ROL', 153, 12, 13, lime)
    line(181, 4, 181, 19, silver)
    text(
      p.mode === 'ALT' ? 'ALT ' + Math.round(p.altitude) : 'VS ' + (p.vs >= 0 ? '+' : '') + p.vs,
      231,
      12,
      13,
      lime,
    )
    if (p.armed) text('ALTS', 293, 12, 11.5, white)
    rect(68, 24, 88, 17, 1, '#071324b3')
    text('HDG  ' + pad(j.hdg) + '°', 112, 33, 13, aqua)
  } else text('HDG  ' + pad(j.hdg) + '°', 201, 12, 14, aqua)
  text('ALT  ' + j.alt + ' FT', 368, 12, 14, aqua)
  // Heading arc beneath the attitude ball. The blue and magenta course
  // marks are independent of any autopilot.
  rect(0, 189, 430, 63, 0, '#06101de8')
  const radius = 232,
    cy = 439
  arc(x, cy, radius, PI * 1.3, PI * 1.7, silver, 1.4)
  for (let i = Math.floor(hdg / 5) * 5 - 40; i < hdg + 40; i += 5) {
    const a = (i - hdg) * RAD,
      sn = Math.sin(a),
      cs = Math.cos(a),
      d = i % 10 ? 4 : 9
    line(x + radius * sn, cy - radius * cs, x + (radius - d) * sn, cy - (radius - d) * cs, white, 1.5)
    const label = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[(i + 360) % 360] || pad(i)
    if (!(i % 10)) text(label, x + (radius - 20) * sn, cy - (radius - 20) * cs, 13)
  }
  for (const [direction, col] of [
    [j.hdg * RAD, aqua],
    [f.systems.fms?.direct ? f.systems.fms.brg * RAD : guide?.direction, rose],
  ]) {
    if (direction === undefined) continue
    const a = clamp(angle(direction - f.heading), -0.49, 0.49)
    arrow(c, x + radius * Math.sin(a), cy - radius * Math.cos(a) - 8, 7, col)
  }
  rect(x - 25, 189, 50, 19, 3, dark, white)
  text(pad(hdg) + '°', x, 199, 15)
  text('TAS ' + Math.round(kt), 7, 201, 13, aqua, 'left')
  text(
    'RA  ' + Math.round(Math.max(0, f.pos[1] - f.ground - f.spec.clearance) * 3.28),
    7,
    218,
    13,
    white,
    'left',
  )
  text(j.baro + ' HPA', 422, 201, 13, aqua, 'right')
  text(Math.round(vs / 10) * 10 + ' FPM', 422, 218, 13, lime, 'right')
  if (f.stall || (guide && f.gearPos < 0.96 && (route.plan ? route.final : route.index >= 4))) {
    rect(x - 40, 142, 80, 23, 2, '#c42218')
    text(f.stall ? 'STALL' : 'GEAR', x, 154, 16)
  }
}
function engine(c, t, app) {
  const f = app.flight,
    s = f.systems,
    j = s.cj4,
    { rect, line, text, arc, disk } = t
  rect(0, 0, 430, 252, 0, dark)
  rect(0, 0, 430, 23, 0, band)
  text('ENG 1', 53, 12, 14)
  text('N1   %', 215, 12, 14, aqua)
  text('ENG 2', 376, 12, 14)
  const state = { off: 'OFF', crank: 'CRANK', light: 'IGN', accel: 'ACCEL', run: 'RUN' }
  for (const [i, e] of j.engines.entries()) {
    const x = i ? 340 : 90,
      y = 96
    const a = PI * 0.845,
      b = PI * 1.31
    const current = a + b * clamp(e.n1 / 105)
    arc(x, y, 58, a, a + b, '#33526c', 5)
    arc(x, y, 58, a, a + b * 0.956, silver, 1.25)
    arc(x, y, 59, a + b * 0.956, a + b, red, 4)
    arc(x, y, 54, a, current, '#1f986a', 4)
    for (let k = 0; k <= 10; k++) {
      const r = a + (b * k) / 10.5,
        sn = Math.sin(r),
        cs = Math.cos(r)
      line(
        x + cs * 58,
        y + sn * 58,
        x + cs * (k % 2 === 0 ? 49 : 54),
        y + sn * (k % 2 === 0 ? 49 : 54),
        white,
        1,
      )
      if (!(k % 2)) text(k * 10, x + cs * 39, y + sn * 39, 10, silver)
    }
    line(x, y, x + 56 * Math.cos(current), y + 56 * Math.sin(current), white, 2.2)
    disk(x, y, 3, silver)
    const color = e.state === 'off' ? silver : e.state === 'run' ? lime : amber
    rect(x - 28, 96, 56, 24, 1, '#0b1620', '#31475b')
    text(e.n1.toFixed(1), x, 109, 20, color)
    text(state[e.state], x + (i ? 64 : -64), 33, 12, color)
    const rows = [
      [e.itt, 850, 0],
      [e.n2, 103, 1],
      [e.oil, 100, 0],
      [e.ff, 450, 0],
    ]
    rows.forEach(([v, max, dp], k) => {
      const yy = 140 + k * 22,
        delta = i ? 1 : -1,
        base = 215 + delta * 56
      line(base, yy, base + delta * 82, yy, '#243746', 6)
      line(base, yy, base + delta * clamp(v / max) * 82, yy, v > max ? red : '#4ad38d', 6)
      if (!k) line(base + delta * 78, yy - 5, base + delta * 78, yy + 5, red, 2)
      text(v.toFixed(dp), 215 + delta * 170, yy, 17, v > max ? red : color)
    })
  }
  for (const [k, name] of ['ITT  °C', 'N2   %', 'OIL  PSI', 'FF   L/H'].entries())
    text(name, 215, 140 + 22 * k, 13, silver)
  const alert = s.parking
    ? 'PARK BRK'
    : s.tank < s.capacity * 0.1
      ? 'FUEL LOW'
      : j.engines.some((e) => e.state !== 'run')
        ? 'ENG OFF'
        : ''
  rect(166, 39, 98, 68, 3, '#0c1825', '#2c3e53')
  text('FUEL   L', 215, 53, 12, aqua)
  text(Math.floor(s.tank), 215, 75, 20, white)
  text(j.volts.toFixed(1) + ' V', 215, 95, 13, j.amps < 0 ? amber : lime)
  rect(0, 224, 430, 28, 0, band)
  text('FLAPS  ' + s.flapPosition.toFixed(0), 16, 238, 14, white, 'left')
  text(alert || (s.screens ? 'AVIONICS' : 'BATTERY'), 215, 238, 14, alert ? amber : lime)
  text(
    'GEAR  ' + (f.gearPos > 0.96 ? 'DN' : f.gearPos < 0.04 ? 'UP' : '↕'),
    413,
    238,
    14,
    f.gearPos > 0.96 ? lime : white,
    'right',
  )
}
function map(c, t, app) {
  const f = app.flight,
    grid = app.world.grid,
    route = app.circuit
  const { rect, line, text, disk, arc } = t
  const d = 24 * 2 ** (11 - f.systems.mapZoom),
    scale = 103 / d / 1000
  const direct = f.systems.fms?.direct
  const target = !direct && route?.visible && !route.result && !route.taxi ? route : null
  const airport = route?.plan?.to ?? app.place.airport,
    origin = airports[airport]
  const [px, , pz] = grid.pos(origin[2], origin[3])
  const g = direct
    ? { direction: f.systems.fms.brg * RAD, distance: f.systems.fms.distance }
    : target
      ? target.guidance(f)
      : {
          direction: Math.atan2(px - f.pos[0], f.pos[2] - pz),
          distance: Math.hypot(px - f.pos[0], pz - f.pos[2]),
        }
  const project = (x, z) => [215 + (x - f.pos[0]) * scale, 125 + (z - f.pos[2]) * scale]
  rect(0, 0, 430, 252, 0, '#08131c')
  clip(c, 0, 23, 430, 205)
  const center = project(0, 0)
  for (let i = -5; i <= 5; i++) {
    const x = (center[0] % 51.5) + i * 51.5 + 154.5,
      y = (center[1] % 51.5) + i * 51.5 + 51.5
    line(x, 23, x, 224, '#16313a', 0.8)
    line(0, y, 430, y, '#16313a', 0.8)
  }
  for (const radius of [51.5, 103]) {
    arc(215, 125, radius, 0, PI * 2, '#537583', 1)
    text((d * radius) / 103, 226 + radius, 125, 12, silver)
  }
  for (let i = 0; i < 36; i++) {
    const x = Math.sin((i * PI) / 18),
      z = -Math.cos((i * PI) / 18)
    line(215 + 98 * x, 125 + 98 * z, 215 + 103 * x, 125 + 103 * z, silver, 1)
  }
  if (target) {
    const pts = target.points.map((p) => project(p.x, p.z))
    pts.forEach(([x, y], i) => {
      if (i > 0) line(...pts[i - 1], x, y, silver, 1.7)
      disk(x, y, 4, i === target.index ? rose : white)
    })
  }
  line(
    215,
    125,
    215 + g.distance * Math.sin(g.direction) * scale,
    125 - g.distance * Math.cos(g.direction) * scale,
    rose,
    2.1,
  )
  for (const [code, [, number, lon, lat, heading]] of Object.entries(airports)) {
    const [x, , z] = grid.pos(lon, lat),
      [u, v] = project(x, z)
    if (u < -30 || u > 460 || v < 7 || v > 240) continue
    const [ex, , ez] = grid.pos(ends[code][0], ends[code][1])
    const [tx, ty] = project(ex, ez)
    if (Math.hypot(tx - u, ty - v) > 15) {
      const sx = tx - u,
        sy = ty - v
      c.setLineDash([4, 4])
      line(u - 1.6 * sx, v - 1.6 * sy, tx + 1.6 * sx, ty + 1.6 * sy, '#587994', 1.4)
      c.setLineDash([])
      line(u, v, tx, ty, white, 6)
      line(u, v, tx, ty, '#244665', 3)
      text(number, tx + 13, ty, 12, white)
    } else {
      arc(u, v, 7, 0, PI * 2, aqua, 1.5)
      const a = Number(heading) * RAD,
        dx = 6 * Math.sin(a),
        dy = 6 * Math.cos(a)
      line(u - dx, v + dy, u + dx, v - dy, aqua, 2)
    }
    const offset = Math.hypot(u - 215, v - 125) < 24 ? -69 : 12
    rect(u + offset - 2, v - 8, 44, 16, 2, dark)
    text(code, u + offset, v, 13, aqua, 'left')
  }
  for (const [course, color] of [
    [f.heading, white],
    [f.systems.cj4.hdg * RAD, aqua],
  ]) {
    c.save()
    c.translate(215, 125)
    c.rotate(course)
    if (color === white) {
      c.setLineDash([5, 4])
      line(0, -12, 0, -98, white, 1.3)
      c.setLineDash([])
    }
    arrow(c, 0, -97, -6, color)
    c.restore()
  }
  c.save()
  c.translate(215, 125)
  c.rotate(f.heading)
  for (const [col, w] of [
    [dark, 5],
    [white, 2.7],
  ]) {
    line(0, -13, 0, 11, col, w)
    line(-12, 2, 0, -2, col, w)
    line(12, 2, 0, -2, col, w)
    line(-5, 10, 5, 10, col, w)
  }
  c.restore()
  text('N ↑', 24, 41, 14)
  c.restore()
  rect(0, 0, 430, 23, 0, band)
  text(
    'FMS  ' +
      (direct
        ? 'D → ' + direct.label.slice(0, 16)
        : target
          ? String(target.target.label).slice(0, 21)
          : airport + '  RWY ' + origin[1]),
    10,
    12,
    14,
    rose,
    'left',
  )
  text('BRG  ' + pad(g.direction * DEG) + '°', 280, 12, 14, white)
  text((g.distance / 1000).toFixed(1) + ' km', 420, 12, 14, white, 'right')
  const [lon, lat] = grid.geo(f.pos)
  rect(0, 226, 430, 26, 0, band)
  text('RNG   ' + d + ' km', 12, 239, 14, aqua, 'left')
  text(lat.toFixed(3) + '° N     ' + lon.toFixed(3) + '° E', 418, 239, 14, white, 'right')
}
function bus(t, s) {
  const j = s.cj4,
    { rect, line, text } = t
  rect(0, 0, 430, 252, 0, dark)
  rect(0, 0, 430, 23, 0, band)
  text('D C    S Y S T E M', 215, 12, 13, aqua)
  line(70, 112, 360, 112, lime, 3)
  for (const [k, e] of j.engines.entries()) {
    const x = 70 + 290 * k,
      color = e.generating ? lime : amber
    rect(x - 55, 35, 110, 52, 4, band, color)
    text((k ? 'R' : 'L') + '  GEN', x, 49, 14)
    text(e.generating ? 'ONLINE' : e.generator ? 'ARMED' : 'OFF', x, 71, 15, color)
    if (e.generating) line(x, 87, x, 112, color, 3)
  }
  text('MAIN  BUS', 215, 72, 14, aqua)
  text(j.volts.toFixed(1) + ' V   /   ' + j.load + ' A', 215, 93, 17, white)
  line(215, 112, 215, 140, lime, 3)
  rect(135, 140, 160, 42, 3, band, silver)
  text('BAT ' + Math.round(100 * j.charge) + ' %', 215, 152, 14)
  text((j.amps > 0 ? '+' : '') + j.amps.toFixed(1) + ' A', 215, 170, 13, j.amps < 0 ? amber : lime)
  const flow = j.engines.reduce((t, e) => t + e.ff, 0)
  rect(0, 196, 430, 56, 0, band)
  text('FUEL LEFT', 12, 211, 13, aqua, 'left')
  text(Math.floor(s.tank) + ' L', 12, 235, 16, white, 'left')
  text('BURN', 215, 211, 13, aqua)
  text(Math.round(flow) + ' L/H', 215, 235, 16, white)
  text('ENDURANCE', 418, 211, 13, aqua, 'right')
  text(flow ? (s.tank / flow).toFixed(2) + ' H' : '—', 418, 235, 16, white, 'right')
}
function check(t, app) {
  const f = app.flight,
    s = f.systems,
    { title, items } = app.circuit?.checklist(f) ?? s.checklist(f, app.start === 2)
  const { rect, text } = t
  rect(0, 0, 430, 252, 0, dark)
  rect(0, 0, 430, 29, 0, band)
  text(title, 12, 15, 15, aqua, 'left')
  text(items.filter((row) => row[2]).length + ' / ' + items.length, 419, 15, 15, lime, 'right')
  const next = items.findIndex((row) => !row[2])
  items.slice(0, 9).forEach(([label, , done], k) => {
    const y = 43 + k * 24
    if (next === k) rect(5, y - 11, 420, 22, 3, '#253751')
    text(label, 18, y, 15, done ? silver : white, 'left')
    text(
      done ? 'SET' : next === k ? 'NEXT' : '—',
      416,
      y,
      14,
      done ? lime : next === k ? amber : silver,
      'right',
    )
  })
}
function plate(c, t) {
  const { rect, text, line, disk } = t
  const g = c.createLinearGradient(0, 0, 0, height)
  for (const [k, col] of [
    [0, '#121519'],
    [0.11, '#363a3f'],
    [0.45, '#232830'],
    [0.82, '#383c42'],
    [1, '#26292c'],
  ])
    g.addColorStop(k, col)
  rect(0, 0, width, height, 0, g)
  let seed = 1154
  for (let i = 0; i < 59000; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) | 0
    c.fillStyle = i % 2 ? '#ffffff10' : '#00000020'
    c.fillRect(((seed >>> 16) / 65536) * width, ((seed & 65535) / 65536) * height, 1.1, 0.94)
  }
  for (const [a, b] of [
    [65, 261],
    [267, 380],
    [387, 523],
    [529, 735],
    [746, 962],
    [972, 1122],
    [1133, 1403],
  ])
    rect(a, 4, b - a, 56, 6, '#1d2228', '#47515c')
  for (const [a, b] of [
    [25, 272],
    [281, 515],
    [524, 694],
    [700, 775],
    [782, 868],
    [874, 952],
    [962, 1177],
    [1183, 1453],
  ])
    rect(a, 356, b - a, 85, 7, '#252a30', '#444c54')
  rect(72, 12, 79, 40, 3, '#0d1116', '#485462')
  text('HB-MER', 111, 25, 14)
  text('C J 4', 111, 41, 10, silver)
  for (const [x, y, kind, label] of knobs) {
    const dx = kind === 'range' || kind === 'com' ? 0 : 44
    if (!dx) text(label, x, y - 29, 11, silver)
    if (kind !== 'range') {
      text('−', x - 22, y, 13)
      text('+', x + 20, y, 13)
    }
    for (let i = 0; i < 14; i++) {
      const a = PI * (0.66 + (1.68 * i) / 13)
      disk(x + 19 * Math.cos(a), y + 19 * Math.sin(a), 0.56, silver)
    }
  }
  for (const [x, , name] of rockers) text(name, x, 370, 12)
  text('START', 404, 370, 12, white)
  for (const [x, label] of [
    [737, 'PARK'],
    [822, 'FLAP'],
    [914, 'GEAR'],
  ])
    text(label, x, 369, 12)
  for (let i = 0; i < 4; i++) {
    line(836, 378 + 16 * i, 842, 378 + 16 * i, silver, 1.5)
    text(i, 850, 379 + i * 16, 12)
  }
  text('RADIO', 1285, 369, 10, silver)
  for (const [x, y, , , w] of buttons) rect(x - w * 0.5, y - 13, w, 26, 2, '#343b42', '#69717b')
  for (const [x, w] of [
    [207, 49],
    [336, 40],
    [475, 45],
    [1076, 43],
    [1142, 250],
  ])
    rect(x, 18, w, 29, 3, '#070d13', '#3c424b')
  for (const [x, y, , label] of knobs.slice(0, 4)) {
    text(label, x + 45, y + 18, 10.5, white)
  }
  text('F L I G H T     G U I D A N C E', 852, 12, 9, silver)
}
function controls(t, app, hover) {
  const f = app.flight,
    s = f.systems,
    j = s.cj4,
    { rect, text, line, disk } = t
  for (const [x, id] of rockers) {
    const on = isOn(s, id)
    if (hover === id) rect(x - 19, 378, 38, 48, 6, '#5ec8ff21', aqua)
    line(x - 8, 431, x + 8, 431, on && s.master ? lime : '#111419', 4)
  }
  for (const [i, [x, id]] of starters.entries()) {
    const state = j.engines[i].state,
      col = state === 'off' ? silver : state === 'run' ? lime : amber
    if (hover === id) rect(x - 19, 382, 38, 39, 5, '#5ec8ff33', aqua)
    rect(x - 11, 395, 22, 14, 1, '#262e34')
    text(i ? 'R' : 'L', x, 402, 12, col)
    line(x - 8, 431, x + 8, 431, state !== 'off' ? col : '#111419', 4)
  }
  const p = j.pilot
  const mode = {
    timer: j.timer === 'running',
    ap: p.enabled,
    fd: p.director,
    track: p.director && p.heading,
    hold: p.director && p.mode === 'ALT',
    arm: p.director && p.armed,
  }
  for (const [x, y, id, label, w] of buttons) {
    const on = mode[id.slice(4)] ?? j.page === id.slice(4)
    rect(
      x - w / 2,
      y - 13,
      w,
      26,
      3,
      hover === id ? '#135784' : on && s.screens ? '#144654' : '#343b42',
    )
    text(label, x, y, 12, on && s.screens ? aqua : white)
    if (on && s.screens) line(x - w * 0.26, y + 9, x + w * 0.26, y + 9, lime, 2)
  }
  for (const [x, y, k] of knobs) {
    const sign = hover === 'cj4-' + k + '-minus' ? -1 : hover === 'cj4-' + k + '-plus' ? 1 : 0
    if (sign) disk(x + 24 * sign, y, 4, aqua)
    else if (hover === k) rect(x - 23, y - 23, 46, 46, 8, null, aqua)
  }
  if (s.master) {
    line(723, 430, 751, 430, s.parking ? amber : lime, 4)
    const gear = f.gearPos > 0.96 ? lime : f.gearPos < 0.04 ? '#0a1017' : amber
    for (const [x, y] of [
      [939, 387],
      [930, 398],
      [944, 398],
    ])
      disk(x, y, 3.4, gear)
  }
  if (!s.screens) return
  text(j.baro, 232, 33, 13, aqua)
  text(pad(j.hdg), 354, 35, 13, aqua)
  text(j.alt, 502, 35, 12, aqua)
  text(p.director && p.mode === 'VS' ? (p.vs > 0 ? '+' : '') + p.vs : '—', 1097, 33, 11.5, aqua)
  text('LT   ' + clock(app.settings.hour), 1205, 33, 14, aqua)
  text(
    'T   ' + two(j.clock / 60) + ':' + two(j.clock),
    1331,
    33,
    14,
    j.timer === 'running' ? lime : aqua,
  )
  rect(1244, 378, 58, 41, 2, dark)
  text(frequency(j.com[0]), 1274, 390, 12.5, lime)
  text(frequency(j.com[1]), 1274, 408, 12.5, aqua)
}
export class CitationDisplay {
  constructor(tools) {
    this.canvas = document.createElement('canvas')
    this.base = /** @type {HTMLCanvasElement} */ (this.canvas.cloneNode())
    this.c = this.canvas.getContext('2d', { alpha: false })
    this.t = tools(this.c)
    this.tools = tools
    this.scale = 0
  }
  resize(scale) {
    if (this.scale === scale) return
    this.scale = scale
    const w = Math.round(width * scale),
      h = Math.round(height * scale)
    this.canvas.width = w
    this.canvas.height = h
    this.base.width = w
    this.base.height = h
    this.c.setTransform(scale, 0, 0, scale, 0, 0)
    const cc = /** @type {any} */ (this.c)
    cc._cj4Sky = null
    cc._cj4Earth = null
    const bc = this.base.getContext('2d', { alpha: false })
    bc.setTransform(scale, 0, 0, scale, 0, 0)
    plate(bc, this.tools(bc))
  }
  update(app, hover) {
    const q = app.settings?.quality ?? 1
    const scale = !q || app.settings?.touch ? 1 : 2
    this.resize(scale)
    const c = this.c,
      t = this.t,
      s = app.flight.systems,
      j = s.cj4
    c.drawImage(this.base, 0, 0, width, height)
    controls(t, app, hover)
    for (const [i, x] of screens.entries()) {
      clip(c, x, screenY, screenW, screenH)
      c.translate(x, screenY)
      t.rect(0, 0, screenW, screenH, 0, '#06090e')
      if (i === 1 && j.instruments && s.master) engine(c, t, app)
      else if (s.screens) {
        if (i === 0) attitude(c, t, app)
        if (i === 2) {
          if (j.page === 'nav') map(c, t, app)
          if (j.page === 'check') check(t, app)
          if (j.page === 'bus') bus(t, s)
        }
      }
      c.restore()
    }
    return this.canvas
  }
}
