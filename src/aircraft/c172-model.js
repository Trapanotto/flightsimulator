import { skyhawkCabin } from './c172-cabin.js'
import { dialDrive, skyDrives } from './dial-drive.js'
import { Shape } from './aircraft.js'
import { PI, add, basis, modelMatrix } from '../engine/math.js'
import {
  at,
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
  encoderKeys,
  pulls,
  travel,
} from './c172-layout.js'

const black = [0.061, 0.065, 0.068],
  ebony = [0.094, 0.103, 0.11],
  graphite = [0.18, 0.191, 0.202],
  rubber = [0.038, 0.04, 0.043],
  nickel = [0.54, 0.56, 0.57, 3],
  metal = [0.3, 0.32, 0.34, 3],
  chrome = [0.77, 0.79, 0.81, 3],
  white = [0.84, 0.838, 0.79],
  cream = [0.64, 0.588, 0.495],
  red = [0.86, 0.066, 0.032],
  brick = [0.49, 0.027, 0.016],
  umber = [0.26, 0.217, 0.17],
  dashSkin = [1, 1, 1, 5],
  lens = [1, 1, 1, 6]
const shift = (p, z) => add(p, [0, 0, z])
const uv = (x, y) => [(2048 * x) / width, (2048 * y) / atlasHeight]

