// The three aircraft, in body axes with the centre of gravity at the origin.
import type { AircraftId } from '../core/contracts.ts'
import type { Vec3 } from '../core/math.ts'
import { MAT, PART, type MeshData } from './layout.ts'
import { Builder, pack, type Section, type Station } from './mesh.ts'

const UP: Vec3 = [0, 1, 0]
const RIGHT: Vec3 = [1, 0, 0]
const SIDES = [-1, 1] as const

const section = (x: number, y: number, z: number, c: number, t: number, m = 0): Section => ({
  p: [x, y, z],
  c,
  t: t * c,
  m,
})

function wheel(b: Builder, x: number, y: number, z: number, r: number, w: number) {
  b.mat = MAT.rubber
  const hub = r * 0.56
  const tyre: [number, number][] = [[-w * 0.36, hub]]
  const n = b.seg(8)
  for (let i = 0; i <= n; i++) {
    const a = Math.PI * (i / n) - Math.PI / 2
    tyre.push([Math.sin(a) * w * 0.5, hub + (r - hub) * (0.35 + 0.65 * Math.abs(Math.cos(a)) ** 0.45)])
  }
  tyre.push([w * 0.36, hub], tyre[0])
  b.lathe([x, y, z], 'x', 18, tyre)
  b.mat = MAT.metal
  b.lathe([x, y, z], 'x', 14, [
    [-w * 0.44, 0],
    [-w * 0.44, hub * 0.3],
    [-w * 0.3, hub * 0.4],
    [-w * 0.26, hub * 0.85],
    [-w * 0.37, hub * 1.02],
    [w * 0.37, hub * 1.02],
    [w * 0.26, hub * 0.85],
    [w * 0.3, hub * 0.4],
    [w * 0.44, hub * 0.3],
    [w * 0.44, 0],
  ])
}

/** Tear-drop wheel fairing around a wheel at x, y, z. */
function spat(b: Builder, x: number, y: number, z: number, r: number) {
  b.mat = MAT.fairing
  const s = r / 0.2
  b.loft(
    [
      [-0.33, 0.03, 0.001, 0.001, 0.001, 2],
      [-0.31, 0.03, 0.055, 0.07, 0.06, 2.2],
      [-0.2, 0.035, 0.1, 0.14, 0.11, 2.4],
      [-0.02, 0.05, 0.12, 0.17, 0.14, 2.5],
      [0.2, 0.06, 0.098, 0.13, 0.12, 2.3],
      [0.48, 0.09, 0.04, 0.05, 0.05, 2],
      [0.62, 0.105, 0.001, 0.001, 0.001, 2],
    ].map(([a, c, w, u, d, e]) => [a * s, c * s, w * s, u * s, d * s, e] as const),
    14,
    0.16,
    [x, y, z],
  )
}

function spinner(b: Builder, y: number, z: number, r: number, l: number) {
  b.part = PART.prop
  b.mat = MAT.chrome
  const profile: [number, number][] = []
  const n = b.seg(8)
  for (let i = 0; i <= n; i++) {
    const t = i / n
    profile.push([-l * (1 - t * t), r * Math.sin((t * Math.PI) / 2) ** 0.92])
  }
  b.lathe([0, y, z], 'z', 18, [...profile, [0.04, r], [0.04, 0]])
}

function propeller(b: Builder, y: number, z: number, blades: number, r: number, chord: number) {
  b.part = PART.blades
  b.mat = MAT.black
  const rows: [number, number, number][] = []
  const n = b.seg(8)
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const s = 0.1 + 0.9 * t
    const round = Math.sqrt(Math.max(0.02, 1 - Math.max(0, (t - 0.82) / 0.18) ** 2))
    rows.push([
      s * r,
      chord * (0.55 + 0.45 * Math.sin(Math.min(1, t * 1.7) * 1.57)) * (1 - 0.35 * t) * round,
      Math.atan(0.27 / s) + 0.05,
    ])
  }
  for (let i = 0; i < blades; i++) b.blade([0, y, z], (i / blades) * 2 * Math.PI + Math.PI / 2, rows)
  b.part = PART.body
}

