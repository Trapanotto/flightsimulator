import { runningGear } from './undercarriage.js'
import { hull172, windows172 } from './c172-airframe.js'
import { markingsGLSL, tailMark } from './markings.js'
import { mainWing, turbofan } from './wing.js'
import { livery, hullUV, schemes, pigment } from './livery.js'
import { mesh, program } from '../engine/gl.js'
import { PI, add, sub, mul, cross, norm, mix, clamp, modelMatrix, orient } from '../engine/math.js'
import { viewGLSL } from '../engine/sky-core.js'
import { landscapeGLSL } from '../engine/landlight.js'
import { materialsGLSL } from '../engine/materials.js'

const ivory = [0.956, 0.964, 0.98],
  navy = [0.046, 0.074, 0.119],
  rubber = [0.023, 0.027, 0.035],
  steel = [0.44, 0.49, 0.56],
  chrome = [0.81, 0.84, 0.87, 3],
  glass = [0.038, 0.096, 0.16, 1],
  paint = [1, 1, 1, 2],
  yellow = [1, 0.65, 0.03],
  black = [0.02, 0.024, 0.031]

// Use the same Catmull-Rom section for the hull, glazing and doors.
function sectionAt(rows, u) {
  const steps = rows.length - 1
  const i = Math.min(steps - 1, Math.floor(u * steps)),
    t = u * steps - i
  return rows[i].map((a, j) => {
    const b = rows[i + 1][j],
      p = rows[Math.max(i - 1, 0)][j],
      n = rows[Math.min(i + 2, steps)][j]
    return a + 0.5 * t * (b - p + t * (2 * p - 5 * a + 4 * b - n + t * (-p + 3 * a - 3 * b + n)))
  })
}
function hullWindows(body, profile, scale, id) {
  const samples = Array.from({ length: 601 }, (_, i) => sectionAt(profile, i / 600))
  function section(z) {
    let a = 0,
      b = samples.length - 1
    while (b > a + 1) {
      const m = (a + b) >> 1
      if (samples[m][0] < z) a = m
      else b = m
    }
    const val = (z - samples[a][0]) / (samples[b][0] - samples[a][0])
    return samples[a].map((x, j) => mix(x, samples[b][j], val))
  }
  const big = id === 'liner',
    heli = id === 'heli',
    tbm = id === 'falcon',
    jet = id === 'jet'
  for (const side of [-1, 1]) {
    const outer = (z, y, d) => {
      const [, cy, x, h] = section(z)
      const f = clamp((y - cy) / h, -0.995, 0.995)
      return mul([side * (x + d) * Math.sqrt(1 - f * f), cy + f * (h + d), z], scale)
    }
    // Each pane consists of an outer gasket and slightly raised tinted glass.
    const pane = (z, y, w, h, rake = 0, door = false) => {
      for (const border of [true, false]) {
        if (door && !border) continue
        if (door && border) {
          const u = z - w * 0.62,
            v = y + h * 0.046
          const hinge = outer(u, v, 0.016)
          body.oval(
            hinge,
            [0.014, 0.026, 0.076].map((r) => r * scale),
            navy,
            16,
          )
          body.oval(
            outer(u, v, 0.033),
            [0.013, 0.013, 0.061].map((r) => r * scale),
            chrome,
            16,
          )
          for (const t of [-0.62, 0.61]) {
            const eye = outer(z + w * 0.972, y + t * h, 0.021)
            body.oval(
              eye,
              [0.009, 0.037, 0.013].map((r) => r * scale),
              steel,
              12,
            )
          }
        }
        const edge = border ? (big ? 0.006 : 0.021) : 0
        // Project evenly spaced rays onto a superellipse. Raising each
        // axis separately to fractional powers skipped the middle of the
        // door jambs, causing the frame to disappear into curved skins.
        const power = door ? 12.5 : big ? 2.82 : 4.26
        body.surface(
          door ? 100 : big ? 24 : 40,
          door ? 2 : 6,
          (u, v) => {
            const t = 2 * PI * u
            const x = Math.cos(t),
              b = Math.sin(t)
            const k =
              (door ? 0.967 + 0.033 * v : v) /
              (Math.abs(x) ** power + Math.abs(b) ** power) ** (1 / power)
            const yoff = k * b
            return outer(
              z + (w + edge) * k * x + rake * yoff,
              y + (h + edge) * yoff,
              door ? 0.009 : border ? 0.006 : 0.013,
            )
          },
          door ? steel : border ? navy : glass,
        )
      }
    }
    if (tbm) {
      for (let i = 0; i < 3; i++) pane(-0.55 + i * 0.786, 0.532, 0.237, 0.217)
      if (side < 0) pane(1.02, 0.146, 0.381, 0.684, 0, true)
    } else if (big) {
      for (let i = 0; i < 30; i++) pane(-3.18 + i * 0.203, 0.202, 0.041, 0.06)
      for (const z of [-3.52, -0.32, 0.08, 3.07]) pane(z, 0.098, 0.116, 0.215, 0, true)
    } else if (heli) {
      pane(-1.62, 0.426, 0.496, 0.399)
      for (const z of [-2.81, -1.62]) pane(z, 0.028, 0.57, 0.884, 0, true)
    } else {
      const count = jet ? 5 : 7
      for (let i = 0; i < count; i++)
        pane(-2.14 + i * (jet ? 0.789 : 0.672), jet ? 0.29 : 0.285, 0.133, 0.146)
      if (side < 0) pane(jet ? -2.555 : 2.353, 0.088, 0.223, 0.392, 0, true)
    }
  }
}
export class Shape {
  v = []
  i = []
  /** @type {any} */
  marks = []
  surface(m, n, sample, mat, uv) {
    const offset = this.v.length / 12
    for (let i = 0; i <= m; i++)
      for (let j = 0; j <= n; j++) {
        const u = i / m,
          v = j / n,
          p = sample(u, v)
        const du = sub(sample(Math.min(1, u + 0.0001), v), sample(Math.max(0, u - 0.0001), v))
        const dv = sub(sample(u, Math.min(1, v + 0.0001)), sample(u, Math.max(0, v - 0.0001)))
        const normal = norm(cross(du, dv)),
          tex = uv ? uv(u, v, p) : [0, 0]
        this.v.push(...p, ...normal, mat[0], mat[1], mat[2], mat[3] || 0, tex[0] / 2048, tex[1] / 2048)
        if (i && j) {
          const a = offset + i * (n + 1) + j
          this.i.push(a - n - 2, a - 1, a, a - n - 2, a, a - n - 1)
        }
      }
  }
  oval(o, r, mat, detail = 24) {
    this.surface(
      detail,
      Math.max(6, detail / 2),
      (u, v) => {
        const a = u * 2 * PI,
          b = (v - 0.5) * 3.1415
        return add(o, [
          Math.cos(a) * Math.cos(b) * r[0],
          Math.sin(b) * r[1],
          Math.sin(a) * Math.cos(b) * r[2],
        ])
      },
      mat,
    )
  }
  tube(a, b, r, mat, r2 = r, sides = 12) {
    const w = norm(sub(b, a)),
      x = norm(cross(w, Math.abs(w[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0])),
      y = cross(w, x)
    this.surface(
      sides,
      1,
      (u, v) =>
        add(
          add(a, mul(sub(b, a), v)),
          mul(add(mul(x, Math.cos(u * 2 * PI)), mul(y, Math.sin(u * 2 * PI))), mix(r, r2, v)),
        ),
      mat,
    )
  }
  // A sequence of elliptical sections with a cubic profile along the fuselage.
  loft(rows, mat, uv, scale = 1) {
    const steps = rows.length - 1
    this.surface(
      steps * 8,
      80,
      (u, v) => {
        const [z, cy, x, y] = sectionAt(rows, u)
        return mul([Math.sin(v * 2 * PI) * x, cy + Math.cos(v * 2 * PI) * y, z], scale)
      },
      mat,
      uv,
    )
  }
  wing(side, span, y, root, sweep, chord, taper, rise, thickness, mat, vert = false) {
    if (vert && this.marks) this.marks.finMark = tailMark(span, y, root, sweep, chord, taper)
    this.surface(
      48,
      56,
      (u, v) => {
        const a = 2 * PI * v,
          f = 0.5 - 0.5 * Math.cos(a)
        const c = chord * mix(1, taper, u) * (1 - 0.12 * u ** 32)
        const h =
          c * thickness * Math.sin(a) * (0.66 - 0.48 * f) * (1 - u ** 56) + 0.021 * Math.sin(f * PI) * c
        const z = root + sweep * u + f * c
        return vert ? [h, y + span * u, z] : [side * span * u, y + rise * u + h, z]
      },
      mat,
      mat === paint
        ? (u, v) => {
            const f = 0.5 - 0.5 * Math.cos(v * 2 * PI)
            return vert
              ? [4 + f * 1015, 2044 - u * 1014]
              : [(side > 0 ? 1024 : 0) + 4 + 1016 * u, 516 + f * 504]
          }
        : null,
    )
  }
  // Merge vertices that share a cell, a material and a facing. Triangles that
  // collapse disappear, the outline moves by less than one cell.
  simplified(cell) {
    const out = new Shape(),
      cells = new Map(),
      moved = []
    for (let i = 0; i < this.v.length; i += 12) {
      const v = this.v
      let key = ''
      for (let k = 0; k < 3; k++) key += Math.round(v[i + k] / cell) + (v[i + 3 + k] < 0 ? 'n' : 'p')
      for (let k = 6; k < 10; k++) key += '/' + Math.round(v[i + k] * 8)
      key += '/' + Math.floor(v[i + 11] * 4)
      if (!cells.has(key)) {
        cells.set(key, out.v.length / 12)
        for (let k = 0; k < 12; k++) out.v.push(v[i + k])
      }
      moved.push(cells.get(key))
    }
    const seen = new Set()
    for (let i = 0; i < this.i.length; i += 3) {
      const [a, b, c] = [moved[this.i[i]], moved[this.i[i + 1]], moved[this.i[i + 2]]]
      if (a === b || b === c || a === c) continue
      const key = [a, b, c].sort((x, y) => x - y).join()
      if (seen.has(key)) continue
      seen.add(key)
      out.i.push(a, b, c)
    }
    return out
  }
  build(gl) {
    return mesh(gl, new Float32Array(this.v), new Uint32Array(this.i), [3, 3, 4, 2])
  }
}
export function createPlane(gl, a, distant = false, variant = 0, liverySize = 2048) {
  const body = new Shape(),
    gear = new Shape(),
    rotor = new Shape(),
    disc = new Shape()
  const id = a.id,
    tbm = id === 'falcon',
    extra = id === 'extra',
    tailwheel = extra || id === 'bi',
    heli = id === 'heli',
    big = id === 'liner',
    jet = id === 'jet',
    sail = id === 'sail',
    bi = id === 'bi',
    sport = id === 'sport',
    twin = id === 'twin'
  const high = sport,
    prop = !(heli || jet || big || sail)
  const s = a.length / 10,
    span = a.span / 2,
    h = high ? 1.43 : bi ? -0.52 : -0.36
  const finish = schemes[id],
    lacquer = pigment(finish.colour),
    accent = pigment(finish.accent)
  body.marks = {
    wordmark: finish.label.map((v) => v * s),
    tailColour: lacquer,
    cockpitShape: [tbm ? 1 : jet || twin ? 2 : big ? 3 : heli ? 4 : 0, 1 / s],
    wingMark: [0, 0, 0],
    finMark: [0, 0, 0],
    hullMark: big ? [0.429 * s, -3.152 * s, 0.105 * s] : [0, 0, 0],
  }
  const radius = tbm
    ? 0.706
    : twin
      ? 0.601
      : extra
        ? 0.593
        : heli
          ? 0.93
          : big
            ? 0.545
            : jet
              ? 0.648
              : high
                ? 0.71
                : sail
                  ? 0.41
                  : 0.587
  const tail = heli ? 0.59 : big ? 0.18 : jet ? 0.34 : 0.12
  const win = tbm ? 4 : heli ? 2 : big ? 30 : twin ? 7 : sport ? 2 : jet ? 5 : 0
  const profile = tbm
    ? [
        [-4.53, 0, 0.34, 0.34],
        [-4.18, -0.035, 0.445, 0.427],
        [-3.58, -0.041, 0.48, 0.471],
        [-2.86, -0.032, 0.524, 0.496],
        [-2.56, -0.02, 0.55, 0.519],
        [-2.32, 0.03, 0.584, 0.575],
        [-1.77, 0.155, 0.67, 0.776],
        [-1.51, 0.194, 0.689, 0.841],
        [-0.87, 0.22, 0.708, 0.87],
        [0.77, 0.21, 0.694, 0.843],
        [1.8, 0.218, 0.552, 0.652],
        [3.85, 0.238, 0.208, 0.269],
        [4.61, 0.257, 0.097, 0.112],
        [4.96, 0.31, 0.013, 0.016],
      ]
    : heli
      ? [
          [-4.5, -0.13, 0.07, 0.11],
          [-4.1, -0.13, 0.69, 0.655],
          [-3.3, 0.04, 0.925, 1.03],
          [-1.6, 0, 0.94, 1.14],
          [-0.55, 0, 0.84, 0.94],
          [0.5, 0.15, 0.49, 0.61],
          [1.4, 0.32, 0.24, 0.25],
          [4.78, 0.65, 0.105, 0.14],
          [5, 0.64, 0.03, 0.032],
        ]
      : big
        ? [
            [-5, -0.054, 0.012, 0.012],
            [-4.91, -0.033, 0.229, 0.175],
            [-4.6, 0.012, 0.405, 0.346],
            [-4.27, 0.077, 0.503, 0.51],
            [-3.47, 0.088, 0.527, 0.543],
            [-1.85, 0.088, 0.527, 0.543],
            [0.27, 0.088, 0.527, 0.543],
            [2.66, 0.088, 0.527, 0.543],
            [3.38, 0.135, 0.456, 0.461],
            [4.39, 0.305, 0.207, 0.225],
            [4.96, 0.389, 0.059, 0.077],
            [5, 0.398, 0.037, 0.041],
          ]
        : jet || twin
          ? [
              [-5, 0, 0.02, 0.02],
              [-4.7, 0.04, radius * 0.65, radius * 0.58],
              [-4.42, 0.056, radius * 0.814, radius * 0.634],
              [-3.91, 0.108, radius * 0.95, radius * 0.95],
              [-3.32, 0.13, radius, radius * 1.04],
              [-1, 0.12, radius, radius * 1.04],
              [1.75, 0.12, radius, radius],
              [3.35, 0.18, radius * 0.75, radius * 0.72],
              [4.83, tail + 0.16, 0.11, 0.115],
              [5, tail + 0.17, 0.02, 0.023],
            ]
          : [
              [-4.55, 0, 0.18, 0.22],
              [-4.12, 0, radius * 0.78, 0.41],
              [-3.6, -0.032, radius * 0.88, 0.51],
              [-2.17, -0.021, radius * 0.97, 0.58],
              [-0.7, 0, radius, 0.646],
              [0.72, 0.01, radius * 0.93, 0.606],
              [1.88, 0.064, radius * 0.68, 0.424],
              [3.92, 0.133, 0.173, 0.227],
              [4.78, 0.14, 0.077, 0.111],
              [4.93, 0.14, 0.008, 0.01],
            ]
  if (sport) hull172(body, paint, hullUV(s))
  else body.loft(profile, paint, hullUV(s), s)
  const point = (...p) => mul(p, s)
  const oval = (p, r, m, n) => body.oval(mul(p, s), mul(r, s), m, n)
  const tube = (p, q, r, m, r2 = r) => body.tube(mul(p, s), mul(q, s), r * s, m, r2 * s)
  const ring = (z, x, y, cy, r, mat) => {
    for (let i = -10; i < 10; i++) {
      const p = (j) => [
        Math.sin((j * PI) / 20) * x,
        Math.cos((j * PI) / 20) * y + cy,
        z + Math.cos((j * PI) / 20) * 0.135,
      ]
      tube(p(i), p(i + 1), r, mat)
    }
  }
  if (win && !sport) hullWindows(body, profile, s, id)
  if (tbm) {
    for (const side of [-1, 1]) {
      tube([side * 0.394, -0.208, -3.81], [side * 0.539, -0.351, -3.31], 0.099, steel, 0.105)
      oval([side * 0.55, -0.36, -3.302], [0.083, 0.08, 0.056], black)
    }
    for (const b of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const z = -4.038 + 0.076 * i
        const x = 0.452 + 0.005 * i
        oval([b * x, 0.047, z], [0.012, 0.121, 0.023], navy, 16)
        oval([b * (x + 0.003), 0.053, z + 0.016], [0.012, 0.124, 0.007], steel, 14)
      }
      tube([b * 0.155, 0.221, -4.385], [b * 0.329, 0.225, -4.376], 0.012, steel)
    }
    // Fairing, leading-edge cuffs and recessed service latches.
    for (const side of [-1, 1]) {
      oval([side * 0.593, -0.216, -0.32], [0.19, 0.159, 1.12], ivory)
      tube([side * 0.218, 0.27, 3.66], [side * 0.159, 0.279, 4.18], 0.014, chrome, 0.008)
      for (const z of [-3.79, -3.55, -3.26]) {
        const x = 0.462 + (z + 3.79) * 0.061
        oval([side * x, 0.038, z], [0.012, 0.029, 0.046], steel, 12)
      }
    }
    tube([0, 0.258, 4.57], [0, 0.297, 4.95], 0.093, navy, 0.047)
    tube([0, 0.297, 4.95], [0, 0.308, 4.996], 0.047, chrome, 0.02)
    oval([0, 1.076, -0.41], [0.088, 0.039, 0.177], ivory)
    oval([0, 1.053, 0.63], [0.061, 0.054, 0.136], ivory)
    tube([0, 1.073, 0.633], [0, 1.239, 0.704], 0.04, ivory, 0.019)
    oval([0, -0.51, -3.85], [0.312, 0.113, 0.343], navy)
  } else if (!win) {
    const off = sail ? -0.69 : bi ? 0.52 : 0,
      w = radius * 0.84
    const canopy = [
      [-2.63, 0.37, 0.03, 0.046],
      [-2.29, 0.45, w * 0.7, 0.4],
      [-1.69, 0.48, w, 0.688],
      [-0.89, 0.49, w * 1.02, 0.747],
      [0.01, 0.49, w, 0.68],
      [0.59, 0.47, w * 0.92, 0.54],
      [1.3, 0.425, 0.225, 0.214],
      [1.5, 0.41, 0.003, 0.01],
    ]
    body.loft(
      canopy.map(([z, ...r]) => [z + off, ...r]),
      glass,
      null,
      s,
    )
    for (const [z, hh] of [
      [-1.74, 0.685],
      [-0.34, 0.735],
      [0.59, 0.556],
    ]) {
      ring(z + off, w, hh, 0.48, 0.033, navy)
      ring(z + off + 0.014, w, hh + 0.01, 0.49, 0.021, lacquer)
    }
    for (const b of [-1, 1]) tube([b * w, 0.517, -1.85 + off], [b * w, 0.502, 0.59 + off], 0.041, navy)
  }
  const pivots = []
  for (const b of [-1, 1]) {
    if (!heli) {
      const chord = (big ? 1.86 : jet ? 1.78 : sail ? 1.17 : bi ? 1.8 : 2.06) * s
      const sweep = (big ? 2.52 : jet ? 1.72 : sail ? 0.45 : high ? 0.33 : bi ? 0.18 : 0.83) * s
      const root = (big ? -1.12 : jet ? -1.38 : high ? -2.32 : bi ? -1.15 : -1.61) * s
      const rise = (big ? 0.46 : bi ? 0.05 : 0.292) * s
      mainWing(
        body,
        a,
        b,
        bi ? span * 0.93 : span,
        h * s,
        root,
        sweep,
        chord,
        big ? 0.24 : high ? 0.799 : bi ? 0.9 : sail ? 0.33 : 0.529,
        rise,
        paint,
        distant,
      )
      if (bi) {
        body.wing(b, span, 1.45 * s, root - 0.34 * s, sweep, chord, 0.91, rise, 0.14, paint)
        for (const z of [-0.9, 0.31]) {
          tube([b * 4.56, h, z], [b * 4.56, 1.45, z - 0.31], 0.048, navy)
          tube([b * 4.56, h, z], [b * 0.47, 1.45, z - 0.31], 0.013, steel)
          tube([b * 4.56, 1.45, z - 0.31], [b * 0.48, h, z], 0.013, steel)
          tube([b * 0.46, 0.18, z - 0.17], [b * 1, 1.45, z - 0.53], 0.041, navy)
          if (!distant) {
            // Turnbuckles on the crossed wires and interplane strut shoes.
            for (const t of [0.065, 0.935]) {
              const wire = (k) => [b * (4.56 - 4.09 * k), mix(h, 1.45, k), z - k * 0.31]
              tube(wire(t - 0.029), wire(t + 0.029), 0.024, chrome)
              tube(wire(t - 0.018), wire(t + 0.018), 0.032, steel)
            }
            oval([b * 4.56, h + 0.081, z - 0.014], [0.086, 0.075, 0.163], accent, 14)
            oval([b * 4.56, 1.405, z - 0.31], [0.086, 0.085, 0.162], accent, 14)
          }
        }
      }
      if (id === 'falcon') {
        const lamp = [b * 2.16, -0.26, -1.29]
        body.oval(lamp, [0.143, 0.07, 0.111], chrome, 16)
        body.oval(add(lamp, [0, 0, -0.047]), [0.12, 0.056, 0.109], [1, 0.94, 0.73, 6], 16)
      }
      if (sport) tube([0.61 * b, -0.378, -0.84], [(span * 0.69 * b) / s, 1.646, -1.235], 0.045, ivory)
      const tailY = (jet || sail || twin ? 1.78 : big ? 0.36 : 0.201) * s
      body.wing(
        b,
        span * (sail ? 0.158 : 0.394),
        tailY,
        3.23 * s,
        (big || jet ? 0.864 : 0.604) * s,
        1.57 * s,
        0.489,
        0.104 * s,
        0.132,
        paint,
      )
      if (big || jet || twin) {
        const x = b * (big ? 1.54 : jet ? 1.025 : 2.33),
          y = big ? -0.718 : jet ? 0.452 : -0.246,
          z = jet ? 2.462 : big ? -0.675 : -1.31,
          r = big ? 0.309 : jet ? 0.315 : 0.385
        if (big) oval([x, -0.41, -0.196], [0.058, 0.239, 0.558], steel)
        if (jet) oval([b * 0.654, 0.394, z + 0.31], [0.412, 0.083, 0.41], steel)
        if (big || jet) turbofan(body, s, [x, y, z], r, distant, !distant, lacquer, accent)
        else {
          tube([x, y, z - 0.66], [x, y, z + 0.58], r, ivory, r * 0.88)
          tube([x, y, z - 0.652], [x, y, z - 0.497], r * 1.006, lacquer, r * 0.99)
          tube([x, y, z - 0.483], [x, y, z - 0.458], r * 0.99, accent, r * 0.988)
          tube([x, y, z - 0.72], [x, y, z - 0.65], r * 0.93, chrome, r)
          tube([x, y, z + 0.58], [x, y, z + 0.91], r * 0.88, steel, r * 0.57)
          oval([x, y, z + 0.91], [r * 0.57, r * 0.57, 0.04], black)
          oval([x, y, z - 0.71], [r * 0.911, r * 0.911, 0.04], rubber)
          for (let k = 0; k < 18; k++) {
            const angle = (PI * k) / 9
            tube(
              [x, y, z - 0.755],
              [x + r * 0.83 * Math.cos(angle), y + r * 0.83 * Math.sin(angle), z - 0.748],
              0.023,
              steel,
              0.011,
            )
          }
        }
        if (twin) pivots.push(point(x, y, z - 0.796))
      }
    }
    if (heli) {
      for (const z of [-2.95, -0.76]) tube([b * 0.486, -0.438, z], [b * 0.91, -1.39, z], 0.048, steel)
      tube([b * 0.91, -1.39, -3.74], [b * 0.91, -1.39, 0.006], 0.064, navy)
      tube([b * 0.91, -1.39, -3.74], [b * 0.91, -1.23, -4.14], 0.064, navy)
      if (!distant) {
        // Boarding step, anti-slip ribs and skid attachment cuffs.
        for (const z of [-2.95, -0.76]) {
          tube([b * 0.816, -1.18, z], [b * 1.084, -1.15, z], 0.023, chrome)
          tube([b * 0.91, -1.39, z - 0.089], [b * 0.91, -1.39, z + 0.089], 0.072, steel)
        }
        oval([b * 1.08, -1.148, -1.856], [0.087, 0.036, 1.208], navy, 18)
        for (let i = 0; i < 18; i++) {
          const z = -2.78 + i * 0.11
          tube([b * 1.034, -1.116, z], [b * 1.123, -1.116, z], 0.0056, steel)
        }
        tube([b * 0.71, -0.58, -2.38], [b * 0.896, -0.777, -2.3], 0.023, steel)
      }
    }
  }
  if (!heli) {
    if (!distant) runningGear(gear, a)
    body.wing(
      1,
      (big ? 2.27 : 1.705) * s,
      0.15 * s,
      (big ? 2.48 : 2.69) * s,
      (big ? 1.73 : 1.228) * s,
      (big ? 2.4 : 2.194) * s,
      0.365,
      0,
      0.123,
      paint,
      true,
    )
    oval([0, big ? 2.422 : 1.86, big ? 4.58 : 4.264], [0.051, 0.044, 0.194], ivory)
    oval([0, big ? 2.48 : 1.919, big ? 4.58 : 4.204], [0.047, 0.046, 0.069], [1, 0.01, 0.015, 5], 12)
    tube([0, 0.39, 1.97], [0, 0.978, 2.286], 0.026, navy, 0.01)
    if (prop && !twin) {
      pivots.push(point(0, 0, -4.55))
      oval([0, 0, -4.53], [0.323, 0.33, 0.512], chrome)
      tube([0, 0, -4.432], [0, 0, -4.33], 0.366, navy, 0.373)
      if (!tbm)
        for (const b of [-1, 1]) {
          tube([b * 0.41, -0.176, -3.436], [b * 0.562, -0.34, -2.94], 0.097, steel, 0.135)
          oval([b * 0.564, -0.349, -2.913], [0.115, 0.114, 0.052], black)
        }
    }
  } else {
    body.wing(1, 1.68 * s, 0.541 * s, 3.98 * s, 0.609 * s, 0.957 * s, 0.6, 0, 0.167, paint, true)
    tube([0, 0.92, -1.83], [0, 1.687, -1.83], 0.113, chrome)
    // Sloping transmission fairing with an inlet, engine vents and hot section.
    body.loft(
      [
        [-2.57, 1.016, 0.31, 0.055],
        [-2.195, 1.134, 0.478, 0.224],
        [-1.615, 1.17, 0.52, 0.255],
        [-0.93, 1.124, 0.505, 0.259],
        [-0.354, 1.035, 0.372, 0.198],
        [0.305, 0.736, 0.22, 0.109],
      ],
      lacquer,
      null,
      s,
    )
    tube([0, 1.13, -0.54], [0, 1.16, 0.065], 0.177, steel, 0.139)
    oval([0, 1.16, 0.062], [0.128, 0.13, 0.025], rubber)
    tube([0, 1.402, -1.83], [0, 1.588, -1.83], 0.173, navy, 0.148)
    oval([0, 1.664, -1.83], [0.297, 0.082, 0.297], steel)
    if (!distant) {
      oval([0, 1.516, -1.83], [0.246, 0.039, 0.246], chrome, 22)
      for (let i = 0; i < 3; i++) {
        const a = (2 * i * PI) / 3
        const anchor = (r, y, t) => [r * Math.cos(a + t), y, -1.83 + r * Math.sin(a + t)]
        tube(anchor(0.195, 1.382, 0), anchor(0.206, 1.53, 0.33), 0.016, chrome)
        tube(anchor(0.206, 1.53, 0.33), anchor(0.245, 1.666, 0.46), 0.019, steel)
        oval(anchor(0.206, 1.53, 0.33), [0.034, 0.034, 0.034], navy, 12)
      }
    }
    for (const side of [-1, 1]) {
      oval([side * 0.398, 1.166, -2.036], [0.093, 0.117, 0.184], navy)
      for (let i = 0; i < 6; i++) {
        const z = -1.57 + i * 0.1
        tube([side * 0.512, 1.131, z], [side * 0.489, 1.251, z + 0.055], 0.02, navy)
      }
      tube([side * 0.91, -1.39, -3.74], [side * 0.91, -1.293, -4.03], 0.061, navy, 0.036)
      body.wing(side, 1.07 * s, 0.607 * s, 3.15 * s, 0.168 * s, 0.424 * s, 0.64, 0, 0.117, lacquer)
    }
    tube([-0.07, 0.86, 4.53], [0.183, 0.86, 4.53], 0.092, chrome)
    oval([0.181, 0.86, 4.53], [0.068, 0.082, 0.082], accent)
    oval([0, 2.223, 4.778], [0.046, 0.042, 0.084], [1, 0.015, 0.01, 5])
    pivots.push(point(0, 1.68, -1.83))
    for (const k of [-1, 1]) {
      const tip = (t) => [0.16, 0.86 + k * 0.795 * t, 4.53 + k * 0.491 * t]
      /** @type {Array<[number, number, number[]]>} */
      const tipBands = [
        [0, 0.79, navy],
        [0.79, 0.86, ivory],
        [0.86, 0.92, navy],
        [0.92, 1, accent],
      ]
      for (const [lo, hi, tint] of tipBands) {
        body.surface(
          4,
          10,
          (u, v) => {
            const [x, y, z] = tip(mix(lo, hi, u))
            const c = 0.075 * Math.cos(v * 2 * PI)
            return point(x + 0.012 * Math.sin(v * 2 * PI), y + 0.525 * c, z - 0.852 * c)
          },
          [...tint.slice(0, 3), 14],
        )
      }
    }
  }
  if (pivots.length) {
    const r = heli ? span : tbm ? 1.155 : extra ? 0.99 : bi ? 0.975 : sport ? 0.963 : 1.32
    const blades = heli || tailwheel ? 3 : tbm ? 5 : sport ? 2 : 4
    for (let k = 0; k < blades; k++) {
      const dir = [Math.cos((2 * k * PI) / blades), Math.sin((2 * k * PI) / blades), 0]
      if (!heli) {
        // Elliptic sections, with decreasing twist and a swept, rounded tip.
        const section = (t, v) => {
          const twist = 0.88 - 0.63 * t
          const a = v * PI * 2
          const taper = Math.sqrt(Math.max(0, 1 - t ** 24))
          const width = (0.062 + 0.071 * Math.sin(PI * t) - t * 0.021) * taper
          const thickness = (0.042 - 0.031 * t) * taper
          const chord = width * Math.cos(a),
            normal = thickness * Math.sin(a)
          const offset = 0.115 * t ** 4 + chord * Math.cos(twist) - normal * Math.sin(twist)
          return [
            dir[0] * r * t - dir[1] * offset,
            dir[1] * r * t + dir[0] * offset,
            chord * Math.sin(twist) + normal * Math.cos(twist),
          ]
        }
        /** @type {Array<[number, number, number[]]>} */
        const propBands = [
          [0.16, 0.88, black],
          [0.88, 0.9, ivory],
          [0.9, 0.94, black],
          [0.94, 1, tbm ? ivory : yellow],
        ]
        for (const [lo, hi, color] of propBands)
          rotor.surface(hi - lo > 0.2 ? 22 : 8, 16, (u, v) => section(lo + (hi - lo) * u, v), color)
        // At speed the exposure spans several blade passages. What remains is
        // the share of each circle which the blades cover.
        if (!k)
          for (const [lo, hi, color] of propBands)
            disc.surface(
              hi - lo > 0.2 ? 12 : 2,
              72,
              (u, v) => {
                const t = lo + (hi - lo) * u
                return [r * t * Math.cos(2 * PI * v), r * t * Math.sin(2 * PI * v), 0]
              },
              [...color.slice(0, 3), 18],
              (u) => [2048 * bladeCover(lo + (hi - lo) * u, r, blades), 2048],
            )
        continue
      }
      if (heli) {
        const root = (r) => [dir[0] * r, dir[1] * r, 0]
        rotor.tube(root(0.19), root(0.56), 0.058, steel, 0.043, 14)
        rotor.oval(root(0.39), [0.088, 0.088, 0.065], chrome, 12)
        /** @type {Array<[number, number, number[]]>} */
        const heliBands = [
          [0.093, 0.84, navy],
          [0.84, 0.864, ivory],
          [0.864, 0.952, navy],
          [0.952, 1, yellow],
        ]
        for (const [a, b, col] of heliBands)
          rotor.surface(
            a < 0.2 ? 20 : 5,
            12,
            (u, v) => {
              const t = mix(a, b, u)
              const sweep = 0.127 * t ** 14
              const chord = (0.161 - 0.034 * t ** 7) * Math.cos(2 * PI * v)
              return [
                dir[0] * r * t - dir[1] * (chord + sweep),
                dir[1] * r * t + dir[0] * (chord + sweep),
                0.024 * Math.sin(2 * PI * v) + t * t * 0.073 + chord * (0.16 - 0.093 * t),
              ]
            },
            col,
          )
        // Single exposed blades would lie on the landscape like stray objects.
        if (!k)
          for (const [a, b, col] of heliBands)
            disc.surface(
              a < 0.2 ? 12 : 2,
              96,
              (u, v) => {
                const t = mix(a, b, u)
                return [r * t * Math.cos(2 * PI * v), r * t * Math.sin(2 * PI * v), t * t * 0.073]
              },
              [...col.slice(0, 3), 18],
              (u) => [2048 * rotorCover(mix(a, b, u), r, blades), 2048],
            )
        continue
      }
    }
  }
  if (distant)
    return {
      marks: body.marks,
      body: body.build(gl),
      far: body.simplified(a.span / 90).build(gl),
      tex: livery(gl, a, 512, variant),
    }
  return {
    marks: body.marks,
    geometry: { body, gear, rotor },
    body: body.build(gl),
    gear: gear.build(gl),
    prop: rotor.build(gl),
    disc: pivots.length ? disc.build(gl) : null,
    pivots,
    tex: livery(gl, a, liverySize, variant),
  }
}
// The wing atlas stores span and chord. Use these coordinates for hinges
// in both rendering passes so the shadow matches the control surfaces.
const rig = `
uniform vec4 controls;
uniform float compression, gearPart, falcon,wheelAngle;
layout(location=2) in vec4 material;
uniform float pilotDoor;
uniform vec4 jetFans;
uniform vec4 wingMotion;
uniform vec2 tailMotion;
layout(location=3) in vec2 coords;
vec3 articulated(vec3 p, inout vec3 normal){
  if(material.a==14. && tailMotion.y>0.){
    float a=tailMotion.x;
    vec2 center=vec2(.86,4.53)*tailMotion.y;
    mat2 turn=mat2(cos(a),sin(a),-sin(a),cos(a));
    p.yz=center+turn*(p.yz-center);
    normal.yz=turn*normal.yz;
    return p;
  }
  if(falcon<.01)return p;
  if(material.a==15.){
    float a=-.823*wingMotion.z;
    mat2 rotate=mat2(cos(a),sin(a),-sin(a),cos(a));
    p.yz+=rotate*coords-coords;
    normal.yz=rotate*normal.yz;
    return p;
  }
  if(material.a==16.){
    p.y+=.163*wingMotion.w*coords.x;
    return p;
  }
  if(material.a==13.){
    vec2 shaft=p.x<0.?jetFans.xy:jetFans.zw;
    vec2 center=(falcon>3.?vec2(sign(p.x)*1.54,-.718):vec2(sign(p.x)*1.025,.452))*falcon;
    // Close the angular gaps between 22 blades as the exposure time
    // exceeds the blade-passage period, preventing a harsh strobe.
    float angle=shaft.x+(.5-coords.y)*.067*smoothstep(1.,9.,shaft.y);
    mat2 R=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
    p.xy=center+R*(p.xy-center);
    normal.xy=R*normal.xy;
    return p;
  }
  if(material.a==12.){
    float a=1.335*smoothstep(0.,.94,pilotDoor);
    mat2 R=mat2(cos(a),sin(a),-sin(a),cos(a));
    vec2 pivot=vec2(-.634,-2.081);
    p.xz=pivot+R*(p.xz-pivot);
    normal.xz=R*normal.xz;
    return p;
  }
  if(gearPart>.5){
    if(material.a>=9.){
     float c=cos(wheelAngle),s=sin(wheelAngle);
     mat2 roll=mat2(c,-s,s,c);
     p.yz+=roll*coords-coords;
     normal.yz=roll*normal.yz;
    }
    p.y+=compression*smoothstep(.28,.71,-p.y);
    return p;
  }
  if(material.a!=2.||coords.y<.25)return p;
  bool fin=coords.y>.5;
  bool rear=p.z>2.68*falcon;
  float u=fin?(2044.-coords.y*2048.)/1014.:(mod(coords.x*2048.,1024.)-4.)/1016.;
  float f=fin?(coords.x*2048.-4.)/1015.:(coords.y*2048.-516.)/504.;
  float hinge=fin?.81:.775;
  if(f<=hinge)return p;
  float chord=fin?mix(2.194,.801,u):rear?mix(1.57,.768,u):mix(wingMotion.x,wingMotion.y,min(1.,u/.931));
  float lever=chord*falcon*(f-hinge)*1.02*(1.-.12*pow(clamp(u,0.,1.),32.));
  float angle=fin?controls.z*.47:rear?-controls.y*.42:
    mix(controls.w*.214,-sign(p.x)*controls.x*.39,smoothstep(.48,.54,u));
  angle*=smoothstep(.06,.14,u)*(1.-smoothstep(.93,1.,u));
  float s=sin(angle),c=cos(angle);
  if(fin){
    p.x+=s*lever;
    normal.xz=mat2(c,-s,s,c)*normal.xz;
  }else{
    p.y-=s*lever;
    normal.yz=mat2(c,s,-s,c)*normal.yz;
  }
  p.z+=(c-1.)*lever;
  return p;
}
`
const controlChords = {
  falcon: [2.06, 1.09],
  jet: [1.78, 0.942],
  sport: [2.06, 1.646],
  liner: [1.86, 0.446],
  twin: [2.06, 1.09],
  sail: [1.17, 0.386],
  bi: [1.8, 1.62],
  extra: [2.06, 1.09],
  heli: [0, 0],
}
const _rig = {
  wingMotion: new Float32Array(4),
  tailMotion: new Float32Array(2),
  jetFans: new Float32Array(4),
  controls: new Float32Array(4),
  falcon: 0,
  wheelAngle: 0,
  gearPart: 0,
  pilotDoor: 0,
  compression: 0,
}
function rigState(flight) {
  const sys = flight.systems
  const id = flight.spec.id
  const fans = sys?.cj4?.engines ?? (id === 'liner' ? sys?.fleet?.engines : null)
  const chord = controlChords[id] ?? controlChords.falcon
  const wm = _rig.wingMotion
  wm[0] = chord[0]
  wm[1] = chord[1]
  wm[2] = sys?.fleet?.deployment ?? 0
  wm[3] = sys?.fleet?.extension ?? 0
  const tm = _rig.tailMotion
  if (id === 'heli' && !flight.wreck) {
    tm[0] = flight.spin * 4.63
    tm[1] = flight.spec.length / 10
  } else {
    tm[0] = 0
    tm[1] = 0
  }
  const jf = _rig.jetFans
  if (fans) {
    jf[0] = fans[0].phase
    jf[1] = fans[0].n1
    jf[2] = fans[1].phase
    jf[3] = fans[1].n1
  } else {
    jf[0] = jf[1] = jf[2] = jf[3] = 0
  }
  const ct = _rig.controls
  if (sys) {
    ct[0] = sys.roll
    ct[1] = sys.pitch
    ct[2] = sys.yaw
    ct[3] = sys.flapPosition
  } else {
    ct[0] = ct[1] = ct[2] = ct[3] = 0
  }
  _rig.falcon = id === 'heli' ? 0 : flight.spec.length / 10
  _rig.wheelAngle = flight.wheelAngle ?? 0
  _rig.gearPart = 0
  _rig.pilotDoor = flight.hatch || 0
  _rig.compression = sys?.compression ?? 0
  return _rig
}
export function bladeCover(t, radius, blades) {
  const chord = 2 * (0.062 + 0.071 * Math.sin(PI * t) - t * 0.021) * Math.cos(0.88 - 0.63 * t)
  const tip = Math.sqrt(Math.max(0, 1 - t ** 24))
  return Math.min(0.6, (blades * chord * tip) / (2 * PI * radius * t))
}
// A main rotor covers only a few percent of its circle. Backlit and in
// motion the eye still makes out the disc, hence the emphasis.
export function rotorCover(t, radius, blades) {
  const chord = 2 * (0.161 - 0.034 * t ** 7)
  return Math.min(0.3, (4 * blades * chord) / (2 * PI * radius * t))
}
const planeVert =
  viewGLSL +
  rig +
  `
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
uniform vec3 offset,pivot;
uniform mat3 rotation,local;
uniform float gearScale;
out vec3 n,ray,airframe;
out vec4 paint;
out vec2 uv;
void main(){
  vec3 N=normal;
  vec3 p=articulated(local*point+pivot,N);
  p.y*=gearScale;
  airframe=p;
  ray=rotation*p+offset;
  n=rotation*local*N;
  paint=material;
  uv=coords;
  if(material.a==13.)uv.y=point.x<0.?jetFans.y:jetFans.w;
  gl_Position=project(ray,.035,400.);
}
`
const planeFrag =
  viewGLSL +
  landscapeGLSL +
  materialsGLSL +
  windows172 +
  markingsGLSL +
  `
in vec3 n,ray,airframe;
in vec4 paint;
in vec2 uv;
uniform sampler2D skin,sceneColour;
uniform float sceneReflection;
uniform highp sampler2DShadow castMap;
uniform vec3 lightX,lightY,lightZ,reference;
float occlusion(vec3 pos,vec3 normal){
  vec3 p=pos+normal*.002/length(lightZ);
  vec3 loc=.5+.5*vec3(dot(p,lightX),dot(p,lightY),-dot(p,lightZ));
  if(max(abs(loc.x-.5),abs(loc.y-.5))>.495)return 1.;
  loc.z-=.00115+.00168*(1.-clamp(dot(normal,sun),0.,1.));
  float lit=0.;
  for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){
   lit+=texture(castMap,loc+vec3(vec2(x,y)/900.,0.));
  }
  return lit/9.;
}
uniform float alpha,damage,flash,fireGlow;
uniform vec4 firelight;
uniform vec3 aircraft;
uniform mat3 rotation;
uniform float inside,navLights,landingLight,lengthScale;
uniform float aperture,visit,skyhawk;
out vec4 frag;
// GGX microfacets for enamel and exposed metal. The scene reflection is
// already resolved by the world pass. Only direct light uses this lobe.
vec3 microfacet(vec3 normal,vec3 eyeDir,vec3 lamp,vec3 f0,float rough){
  float nv=clamp(dot(normal,eyeDir),.035,1.);
  float nl=clamp(dot(normal,lamp),0.,1.);
  vec3 halfVector=eyeDir+lamp;
  halfVector*=inversesqrt(max(.0001,dot(halfVector,halfVector)));
  float nh=clamp(dot(normal,halfVector),0.,1.);
  float vh=clamp(dot(eyeDir,halfVector),0.,1.);
  float a2=rough*rough*rough*rough;
  float denom=nh*nh*(a2-1.)+1.;
  float distribution=a2/(3.14159*denom*denom);
  float k=(rough+1.)*(rough+1.)*.125;
  float masking=.25/(mix(nv,1.,k)*mix(nl,1.,k));
  vec3 fresnel=mix(f0,vec3(1.),pow(1.-vh,5.));
  return fresnel*(nl*distribution*masking);
}
// Gasket, countersunk fasteners and access hatch in wing-atlas units.
float accessPanel(vec2 px,float aa){
  vec2 p=vec2(mod(px.x-70.,166.)-83.,px.y-335.);
  float seam=length(max(abs(p)-vec2(18.,9.),0.))-7.;
  float screw=length(abs(p)-vec2(19.,10.));
  float line=1.-smoothstep(.41,.41+aa,abs(seam));
  float bolts=1.-smoothstep(.44,.87+aa,screw);
  float inside=1.-smoothstep(-aa,aa,seam);
  return (line*.30+bolts*.41+inside*.056)*(1.-smoothstep(1.6,6.4,aa));
}
void main(){
  float paneDist=10.;
  if(cockpitShape.x>.5&&round(paint.a)==2.&&uv.y<.25)paneDist=windshield(airframe);
  float paneAA=clamp(fwidth(paneDist)*.6,.0006,.025);
  bool glazing=false;
  bool gasket=false;
  if(round(paint.a)==12.&&skyhawk<1.5)discard;
  if(skyhawk>.5&&round(paint.a)==2.&&uv.y<.25){
    vec3 p=airframe;
    bool door=p.x<-.45&&abs(p.z+1.581)<.50&&p.y>-.207&&p.y<1.032;
    float passenger=port172(p.zy-vec2(-.568,.755),vec2(.411,.245));
    float side=port172(p.zy-vec2(-1.581,.755),vec2(.455,.245));
    float wind=max(max(-p.z-2.487,p.z+1.965),abs(p.x)-.589);
    wind=max(wind,.626-p.y);
    float glassDist=min(wind,min(passenger,side));
    glazing=glassDist<0.;
    gasket=!glazing&&glassDist<.019;
    if(skyhawk>1.5&&(door||glazing))discard;
  }else if(skyhawk<.5&&(aperture>.5||visit>.5)){
    vec3 p=airframe/lengthScale;
    if(aperture>.5&&p.x<-.12&&abs(p.z-1.02)<.398&&p.y>-.344&&p.y<.839)discard;
    if(visit>.5&&abs(p.x)<.82&&p.z>-2.65&&p.z<1.68&&p.y>-.242)discard;
  }
  if(skyhawk<.5&&inside>.5&&airframe.y>.12&&airframe.z>(inside>1.5?-3.98:-2.72)&&abs(airframe.x)<.84)discard;
  vec3 dir=normalize(ray),N=normalize(n);
  if(dot(dir,N)>0.)N=-N;
  float fres=pow(clamp(1.+dot(N,dir),0.,1.),4.);
  vec3 reflected=reflect(dir,N);
  float highlight=clamp(dot(reflected,sun),.0,1.);
  float lit=occlusion(ray-reference,N);
  float diffuse=max(.0,dot(N,sun))*.69+.27;
  diffuse*=mix(.17,1.,lit);
  vec3 environment=mix(vec3(.092,.148,.18),vec3(.86,.911,.989),smoothstep(-.14,.025,reflected.y));
  environment=mix(environment,vec3(.133,.359,.69),smoothstep(.0,.82,reflected.y));
  float ridge=.066+.17*noise3(vec3(reflected.xz*4.,.1))+.032*noise3(reflected*32.);
  float snowPeak=smoothstep(.16,.24,reflected.y)*smoothstep(ridge-.01,ridge+.06,reflected.y);
  vec3 valley=mix(vec3(.065,.093,.091),vec3(.233,.295,.271),noise3(reflected*11.));
  vec3 massif=mix(valley,vec3(.78,.84,.92),snowPeak*.65);
  environment=mix(massif,environment,smoothstep(ridge-.014,ridge+.014,reflected.y));
  float cloud=noise3(reflected*6.+vec3(0.,time*.003,0.));
  environment=mix(environment,vec3(.98,.943,.891),smoothstep(.47,.71,cloud)*smoothstep(.01,.25,reflected.y)*cover);
  // For reflections inside the view frustum, sample the resolved scenery
  // before the aircraft is drawn. Blend to a sky/terrain probe at the edges.
  float gold=warmth*(1.-rain);
  float facing=max(0.,dot(reflected,sun));
  environment=mix(environment,environment*vec3(1.06,.8,.76)+vec3(.51,.198,.064)*pow(facing,4.),gold);
  environment*=mix(.24,1.,light);
  vec3 reflectedView=view*reflected;
  if(sceneReflection>.5 && reflectedView.z>.03){
    vec2 clip=reflectedView.xy/(lens*reflectedView.z);
    float blend=1.-smoothstep(.66,.998,max(abs(clip.x),abs(clip.y)));
    vec3 landscape=textureLod(sceneColour,.5+.5*clip,0.).rgb;
    environment=mix(environment,landscape,blend);
  }
  vec3 base=paint.rgb;
  if(round(paint.a)==2.||round(paint.a)==12.){
    base=insignia(skin,airframe,uv);
    // The smaller tailplanes have plain paint and a separate trim stripe.
    if(uv.y>.25 && uv.y<.5 && airframe.z>2.69*lengthScale){
      float span=fract(uv.x*2.);
      base=mix(vec3(.95,.96,.98),tailColour,smoothstep(.76,.774,span));
      base*=1.-.43*(1.-smoothstep(.001,.002,abs(uv.y-.444)));
    }
  }
  vec3 tint=mix(vec3(1.,.992,.961),vec3(1.,.816,.636),warmth);
  vec3 color=base*(vec3(.35,.412,.502)+.18*N.y+.658*tint*diffuse)*light;
  float ao=exp(-abs(airframe.x/lengthScale)*.93)*smoothstep(.26,.29,uv.y)*(1.-smoothstep(.488,.5,uv.y));
  color*=1.-ao*.421;
  float cut=1.-ao*.421;
  bool nacelle=round(paint.a)==17.;
  bool enamel=round(paint.a)==2.||round(paint.a)==12.||nacelle;
  bool metal=round(paint.a)==3.;
  float pixel=max(.0001,length(fwidth(airframe)));
  float close=1.-smoothstep(.004,.036,pixel);
  float uvWidth=max(.38,length(fwidth(uv*2048.))*.47);
  float scuff=0.;
  if((enamel||metal)&&close>.001){
    vec3 p=airframe/lengthScale;
    float brushed=noise3(p*vec3(213.,322.,11.));
    float fleck=noise3(p*157.);
    float belly=1.-smoothstep(-.53,.26,p.y);
    float deposit=noise3(p*vec3(13.,29.,2.6));
    scuff=close*clamp(.56*smoothstep(.52,.81,brushed)+.65*belly*deposit+.16*fleck,0.,1.);
    color=mix(color,color*vec3(.72,.70,.67),scuff*.46);
    color+=close*light*(fleck-.5)*.036;
  }
  if(enamel){
    // Pearl base and a finer dielectric clear coat on the painted skin.
    float bounce=.5+.5*N.y;
    vec3 fill=mix(vec3(.413,.451,.528),vec3(.851,.886,.989),bounce);
    float incidence=max(0.,dot(N,sun));
    vec3 direct=mix(vec3(1.,.95,.85),vec3(1.33,.839,.574),gold);
    vec3 layer=base*(fill+direct*incidence*lit*.6)*(1.-ao*.39);
    color=mix(color,layer*light,.78);
    color*=mix(vec3(1.), vec3(.806,.893,.975),smoothstep(.07,.60,base.r-base.g));
    float sheen=pow(max(.0,1.-abs(reflected.y-.15)),15.);
    color+=vec3(.92,.96,1.)*(.087+.113*gold)*sheen*light;
    float edge=smoothstep(.35,.8,reflected.y)*pow(1.-abs(dot(N,dir)),1.7);
    color+=edge*light*mix(vec3(.76,.89,1.),vec3(1.,.742,.55),gold)*.49;
    float coat=clamp(.265+.163*scuff-.087*rain,.155,.52);
    float polish=1.-.39*scuff;
    color=mix(color,environment,(.083+.72*fres)*polish);
    color+=direct*lit*light*min(vec3(1.56),microfacet(N,-dir,sun,vec3(.049),coat));
    color+=direct*lit*pow(highlight,54.)*.113*(1.-rain*.65)*light;
    if(nacelle) {
      // Fan casing and hinged panels. Mirror at the pylon and belly,
      // keeping fasteners and louvres fixed relative to the nacelle.
      vec2 q=vec2(uv.y-1.,(abs(uv.x-.5)-.25)*1.98);
      float aa=uvWidth/1024.;
      float cut=min(abs(q.y-.035),min(abs(q.x+.111),abs(q.x-.223)));
      float screw=length(vec2(abs(q.x+.111)-.016,mod(q.y,.038)-.019));
      vec2 hatch=q-vec2(.019,.119);
      float rim=length(max(abs(hatch)-vec2(.054,.038),0.))-.012;
      float line=1.-smoothstep(.001,.001+aa,min(cut,abs(rim)));
      float rivet=1.-smoothstep(.002,.0035+aa,screw);
      float latch=1.-smoothstep(.006,.006+aa,length(vec2((hatch.x-.017)*.34,hatch.y+.03)));
      float vent=1.-smoothstep(.002,.002+aa,abs(mod(q.x,.016)-.008));
      vent*=1.-smoothstep(.024,.024+aa,max(abs(q.x-.305),abs(q.y+.052)));
      float groove=1.-(1.-smoothstep(.003,.016,aa))*min(.68,.53*line+.45*rivet+.68*latch+.59*vent);
      color*=groove;
      cut*=groove;
    }else if(uv.y>.25&&uv.y<.5&&airframe.z<2.69*lengthScale){
      vec2 px=vec2(mod(uv.x*2048.,1024.),uv.y*2048.-512.);
      float activeBay=smoothstep(82.,107.,px.x)*(1.-smoothstep(715.,763.,px.x));
      float groove=1.-activeBay*accessPanel(px,uvWidth);
      color*=groove;
      cut*=groove;
      // A worn strip along the leading edge fades before normal cruise distance.
      float edgeWear=(1.-smoothstep(2.,11.,px.y))*scuff;
      color=mix(color,environment*vec3(.83,.85,.88),.51*edgeWear);
    }
  }else color=mix(color,environment,.051+fres*.36);
  if(gasket)color=vec3(.053,.066,.082)*light;
  if(glazing||round(paint.a)==1.||paneDist<.05){
    vec3 paintBelow=color;
    color=mix(vec3(.012,.038,.073),environment*vec3(.69,.851,.94),.237+.67*fres);
    float shine=smoothstep(-.09,.15,reflected.y)*(1.-smoothstep(.14,.45,reflected.y));
    color+=vec3(.11,.157,.21)*shine*light;
    color+=.17*vec3(.83,.971,1.)*smoothstep(.28,.83,reflected.y)*light;
    color+=vec3(1.,.66,.37)*gold*lit*pow(facing,32.)*.2;
    if(paneDist<.05){
      // Dark laminated perimeter, inset seal and brushed metal retainer.
      float seal=cockpitShape.x==3.?.009:.019;
      vec3 trim=mix(vec3(.027,.038,.059),vec3(.38,.427,.46),.74*(1.-smoothstep(.001,.004+paneAA,abs(paneDist-seal*.81))));
      color*=.76+.24*smoothstep(.002,.028,-paneDist);
      color=mix(color,trim*light*(.54+.37*diffuse),smoothstep(-paneAA,paneAA,paneDist));
      color=mix(color,paintBelow,smoothstep(seal-paneAA,seal+paneAA,paneDist));
    }
  }
  if(metal){
    color=mix(color,environment*(.66+.34*base),.77-.19*scuff);
    color+=lit*light*tint*min(vec3(1.68),microfacet(N,-dir,sun,.26+.48*base,.235+.196*scuff));
  }
  if(environmentPower<.5&&!metal&&!enamel)color+=tint*(pow(highlight,476.)*.91+pow(highlight,38.)*.092)*(1.-rain*.85)*lit;
  if(environmentPower>.5){
    // Every part of the airframe shares one physical model: lacquer with a
    // clear coat, bare metal, laminated glass, rubber seals and tyres.
    float kind=round(paint.a);
    float pane=float(glazing||kind==1.),seal=float(gasket);
    if(paneDist<.05){
      float w=cockpitShape.x==3.?.009:.019;
      pane=1.-smoothstep(-paneAA,paneAA,paneDist);
      seal=(1.-pane)*(1.-smoothstep(w-paneAA,w+paneAA,paneDist));
    }
    bool dull=kind==9.||kind==10.;
    float rough=enamel?.36+.3*scuff:metal?.24+.3*scuff:dull?.88:.5;
    vec3 finish=base*cut*(enamel?mix(vec3(1.),vec3(.8,.77,.72),scuff*.5):vec3(1.));
    if(dull)finish*=.8+.4*noise3(airframe*97.);
    vec3 facing=N;
    if(!dull)facing=grained(rotation,airframe,N,metal?1.:0.,metal?1.4:.9,metal?.12:.045,rough);
    finish=mix(finish,vec3(.05,.062,.078),seal);
    finish=mix(finish,vec3(.022,.04,.06),pane);
    rough=mix(mix(rough,.62,seal),.06,pane);
    vec3 place=eye+ray;
    float open=lit*(1.-.86*cloudShade(place))*(1.-landShadow(place,N));
    Surface s=surfaceOf(finish,normalize(mix(facing,N,pane)),rough,metal?1.:0.,open);
    s.coat=max(pane,(enamel?1.-.45*scuff:0.)*(1.-seal));
    s.rough=clamp(steadyRoughness(s.normal,s.rough),.05,1.);
    vec3 mirror=reflect(dir,s.normal);
    vec3 film=surroundings(mirror,.09),room=surroundings(mirror,s.rough);
    vec3 seen=view*mirror;
    if(sceneReflection>.5&&seen.z>.03){
      // The picture behind the aircraft is sharper than the probe.
      vec2 clip=seen.xy/(lens*seen.z);
      float blend=1.-smoothstep(.62,.97,max(abs(clip.x),abs(clip.y)));
      vec3 landscape=textureLod(sceneColour,.5+.5*clip,0.).rgb;
      film=mix(film,min(landscape*landscape,vec3(6.)),blend);
      room=mix(room,film,blend*(1.-smoothstep(.05,.32,s.rough)));
    }
    vec3 fill=skyFill(s.normal);
    color=sqrt(illuminate(s,dir,fill*fill,room,film,sun,sunEnergy()));
    color+=base*(1.-pane)*vec3(.045,.055,.09)*night;
  }else color=mix(color,color*vec3(.57,.676,.985)+base*vec3(.079,.097,.16),night);
  if(round(paint.a)==13.)color=mix(color,vec3(.108,.122,.138)*(.58+.36*uv.x+.056*sin(uv.x*121.))*light,smoothstep(1.,11.,uv.y));
  if(round(paint.a)==1.)color+=vec3(.969,.59,.255)*night*navLights*(.164+.276*smoothstep(-1.5,1.5,airframe.z/lengthScale));
  if(round(paint.a)==7.){
    vec2 lensUV=uv*2.-1.;
    vec2 lensPos=(lensUV-vec2(.29,.026))*vec2(1.,.56);
    float lamp=1.-smoothstep(.16,.34,length(lensPos));
    float surround=1.-smoothstep(.3,.55,length(lensPos));
    float white=1.-smoothstep(.096,.238,length((lensUV+vec2(.47,0.))*vec2(1.,.59)));
    if(environmentPower<.5){
      color=mix(vec3(.069,.093,.137),environment,.303+.36*fres);
      color+=.77*pow(highlight,97.);
    }
    color+=paint.rgb*(surround*.26+lamp*(.45+navLights*.68))+.38*pow(lamp,4.)*navLights;
    color+=white*vec3(.77,.803,.889)*(.56+navLights*step(.95,fract(time*.91)));
  }
  if(round(paint.a)==5.)color=paint.rgb*(.32+navLights*4.*step(.86,fract(time*.97)));
  if(round(paint.a)==6.)color=paint.rgb*(.19+landingLight*1.18);
  if(environmentPower<.5&&round(paint.a)==9.){
   float grain=.66+.3*noise3(airframe*97.)+.19*noise3(airframe*731.);
   color=base*grain*(.34+diffuse+.144*N.y)*light+vec3(.07,.074,.085)*(fres+.41*pow(highlight,22.));
  }
  if(damage>.0){
    vec3 coord=airframe/lengthScale;
    float grime=smoothstep(.37,.68,noise3(coord*3.7)+.16*noise3(coord*25.));
    color=mix(color,color*vec3(.26,.237,.23),damage*(.24+.76*grime));
  }
  if(flash+fireGlow>0.){
    vec3 source=firelight.xyz-(eye+ray);
    vec3 nearby=aircraft-(eye+ray)+vec3(0.,1.3,0.);
    float radius=2.+firelight.w;
    float hot=flash/(1.+dot(source,source)/(radius*radius));
    float glow=fireGlow/(1.+dot(nearby,nearby)*.083);
    vec3 lit=source*hot+nearby*glow;
    lit/=max(.0001,length(lit));
    float specular=pow(max(.0,dot(lit,reflected)),8.);
    color+=vec3(1.,.34,.055)*(hot+glow)*(.084+.56*max(0.,dot(lit,N))+.86*specular);
  }
  frag=vec4(color,round(paint.a)==18.?alpha*uv.x:alpha);
}`
const shadowVert =
  rig +
  `
layout(location=0) in vec3 point;
uniform vec3 lightX,lightY,delta,lightZ;
uniform mat3 rotation;
uniform float gearScale;
void main(){
  vec3 normal=vec3(0.);
  vec3 p=rotation*(articulated(point,normal)*vec3(1.,gearScale,1.));
  gl_Position=vec4(dot(p+delta,lightX),dot(p+delta,lightY),-dot(p+delta,lightZ),1.);
}`
// The aircraft upside down below a wet runway, seen through the film of water.
const wetVert =
  viewGLSL +
  rig +
  `
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
uniform vec3 offset;
uniform mat3 rotation;
uniform float gearScale,surface;
uniform vec2 ripple;
out vec3 image,n;
out vec4 paint;
out float height;
void main(){
  n=normal;
  image=rotation*(articulated(point,n)*vec3(1.,gearScale,1.))+offset;
  n=rotation*n;
  height=image.y-surface;
  image.y=surface-height;
  // Slopes of the film shift the image in proportion to the height.
  vec2 away=normalize(offset.xz+vec2(.001));
  image.xz+=height*(ripple.x*vec2(-away.y,away.x)+ripple.y*away);
  paint=material;
  gl_Position=project(image,.035,400.);
}`
const wetFrag =
  viewGLSL +
  `
in vec3 image,n;
in vec4 paint;
in float height;
uniform float surface,layers;
uniform vec4 strip;
uniform vec2 dimensions;
out vec4 frag;
void main(){
  if(height<0.||image.y>-.01)discard;
  // Where the line of sight meets the water. Same hollows as in runway.js.
  vec3 film=image*(surface/image.y);
  vec2 rel=film.xz+eye.xz-strip.xy;
  vec2 coord=vec2(dot(rel,vec2(-strip.w,strip.z)),dot(rel,strip.zw));
  float paved=(1.-smoothstep(dimensions.y*.5+2.,dimensions.y*.5+3.5,abs(coord.x)))*
    step(0.,coord.y)*step(coord.y,dimensions.x);
  float coarse=noise3(vec3(coord*.092,1.3))-.5;
  float fines=noise3(vec3(coord*vec2(3.1,1.4),9.))-.5;
  float wet=smoothstep(-.6,.5,.23+coarse);
  float pool=smoothstep(-.02,.24,coarse+.05*fines);
  float grazing=pow(1.-abs(normalize(image).y),4.);
  float share=wet*(.16+.62*grazing+.16*coarse+pool*(.26+.3*grazing));
  // Rough stones scatter the image more the higher the part lies above them.
  share*=mix(exp(-.4*height),exp(-.1*height),pool)*(1.+.5*fines);
  // What the water shows is mostly the shaded underside before a bright sky.
  vec3 facing=normalize(n);
  if(dot(facing*vec3(1.,-1.,1.),image)>0.)facing=-facing;
  vec3 color=paint.rgb*light*(.34+.24*facing.y);
  share=clamp(share*paved*smoothstep(.05,.5,rain),0.,.8);
  frag=vec4(color,1.-pow(1.-share,1./layers));
}`
// Sideways and lengthwise shift of each layer per metre of height.
const ripples = [-3, -2, -1, 0, 1, 2, 3].map((i) => [0.035 * (((i * 3 + 14) % 7) - 3), 0.09 * i])
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1]
const heliDiscMat = new Float32Array([1, 0, 0, 0, 0, 1, 0, 1, 0])
function fillModelMatrix(out, dir) {
  const r = dir.r,
    u = dir.u,
    f = dir.f
  out[0] = r[0]
  out[1] = r[1]
  out[2] = r[2]
  out[3] = u[0]
  out[4] = u[1]
  out[5] = u[2]
  out[6] = -f[0]
  out[7] = -f[1]
  out[8] = -f[2]
  return out
}
// Zero-allocation check whether the aircraft shadow FBO can be reused as-is.
// Returns true when unchanged (skip render + generateMipmap); updates cache otherwise.
const shadowTols = [
  0.002, 0.002, 0.002, 0.002, 0.002, 0.002, 0.002, 0.002, 0.002, 0.002, 0.002, 0.002, 0.005, 0.005,
  0.01, 0.01, 0.01, 0.01, 0.03, 0.03, 0.03, 0.05,
]
export function syncShadowCache(cache, id, orientation, light, flight) {
  if (flight.wreck) {
    cache.id = null
    return false
  }
  const sys = flight.systems
  const r = orientation.r,
    u = orientation.u,
    f = orientation.f
  const gearRaw = flight.gearPos > 0.04 ? flight.gearPos : 0
  const gearOn = gearRaw > 0 ? 1 : 0
  const door = flight.hatch || 0
  const comp = sys?.compression ?? 0
  const flap = sys?.flapPosition ?? 0
  const deploy = sys?.fleet?.deployment ?? 0
  const ext = sys?.fleet?.extension ?? 0
  const roll = sys?.roll ?? 0
  const pitch = sys?.pitch ?? 0
  const yaw = sys?.yaw ?? 0
  const spin = id === 'heli' ? flight.spin : 0
  const v = cache.v
  let same = cache.id === id && (v[12] > 0 ? 1 : 0) === gearOn
  if (same) {
    same =
      Math.abs(v[0] - r[0]) <= shadowTols[0] &&
      Math.abs(v[1] - r[1]) <= shadowTols[1] &&
      Math.abs(v[2] - r[2]) <= shadowTols[2] &&
      Math.abs(v[3] - u[0]) <= shadowTols[3] &&
      Math.abs(v[4] - u[1]) <= shadowTols[4] &&
      Math.abs(v[5] - u[2]) <= shadowTols[5] &&
      Math.abs(v[6] - f[0]) <= shadowTols[6] &&
      Math.abs(v[7] - f[1]) <= shadowTols[7] &&
      Math.abs(v[8] - f[2]) <= shadowTols[8] &&
      Math.abs(v[9] - light[0]) <= shadowTols[9] &&
      Math.abs(v[10] - light[1]) <= shadowTols[10] &&
      Math.abs(v[11] - light[2]) <= shadowTols[11] &&
      Math.abs(v[12] - gearRaw) <= shadowTols[12] &&
      Math.abs(v[13] - door) <= shadowTols[13] &&
      Math.abs(v[14] - comp) <= shadowTols[14] &&
      Math.abs(v[15] - flap) <= shadowTols[15] &&
      Math.abs(v[16] - deploy) <= shadowTols[16] &&
      Math.abs(v[17] - ext) <= shadowTols[17] &&
      Math.abs(v[18] - roll) <= shadowTols[18] &&
      Math.abs(v[19] - pitch) <= shadowTols[19] &&
      Math.abs(v[20] - yaw) <= shadowTols[20] &&
      Math.abs(v[21] - spin) <= shadowTols[21]
    if (same) return true
  }
  cache.id = id
  v[0] = r[0]
  v[1] = r[1]
  v[2] = r[2]
  v[3] = u[0]
  v[4] = u[1]
  v[5] = u[2]
  v[6] = f[0]
  v[7] = f[1]
  v[8] = f[2]
  v[9] = light[0]
  v[10] = light[1]
  v[11] = light[2]
  v[12] = gearRaw
  v[13] = door
  v[14] = comp
  v[15] = flap
  v[16] = deploy
  v[17] = ext
  v[18] = roll
  v[19] = pitch
  v[20] = yaw
  v[21] = spin
  return false
}
export class Aircraft {
  constructor(gl, lowPower = false) {
    this.gl = gl
    this.lowPower = lowPower
    this.shadowSize = lowPower ? 512 : 1024
    this.liverySize = lowPower ? 1024 : 2048
    this._shadowCache = { id: null, v: new Float64Array(22) }
    this._shadowU = {}
    this._wetU = {}
    this._drawU = {}
    this._lightX = new Float32Array(3)
    this._lightY = new Float32Array(3)
    this._lightZ = new Float32Array(3)
    this._shadowResult = {
      lightX: this._lightX,
      lightY: this._lightY,
      lightZ: this._lightZ,
      castMap: 8,
      mask: 3,
      shadowAmount: 0,
    }
    this._zero3 = new Float32Array(3)
    this._ref3 = new Float32Array(3)
    this._rotMat = new Float32Array(9)
    this._localMat = new Float32Array(9)
    this.shader = program(gl, planeVert, planeFrag)
    this.wet = lowPower ? null : program(gl, wetVert, wetFrag)
    this.shadow = program(gl, shadowVert, 'out vec4 frag; void main(){frag=vec4(1.);}')
    this.target = gl.createFramebuffer()
    this.mask = gl.createTexture()
    const mips = Math.round(Math.log2(this.shadowSize)) + 1
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.mask)
    gl.texStorage2D(gl.TEXTURE_2D, mips, gl.R8, this.shadowSize, this.shadowSize)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.mask, 0)
    this.depth = gl.createTexture()
    gl.activeTexture(gl.TEXTURE8)
    gl.bindTexture(gl.TEXTURE_2D, this.depth)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depth, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.activeTexture(gl.TEXTURE0)
  }
  prepare(a, variant = 0) {
    const gl = this.gl
    if (this.id !== a.id) {
      if (this.model) {
        for (const part of ['body', 'gear', 'prop', 'disc']) this.model[part]?.dispose()
        gl.deleteTexture(this.model.tex)
      }
      this.model = createPlane(gl, a, false, variant, this.liverySize)
      this.id = a.id
      this.liveryVariant = variant
      this._shadowCache.id = null
    } else if (this.liveryVariant !== variant) {
      gl.deleteTexture(this.model.tex)
      this.model.tex = livery(gl, a, this.liverySize, variant)
      this.liveryVariant = variant
    }
  }
  projectShadow(flight, orientation, light, variant = 0) {
    const gl = this.gl,
      a = flight.spec
    this.prepare(a, variant)
    const altitude = flight.pos[1] - flight.ground
    const radius = (flight.wreck ? 2.15 : 0.68) * Math.max(a.span, a.length)
    const invR = 1 / radius
    const lx = light[0],
      ly = light[1],
      lz = light[2]
    // x = norm(cross([0,1,0], light)) = norm([lz, 0, -lx])
    const xInv = 1 / (Math.hypot(lz, lx) || 1)
    const xx = lz * xInv,
      xy = 0,
      xz = -lx * xInv
    // y = cross(x, light)
    const yx = xy * lz - xz * ly,
      yy = xz * lx - xx * lz,
      yz = xx * ly - xy * lx
    this._lightX[0] = xx * invR
    this._lightX[1] = xy * invR
    this._lightX[2] = xz * invR
    this._lightY[0] = yx * invR
    this._lightY[1] = yy * invR
    this._lightY[2] = yz * invR
    this._lightZ[0] = lx * invR
    this._lightZ[1] = ly * invR
    this._lightZ[2] = lz * invR
    const uniforms = this._shadowResult
    uniforms.shadowAmount = 1 - clamp((altitude - 9) / 155)
    if (uniforms.shadowAmount <= 0.001) return uniforms
    if (syncShadowCache(this._shadowCache, a.id, orientation, light, flight)) return uniforms

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target)
    gl.viewport(0, 0, this.shadowSize, this.shadowSize)
    gl.enable(gl.DEPTH_TEST)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const su = Object.assign(this._shadowU, uniforms, rigState(flight))
    su.rotation = fillModelMatrix(this._rotMat, orientation)
    su.gearScale = 1
    this.shadow.use(su)
    if (flight.wreck) this.drawPieces(this.shadow, flight.wreck, flight.pos, true)
    else {
      this.shadow.set('delta', this._zero3)
      this.model.body.draw()
    }
    if (!flight.wreck && flight.gearPos > 0.04) {
      this.shadow.set('gearScale', flight.gearPos)
      this.shadow.set('gearPart', 1)
      this.model.gear.draw()
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.activeTexture(gl.TEXTURE3)
    if (uniforms.shadowAmount) gl.generateMipmap(gl.TEXTURE_2D)
    gl.activeTexture(gl.TEXTURE0)
    return uniforms
  }
  resetDamage() {
    this.debris?.dispose()
    this.debris = null
  }
  drawPieces(shader, wreck, origin, shadow = false) {
    const gl = this.gl
    if (!this.debris)
      this.debris = mesh(gl, wreck.geometry.vertices, wreck.geometry.indices, [3, 3, 4, 2])
    shader.set('falcon', 0)
    for (const p of wreck.pieces) {
      shader.set('rotation', modelMatrix(p.dir))
      shader.set(shadow ? 'delta' : 'offset', sub(sub(p.pos, origin), orient(p.dir, p.center)))
      this.debris.draw(p.start, p.count)
    }
  }
  mirrorOnRunway(flight, orientation, cam, uniforms) {
    const surface = flight.ground - cam.pos[1]
    if (!(uniforms.rain > 0.05) || !uniforms.strip || flight.wreck) return
    if (surface > -0.3 || flight.pos[1] - flight.ground > 25) return
    const gl = this.gl
    this.wet ??= program(gl, wetVert, wetFrag)
    const wu = Object.assign(this._wetU, uniforms, rigState(flight))
    wu.surface = surface
    this._ref3[0] = flight.pos[0] - cam.pos[0]
    this._ref3[1] = flight.pos[1] - cam.pos[1]
    this._ref3[2] = flight.pos[2] - cam.pos[2]
    wu.offset = this._ref3
    wu.rotation = fillModelMatrix(this._rotMat, orientation)
    this.wet.use(wu)
    gl.enable(gl.DEPTH_TEST)
    this.wet.set('layers', ripples.length)
    // Nearest surface first, so that overlapping parts do not add up.
    for (let pass = 0; pass < 2 * ripples.length; pass++) {
      const visible = pass % 2 === 1
      if (!visible) {
        gl.disable(gl.BLEND)
        gl.clear(gl.DEPTH_BUFFER_BIT)
        this.wet.set('ripple', ripples[pass / 2])
      }
      gl.colorMask(visible, visible, visible, false)
      gl.depthFunc(visible ? gl.EQUAL : gl.LESS)
      if (visible) {
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      }
      this.wet.set('gearScale', 1)
      this.wet.set('gearPart', 0)
      ;(this.model.far ?? this.model.body).draw()
      if (flight.gearPos > 0.04) {
        this.wet.set('gearScale', flight.gearPos)
        this.wet.set('gearPart', 1)
        this.model.gear.draw()
      }
    }
    gl.colorMask(true, true, true, true)
    gl.depthFunc(gl.LESS)
    gl.disable(gl.BLEND)
  }
  draw(flight, orientation, cam, uniforms, inside = false) {
    const gl = this.gl,
      shader = this.shader,
      a = flight.spec
    const { body, gear, prop, disc, pivots, tex } = this.model
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    const du = Object.assign(this._drawU, uniforms, rigState(flight), this.model.marks)
    du.inside = inside ? (a.id === 'sport' || a.id === 'falcon' || a.id === 'extra' ? 2 : 1) : 0
    du.aperture = +!!flight.hatch
    du.visit = +!!flight.cabinView
    du.skyhawk = a.id === 'sport' ? (inside || flight.visit172 ? 2 : 1) : 0
    this._ref3[0] = flight.pos[0] - cam.pos[0]
    this._ref3[1] = flight.pos[1] - cam.pos[1]
    this._ref3[2] = flight.pos[2] - cam.pos[2]
    du.reference = this._ref3
    du.lengthScale = a.length / 10
    du.navLights = +(flight.systems?.nav ?? true)
    du.landingLight = +!!flight.systems?.landing
    du.offset = this._ref3
    du.rotation = fillModelMatrix(this._rotMat, orientation)
    du.local = identity
    du.pivot = this._zero3
    du.skin = 0
    du.sceneColour = 6
    du.sceneReflection = uniforms.reflectionPass ?? 0
    du.gearScale = 1
    du.damage = flight.wreck?.hit.severity ?? 0
    du.alpha = 1
    shader.use(du)
    if (flight.wreck) return this.drawPieces(shader, flight.wreck, cam.pos)
    body.draw()
    if (flight.gearPos > 0.04) {
      shader.set('gearScale', flight.gearPos)
      shader.set('gearPart', 1)
      gear.draw()
      shader.set('gearScale', 1)
      shader.set('gearPart', 0)
    }
    if (pivots.length) {
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
      gl.depthMask(false)
      for (const [index, pivot] of pivots.entries()) {
        const unit = a.id === 'twin' && flight.systems?.fleet?.engines?.[index]
        const spool = unit ? clamp(unit.rpm / 1500) : (flight.systems?.spool ?? 1)
        const blur = disc ? clamp((spool - 0.15) / 0.35) : 0
        if (blur) {
          shader.set('alpha', blur * (inside && a.id !== 'heli' ? 0.22 : 0.85))
          shader.set('pivot', pivot)
          shader.set('local', a.id === 'heli' ? heliDiscMat : identity)
          disc.draw()
          if (blur === 1) continue
        }
        const count = spool < 0.08 ? 1 : a.id === 'heli' ? 5 : Math.ceil(13 * spool)
        shader.set(
          'alpha',
          count === 1
            ? 1
            : a.id === 'heli'
              ? 0.28 * (1 - blur)
              : inside
                ? 0.017
                : ((a.id === 'falcon' ? 0.47 : 1.17) * (1 - blur)) / count,
        )
        shader.set('pivot', pivot)
        const lm = this._localMat
        for (let i = 0; i < count; i++) {
          const t =
              (unit ? unit.phase : flight.spin) +
              i * (a.id === 'heli' ? 0.069 : a.id === 'falcon' ? (2 * PI) / (5 * count) : 0.094),
            c = Math.cos(t),
            s = Math.sin(t)
          if (a.id === 'heli') {
            lm[0] = c
            lm[1] = 0
            lm[2] = s
            lm[3] = -s
            lm[4] = 0
            lm[5] = c
            lm[6] = 0
            lm[7] = 1
            lm[8] = 0
          } else {
            lm[0] = c
            lm[1] = s
            lm[2] = 0
            lm[3] = -s
            lm[4] = c
            lm[5] = 0
            lm[6] = 0
            lm[7] = 0
            lm[8] = 1
          }
          shader.set('local', lm)
          prop.draw()
        }
      }
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    }
  }
}
