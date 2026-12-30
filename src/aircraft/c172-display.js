import {
  width,
  height,
  atlasHeight,
  dials,
  rockers,
  pairs,
  radios,
  pilotKeys,
  xpdrKeys,
  feedKeys,
  pulls,
  targets,
} from './c172-layout.js'
import { clamp, RAD, DEG, PI } from '../engine/math.js'
import { skyDrives } from './dial-drive.js'

const ink = '#111418',
  white = '#fffdf1',
  ivory = '#e4dfcd',
  steel = '#dadde0',
  yellow = '#ffbb39',
  orange = '#ff882d',
  red = '#ff4933',
  green = '#38bf73'

// Dial artwork is authored in a 100-unit radius reference frame. Larger and
// smaller instruments use the same engravings but different scales and hands.
function pen(c) {
  const text = (s, x, y, sz = 10, color = white, font = 'Arial', weight = 650) => {
    c.font = weight + ' ' + sz + 'px ' + font
    c.fillStyle = color
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(s, x, y)
  }
  function box(x, y, w, h, r, color, edge) {
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    if (color) {
      c.fillStyle = color
      c.fill()
    }
    if (edge) {
      c.strokeStyle = edge
      c.lineWidth = 0.7
      c.stroke()
    }
  }
  function disk(x, y, r, color) {
    c.beginPath()
    c.arc(x, y, r, 0, PI * 2)
    c.fillStyle = color
    c.fill()
  }
  function line(x, y, X, Y, color = white, t = 1) {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(X, Y)
    c.strokeStyle = color
    c.lineWidth = t
    c.stroke()
  }
  const band = (r, a, b, color, w) => {
    c.beginPath()
    c.arc(0, 0, r, (a - 90) * RAD, (b - 90) * RAD)
    c.lineWidth = w
    c.strokeStyle = color
    c.stroke()
  }
  const grad = (from, to, a, b) => {
    const g = c.createLinearGradient(0, from, 0, to)
    g.addColorStop(0, a)
    g.addColorStop(1, b)
    return g
  }
  function rot(deg, fn) {
    c.save()
    c.rotate(deg * RAD)
    fn()
    c.restore()
  }
  return { text, box, disk, line, band, grad, rot }
}
function shadow(c, x, y, r) {
  const g = c.createRadialGradient(x, y, r * 0.67, x, y, r * 1.24)
  g.addColorStop(0, '#030508f9')
  g.addColorStop(0.7, '#030507ac')
  g.addColorStop(1, '#03050700')
  c.fillStyle = g
  c.fillRect(x - r * 1.25, y - r * 1.25, r * 2.5, r * 2.5)
}
function plate(c, s) {
  const { box, text, line, disk, grad } = pen(c)
  box(0, 0, width, height, 0, grad(0, 260, '#4d4d4b', '#737473'))
  box(0, 259, width, height - 259, 0, grad(259, 420, '#393b3f', '#222328'))
  for (const x of [0, 760])
    box(x + 4, 4, x ? 332 : 558, 251, 8, grad(0, 270, '#494c4c', '#656868'), '#17191b')
  // Seeded stipple for the powder coat, tiled from a 128x128 pattern.
  const tile = document.createElement('canvas')
  tile.width = tile.height = 128
  const tc = tile.getContext('2d')
  let seed = 3412
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) | 0
    return (seed >>> 0) / 4294967296
  }
  for (let i = 0; i < 1800; i++) {
    tc.fillStyle = i % 2 ? '#faf2d810' : '#02040921'
    tc.fillRect(rand() * 128, rand() * 128, 0.8, 0.7)
  }
  const pat = c.createPattern(tile, 'repeat')
  if (pat) {
    c.fillStyle = pat
    c.fillRect(0, 0, width, height)
  }
  for (const [x, y, r] of dials) {
    shadow(c, x + 1, y + 3, r + 4)
    box(
      x - r - 2,
      y - r - 2,
      2 * r + 4,
      2 * r + 4,
      10,
      grad(y - r, y + r, '#313336', '#18191b'),
      '#08090b',
    )
    for (const u of [-1, 1])
      for (const v of [-1, 1]) {
        const a = x + u * r * 0.88,
          b = y + v * r * 0.88
        disk(a, b, 3, '#090b0b')
        disk(a, b - 0.25, 2.1, '#7f807d')
        line(a - 1.3, b - 1, a + 1.3, b + 1, '#151616', 1.1)
        line(a + 1.1, b - 1.3, a - 1.1, b + 1.3, '#151616', 1.1)
      }
  }
  box(124, 6, 432, 16, 2, '#141619', '#828683')
  text(s.spec.reg, 151, 14, 10, white)
  text('TEST', 185, 14, 6.5, ivory)
  for (const [i, str] of ['LOW VOLTS', 'OIL PRESS', 'VAC', 'STALL', 'PITOT HT', 'LOW FUEL'].entries()) {
    const x = 228 + i * 59
    box(x - 28, 8, 56, 12, 1, '#201d1c', '#4a4643')
    text(str, x, 14.3, 6.6, '#867469')
  }
  box(568, 6, 185, 272, 3, '#171819', '#090a0a')
  for (const [y, h] of [
    [9, 46],
    [57, 58],
    [118, 58],
    [179, 43],
    [225, 53],
  ]) {
    box(571, y, 179, h, 2, grad(y, y + h, '#393c40', '#1c1c1f'), '#0b0b0d')
    line(575, y + 1, 746, y + 1, '#666564')
    for (const x of [575, 746]) disk(x, y + 4, 1.5, '#08090b')
  }
  box(595, 12, 131, 19, 2, '#051519', '#5f6260')
  for (const x of [583, 738]) text('SEL', x, 18, 7.4, ivory)
  for (const [x, y, , str] of pilotKeys) {
    box(x - 10, y - 8, 20, 16, 2, grad(y - 7, y + 7, '#393a3c', '#191b1b'), '#72716e')
    text(str, x, y + 1, str === 'SYNC' ? 6.6 : 8, white)
  }
  for (const [y, id] of radios) {
    text(id.toUpperCase() + '   1', 594, y - 24, 7.4)
    text('ACTIVE', 636, y - 24, 6.5, ivory)
    text('STBY', 686, y - 24, 6.5, ivory)
    box(605, y - 16, 111, 27, 2, '#0c1314', '#515254')
    text('−', 591, y + 17)
    text('⇄', 660, y + 16, 11, ivory)
    text('+', 731, y + 17)
  }
  for (const x of [586, 740]) text('VS', x, 186, 7, ivory)
  box(598, 189, 131, 26, 1, '#0c1413', '#505255')
  text('DME   /   NM', 661, 184, 6.2, ivory)
  text('XPDR', 591, 237, 7)
  text('MODE  C', 720, 236, 7)
  box(612, 234, 92, 27, 2, '#0e1315', '#565754')
  for (const [x, y, , str] of xpdrKeys) {
    box(x - 7, y - 5.5, 14, 11, 1, '#111317', '#515354')
    text(str, x, y, 8.7, ivory)
  }
  box(775, 139, 310, 109, 5, grad(139, 248, '#3d3f40', '#161819'), '#0a0a0a')
  text('CHRONO', 798, 166, 7)
  text('PUSH', 798, 219, 6.2, ivory)
  shadow(c, 798, 198, 14)
  text('S K Y H A W K    1 7 2     /     F L I G H T   M O N I T O R', 940, 149, 7, ivory)
  box(816, 156, 250, 83, 4, grad(156, 239, '#102126', '#081014'), '#676868')
  for (const [x, id, label] of rockers) {
    shadow(c, x, 315, 21)
    box(x - 12, 292, 24, 43, 1.5, '#0b0c0d', '#929497')
    text(label, x, 284, id === 'avionics' ? 6.5 : 8)
    text('OFF', x, 345, 6.8, steel)
  }
  for (const [x, y, id] of /** @type {any[]} */ (pulls))
    shadow(c, x + 3, y + 6, id === 'parking' ? 20 : 23)
  for (const [x, txt] of /** @type {Array<[number, string]>} */ ([
    [48, 'PARK BRAKE'],
    [119, 'IGNITION'],
    [205, 'MASTER'],
    [333, 'LIGHTS  /  HEAT'],
    [476, 'TRIM'],
    [529, 'THROTTLE'],
    [604, 'MIXTURE'],
    [657, 'FLAPS'],
  ])) {
    text(txt, x, x >= 600 ? 288 : x >= 514 || x === 48 ? 282 : 270, 8.3)
  }
  for (const [x, txt] of [
    [48, 'PULL'],
    [529, 'PUSH  OPEN'],
    [604, 'PUSH  RICH'],
  ])
    text(txt, x, 351, 7.5, ivory)
  shadow(c, 121, 320, 26)
  for (const [i, str] of ['OFF', 'R', 'L', 'BOTH', 'START'].entries()) {
    const a = (-66 + 35 * i) * RAD
    text(str, 119 + 33 * Math.sin(a), 317 - 33 * Math.cos(a), 6.7)
  }
  for (const [x, y] of pairs) shadow(c, x, y + 2, 9)
  box(463, 279, 26, 69, 3, ink, '#b7b8b8')
  text('UP', 450, 290, 6.6)
  text('DN', 450, 337, 6.6)
  box(691, 284, 14, 75, 3, ink, '#90908c')
  for (let i = 0; i < 4; i++) {
    line(716, 288 + i * 20, 724, 288 + i * 20, '#d2d0c9', 1.5)
    text(i ? 10 * i + '°' : 'UP', 732, 288 + i * 20, 8.5)
  }
  box(766, 273, 315, 89, 5, '#25272b', '#13161a')
  for (const [i, label] of [
    'ALT',
    'FIELD',
    'FUEL',
    'INST',
    'FLAP',
    'NAV',
    'LDG',
    'PITOT',
    'STROBE',
    'COM',
    'XPDR',
    'AUDIO',
    'GYRO',
    'CABIN',
    'RADIO',
    'BCN',
  ].entries()) {
    const x = 790 + (i % 8) * 38,
      y = 303 + Math.floor(i / 8) * 42
    text(label, x, y - 17, 6.5, ivory)
    shadow(c, x + 1, y + 2, 11)
  }
  for (const [x, label] of /** @type {Array<[number, string]>} */ ([
    [128, 'FLIGHT CONTROLS  —  FREE & CORRECT'],
    [415, 'FUEL    /    CHECK SELECTOR  &  QUANTITY'],
    [926, 'TRAPANOTTO FLIGHT SIMULATOR'],
  ])) {
    box(x - 92, 379, 184, 19, 2, ink, '#777876')
    text(label, x, 389, 7.7, ivory)
  }
}
function instrument(c, kind, f, settings, nav, drives) {
  let slot = skyDrives[kind]?.[0]
  const s = f.systems,
    a = s.c172,
    live = s.master && a.volts > 18
  const { text, disk, band, line, box, rot, grad } = pen(c)
  const offset = (deg, r) =>
    /** @type {[number, number]} */ ([r * Math.sin(deg * RAD), -r * Math.cos(deg * RAD)])
  const tick = (deg, r, R, col = white, w = 2) => line(...offset(deg, r), ...offset(deg, R), col, w)
  const label = (str, deg, r, size = 16, col = white) => text(str, ...offset(deg, r), size, col)
  const needle = (deg, len = 86, color = white, thick = 4, tail = 21) => {
    rot(deg, () => {
      line(2, -len + 3, 2, tail + 3, '#060809c0', thick + 3)
      if (slot !== undefined) {
        drives[slot++] = (deg - 90) * RAD
        return
      }
      c.fillStyle = color
      c.beginPath()
      c.moveTo(0, -len)
      c.lineTo(thick * 0.65, -len + 13)
      c.lineTo(thick, tail)
      c.lineTo(-thick, tail)
      c.lineTo(-thick * 0.65, -len + 13)
      c.closePath()
      c.fill()
    })
  }
  const cap = () => {
    disk(0, 0, 10, '#2e3336')
    disk(0, -0.6, 7.9, '#090a0b')
    disk(0, 0, 2.5, '#8c8d8d')
  }
  function compass(deg) {
    rot(-deg, () => {
      for (let i = 0; i < 360; i += 5) {
        tick(i, i % 10 ? 87 : i % 30 ? 83 : 78, 94, ivory, i % 30 ? 1.7 : 3)
        if (!(i % 30)) rot(i, () => text(['N', 'E', 'S', 'W'][i / 90] || i / 10, 0, -66, 17, white))
      }
    })
    for (let k = 0; k < 8; k++) tick(k * 45, 91, 101, orange, 6)
  }
  disk(0, 0, 101, grad(-100, 100, '#101316', '#24282b'))
  if (kind === 'speed') {
    const pos = (v) => -164 + v * 1.86
    band(91, pos(48), pos(128), green, 8)
    band(91, pos(128), pos(163), yellow, 8)
    band(84, pos(40), pos(85), white, 6)
    tick(pos(163), 69, 96, red, 6)
    for (let i = 20; i <= 180; i += 5) {
      tick(pos(i), i % 10 ? 84 : 77, 95, white, 2)
      if (i % 20 === 0) label(i, pos(i), 64, 16)
    }
    text('AIRSPEED', 0, -28, 12)
    text('KNOTS', 0, 28, 11, ivory)
    needle(pos(clamp(f.indicated * 1.94384, 0, 180)))
    cap()
  } else if (kind === 'horizon') {
    c.save()
    c.rotate(-a.gyroRoll)
    c.translate(0, clamp(a.gyroPitch * DEG, -42, 42) * 2.2)
    box(-106, -222, 212, 222, 0, grad(-90, 0, '#245388', '#78c0e6'))
    box(-106, 0, 212, 222, 0, grad(0, 90, '#ac713f', '#6d3f2d'))
    line(-100, 0, 100, 0, white, 3)
    for (let i = -30; i <= 30; i += 5)
      if (i) {
        const w = i % 10 ? 11 : 21
        line(-w, i * 2.2, w, i * 2.2, ivory, 1.8)
        if (i % 10 === 0) for (const side of [-1, 1]) text(Math.abs(i), 34 * side, i * 2.2, 10)
      }
    c.restore()
    band(96, -90, 90, '#111315', 24)
    for (const i of [-90, -60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60, 90])
      tick(i, i % 30 ? 89 : 82, 98, white, 3)
    tick(-a.gyroRoll * DEG, 70, 86, orange, 9)
    for (const col of [ink, orange])
      for (const k of [-1, 1]) {
        line(k * 20, 0, k * 85, 0, col, col === ink ? 10 : 6)
        line(k * 20, 0, k * 20, 10, col, col === ink ? 10 : 5)
      }
    disk(0, 0, 6, ink)
    disk(0, 0, 3.7, orange)
    if (a.vacuum < 0.65) {
      box(39, -45, 38, 16, 1, '#b32c19')
      text('VAC', 58, -37, 12)
    }
  } else if (kind === 'altimeter') {
    for (let i = 0; i < 50; i++) {
      tick(7.2 * i, i % 5 ? 85 : 77, 94, white, i % 5 ? 2 : 3)
      if (i % 5 === 0) label(i / 5, 7.2 * i, 65, 19)
    }
    text('ALT', 0, -35, 15)
    text('FEET', 0, 36, 12, ivory)
    box(23, -11, 36, 22, 2, '#e3dfcc')
    text(a.baro, 41, 0, 13, ink)
    const feet = a.altitude(f.pos[1] * 3.28084)
    needle(feet * 0.0036, 68, orange, 2, 4)
    needle(feet * 0.036, 52, ivory, 6, 13)
    needle(feet * 0.36, 88, white, 3.6)
    cap()
  } else if (kind === 'turn') {
    text('TURN COORD.', 0, -59, 12)
    for (const k of [-1, 1]) {
      line(71 * k, 0, 96 * k, 0, white, 4)
      tick(111 * k, 73, 92, white, 4)
      text(k < 0 ? 'L' : 'R', 62 * k, 43, 17)
    }
    rot(live ? clamp(a.turnRate * DEG * 7, -39, 39) : 0, () => {
      line(-75, 0, 75, 0, white, 6)
      line(0, 0, 0, -24, white, 5)
      line(-24, -18, 24, -18, white, 4)
      disk(0, 0, 10, white)
    })
    text('2 MIN', 0, 31, 13, ivory)

    c.save()
    c.translate(0, -53)
    band(115, 155, 205, white, 20)
    for (const k of [-6, 6]) tick(180 + k, 105, 125, ink, 2)
    disk(...offset(180 + clamp(f.beta * 100, -20, 20), 115), 9, ink)
    c.restore()
    if (!live) {
      box(-23, -46, 46, 18, 1, '#be391c')
      text('OFF', 0, -37, 12)
    }
  } else if (kind === 'direction') {
    compass(a.gyroHeading * DEG)
    tick(a.hdg - a.gyroHeading * DEG, 80, 100, orange, 11)
    line(0, 47, 0, -54, ivory, 6)
    line(-47, -11, 47, -11, ivory, 7)
    line(-19, 35, 19, 35, ivory, 5)
    if (a.vacuum < 0.65) {
      box(27, 16, 35, 16, 1, '#b32c19')
      text('VAC', 44, 24, 11)
    }
  } else if (kind === 'vertical') {
    for (let i = -20; i <= 20; i++) {
      tick(-90 + 8 * i, i % 5 ? 85 : 76, 94, white, 2)
      if (i % 5 === 0) label(Math.abs(i), -90 + 8 * i, 63, 16)
    }
    text('VERTICAL', 0, -30, 12)
    text('SPEED', 0, -17, 11)
    text('100 FT / MIN', 0, 28, 11, ivory)
    text('UP', -44, -15, 10)
    text('DN', -44, 15, 10)
    needle(-90 + 8 * clamp(a.vertical / 100, -20, 20))
    cap()
  } else if (kind === 'vor') {
    compass(a.obs)
    for (let i = -4; i <= 4; i++) disk(i * 11, 0, i ? 2 : 5, white)
    line(0, -54, 0, -40, white, 3)
    line(0, 40, 0, 54, white, 3)
    if (nav.on) {
      const x = nav.deflection * 44
      line(x, -39, x, 39, yellow, 4)
      text(nav.to ? 'TO' : 'FROM', 0, -29, 11, ivory)
    } else {
      box(-21, -35, 42, 15, 1, '#ca3417')
      text('NAV', 0, -27, 12)
    }
  } else if (kind === 'bearing') {
    compass(f.heading * DEG)
    text('BRG', 0, 24, 11, ivory)
    if (nav.on) {
      needle(nav.bearing * DEG - f.heading * DEG, 82, yellow, 3, 65)
      cap()
    } else {
      box(-21, -34, 42, 15, 1, '#b32c19')
      text('OFF', 0, -26, 11)
    }
  } else if (kind === 'rpm') {
    const pos = (v) => -131 + v * 9
    band(92, pos(19), pos(27), green, 9)
    tick(pos(27), 72, 97, red, 5)
    for (let i = 0; i <= 30; i++) {
      tick(pos(i), i % 5 ? 85 : 77, 94, white, 2)
      if (i % 5 === 0) label(i, pos(i), 62, 18)
    }
    text('RPM', 0, -33, 13)
    text('× 100', 0, -19, 11, ivory)
    box(-40, 27, 80, 21, 2, '#090a0b', '#64666a')
    text((213.4 + a.hobbs).toFixed(1).padStart(6, '0'), 0, 38, 17, ivory, 'monospace')
    text('HOURS', 0, 60, 11, ivory)
    needle(pos(a.rpm / 100))
    cap()
  } else if (kind === 'clock') {
    const t = settings.hour + f.time / 3600
    for (let k = 0; k < 60; k++) {
      tick(k * 6, k % 5 ? 89 : 81, 95, white, k % 5 ? 1.5 : 3)
      if (k % 5 === 0) label(k / 5 || 12, k * 6, 66, 17)
    }
    text('LOCAL', 0, 29, 11, ivory)
    needle(t * 30, 50)
    needle(t * 360, 79, white, 3)
    needle(t * 21600, 87, orange, 1.5)
    cap()
  } else if (kind === 'oil' || kind === 'fuel') {
    for (const k of [0, 1]) {
      c.save()
      c.translate(0, k ? 78 : 19)
      const isFuel = kind === 'fuel'
      const value = isFuel
        ? live
          ? (2 * a.quantity(s, k ? 1 : -1)) / s.capacity
          : 0
        : k
          ? a.oilPressure / 105
          : a.oilTemp / 145
      const hue = isFuel ? '#cb4b2e' : green
      band(88, -43, 43, ivory, 2)
      band(86, isFuel ? -43 : -8, isFuel ? -31 : 22, hue, 7)
      for (let i = -4; i <= 4; i++) tick(i * 10, 79, 90, white, 2)
      text(isFuel ? 'E' : '0', -57, -51, 15)
      text(isFuel ? 'F' : k ? '105' : '145', 57, -51, 14)
      text(isFuel ? (k ? 'FUEL   R' : 'FUEL   L') : k ? 'OIL   PSI' : 'OIL   °C', 0, -62, 13, ivory)
      tick(-42 + 84 * clamp(value), 45, 89, orange, 5)
      c.restore()
    }
  } else {
    const amps = kind === 'amps'
    band(75, -80, 80, white, 3)
    if (!amps) band(72, 10, 40, green, 8)
    for (let i = -4; i <= 4; i++) tick(i * 20, 65, 80, white, 2)
    text(amps ? '−60' : '0', -61, 10, 14)
    text(amps ? '+60' : '8', 61, 10, 14)
    text(amps ? '0' : '4', 0, -50, 17)
    text(amps ? 'AMPS' : 'SUCTION', 0, 48, 15, ivory)
    needle(amps ? clamp(a.amps / 60, -1, 1) * 80 : -80 + 100 * a.vacuum, 73, white, 3)
    cap()
  }
}

