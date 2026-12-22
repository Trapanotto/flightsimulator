import { clamp } from '../engine/math.js'
import { atDistance } from './taxi.js'

// Heading-up diagram of the game's own apron layout. All distances are
// metres. Geometry comes from the same layout as the runway paint and lights.
export function taxiMap(c, f, t) {
  const { strip, layout: l, route: r } = t
  const { along, side } = strip.relative(f.pos[0], f.pos[2])
  const yaw = f.heading - strip.heading,
    co = Math.cos(yaw),
    si = Math.sin(yaw)
  const zoom = clamp(2 ** ((f.systems.mapZoom - 10) * 0.58), 0.58, 2.6)
  // Fit both sides of the runway while waiting at S2. Zoom in as
  // the aircraft passes P, with the user's map range applied throughout.
  const crossing = t.crossing && t.arrival && t.leftRunway
  const base = crossing
    ? 0.725 + 0.435 * clamp((t.remaining - 175) / 60) + 1.195 * clamp((140 - t.remaining) / 83)
    : t.arrival && t.remaining < 76
      ? 1.92
      : 1.16
  const p = clamp(base * zoom, 0.47, 3.8)
  const screen = (a, b) => [
    205 + p * ((b - side) * co - (a - along) * si),
    159 - p * ((a - along) * co + (b - side) * si),
  ]
  const stop = '#ff635d',
    gold = '#ffca5b',
    blue = '#72e7ff',
    paper = '#eefbff',
    ink = '#091724'
  c.save()
  c.beginPath()
  c.rect(0, 0, 410, 242)
  c.clip()
  const box = (x, y, w, h, col) => {
    c.fillStyle = col
    c.fillRect(x, y, w, h)
  }
  const text = (s, x, y, color = paper, size = 14, align = 'center') => {
    c.fillStyle = color
    c.textAlign = align
    c.textBaseline = 'middle'
    c.font = '670 ' + size + 'px "Inter Variable",Arial'
    c.fillText(s, x, y)
  }
  const stroke = (points, col, w, dash = []) => {
    c.beginPath()
    for (const [x, y] of points) c.lineTo(x, y)
    c.strokeStyle = col
    c.lineWidth = w
    c.setLineDash(dash)
    c.stroke()
  }
  const road = (a, b, u, v, col, w, dash) => stroke([screen(a, b), screen(u, v)], col, w * p, dash)
  box(0, 0, 410, 242, '#122631')
  const { dock, width, depth, exits, lane, half, spacing } = l
  c.lineCap = 'butt'
  c.lineJoin = 'round'
  for (const edge of [true, false]) {
    const color = edge ? '#758793' : '#374956',
      band = 2 * half + (edge ? 1.7 : 0)
    road(
      dock - 0.48 * spacing,
      -width - depth / 2,
      dock + 4.56 * spacing,
      -width - depth / 2,
      color,
      depth + (edge ? 2 : 0),
    )
    road(exits[0], lane, exits.at(-1), lane, color, band)
    for (const a of exits) road(a, lane, a, 0, color, band)
    road(dock, -width - 26, dock, lane, color, band)
  }
  road(dock, -width - 5, dock + 4.53 * spacing, -width - 5, gold, 1)
  road(dock, -width - 5, dock, lane, gold, 1)
  for (const a of exits) road(a, lane, a, 0, gold, 1)
  road(exits[0], lane, exits.at(-1), lane, gold, 1)
  for (let k = 0; k < 4; k++) {
    const a = dock + (k + 0.72) * spacing
    road(a, -width - 5, a, -width - depth * 0.7, gold, 1)
    road(a - 7, -width - 0.57 * depth, a + 7, -width - 0.57 * depth, gold, 1.4)
  }
  road(0, 0, strip.length, 0, '#9da8ad', strip.width + 2)
  road(0, 0, strip.length, 0, '#4e5964', strip.width)
  road(8, 0, strip.length - 8, 0, '#e8eff1', 1.5, [9, 7])
  const bars = Math.floor(strip.width / 11)
  for (let k = -bars; k <= bars; k++) if (k) road(2, k * 5.5, 15, k * 5.5, paper, 2.7)
  // Show only the active path plus a short tail. Otherwise the route
  // followed after touchdown would lead back onto the runway at S2.
  const tail = Math.max(0, t.s - 30)
  const ahead = [atDistance(r, tail), ...r.path.filter((point) => point.s > tail)]
  const path = ahead.map((k) => screen(k.a, k.b))
  if (t.occupied) road(0, 0, strip.length, 0, '#dd293855', strip.width)
  c.lineCap = 'round'
  stroke(path, '#111320bb', 7.5)
  if (t.approachingHold) {
    // Violet up to the active hold. Keep the continuation visible in dashes.
    const gate = atDistance(r, t.holdAt)
    const split = ahead.findIndex((point) => point.s > t.holdAt)
    const mid = screen(gate.a, gate.b)
    stroke([...path.slice(0, split), mid], '#fa7ee8', 4.7)
    stroke([mid, ...path.slice(split)], '#e7afd9', 3.2, [5, 6])
    const halfBar = clamp(13 / p, 5, half + 4)
    road(gate.a - halfBar, gate.b, gate.a + halfBar, gate.b, ink, 7 / p)
    road(gate.a - halfBar, gate.b, gate.a + halfBar, gate.b, t.occupied ? stop : gold, 4 / p)
  } else stroke(path, '#fa7ee8', 4.7)
  // Predicted turn direction is visible on the route itself.
  const tags = []
  function tag(name, a, b, active) {
    const [x, y] = screen(a, b)
    if (
      (x < 120 && y > 167) ||
      x < 18 ||
      x > 392 ||
      y < 43 ||
      y > 200 ||
      Math.hypot(x - 205, y - 157) < 25 ||
      tags.some(([u, v]) => Math.abs(x - u) < 39 && Math.abs(y - v) < 23)
    )
      return
    tags.push([x, y])
    box(x - 16, y - 10, 32, 20, active ? gold : ink)
    text(name, x, y, active ? ink : paper, 13)
  }
  tag(t.stand, dock + 0.72 * spacing, -width - depth * 0.83, t.arrival)
  if (t.crossing) {
    tag('P', dock - 28, -width * 0.64, !t.arrival || t.cleared)
    if (crossing) tag('S2', dock + 45, lane * 0.48, t.approachingHold)
    tag(strip.number, dock + 58, 17, !t.arrival)
  }
  const activeExit = t.crossing && !t.arrival ? -1 : t.crossing && t.leftRunway ? 1 : t.exit
  for (let i = 0; i < 4; i++)
    if (!crossing || i !== 1) tag(l.tag + (i + 1), exits[i] + 21, lane * 0.38, activeExit === i)
  tag(strip.number, 34, 14, !t.arrival)
  for (let k = 1; k < 4; k++)
    tag(l.tag + (k + 5), dock + (k + 0.72) * spacing, -width - depth * 0.83, false)
  const end = screen(t.end.a, t.end.b)
  c.beginPath()
  c.arc(...end, 7, 0, Math.PI * 2)
  c.strokeStyle = gold
  c.lineWidth = 2
  c.setLineDash([])
  c.stroke()
  c.save()
  const labels = []
  for (const ai of t.traffic?.flights ?? []) {
    if (!ai.visible) continue
    // Active flights retain a bearing arrow outside the chart. Parked
    // neighbours stay at their actual stand, even at the widest range.
    const [x, y] = screen(ai.a, ai.b)
    const scale = Math.max(1, Math.abs(x - 205) / 185, (y - 159) / 38, (159 - y) / 112)
    const px = 205 + (x - 205) / scale,
      py = 159 + (y - 159) / scale
    if (ai.parked && scale > 1) continue
    const tone = ai.parked
      ? '#b0c6d3'
      : ai.reserved
        ? stop
        : ai === t.traffic.departure
          ? '#ffcb71'
          : '#70e8bf'
    if (!ai.parked && scale === 1 && ai.agl === 0) {
      const push = ai.stage === 'pushback'
      const path = push ? ai.reverse : ai.route
      if (path && ai.distance < path.length) {
        const projected = Array.from({ length: 13 }, (_, i) => {
          const point = atDistance(path, ai.distance + 3 * i)
          return screen(point.a, point.b)
        })
        stroke(projected, tone, 2.3, [3, 4])
      }
    }
    c.save()
    c.translate(px, py)
    c.rotate(scale === 1 ? ai.yaw - yaw : Math.atan2(x - 205, 159 - y))
    c.beginPath()
    c.moveTo(0, -11)
    c.lineTo(8, 8)
    c.lineTo(0, 4)
    c.lineTo(-8, 8)
    c.closePath()
    c.strokeStyle = ink
    c.lineWidth = 3
    c.stroke()
    c.fillStyle = tone
    c.fill()
    c.restore()
    const tx = clamp(px + (px > 205 ? -54 : 54), 43, 367)
    let ty = py
    for (const [lx, ly] of labels)
      if (Math.abs(tx - lx) < 77 && Math.abs(ty - ly) < 22) ty += ty > 150 ? -23 : 23
    if (Math.abs(tx - 205) < 58 && Math.abs(ty - 159) < 31) ty = 126
    labels.push([tx, ty])
    box(tx - 37, ty - 10, 74, 20, ink)
    text(ai.spec.reg, tx, ty, tone, 13)
  }
  c.translate(205, 159)
  c.beginPath()
  for (const [x, y] of [
    [0, -17],
    [3, -7],
    [15, 1],
    [15, 5],
    [3, 2],
    [2, 10],
    [6, 14],
    [6, 16],
    [0, 14],
    [-6, 16],
    [-6, 14],
    [-2, 10],
    [-3, 2],
    [-15, 5],
    [-15, 1],
    [-3, -7],
  ])
    c.lineTo(x, y)
  c.closePath()
  c.strokeStyle = ink
  c.lineWidth = 4
  c.stroke()
  c.fillStyle = blue
  c.fill()
  c.restore()
  box(0, 0, 410, 29, ink)
  box(0, 213, 410, 29, ink)
  text(strip.code, 11, 15, blue, 15, 'left')
  if (t.occupied) text('RWY ' + strip.number + '  /  BELEGT', 200, 15, stop)
  else text(t.arrival ? 'TAXI  /  ' + t.stand : 'TAXI  /  RWY ' + strip.number, 200, 15)
  text('GS  ' + (f.speed * 1.94384).toFixed(1) + ' KT', 399, 15, t.overspeed ? gold : blue, 14, 'right')
  const [label] = t.prompt(f)
  text(
    t.occupied && t.holding ? t.traffic.status : label,
    11,
    228,
    t.occupied ? stop : t.overspeed ? gold : paper,
    15,
    'left',
  )
  text(
    t.occupied && t.holding
      ? (t.pending ? 'Wartet · ' : 'Halt · ') + t.traffic.seconds + ' s'
      : t.holding
        ? 'Z   Weiter'
        : t.approachingHold
          ? 'Bis Halt ' + t.halt + '   ' + Math.max(0, Math.round(t.holdAt - t.s)) + ' m'
          : (t.arrival ? 'Bis ' + t.stand + '   ' : 'Bis Piste   ') + Math.round(t.remaining) + ' m',
    399,
    228,
    blue,
    15,
    'right',
  )
  const unit = p > 1.5 ? 20 : 50
  stroke(
    [
      [18, 195],
      [18, 199],
      [18 + p * unit, 199],
      [18 + p * unit, 195],
    ],
    paper,
    1.8,
  )
  text(unit + ' m', 18 + p * unit * 0.5, 186, paper, 12)
  c.restore()
}