function seat(b: Builder, x: number, y: number, z: number, w: number) {
  b.mat = MAT.cloth
  b.sweep(
    [
      [x, y, z - 0.42],
      [x, y - 0.02, z - 0.1],
      [x, y + 0.05, z + 0.03],
    ],
    [
      [0.05, w],
      [0.07, w],
      [0.05, w],
    ],
    10,
    UP,
  )
  b.sweep(
    [
      [x, y + 0.02, z],
      [x, y + 0.35, z + 0.08],
      [x, y + 0.6, z + 0.14],
    ],
    [
      [0.05, w],
      [0.06, w],
      [0.045, w * 0.8],
    ],
    10,
  )
  b.sweep(
    [
      [x, y + 0.62, z + 0.14],
      [x, y + 0.78, z + 0.17],
    ],
    [[0.035, w * 0.55]],
    10,
  )
}

/** Upper body and head, only shown from outside. Head centre at x, y, z. */
function person(b: Builder, x: number, y: number, z: number) {
  b.part = PART.outside
  b.mat = MAT.cloth
  b.sweep(
    [
      [x, y - 0.62, z + 0.02],
      [x, y - 0.4, z + 0.02],
      [x, y - 0.24, z + 0.02],
      [x, y - 0.17, z + 0.02],
    ],
    [
      [0.11, 0.16],
      [0.12, 0.2],
      [0.09, 0.2],
      [0.05, 0.08],
    ],
    12,
  )
  for (const s of SIDES)
    b.sweep(
      [
        [x + s * 0.2, y - 0.25, z + 0.02],
        [x + s * 0.25, y - 0.45, z - 0.06],
        [x + s * 0.14, y - 0.5, z - 0.34],
      ],
      [0.055, 0.05, 0.035],
      8,
      UP,
    )
  b.mat = MAT.person
  b.sweep(
    [
      [x, y - 0.13, z],
      [x, y - 0.11, z],
      [x, y - 0.05, z],
      [x, y + 0.03, z],
      [x, y + 0.09, z],
      [x, y + 0.125, z],
    ],
    [0.035, 0.06, 0.088, 0.1, 0.075, 0.02],
    12,
  )
  b.mat = MAT.black
  for (const s of SIDES)
    b.sweep(
      [
        [x + s * 0.075, y, z],
        [x + s * 0.12, y, z],
      ],
      [0.045, 0.04],
      10,
    )
  b.part = PART.body
}

/** Instrument panel with glareshield; the dials are drawn by the shader around `x`, `y`. */
function panel(b: Builder, w: number, y: number, z: number, h: number, hood: number, depth: number) {
  b.part = PART.inside
  b.mat = MAT.panel
  const t = 0.001
  b.loft(
    [
      [z - 0.1, y, w, h, h, 5],
      [z - 0.02, y, w, h, h, 5],
      [z, y, w - 0.02, h - 0.02, h - 0.02, 5],
      [z + t, y, t, t, t, 5],
    ],
    28,
    0.1,
  )
  b.mat = MAT.cloth
  const top = y + h
  b.loft(
    [
      [z - depth, top - 0.05, t, t, t, 3],
      [z - depth + 0.02, top - 0.05, w * 0.76, 0.01, 0.015, 3],
      [z - depth * 0.5, top + hood * 0.8, w * 0.92, 0.018, 0.03, 3],
      [z + 0.03, top + hood, w * 1.02, 0.02, 0.03, 3],
      [z + 0.075, top + hood - 0.004, w * 1.03, 0.014, 0.018, 3],
      [z + 0.085, top + hood - 0.006, t, t, t, 3],
    ],
    28,
    0.12,
  )
  b.part = PART.body
}

