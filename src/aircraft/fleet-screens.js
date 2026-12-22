import { PI, RAD, DEG, clamp } from '../engine/math.js'
import { airports, pad, clock } from '../flight/data.js'

const white = '#edf6ff',
  cyan = '#61deff',
  green = '#69faa8',
  orange = '#ffad43',
  gray = '#869fb4',
  black = '#040a11'
const digits = (g) => g.value.toFixed(g.max <= 12 ? 2 : g.max <= 145 ? 1 : 0)
const color = (g) => (g.warn ? orange : green)
const pct = (g) => clamp((g.value - g.min) / (g.max - g.min))

// Moving, heading-up navigation display. Traffic, route, airport locations
// and aircraft use the same local tangent plane as the outside scene.
function navigation(c, t, app, w, h) {
  const { flight: f, circuit, traffic, world } = app,
    { line, disk, arc, text, rect } = t
  const cx = w * 0.5,
    cy = h * 0.69,
    radius = h * 0.52,
    range = 5 * 2 ** (13 - f.systems.mapZoom),
    ratio = radius / (range * 1000)
  const a = Math.cos(f.heading),
    b = Math.sin(f.heading)
  function point(x, z) {
    const dx = x - f.pos[0],
      dz = z - f.pos[2]
    return [cx + ratio * (dx * a + dz * b), cy + ratio * (dz * a - dx * b)]
  }
  for (let n = 1; n <= 3; n++) {
    const r = (n * radius) / 3
    if (n !== 3) c.setLineDash([6, 6])
    arc(cx, cy, r, 0, 2 * PI, n === 3 ? white : '#546378', 1.4)
    c.setLineDash([])
    text(((range * n) / 3).toFixed(0), cx - r * 0.77, cy - r * 0.62, 14, cyan)
  }
  for (let i = 0; i < 360; i += 5) {
    const theta = i * RAD - f.heading,
      x = Math.sin(theta),
      y = -Math.cos(theta)
    const end = radius + (i % 10 === 0 ? 9 : 5)
    line(cx + radius * x, cy + radius * y, cx + end * x, cy + end * y, white)
    if (i % 30 === 0) text(i / 10 || 36, cx + (radius + 21) * x, cy + (radius + 21) * y, 16, white)
  }
  c.save()
  c.beginPath()
  c.arc(cx, cy, radius - 2, 0, 2 * PI)
  c.clip()
  for (const [code, [, , lon, lat]] of Object.entries(airports)) {
    const [x, , z] = world.grid.pos(lon, lat, 0)
    const [px, py] = point(x, z)
    if (Math.hypot(px - cx, py - cy) > radius) continue
    arc(px, py, 6, 0, 2 * PI, cyan, 2)
    text(code, px, py - 15, 15, cyan)
  }
  const destination = f.systems?.fms?.direct
  if (destination) {
    const goal = point(destination.x, destination.z)
    line(cx, cy, ...goal, '#f390ed', 3)
    disk(...goal, 5, '#f390ed')
    text(destination.label.slice(0, 14), goal[0], goal[1] - 15, 16, '#f390ed')
  } else if (circuit?.visible && !circuit.result) {
    let last = [cx, cy]
    for (const p of circuit.points.slice(circuit.index)) {
      const current = point(p.x, p.z)
      line(...last, ...current, '#ed74eb', 3)
      disk(...current, 4, white)
      last = current
    }
  } else {
    const [, , lon, lat] = airports[app.place.airport]
    const [x, , z] = world.grid.pos(lon, lat, 0)
    line(cx, cy, ...point(x, z), '#e380ef', 2.5)
  }
  for (const { pos } of traffic.targets) {
    const [px, py] = point(pos[0], pos[2]),
      delta = Math.round((pos[1] - f.pos[1]) * 0.0328084)
    if (Math.hypot(px - cx, py - cy) > radius) continue
    c.save()
    c.translate(px, py)
    c.rotate(PI / 4)
    rect(-5, -5, 10, 10, 0, black, white)
    c.restore()
    text((delta > 0 ? '+' : '') + delta, px + 9, py - 9, 13, white, 'left')
  }
  c.restore()
  line(cx, cy - 17, cx, cy + 17, orange, 3)
  line(cx - 15, cy, cx + 15, cy, orange, 3)
  line(cx - 6, cy + 12, cx + 6, cy + 12, orange, 3)
  rect(0, 0, w, 29, 0, black)
  text('HDG  ' + pad(f.heading * DEG) + '°', cx, 14, 20, green)
  text('ARC   ' + range + ' km', 9, 14, 16, cyan, 'left')
  text(clock(app.settings.hour) + ' LT', w - 8, 14, 16, white, 'right')
}
function gaugeArc(t, g, x, y, r) {
  const { text, line, arc } = t
  const a = 0.87 * PI,
    b = 1.18 * PI
  arc(x, y, r, a, a + b, gray, 3)
  arc(x, y, r, a, a + pct(g) * b, color(g), 4)
  for (let k = 0; k <= 8; k++) {
    const th = a + (b * k) / 8
    const x0 = Math.cos(th),
      y0 = Math.sin(th)
    line(x + x0 * (r - 7), y + y0 * (r - 7), x + x0 * r, y + y0 * r, k === 8 ? orange : white, 1.6)
  }
  const th = a + b * pct(g)
  line(x, y, x + Math.cos(th) * (r + 4), y + Math.sin(th) * (r + 4), color(g), 3.4)
  text(digits(g), x, y + 17, 22, color(g))
}
function turbinePage(t, s, info, w, h, jet) {
  const { text, rect, line } = t
  const { gauges, alerts } = info
  const rows = jet ? 2 : 3
  for (let row = 0; row < rows; row++) {
    const left = gauges[row * 2],
      right = gauges[row * 2 + 1],
      y = (jet ? 59 : 49) + row * (jet ? 100 : 85)
    text(left.label.slice(0, -2), w / 2, y - 14, 20, white)
    text(left.unit, w / 2, y + 9, 16, cyan)
    gaugeArc(t, left, w * 0.215, y, jet ? 52 : 43)
    gaugeArc(t, right, w * 0.785, y, jet ? 52 : 43)
  }
  if (jet) {
    line(14, 202, w - 14, 202, gray)
    for (const i of [4, 5]) {
      const g = gauges[i],
        x = 22 + (i - 4) * 230
      text(g.label, x, 223, 16, white, 'left')
      text(digits(g) + ' ' + g.unit, x + 200, 223, 20, color(g), 'right')
    }
  }
  const y = jet ? 255 : h - 21
  text('FOB', 17, y, 16, white, 'left')
  text(Math.round(s.tank) + ' L', 65, y, 18, green, 'left')
  text('DC  ' + s.fleet.volts.toFixed(1) + ' V', w - 16, y, 17, cyan, 'right')
  if (jet) {
    rect(0, h - 40, w, 40, 0, '#101e27')
    text(
      alerts.slice(0, 2).join('   ') || (s.parking ? 'PARK BRK' : 'NORMAL'),
      w / 2,
      h - 20,
      19,
      alerts.length || s.parking ? orange : green,
    )
  }
}
function engineBar(t, g, x, y, w) {
  const { text, line } = t
  text(g.label, x, y, 19, white, 'left')
  text(digits(g) + ' ' + g.unit, x + w, y, 20, color(g), 'right')
  line(x, y + 18, x + w, y + 18, '#304453', 7)
  line(x, y + 18, x + w * pct(g), y + 18, color(g), 6)
  const end = x + w * pct(g)
  line(end, y + 10, end, y + 23, white, 2)
}
export function screen(c, t, app, info, [type, x, y, w, h], pfd, map) {
  const { text, disk, line, arc, rect } = t,
    f = app.flight,
    s = f.systems,
    { gauges, alerts } = info
  c.save()
  c.translate(x, y)
  rect(0, 0, w, h, 3, black)
  c.clip()
  if (s.screens && gauges.length === 6) {
    switch (type) {
      case 'pfd':
        c.scale(w / 439, h / 262)
        pfd(c, f, app.settings, app.circuit)
        break
      case 'map':
        c.scale(w / 313, h / 261)
        map(c, app)
        break
      case 'nd':
        navigation(c, t, app, w, h)
        break
      case 'ecam':
      case 'turbines':
        turbinePage(t, s, info, w, h, type === 'ecam')
        break
      case 'hover': {
        const lateral = gauges[5],
          longitudinal = gauges[4]
        text('HOVER', w - 12, 22, 18, cyan, 'right')
        text('AGL', w - 12, 79, 15, gray, 'right')
        text(Math.round((f.pos[1] - f.ground) * 3.28084) + ' ft', w - 12, 105, 21, white, 'right')
        for (const r of [22, 46, 70]) arc(81, 85, r, 0, 2 * PI, gray, 1.4)
        line(8, 85, 154, 85, gray)
        line(81, 10, 81, 160, gray)
        const k = 68 / Math.max(10, Math.hypot(lateral.value, longitudinal.value))
        const dx = lateral.value * k,
          dy = -longitudinal.value * k
        line(81, 85, 81 + dx, 85 + dy, green, 3)
        disk(81 + dx, 85 + dy, 5, green)
        break
      }
      case 'vemd':
        text('ENGINE   /   ROTOR', w / 2, 25, 20, cyan)
        for (let i = 0; i < 4; i++) engineBar(t, gauges[i], 20, 68 + i * 68, w - 40)
        line(12, 317, w - 12, 317, gray)
        for (const [i, g] of gauges.slice(4).entries())
          text(g.label + '   ' + digits(g) + ' ' + g.unit, w / 2, 344 + i * 28, 20, color(g))
        text(
          alerts[0] || 'FUEL   ' + Math.round(s.tank) + ' L',
          w / 2,
          407,
          20,
          alerts.length ? orange : cyan,
        )
        break
      case 'glide':
        for (let i = 0; i < 6; i++) {
          const g = gauges[i],
            cx = w * (i % 2 ? 0.75 : 0.25),
            cy = 15 + Math.floor(i / 2) * 60
          text(g.label, cx, cy, 15, cyan)
          text(digits(g) + ' ' + g.unit, cx, cy + 24, 20, color(g))
        }
        break
      case 'engine':
        for (let i = 0; i < 6; i++) engineBar(t, gauges[i], 15, 24 + i * 58, w - 30)
        break
      case 'oil':
        text('OIL   ' + digits(gauges[3]) + ' ' + gauges[3].unit, 14, 35, 21, color(gauges[3]), 'left')
        text('FUEL  ' + s.tank.toFixed(1) + ' L', w - 14, 35, 21, green, 'right')
        break
    }
  }
  c.restore()
}