function cap(m, p, r, color, n = 24) {
  m.tube(p, shift(p, 0.00045), r, color, 0, n)
}
function barrel(m, p, r, d, color, n = 24) {
  m.tube(shift(p, -d), p, r, color, r, n)
  cap(m, p, r, color, n)
}
function screw(m, p) {
  barrel(m, p, 0.003, 0.002, metal, 10)
  m.tube(
    add(p, [-0.0016, -0.0008, 0.0006]),
    add(p, [0.0016, 0.0008, 0.0006]),
    0.00058,
    rubber,
    0.00058,
    5,
  )
}
function knurl(m, p, r, d, color, n = 20) {
  // Faceted finger notches of a machined knob.
  m.surface(
    n * 2,
    1,
    (u, v) => {
      const a = u * PI * 2,
        R = r * (0.95 + 0.05 * Math.cos(n * a))
      return add(p, [R * Math.cos(a), R * Math.sin(a), -d * (1 - v)])
    },
    color,
  )
  m.tube(p, shift(p, 0.0015), r, rubber, r * 0.9, n)
  cap(m, shift(p, 0.0015), r * 0.9, color, n)
}
function dial(m, x, y, r) {
  const loop = (d, z, t, Z, color) => {
    m.tube(at(x, y, z), at(x, y, Z), d * 0.001, color, t * 0.001, 64)
  }
  // Instrument housing, a burnished edge and a recessed lens. The lens is
  // curved independently of the panel so its reflections move with the head.
  loop(r + 1, 0, r, 6, black)
  loop(r, 6, r - 0.8, 7.4, metal)
  loop(r - 0.8, 7.4, 0.93 * r, 7.7, ebony)
  loop(0.93 * r, 7.7, 0.89 * r, 2.5, rubber)
  const face = (u, v) => [
    x + Math.cos(2 * PI * u) * v * r * 0.896,
    y + Math.sin(2 * PI * u) * v * r * 0.896,
  ]
  m.surface(
    64,
    4,
    (u, v) => at(...face(u, v), 2.7 + 1.6 * (1 - v * v)),
    lens,
    (u, v) => uv(...face(u, v)),
  )
}
function cabin(m, plinth) {
  // The pilot sits left of the centre line. Windshield, door sill and upper
  // wing braces meet on either side of the instrument deck.
  const center = 0.269
  const loc = (side, d, y, z) => [center + side * d, y, z]
  plinth(m, at(550, 237, -2), 1.16, 0.508, 0.131, 0.035, ebony)
  m.surface(1, 1, (u, v) => [center - 0.565 + 1.13 * u, -0.31 - 0.718 * v, -0.77], rubber)
  for (const side of [-1, 1]) {
    // Cream A pillar with double dark weather seals and exposed fasteners.
    const post = (t, d = 0, f = 0) =>
      loc(side, 0.545 - 0.05 * t + d, -0.253 + 0.564 * t, -0.945 + 0.501 * t + 0.047 * t * t + f)
    for (let j = 0; j < 10; j++) {
      const a = j / 10,
        b = (j + 1) / 10
      for (const [d, z, r, mat] of /** @type {any[]} */ ([
        [0, 0, 0.034, cream],
        [-0.019, -0.024, 0.017, black],
        [0.024, 0.021, 0.012, rubber],
        [-0.032, 0.006, 0.003, umber],
      ])) {
        m.tube(post(a, d, z), post(b, d, z), r, mat, r, 16)
      }
      if (j % 3 === 1) m.oval(post(a, -0.023, 0.025), [0.004, 0.004, 0.004], nickel, 10)
    }
    m.tube(post(1), loc(side, 0.523, 0.25, 0.47), 0.037, cream)
    m.tube(post(1), [center, 0.297, -0.424], 0.034, cream)
    m.tube(post(0.94), [center, 0.268, -0.451], 0.009, black)
    // Visible corner vents, with concentric escutcheons and a divider.
    const vent = loc(side, 0.522, 0.24, -0.386)
    barrel(m, vent, 0.031, 0.069, graphite)
    barrel(m, shift(vent, 0.003), 0.028, 0.006, metal)
    barrel(m, shift(vent, 0.014), 0.024, 0.019, ebony)
    barrel(m, shift(vent, 0.015), 0.019, 0.002, rubber)
    m.tube(add(vent, [-0.019, 0, 0.017]), add(vent, [0.019, 0, 0.017]), 0.003, graphite)
  }
  // Properly padded coaming, defroster slots and a double stitched edge.
  plinth(m, [center, -0.129, -0.672], 1.16, 0.029, 0.178, 0.014, black)
  for (let i = 0; i < 2; i++) {
    const z = -0.68 - 0.012 * i
    m.tube([center - 0.574, -0.115, z], [center + 0.574, -0.115, z], 0.0018, graphite)
    for (let j = 0; j < 119; j++) {
      const x = center - 0.573 + 0.0096 * j
      m.tube([x, -0.113, z], [x + 0.0056, -0.113, z], 0.0006, umber, 0.0006, 5)
    }
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 29; i++) {
      const x = center + side * (0.137 + i * 0.009)
      m.tube([x, -0.114, -0.774], [x, -0.114, -0.839], 0.0026, rubber, 0.0026, 6)
    }
    const x = center + side * 0.561
    plinth(m, [x, -0.377, -0.694], 0.018, 0.443, 0.12, 0.008, ebony)
    m.tube([x, -0.168, -0.693], [x, -0.584, -0.693], 0.004, graphite)
    // Under-panel pedals with upper brakes.
    for (const foot of [-1, 1]) {
      const pedal = x - side * 0.292 + foot * 0.082
      m.tube([pedal, -0.966, -0.64], [pedal, -0.771, -0.604], 0.014, metal)
      plinth(m, [pedal, -0.795, -0.579], 0.104, 0.154, 0.032, 0.017, graphite)
      for (let i = 0; i < 8; i++)
        m.tube(
          [pedal - 0.041, -0.846 + i * 0.015, -0.577],
          [pedal + 0.041, -0.846 + i * 0.015, -0.577],
          0.004,
          rubber,
        )
    }
  }
  // Magnetic compass on a glare-shield pedestal.
  const compass = [center, -0.065, -0.785]
  plinth(m, [center, -0.107, -0.766], 0.126, 0.016, 0.097, 0.006, ebony)
  plinth(m, compass, 0.11, 0.073, 0.097, 0.014, black)
  plinth(m, shift(compass, 0.004), 0.093, 0.039, 0.014, 0.009, graphite)
  m.surface(
    8,
    1,
    (u, v) => add(compass, [(u - 0.5) * 0.085, 0.015 - v * 0.03, 0.006 + 0.004 * Math.sin(PI * u)]),
    lens,
    (u, v) => uv(820 + u * 220, 423 + v * 49),
  )
  for (const h of [-1, 1]) screw(m, add(compass, [0.035 * h, -0.026, 0.003]))
}