/** Dark wall that hides the hollow nose from the cockpit. */
function bulkhead(b: Builder, [z, y, w, up, down, e]: Station) {
  b.part = PART.inside
  b.mat = MAT.black
  const t = 0.001
  b.loft(
    [
      [z, y, t, t, t, e],
      [z, y, w, up, down, e],
      [z + 0.02, y, w, up, down, e],
      [z + 0.021, y, t, t, t, e],
    ],
    24,
    1,
  )
  b.part = PART.body
}

function lamp(b: Builder, mat: number, x: number, y: number, z: number, r = 0.035, l = 0.16) {
  b.mat = mat
  b.sweep(
    [
      [x, y, z - l * 0.5],
      [x, y, z - l * 0.3],
      [x, y, z + l * 0.2],
      [x, y, z + l * 0.5],
    ],
    [r * 0.5, r, r, r * 0.4],
    8,
    UP,
  )
}

function trainer(b: Builder) {
  const hull: Station[] = [
    [-2.13, 0.04, 0.001, 0.001, 0.001, 2.5],
    [-2.12, 0.04, 0.24, 0.17, 0.2, 2.5],
    [-2.06, 0.04, 0.37, 0.25, 0.33, 2.7],
    [-1.9, 0.03, 0.44, 0.31, 0.42, 2.8],
    [-1.5, 0.03, 0.49, 0.36, 0.52, 2.9],
    [-1.08, 0.04, 0.52, 0.41, 0.6, 3],
    [-0.98, 0.04, 0.53, 0.45, 0.61, 3, 0.02],
    [-0.5, 0.05, 0.545, 0.94, 0.63, 3.4, 0.14],
    [-0.3, 0.05, 0.55, 1.0, 0.63, 3.6, 0.15],
    [0.5, 0.05, 0.55, 1.01, 0.62, 3.6, 0.15],
    [1.05, 0.06, 0.52, 0.95, 0.58, 3.4, 0.14],
    [1.9, 0.08, 0.41, 0.5, 0.48, 2.9, 0.05],
    [2.6, 0.1, 0.31, 0.33, 0.38, 2.7],
    [4, 0.13, 0.17, 0.22, 0.24, 2.4],
    [5.1, 0.15, 0.07, 0.14, 0.13, 2.2],
    [5.32, 0.16, 0.03, 0.07, 0.07, 2],
    [5.36, 0.16, 0.001, 0.001, 0.001, 2],
  ]
  b.mat = MAT.skin
  const body = b.loft(hull, 34, 0.21)
  for (const s of SIDES) {
    const [ail, flap] = s < 0 ? [PART.aileronL, PART.flapL] : [PART.aileronR, PART.flapR]
    b.mat = MAT.wing
    b.wing(
      [
        section(0, 0.98, -0.46, 1.63, 0.125, 0.022),
        section(s * 2.6, 1.055, -0.46, 1.63, 0.125, 0.022),
        section(s * 5.36, 1.14, -0.31, 1.13, 0.115, 0.02),
      ],
      UP,
      26,
      [
        { a: 0.62, b: 2.6, h: 0.72, part: flap },
        { a: 2.62, b: 5.1, h: 0.76, part: ail },
      ],
      0.14,
    )
    b.wing(
      [section(0, 0.27, 4.26, 0.98, 0.09), section(s * 1.7, 0.27, 4.42, 0.68, 0.09)],
      UP,
      16,
      [{ a: 0.1, b: 1.62, h: 0.6, part: PART.elevator }],
      0.07,
    )
    // Wing strut with end cuffs.
    b.mat = MAT.fairing
    b.sweep(
      [
        [s * 0.5, -0.44, -0.02],
        [s * 0.62, -0.36, -0.02],
        [s * 1.6, 0.31, -0.01],
        [s * 2.5, 0.92, 0],
        [s * 2.66, 1.02, 0],
      ],
      [
        [0.09, 0.04],
        [0.065, 0.024],
        [0.065, 0.024],
        [0.065, 0.024],
        [0.11, 0.04],
      ],
      12,
    )
    // Main gear leg, wheel and fairing.
    b.sweep(
      [
        [s * 0.36, -0.5, 0.42],
        [s * 0.6, -0.61, 0.43],
        [s * 0.95, -0.84, 0.45],
        [s * 1.2, -1.0, 0.46],
      ],
      [
        [0.1, 0.035],
        [0.07, 0.024],
        [0.055, 0.02],
        [0.05, 0.02],
      ],
      12,
    )
    wheel(b, s * 1.27, -1.05, 0.46, 0.2, 0.15)
    spat(b, s * 1.27, -1.04, 0.46, 0.205)
    // Entry step and door handle.
    b.mat = MAT.black
    b.sweep(
      [
        [s * 0.52, -0.46, 0.2],
        [s * 0.66, -0.66, 0.2],
      ],
      [0.012],
      6,
    )
    b.mat = MAT.metal
    b.sweep(
      [
        [s * 0.548, 0.36, 0.34],
        [s * 0.562, 0.36, 0.37],
        [s * 0.55, 0.36, 0.46],
      ],
      [[0.012, 0.02]],
      6,
      UP,
    )
  }
  b.mat = MAT.fairing
  b.sweep(
    [
      [0, -0.4, -1.55],
      [0, -0.75, -1.58],
      [0, -0.92, -1.6],
    ],
    [
      [0.06, 0.045],
      [0.05, 0.035],
      [0.05, 0.03],
    ],
    10,
  )
  wheel(b, 0, -1.075, -1.6, 0.175, 0.13)
  spat(b, 0, -1.06, -1.6, 0.19)
  b.mat = MAT.fin
  b.wing(
    [
      section(0, 0.22, 2.7, 2.62, 0.022),
      section(0, 0.42, 3.55, 1.76, 0.05),
      section(0, 0.6, 3.98, 1.31, 0.075),
      section(0, 1.72, 4.66, 0.86, 0.085),
    ],
    RIGHT,
    16,
    [{ a: 0.44, b: 1.66, h: 0.66, part: PART.rudder }],
    0.06,
  )
  // Beacon, antennas, pitot, exhaust.
  lamp(b, MAT.red, 0, 1.82, 5.18, 0.03, 0.12)
  lamp(b, MAT.red, -5.52, 1.145, 0.02)
  lamp(b, MAT.green, 5.52, 1.145, 0.02)
  lamp(b, MAT.lamp, 0, 0.3, 5.36, 0.025, 0.1)
  b.mat = MAT.metal
  b.sweep(
    [
      [-3.4, 0.98, 0.1],
      [-3.4, 0.86, 0.02],
      [-3.4, 0.85, -0.2],
    ],
    [0.014, 0.014, 0.009],
    6,
    RIGHT,
  )
  b.sweep(
    [
      [0.22, -0.46, -1.3],
      [0.23, -0.62, -1.24],
      [0.23, -0.72, -1.14],
    ],
    [0.035],
    10,
  )
  b.mat = MAT.fairing
  for (const x of [-0.2, 0.2])
    b.sweep(
      [
        [x, 1.04, 0.5],
        [x, 1.3, 0.72],
      ],
      [
        [0.05, 0.008],
        [0.025, 0.004],
      ],
      8,
    )
  spinner(b, 0.05, -2.12, 0.17, 0.3)
  propeller(b, 0.05, -2.2, 2, 0.95, 0.15)
  for (const s of SIDES) {
    seat(b, s * 0.25, -0.12, 0.3, 0.2)
    seat(b, s * 0.25, -0.12, 1.12, 0.2)
  }
  person(b, -0.25, 0.66, 0.22)
  panel(b, 0.47, 0.27, -0.74, 0.2, 0.01, 0.2)
  bulkhead(b, [-1.09, 0.04, 0.51, 0.4, 0.58, 3])
  return body.slice(-1.05, 2.05)
}