const activeGreen = '#8cffa8',
  aqua = '#87dcdc'
const duration = (seconds) =>
  [Math.floor(seconds / 60), Math.floor(seconds % 60)].map((n) => String(n).padStart(2, '0')).join(':')
function pilotDisplay(c, f, p) {
  const a = f.systems.c172,
    ap = a.pilot
  const { text, line, box } = p
  const speedMode = ap.enabled && ap.mode === 'VS'
  const level = ap.selected ?? Math.round(a.altitude(f.pos[1] * 3.28084) / 100) * 100
  const vertical = (ap.vs >= 0 ? '+' : '') + ap.vs
  const course = String(a.hdg || 360).padStart(3, '0')
  const left = ap.enabled ? (ap.heading ? 'HDG' : 'ROL') : 'STBY'
  const right = ap.enabled ? ap.mode : 'SEL'
  const pilotColour = ap.enabled ? activeGreen : aqua
  const modeFlags = [
    ap.enabled,
    ap.enabled && ap.heading,
    false,
    ap.enabled && !speedMode,
    speedMode,
    ap.armed,
  ]
  for (const [i, [x, y]] of pilotKeys.entries()) {
    if (modeFlags[i] || a.lampTest) {
      box(x - 9, y - 7, 18, 14, 1, '#4ffe942a')
      line(x - 6, y - 5, x + 6, y - 5, activeGreen, 1.4)
    }
  }
  if (ap.flash > 0) {
    text('AP  DISC', 661, 22, 13, Math.floor(ap.flash * 4) % 2 ? red : orange, 'monospace')
  } else {
    text(left, 611, 22, 10.9, pilotColour, 'monospace')
    text(course, 642, 22, 11.9, ivory, 'monospace')
    text(right, 671, 22, 10.9, pilotColour, 'monospace')
    text(
      speedMode ? vertical : ap.enabled ? Math.round(ap.hold) : level,
      704,
      22,
      11.9,
      ivory,
      'monospace',
    )
  }
  const metric = (label, value, x, y, color = ivory) => {
    text(label, x, y, 7.8, aqua)
    text(value, x, y + 14, 14.3, color, 'monospace')
  }
  line(822, 198, 1060, 198, '#224345', 0.9)
  for (const x of [899, 982]) line(x, 162, x, 234, '#224345', 0.9)
  metric(ap.armed ? 'ARM  /  FT' : 'SEL  /  FT', level, 858, 166, ap.armed ? activeGreen : yellow)
  metric('V/S  /  FPM', Math.round(f.vs * 19.685) * 10, 940, 166)
  metric('FUEL  /  L/H', a.flow.toFixed(1), 1023, 166)
  metric(
    a.timing ? 'CHRONO  RUN' : 'CHRONO',
    duration(a.timer),
    858,
    208,
    a.timing ? activeGreen : ivory,
  )
  metric('BUS  /  V', a.volts.toFixed(1), 940, 208, a.volts < 26 ? yellow : activeGreen)
  metric(
    (a.feed < 0 ? 'L' : a.feed > 0 ? 'R' : 'L+R') + ' ENDUR  H:M',
    a.flow > 1 ? duration((a.quantity(f.systems) / a.flow) * 60) : '--:--',
    1023,
    208,
    a.quantity(f.systems) < (a.feed ? 8.5 : 17) ? yellow : ivory,
  )
  c.shadowBlur = 0
}