function panel(m, plinth) {
  m.surface(
    1,
    1,
    (u, v) => at(width * u, height * v),
    dashSkin,
    (u, v) => uv(width * u, height * v),
  )
  for (const [x, y, r, kind] of dials) {
    dial(m, x, y, r)
    if (skyDrives[kind]) dialDrive(m, at(x, y, 4.8), r * 0.000896, skyDrives[kind])
  }
  for (const x of [11, 111, 560, 768, 1090])
    for (const y of [11, 248, 367, 411]) screw(m, at(x, y, 1.5))
  m.tube(at(0, 258, 1), at(766, 258, 1), 0.0014, metal)
  m.tube(at(0, 363, 1), at(1100, 363, 1), 0.0014, black)
  for (const [x, y, id] of pairs) {
    knurl(m, at(x, y, 21), 0.0069, 0.022, graphite, 16)
    m.tube(at(x - 3.5, y, 23), at(x + 3.5, y, 23), 0.0007, white)
    if (id.endsWith('plus')) m.tube(at(x, y - 3.5, 23), at(x, y + 3.5, 23), 0.0007, white)
  }
  for (const x of [565, 756]) plinth(m, at(x, 143, 9), 0.004, 0.269, 0.01, 0.001, black)
  for (const y of [6, 56, 117, 178, 224, 276])
    plinth(m, at(660, y, 6), 0.19, 0.003, 0.008, 0.001, ebony)
  for (const [y] of radios) {
    for (const x of [590, 731]) {
      barrel(m, at(x, y, 9), 0.012, 0.011, black)
      barrel(m, at(x, y, 12), 0.011, 0.004, metal)
      knurl(m, at(x, y, 22), 0.0095, 0.01, graphite)
      m.tube(at(x, y - 7, 24), at(x, y - 3, 24), 0.00088, white)
    }
  }
  // Thin bronze trim around the elastomer switches. Rubber keys and lenses
  // use the same atlas as the numerals so the backlight travels with them.
  for (const [x, y] of [...pilotKeys, ...xpdrKeys, ...feedKeys]) {
    const big = y < 100,
      w = y === 262 ? 52 : big ? 19 : 14,
      h = y === 262 ? 18 : big ? 15 : 11
    plinth(m, at(x, y, 1), w * 0.001, h * 0.001, 0.003, 0.0015, black)
    m.surface(
      4,
      1,
      (u, v) => at(x + (u - 0.5) * (w - 1), y + (v - 0.5) * (h - 1), 3.5 + 0.4 * Math.sin(PI * u)),
      lens,
      (u, v) => uv(x + (u - 0.5) * (w - 1), y + (v - 0.5) * (h - 1)),
    )
  }
  for (const [x, y, id] of /** @type {Array<[number, number, string]>} */ (encoderKeys)) {
    barrel(m, at(x, y, 3), 0.01, 0.005, metal)
    knurl(m, at(x, y, 14), 0.008, 0.012, graphite)
    m.tube(at(x - 3.4, y, 16), at(x + 3.4, y, 16), 0.00078, white)
    if (id.endsWith('plus')) m.tube(at(x, y - 3.4, 16), at(x, y + 3.4, 16), 0.00078, white)
  }
  for (const [x, y] of [
    [785, 151],
    [1076, 151],
    [785, 236],
    [1076, 236],
  ])
    screw(m, at(x, y, 3))
  for (const [x, y, w, h] of [
    [930, 139, 311, 3],
    [930, 248, 311, 3],
    [775, 193, 3, 109],
    [1085, 193, 3, 109],
  ]) {
    plinth(m, at(x, y, 3), w * 0.001, h * 0.001, 0.005, 0.001, black)
  }
  for (const x of [589, 732]) knurl(m, at(x, 253, 17), 0.009, 0.018, black)
  knurl(m, at(797, 196, 17), 0.012, 0.018, graphite)
  for (let i = 0; i < 16; i++) {
    const x = 790 + (i % 8) * 38,
      y = 303 + Math.floor(i / 8) * 42
    barrel(m, at(x, y, 2), 0.009, 0.004, metal, 6)
    barrel(m, at(x, y, 10), 0.006, 0.008, black, 12)
    barrel(m, at(x, y, 11), 0.004, 0.002, white, 12)
  }
  for (const [x] of rockers) {
    for (const sign of [-1, 1]) plinth(m, at(x + sign * 12, 313, 9), 0.002, 0.044, 0.01, 0.001, rubber)
  }
  for (const [x, y] of [...pulls, [119, 317]]) {
    barrel(m, at(x, y, 3), 0.019, 0.006, ebony)
    barrel(m, at(x, y, 6), 0.016, 0.0035, metal, 8)
    barrel(m, at(x, y, 8), 0.012, 0.003, chrome)
    barrel(m, at(x, y, 9), 0.009, 0.003, black)
  }
  for (const x of [281, 819]) {
    barrel(m, at(x, 351, 5), 0.031, 0.006, black)
    barrel(m, at(x, 351, 9), 0.023, 0.006, metal)
    for (let k = 0; k < 6; k++) {
      const r = 0.024 - k * 0.0017
      m.tube(at(x, 351, 9 + 6 * k), at(x, 351, 12 + 6 * k), r, rubber, r - 0.004, 24)
      m.tube(at(x, 351, 12 + 6 * k), at(x, 351, 15 + 6 * k), r - 0.004, ebony, r - 0.0017, 24)
    }
  }
}
function yoke(m, plinth) {
  m.tube([0, 0, -0.227], [0, 0, 0], 0.012, nickel, 0.014, 28)
  m.tube([0, 0, -0.069], [0, 0, -0.018], 0.016, black, 0.03, 28)
  plinth(m, [0, 0, 0.012], 0.096, 0.064, 0.048, 0.019, black)
  plinth(m, [0, 0.001, 0.014], 0.081, 0.051, 0.005, 0.016, metal)
  plinth(m, [0, 0.001, 0.016], 0.078, 0.048, 0.004, 0.015, ebony)
  for (const side of [-1, 1]) {
    const p = (x, y, z) => [side * x * 0.001, y * 0.001, z * 0.001]
    // Swept cast arms, finger scallops and stitched grip seams.
    const arm = (t) => p(26 + 98 * Math.sin(t * 1.44), -9 - 25 * Math.sin(t * PI) + 12 * t, 18 * t - 10)
    for (let i = 0; i < 18; i++) {
      const a = i / 18,
        b = (i + 1) / 18
      m.tube(
        arm(a),
        arm(b),
        0.019 - 0.004 * Math.sin(a * PI),
        black,
        0.019 - 0.004 * Math.sin(b * PI),
        20,
      )
      m.tube(add(arm(a), [0, 0.005, 0.015]), add(arm(b), [0, 0.005, 0.015]), 0.0013, metal, 0.0013, 6)
    }
    m.oval(p(123, 6, 9), [0.019, 0.021, 0.019], black, 18)
    m.surface(
      28,
      32,
      (u, v) => {
        const a = u * PI * 2
        const R =
          16 + 2.2 * Math.cos(8 * v * PI) * Math.max(0, -Math.sin(a)) + 2.5 * Math.cos(2 * PI * v)
        return p(123 - 7 * v + R * Math.cos(a), 3 + 84 * v, 8 + 7 * v + R * Math.sin(a))
      },
      ebony,
    )
    m.oval(p(116, 87, 15), [0.019, 0.015, 0.019], black, 20)
    for (let k = 0; k < 12; k++)
      m.tube(
        p(126 - 0.55 * k, k * 6 + 7, 24 + 0.5 * k),
        p(125.6 - 0.55 * k, k * 6 + 10.5, 24 + 0.5 * k),
        0.0006,
        graphite,
        0.0006,
        5,
      )
    m.tube(p(115, 93, 15), p(115, 102, 15), 0.008, metal)
    m.tube(p(115, 102, 15), p(115, 105, 15), 0.006, side === -1 ? red : graphite)
    m.oval(p(115, 105, 15), [0.006, 0.002, 0.006], side === -1 ? red : graphite, 10)
    screw(m, p(31, 0, 17))
  }
  // Original wing badge inlaid in the horn centre.
  barrel(m, [0, 0, 0.017], 0.013, 0.002, metal)
  barrel(m, [0, 0, 0.018], 0.011, 0.001, brick)
  for (let j = 0; j < 2; j++)
    plinth(m, [0, 0, 0.019], j ? 0.014 : 0.004, j ? 0.004 : 0.014, 0.001, 0.0007, white)
}