function aero(b: Builder) {
  const hull: Station[] = [
    [-2.13, 0.08, 0.001, 0.001, 0.001, 2.2],
    [-2.12, 0.08, 0.24, 0.24, 0.24, 2.2],
    [-2.05, 0.08, 0.37, 0.33, 0.36, 2.4],
    [-1.85, 0.07, 0.43, 0.38, 0.43, 2.5],
    [-1.3, 0.05, 0.46, 0.44, 0.5, 2.5],
    [-0.5, 0.05, 0.45, 0.48, 0.52, 2.5],
    [-0.12, 0.05, 0.44, 0.5, 0.52, 2.5],
    [0.05, 0.05, 0.44, 0.57, 0.52, 2.5, 0.04],
    [0.5, 0.05, 0.43, 0.86, 0.51, 2.4, 0.1],
    [0.95, 0.05, 0.42, 0.97, 0.5, 2.3, 0.12],
    [1.4, 0.05, 0.4, 0.92, 0.48, 2.3, 0.1],
    [2.15, 0.06, 0.34, 0.58, 0.42, 2.3, 0.04],
    [2.7, 0.07, 0.27, 0.41, 0.35, 2.3],
    [3.8, 0.09, 0.13, 0.23, 0.22, 2.2],
    [4.4, 0.1, 0.05, 0.13, 0.13, 2],
    [4.44, 0.1, 0.001, 0.001, 0.001, 2],
  ]
  b.mat = MAT.skin
  const body = b.loft(hull, 46, 0.2)
  for (const s of SIDES) {
    const ail = s < 0 ? PART.aileronL : PART.aileronR
    b.mat = MAT.wing
    b.wing(
      [section(0, -0.16, -0.72, 1.86, 0.15), section(s * 3.92, -0.1, -0.38, 0.9, 0.12)],
      UP,
      26,
      [{ a: 0.6, b: 3.86, h: 0.72, part: ail }],
      0.08,
    )
    b.wing(
      [section(0, 0.17, 3.36, 0.98, 0.09), section(s * 1.5, 0.17, 3.56, 0.66, 0.09)],
      UP,
      16,
      [{ a: 0.12, b: 1.44, h: 0.52, part: PART.elevator }],
      0.06,
    )
    // Aileron spades and aluminium spring gear.
    b.mat = MAT.metal
    b.sweep(
      [
        [s * 2.3, -0.16, 0.62],
        [s * 2.3, -0.36, 0.5],
      ],
      [0.012],
      6,
    )
    b.sweep(
      [
        [s * 2.3, -0.37, 0.34],
        [s * 2.3, -0.37, 0.5],
      ],
      [
        [0.008, 0.1],
        [0.008, 0.1],
      ],
      8,
      UP,
    )
    b.mat = MAT.fairing
    b.sweep(
      [
        [s * 0.26, -0.42, -0.78],
        [s * 0.42, -0.5, -0.79],
        [s * 0.72, -0.78, -0.82],
        [s * 0.92, -1, -0.84],
      ],
      [
        [0.12, 0.05],
        [0.085, 0.03],
        [0.06, 0.022],
        [0.05, 0.02],
      ],
      12,
    )
    wheel(b, s * 0.98, -1.01, -0.84, 0.19, 0.14)
    spat(b, s * 0.98, -1, -0.84, 0.195)
    b.mat = MAT.metal
    b.sweep(
      [
        [s * 0.2, -0.43, -1.35],
        [s * 0.21, -0.54, -1.28],
        [s * 0.21, -0.6, -1.12],
      ],
      [0.045],
      10,
    )
  }
  b.mat = MAT.fin
  b.wing(
    [
      section(0, 0.12, 3.0, 1.52, 0.03),
      section(0, 0.34, 3.34, 1.24, 0.075),
      section(0, 1.42, 3.82, 0.82, 0.09),
    ],
    RIGHT,
    16,
    [{ a: 0.18, b: 1.36, h: 0.46, part: PART.rudder }],
    0.06,
  )
  b.mat = MAT.metal
  b.sweep(
    [
      [0, -0.03, 3.9],
      [0, -0.16, 4.12],
      [0, -0.3, 4.2],
    ],
    [
      [0.05, 0.02],
      [0.04, 0.015],
      [0.03, 0.012],
    ],
    8,
  )
  wheel(b, 0, -0.34, 4.2, 0.08, 0.05)
  lamp(b, MAT.red, -4.02, -0.1, -0.02, 0.03, 0.14)
  lamp(b, MAT.green, 4.02, -0.1, -0.02, 0.03, 0.14)
  lamp(b, MAT.lamp, 0, 0.62, 4.62, 0.02, 0.08)
  spinner(b, 0.08, -2.12, 0.19, 0.36)
  propeller(b, 0.08, -2.22, 3, 1, 0.2)
  seat(b, 0, -0.08, 1.1, 0.2)
  person(b, 0, 0.74, 0.98)
  panel(b, 0.29, 0.37, 0.1, 0.16, 0.0, 0.22)
  bulkhead(b, [-0.24, 0.05, 0.435, 0.48, 0.5, 2.5])
  return body.slice(-0.2, 2.25)
}

