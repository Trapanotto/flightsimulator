import { clamp, PI, RAD, DEG } from './math.js'
import { pad } from './data.js'

const paper = '#f1f1dc',
  lemon = '#ffbd42',
  muted = '#aab9b8',
  tau = 2 * PI
function indication(f, key, gauges) {
  if (typeof key === 'number') return gauges[key]
  switch (key) {
    case 'kt':
      return {
        label: 'AIRSPEED',
        unit: 'KT',
        min: 0,
        max: f.spec.id === 'heli' ? 160 : 240,
        value: f.speed * 1.94384,
        warn: f.stall,
      }
    case 'kmh':
      return { label: 'FAHRT', unit: 'km/h', min: 0, max: 300, value: f.speed * 3.6, warn: f.stall }
    case 'vs':
      return { label: 'V/S', unit: 'FT/M × 100', min: -30, max: 30, value: f.vs * 1.9685 }
    case 'alt':
    case 'm':
      return {
        label: 'ALT',
        unit: key === 'alt' ? 'FT' : 'm',
        min: 0,
        max: 1000,
        value: f.pos[1] * (key === 'alt' ? 3.28084 : 1),
      }
  }
}
function horizon(c, t, f) {
  const { line, rect, text, arc } = t
  c.save()
  c.rotate(-f.roll)
  c.save()
  c.translate(0, f.pitch * 97)
  rect(-150, -400, 300, 400, 0, '#2b83b5')
  rect(-150, 0, 300, 400, 0, '#925735')
  line(-112, 0, 112, 0, paper, 2)
  for (let n = -6; n <= 6; n++) {
    const y = n * RAD * 970
    if (!n) continue
    line(-23, y, 23, y, paper, 1.6)
    line(-11, y - 8.45, 11, y - 8.45, paper, 1)
    for (const sign of [-1, 1]) text(Math.abs(n * 10), sign * 32, y, 10, paper)
  }
  c.restore()
  arc(0, 0, 93, 0, tau, '#19222c', 23)
  for (let n = -6; n <= 6; n++) {
    const a = n * 15 * RAD,
      r = n % 2 ? 87 : 83
    line(r * Math.sin(a), -r * Math.cos(a), 98 * Math.sin(a), -98 * Math.cos(a), paper, 2)
  }
  line(0, -98, 0, -79, lemon, 5)
  c.restore()
  for (const i of [-1, 1]) {
    line(i * 19, 0, i * 64, 0, '#05090c', 10)
    line(i * 19, 0, i * 64, 0, lemon, 5)
    line(i * 19, 0, i * 19, 12, lemon, 5)
  }
  t.disk(0, 0, 3, lemon)
  // Inclinometer under the artificial horizon
  line(-32, 61, 32, 61, '#171820', 18)
  for (const x of [-11, 11]) line(x, 52, x, 70, paper)
  t.disk(clamp(f.beta * 158, -26, 26), 61, 6, paper)
}
function compass(c, { line, text, disk }, f) {
  c.save()
  c.rotate(-f.heading)
  for (let i = 0; i < 72; i++) {
    line(0, -96, 0, i % 2 ? -88 : -82, paper, i % 2 ? 1.3 : 2.7)
    if (i % 6 === 0) text(['N', 'E', 'S', 'W'][i / 18] || i / 2, 0, -69, 17, i % 18 ? paper : lemon)
    c.rotate(5 * RAD)
  }
  c.restore()
  disk(0, 0, 52, '#131820')
  line(-34, -9, 34, -9, lemon, 5)
  line(0, -32, 0, 27, lemon, 5)
  line(-12, 24, 12, 24, lemon, 4)
  line(0, -99, 0, -86, '#ff7545', 5)
  text(pad(f.heading * DEG) + '°', 0, 44, 15, paper)
}
function pointer(c, { line, disk }, angle, length, width, color) {
  c.save()
  c.rotate(angle)
  line(-16, 3, length, 3, '#000a', width + 1)
  line(-19, 0, length * 0.62, 0, '#999b91', width)
  c.fillStyle = color
  c.beginPath()
  c.moveTo(8, -width * 0.56)
  c.lineTo(length, -1.1)
  c.lineTo(length, 1.1)
  c.lineTo(8, width * 0.56)
  c.fill()
  disk(0, 0, 10, '#0a1017')
  disk(0, -1, 7, '#676b6d')
  disk(0, 0, 4, '#14191e')
  c.restore()
}
export function dialFace(c, t, f, [key, x, y, r], gauges) {
  const { line, arc, text, rect, disk } = t
  c.save()
  c.translate(x, y)
  c.scale(r / 100, r / 100)
  disk(0, 0, 101, '#11161b')
  c.clip()
  if (key === 'att') horizon(c, t, f)
  else if (key === 'hdg') compass(c, t, f)
  else {
    const g = indication(f, key, gauges)
    if (!g) {
      c.restore()
      return
    }
    const alt = key === 'alt' || key === 'm',
      start = alt ? -PI / 2 : PI * 0.695,
      span = alt ? tau : PI * 1.61
    const { min, max, value, unit, label, warn } = g
    const pos = (n) => start + span * clamp((n - min) / (max - min))
    if (key === 'kt' || key === 'kmh') {
      const mult = key === 'kt' ? 1.94384 : 3.6
      arc(0, 0, 96, pos(f.spec.stall * mult), pos(f.spec.cruise * mult * 1.14), '#37ab79', 5)
      arc(0, 0, 96, pos(f.spec.cruise * mult * 1.14), pos(max * 0.96), lemon, 5)
      arc(0, 0, 96, pos(max * 0.96), pos(max), '#eb472d', 5)
    } else if (typeof key === 'number' && min >= 0) {
      arc(0, 0, 94, start + span * 0.86, start + span, '#da482a', 5)
    }
    const count = alt ? 10 : min === -30 ? 6 : max === 160 ? 8 : 6
    for (let i = 0; i <= count * 5 - (alt ? 1 : 0); i++) {
      const u = i / (count * 5),
        a = start + u * span,
        radius = i % 5 ? 86 : 78
      const X = Math.cos(a),
        Y = Math.sin(a)
      line(X * radius, Y * radius, X * 93, Y * 93, paper, i % 5 ? 1.4 : 3.5)
      if (!(i % 5)) {
        const n = min + u * (max - min)
        const mark = alt ? i / 5 : max >= 2000 ? Math.round(n / 100) : Math.round(n)
        text(mark, X * 64, Y * 64, alt ? 19 : 14, paper)
      }
    }
    text(label, 0, -30, 14, muted)
    text(unit + (max >= 2000 ? ' ×100' : ''), 0, 25, 13, muted)
    rect(-37, 37, 74, 22, 2, '#06090b', '#3f474f')
    const precision = max <= 45 ? 1 : 0
    text(value.toFixed(precision), 0, 49, 17, warn ? '#ff6348' : paper)
    if (alt) pointer(c, t, -PI / 2 + tau * (value / 10000), 52, 12, paper)
    pointer(c, t, alt ? -PI / 2 + tau * (value / 1000) : pos(value), 87, 7, warn ? '#ff7447' : paper)
  }
  const shade = c.createRadialGradient(0, 3, 43, 0, 3, 104)
  shade.addColorStop(0, '#03050900')
  shade.addColorStop(0.76, '#0305091a')
  shade.addColorStop(1, '#02050ca1')
  disk(0, 0, 102, shade)
  c.restore()
}