// One immutable plate and a single upload per refresh, including moving hands,
// radio displays and the annunciator strip.
export class SkyhawkDisplay {
  constructor() {
    this.canvas = document.createElement('canvas')
    this.plate = document.createElement('canvas')
    for (const surface of [this.canvas, this.plate]) {
      surface.width = width * 2
      surface.height = atlasHeight * 2
      surface.getContext('2d', { alpha: false }).scale(2, 2)
    }
  }
  update(app, hover) {
    const f = app.flight,
      s = f.systems,
      a = s.c172
    const nav = a.receiver(f, app.world.runway)
    if (!this.ready) {
      plate(this.plate.getContext('2d'), s)
      this.ready = true
    }
    const c = this.canvas.getContext('2d')
    c.drawImage(this.plate, 0, 0, width, atlasHeight)
    const p = pen(c)
    const { box, line, disk, text } = p
    c.save()
    c.translate(0, 53)
    box(820, 370, 220, 49, 2, ink)
    c.clip()
    const heading = f.heading * DEG
    for (let i = Math.floor(heading / 5) - 7; i < Math.floor(heading / 5) + 8; i++) {
      const degree = (((i * 5) % 360) + 360) % 360,
        x = 930 + (heading - i * 5) * 3.25
      line(x, 371, x, i % 2 ? 379 : 384, ivory, 2)
      if (degree % 30 === 0) text(['N', 'E', 'S', 'W'][degree / 90] || degree / 10, x, 401, 26)
    }
    line(930, 370, 930, 419, orange, 3)
    c.restore()
    this.drives = []
    for (const [x, y, r, kind] of dials) {
      c.save()
      c.translate(x, y)
      c.scale(r * 0.009, r * 0.009)
      c.beginPath()
      c.arc(0, 0, 100, 0, 2 * PI)
      c.clip()
      instrument(c, kind, f, app.settings, nav, this.drives)
      const glass = c.createRadialGradient(0, 0, 64, 0, 0, 100)
      glass.addColorStop(0, '#030a1000')
      glass.addColorStop(0.78, '#02060712')
      glass.addColorStop(1, '#02050ab3')
      disk(0, 0, 101, glass)
      c.restore()
    }
    for (const [x, y, id, legend, side] of feedKeys) {
      const selected = a.feed === side
      box(x - 26, y - 9, 52, 18, 2, selected ? '#dad1ad' : '#20242b', hover === id ? white : '#777977')
      text(legend, x, y, 9.5, selected ? ink : ivory)
    }
    for (const side of [-1, 1]) {
      const x = 930 + 120 * side
      const amount = a.quantity(s, side)
      box(x - 31, 253, 62, 18, 2, ink, '#36383c')
      if (s.master && a.volts > 17) {
        const tint = amount < 8.5 ? yellow : green
        text((side < 0 ? 'L ' : 'R ') + amount.toFixed(1) + ' L', x, 260, 9.2, tint, 'monospace')
        line(x - 27, 268, x + 27, 268, '#3d4750', 1.8)
        line(x - 27, 268, x - 27 + (amount / s.capacity) * 108, 268, tint, 1.8)
      }
    }
    if (s.master && a.volts > 17) {
      const alarm = [
        a.volts < 26,
        a.oilPressure < 18,
        a.vacuum < 0.65,
        f.stall,
        a.pitot,
        a.quantity(s) < (a.feed ? 8.5 : 17),
      ]
      const glow = !!app.settings?.quality && !app.settings?.touch
      for (const [i, str] of [
        'LOW VOLTS',
        'OIL PRESS',
        'VAC',
        'STALL',
        'PITOT HT',
        'LOW FUEL',
      ].entries())
        if (alarm[i] || a.lampTest) {
          const x = 228 + i * 59,
            color = i === 4 ? '#6adc96' : i === 1 || i === 3 ? '#fc623b' : yellow
          if (glow) {
            c.shadowColor = color
            c.shadowBlur = 6
          }
          box(x - 27, 8, 54, 12, 1, color)
          if (glow) c.shadowBlur = 0
          text(str, x, 14.5, 6.7, ink)
        }
    }
    if (s.screens) {
      pilotDisplay(c, f, p)
      const glow = !!app.settings?.quality && !app.settings?.touch
      if (glow) {
        c.shadowColor = '#ef620f83'
        c.shadowBlur = 6
      }
      for (const [y, id] of radios) {
        for (const i of [0, 1])
          text(
            (a[id][i] / 1000).toFixed(id === 'com' ? 3 : 2),
            633 + 55 * i,
            y - 2,
            12.1,
            i ? '#ff995a' : '#ffbd6e',
            'monospace',
          )
      }
      text(nav.on ? app.world.runway.code : '— — —', 623, 201, 11, '#73ff8a', 'monospace')
      text(nav.on ? nav.distance.toFixed(1) + ' NM' : '— — . —', 683, 201, 13, '#73ff8a', 'monospace')
      text(a.xpdr ? 'ALT' : 'STBY', 633, 247, 10, orange, 'monospace')
      text(
        a.entry ? a.entry.padEnd(4, '_') : a.code,
        674,
        247,
        17,
        a.entry ? white : yellow,
        'monospace',
      )
      if (glow) c.shadowBlur = 0
    }
    line(457, 314 - f.trim * 174, 466, 314 - f.trim * 174, yellow, 3)
    if (hover)
      for (const [x, y, , id, w, h] of targets(s, f.throttle)) {
        if (hover === id) box(x - w, y - h, w * 2, h * 2, 3, '#51eaff24', '#75e9fe')
      }
    return this.canvas
  }
}