function jet(b: Builder) {
  const hull: Station[] = [
    [-8.0, -0.08, 0.001, 0.001, 0.001, 2],
    [-7.98, -0.08, 0.1, 0.08, 0.1, 2],
    [-7.84, -0.07, 0.25, 0.19, 0.23, 2],
    [-7.3, 0.0, 0.47, 0.34, 0.43, 2.1],
    [-6.62, 0.09, 0.62, 0.46, 0.57, 2.1],
    [-6.3, 0.13, 0.67, 0.54, 0.62, 2.1],
    [-5.6, 0.2, 0.77, 0.83, 0.73, 2.1, 0.03],
    [-5.1, 0.24, 0.81, 0.88, 0.79, 2.05, 0.02],
    [-4.4, 0.25, 0.83, 0.87, 0.82, 2],
    [-1.5, 0.25, 0.83, 0.87, 0.82, 2],
    [2.2, 0.25, 0.83, 0.87, 0.82, 2],
    [3.8, 0.33, 0.74, 0.77, 0.68, 2],
    [5.6, 0.52, 0.47, 0.5, 0.43, 2],
    [7.1, 0.7, 0.2, 0.22, 0.19, 2],
    [7.6, 0.76, 0.08, 0.09, 0.09, 2],
    [7.66, 0.77, 0.001, 0.001, 0.001, 2],
  ]
  b.mat = MAT.skin
  const body = b.loft(hull, 36, 0.34)
  // Wing to body fairing.
  b.mat = MAT.fairing
  b.loft(
    [
      [-2.5, -0.4, 0.001, 0.001, 0.001, 2.5],
      [-2.4, -0.4, 0.2, 0.08, 0.15, 2.5],
      [-1.4, -0.4, 0.86, 0.24, 0.31, 2.8],
      [0.2, -0.4, 0.98, 0.26, 0.36, 3],
      [1.8, -0.4, 0.88, 0.24, 0.33, 2.8],
      [3.1, -0.3, 0.3, 0.1, 0.12, 2.5],
      [3.3, -0.28, 0.001, 0.001, 0.001, 2.5],
    ],
    24,
    0.4,
  )
  for (const s of SIDES) {
    const [ail, flap, gear] =
      s < 0 ? [PART.aileronL, PART.flapL, PART.gearL] : [PART.aileronR, PART.flapR, PART.gearR]
    b.mat = MAT.wing
    b.wing(
      [
        section(0, -0.42, -1.42, 3.05, 0.14, 0.012),
        section(s * 2.4, -0.27, -0.88, 2.3, 0.13, 0.012),
        section(s * 7.6, 0.14, 0.2, 1.02, 0.11, 0.012),
      ],
      UP,
      26,
      [
        { a: 1.02, b: 4.5, h: 0.74, part: flap },
        { a: 4.56, b: 7.3, h: 0.74, part: ail },
      ],
      0.14,
    )
    b.wing(
      [section(0, 3.02, 6.42, 1.75, 0.09), section(s * 3.05, 3.02, 7.12, 0.86, 0.09)],
      UP,
      16,
      [{ a: 0.18, b: 2.98, h: 0.68, part: PART.elevator }],
      0.08,
    )
    // Engine: one closed profile through intake, lip, cowl, nozzle and cone.
    const o: Vec3 = [s * 1.42, 0.72, 2.7]
    b.mat = MAT.fan
    b.lathe(o, 'z', 26, [
      [0.18, 0],
      [0.3, 0.07],
      [0.42, 0.13],
      [0.42, 0.36],
      [0.44, 0.37],
    ])
    b.mat = MAT.black
    b.lathe(o, 'z', 26, [
      [0.44, 0.37],
      [0.2, 0.355],
      [0.09, 0.345],
    ])
    b.mat = MAT.chrome
    b.lathe(o, 'z', 26, [
      [0.09, 0.345],
      [0.03, 0.352],
      [0, 0.375],
      [0.005, 0.4],
      [0.04, 0.427],
      [0.12, 0.452],
    ])
    b.mat = MAT.nacelle
    b.lathe(o, 'z', 26, [
      [0.12, 0.452],
      [0.4, 0.495],
      [0.8, 0.52],
      [1.2, 0.52],
      [1.7, 0.475],
      [2.15, 0.39],
    ])
    b.mat = MAT.metal
    b.lathe(o, 'z', 26, [
      [2.15, 0.39],
      [2.5, 0.315],
      [2.5, 0.295],
      [2.2, 0.33],
    ])
    b.mat = MAT.black
    b.lathe(o, 'z', 26, [
      [2.2, 0.33],
      [2.1, 0.33],
      [2.1, 0.14],
    ])
    b.mat = MAT.metal
    b.lathe(o, 'z', 26, [
      [2.1, 0.14],
      [2.4, 0.12],
      [2.72, 0.015],
      [2.73, 0],
    ])
    b.mat = MAT.fairing
    b.panel(
      [section(s * 0.4, 0.68, 3.05, 1.95, 0.1), section(s * 1.05, 0.72, 3.05, 1.7, 0.1)],
      UP,
      'full',
      null,
      14,
    )
    // Main gear: hinged at x 2.0, folds inwards.
    b.part = gear
    b.mat = MAT.metal
    const gx = s * 2.05
    b.hinges[gear] = { origin: [gx, -0.32, 0.62], axis: [0, 0, 1] }
    b.sweep(
      [
        [gx, -0.25, 0.62],
        [gx, -0.72, 0.62],
        [gx, -0.74, 0.62],
        [gx, -1.02, 0.66],
      ],
      [0.07, 0.07, 0.045, 0.045],
      10,
    )
    b.sweep(
      [
        [gx, -0.6, 0.62],
        [gx - s * 0.5, -0.3, 0.6],
      ],
      [0.028],
      8,
    )
    b.sweep(
      [
        [gx, -0.7, 0.68],
        [gx, -0.84, 0.84],
        [gx, -1.1, 0.72],
      ],
      [0.025],
      6,
      RIGHT,
    )
    b.sweep(
      [
        [gx, -1.12, 0.66],
        [gx + s * 0.18, -1.12, 0.66],
      ],
      [0.04],
      8,
    )
    wheel(b, gx + s * 0.16, -1.12, 0.66, 0.33, 0.2)
    b.mat = MAT.fairing
    b.sweep(
      [
        [gx + s * 0.02, -0.33, 0.62],
        [gx + s * 0.05, -0.9, 0.64],
      ],
      [
        [0.2, 0.012],
        [0.17, 0.012],
      ],
      10,
    )
    b.part = PART.body
  }
  // Nose gear folds forwards.
  b.part = PART.gearN
  b.mat = MAT.metal
  b.hinges[PART.gearN] = { origin: [0, -0.45, -6.1], axis: [1, 0, 0] }
  b.sweep(
    [
      [0, -0.38, -6.1],
      [0, -0.85, -6.12],
      [0, -0.87, -6.12],
      [0, -1.05, -6.14],
    ],
    [0.06, 0.06, 0.04, 0.04],
    10,
  )
  b.sweep(
    [
      [0, -0.75, -6.1],
      [0, -0.42, -5.72],
    ],
    [0.025],
    8,
  )
  for (const s of SIDES) {
    b.mat = MAT.metal
    b.sweep(
      [
        [s * 0.075, -1.0, -6.14],
        [s * 0.085, -1.22, -6.15],
      ],
      [[0.03, 0.012]],
      8,
    )
  }
  b.sweep(
    [
      [-0.12, -1.22, -6.15],
      [0.12, -1.22, -6.15],
    ],
    [0.025],
    8,
  )
  wheel(b, 0, -1.22, -6.15, 0.23, 0.13)
  lamp(b, MAT.lamp, 0, -0.72, -6.22, 0.07, 0.1)
  b.part = PART.body
  b.mat = MAT.fin
  b.wing(
    [
      section(0, 0.8, 3.7, 3.75, 0.03),
      section(0, 1.12, 4.6, 2.95, 0.07),
      section(0, 1.35, 4.98, 2.62, 0.09),
      section(0, 2.98, 6.5, 1.55, 0.1),
    ],
    RIGHT,
    18,
    [{ a: 1.36, b: 2.86, h: 0.72, part: PART.rudder }],
    0.1,
  )
  b.mat = MAT.fairing
  b.loft(
    [
      [6.2, 3.03, 0.001, 0.001, 0.001, 2],
      [6.35, 3.03, 0.07, 0.07, 0.07, 2],
      [7.0, 3.03, 0.11, 0.11, 0.11, 2],
      [8.0, 3.03, 0.06, 0.06, 0.06, 2],
      [8.25, 3.03, 0.001, 0.001, 0.001, 2],
    ],
    12,
    0.3,
  )
  lamp(b, MAT.red, -7.74, 0.15, 0.55, 0.04, 0.24)
  lamp(b, MAT.green, 7.74, 0.15, 0.55, 0.04, 0.24)
  lamp(b, MAT.lamp, 0, 0.77, 7.68, 0.03, 0.1)
  lamp(b, MAT.red, 0, 3.17, 7.3, 0.035, 0.14)
  b.mat = MAT.fairing
  b.sweep(
    [
      [0, 1.05, -3.4],
      [0, 1.36, -3.18],
    ],
    [
      [0.12, 0.012],
      [0.06, 0.006],
    ],
    8,
  )
  b.sweep(
    [
      [0, -0.55, -3.6],
      [0, -0.8, -3.42],
    ],
    [
      [0.11, 0.012],
      [0.06, 0.006],
    ],
    8,
  )
  b.mat = MAT.metal
  for (const s of SIDES)
    b.sweep(
      [
        [s * 0.42, -0.24, -7],
        [s * 0.5, -0.3, -7.02],
        [s * 0.5, -0.3, -7.2],
      ],
      [0.012, 0.012, 0.007],
      6,
      UP,
    )
  for (const s of SIDES) seat(b, s * 0.33, 0, -5.12, 0.22)
  person(b, -0.33, 0.68, -5.26)
  person(b, 0.33, 0.68, -5.26)
  panel(b, 0.53, 0.33, -6.15, 0.19, 0.01, 0.24)
  bulkhead(b, [-6.6, 0.09, 0.61, 0.45, 0.56, 2.1])
  return body.slice(-6.45, 3)
}

export function buildNow(id: AircraftId, q: number): MeshData {
  const b = new Builder(q)
  return pack(b, { trainer, aero, jet }[id](b))
}