const ident = modelMatrix(basis(0))
export function skyhawkMesh(gl, plinth) {
  const dash = new Shape()
  cabin(dash, plinth)
  panel(dash, plinth)
  const models = []
  function part(fn) {
    const m = new Shape()
    fn(m)
    const shape = m.build(gl)
    models.push(shape)
    return (shader, point, matrix = ident) => {
      shader.set('rotation', matrix)
      shader.set('offset', point)
      shape.draw()
    }
  }
  const cabin172 = skyhawkCabin(part)
  const horns = part((m) => yoke(m, plinth))
  const key = part((m) => {
    barrel(m, [0, 0, 0.012], 0.004, 0.015, chrome)
    plinth(m, [0, 0.008, 0.019], 0.012, 0.039, 0.014, 0.005, black)
    m.tube([0, 0.007, 0.02], [0, 0.023, 0.02], 0.0011, white)
  })
  const toggle = [red, ebony, white].map((paint, i) =>
    part((m) => {
      plinth(m, [0, 0, 0.009], 0.02, 0.035, 0.018, 0.004, paint)
      for (let j = 0; j < 3; j++)
        m.tube(
          [-0.007, -0.012 + 0.0023 * j, 0.009],
          [0.007, -0.012 + 0.0023 * j, 0.009],
          0.00075,
          i === 0 ? brick : i === 1 ? graphite : cream,
        )
      m.tube([-0.005, 0.009, 0.009], [0.005, 0.009, 0.009], 0.001, i === 2 ? black : white)
    }),
  )
  const knobs = pulls.map(([, , id]) =>
    part((m) => {
      m.tube([0, 0, -0.096], [0, 0, -0.007], 0.0055, nickel)
      if (id === 'parking') {
        plinth(m, [0, 0, 0], 0.046, 0.02, 0.019, 0.007, black)
        plinth(m, [0, 0, 0.001], 0.024, 0.004, 0.002, 0.001, red)
      } else {
        const fuel = id === 'fuel'
        barrel(m, [0, 0, -0.023], 0.009, 0.025, metal)
        knurl(m, [0, 0, -0.003], 0.018, 0.026, fuel ? red : black, fuel ? 9 : 24)
        barrel(m, [0, 0, 0], 0.013, 0.004, fuel ? brick : graphite)
        if (fuel) barrel(m, [0, 0, 0.003], 0.006, 0.005, chrome)
        else m.tube([0, 0.004, 0.001], [0, 0.011, 0.001], 0.0012, white)
      }
    }),
  )
  const flap = part((m) => {
    m.tube([0, 0, -0.034], [0, 0, 0], 0.005, nickel)
    plinth(m, [0, 0, 0.004], 0.041, 0.013, 0.025, 0.005, white)
  })
  const trim = part((m) => {
    m.tube([-0.009, 0, 0], [0.009, 0, 0], 0.034, black)
    for (let i = 0; i < 42; i++) {
      const a = (i * PI) / 21,
        y = 0.034 * Math.cos(a),
        z = 0.034 * Math.sin(a)
      m.tube([-0.009, y, z], [0.009, y, z], 0.0017, i % 7 ? graphite : white, 0.0017, 6)
    }
  })
  return {
    shell: dash.build(gl),
    switchesGL: models,
    draw172(shader, f) {
      cabin172(shader, f)
      const s = f.systems,
        a = s.c172
      const rot = modelMatrix(basis(0, 0, s.roll * 1.42))
      for (const x of [281, 819]) horns(shader, at(x, 351, 181 + s.pitch * 52), rot)
      key(shader, at(119, 317, 10), modelMatrix(basis(0, 0, -1.15 + a.key * 1.84)))
      rockers.forEach(([x, id], i) => {
        const active = id === 'c172-alt' ? a.alt : id === 'c172-pitot' ? a.pitot : s[id]
        toggle[i < 2 ? 0 : i === 2 ? 1 : 2](
          shader,
          at(x, 313, 7),
          modelMatrix(basis(0, active ? -0.39 : 0.39)),
        )
      })
      pulls.forEach(([x, y, id], i) => knobs[i](shader, at(x, y, travel[id](s, f.throttle))))
      flap(shader, at(701, travel.flaps(s), 32))
      trim(shader, at(476, 314, -16), modelMatrix(basis(0, f.trim * 17)))
    },
  }
}
