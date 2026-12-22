import { wingMark } from './markings.js'
import { PI, clamp, mix } from '../engine/math.js'

// Radius of the upward bend, canted height and sweep expressed in metres.
// The quoted semi-span includes the tip. Keep lights inside that envelope.
const bends = {
  falcon: [0.335, 0.539, 0.128, 0.573, 0.324],
  liner: [0.94, 2.39, 0.414, 1.275, 0.37],
  jet: [0.406, 0.757, 0.151, 0.763, 0.32],
  twin: [0.56, 0.91, 0.186, 0.765, 0.34],
}
const lightTrim = [0.11, 0.133, 0.168],
  reflector = [0.71, 0.738, 0.76, 3]
const panel = [0.224, 0.232, 0.268]
export function wingSection(spec, side, span, base, root, sweep, chord, taper, rise) {
  const bend = bends[spec.id]
  const [arc, height, cant, reach, tipRatio] = bend ?? [span * 0.056, 0, 0, chord * taper * 0.198, 0.65]
  const width = span - arc - cant
  const leading = root + sweep
  const outboard = chord * taper
  const profile = (u, v) => {
    // Allocate a quarter of the sections to the curved end of the wing.
    const t = 1 - (1 - clamp(4 * u - 3)) ** 1.74
    const a = Math.min(1, u / 0.75)
    const tipGradient = rise / width
    const extra = arc * (2 * t - t * t) + cant * t * t
    const y = base + rise * a + extra * tipGradient + height * t * t
    const bendAngle = Math.atan(tipGradient + (height * t) / Math.max(0.0001, arc * (1 - t) + cant * t))
    const angle = 2 * PI * v
    const f = 0.5 - 0.5 * Math.cos(angle)
    const thickness = 0.128 - 0.033 * a - 0.022 * t
    // Closed trailing edge. Cosine spacing keeps the nose smooth.
    const half =
      5 *
      thickness *
      (0.2969 * Math.sqrt(f) - 0.126 * f - 0.3516 * f * f + 0.2843 * f ** 3 - 0.1036 * f ** 4)
    const camber = 0.018 * (1 - t) * 4 * f * (1 - f)
    const round = Math.sqrt(Math.max(0, 1 - clamp((t - 0.858) / 0.142) ** 2))
    const c = chord * mix(1, taper, a) * mix(1, tipRatio, t * (0.24 + 0.76 * t))
    const h = c * (camber + half * Math.sign(Math.sin(angle))) * round
    const z = root + sweep * a + reach * t * (0.32 + 0.68 * t) + c * (0.33 * (1 - round) + f * round)
    return [side * (width * a + extra - h * Math.sin(bendAngle)), y + h * Math.cos(bendAngle), z]
  }
  return { profile, width, outboard, leading }
}

export function mainWing(
  body,
  spec,
  side,
  span,
  base,
  root,
  sweep,
  chord,
  taper,
  rise,
  paint,
  distant,
) {
  const { profile, width, leading, outboard } = wingSection(
    spec,
    side,
    span,
    base,
    root,
    sweep,
    chord,
    taper,
    rise,
  )
  body.marks.wingMark = wingMark(width, root, sweep, chord, taper)
  body.surface(distant ? 32 : 96, distant ? 32 : 64, profile, paint, (u, v) => {
    const a = u <= 0.75 ? (u / 0.75) * 0.931 : 0.931 + 0.069 * (u - 0.75) * 4
    return [(side > 0 ? 1024 : 0) + 4 + 1016 * a, 516 + (0.5 - 0.5 * Math.cos(v * 2 * PI)) * 504]
  })
  // Separate metal surround, dark gasket, lens and inset light source.
  const scale = clamp(outboard, 0.74, 1.62)
  const shroud = (x, y, z, rx, ry, rz, mat, n = 24) =>
    body.oval(
      [side * (width + x * scale), base + rise + y * scale, leading + z * scale],
      [rx * scale, ry * scale, rz * scale],
      mat,
      distant ? 12 : n,
    )
  shroud(0.007, 0.007, 0.102, 0.092, 0.042, 0.127, lightTrim)
  shroud(0.007, 0.007, 0.086, 0.086, 0.0385, 0.119, reflector)
  const glass = (u, v) => {
    const lon = u * PI * 2,
      lat = (v - 0.5) * 3.14159
    return [Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat)]
  }
  body.surface(
    distant ? 16 : 36,
    distant ? 8 : 18,
    (u, v) => {
      const [x, y, z] = glass(u, v)
      return [
        side * (width + (0.008 + 0.083 * x) * scale),
        base + rise + (0.007 + 0.037 * y) * scale,
        leading + (0.072 + 0.116 * z) * scale,
      ]
    },
    side > 0 ? [0.014, 0.79, 0.376, 7] : [0.984, 0.012, 0.046, 7],
    (u, v) => {
      const [x, y] = glass(u, v)
      return [1024 * (1 + x), 1024 * (1 + y)]
    },
  )
  if (distant) return
  wingHardware(body, spec.id, side, profile, scale)
  // Hinge fairings and static dischargers follow the local airfoil.
  if (!['liner', 'sail'].includes(spec.id))
    for (const u of [0.21, 0.316, 0.422, 0.576]) {
      const [x, y, z] = profile(u, 0.664)
      body.oval(
        [x, y - 0.005, z + 0.029 * chord],
        [0.021 * chord, 0.019 * chord, 0.092 * chord],
        [0.76, 0.796, 0.823],
        16,
      )
    }
  if (!['sail', 'bi', 'extra'].includes(spec.id)) {
    for (const u of [0.595, 0.663, 0.721]) {
      const [x, y, z] = profile(u, 0.5)
      const a = [x, y, z - 0.012],
        b = [x + side * 0.006, y - 0.002, z + 0.03 * scale]
      body.tube(a, b, 0.008 * scale, panel, 0.005 * scale)
      body.tube(
        b,
        [x + side * 0.013, y - 0.009, z + 0.148 * scale],
        0.0026 * scale,
        lightTrim,
        0.0017 * scale,
      )
    }
  }
}

// Fit hardware against the same airfoil as the skin. All positions are
// measured on the straight portion of the wing, before the tip bends.
function wingHardware(body, id, side, profile, scale) {
  const upper = (u, fraction, lift = 0) => {
    const p = profile(0.75 * u, Math.acos(1 - 2 * fraction) / (2 * PI))
    p[1] += lift
    return p
  }
  const dark = [0.115, 0.14, 0.164]
  const silver = [0.52, 0.57, 0.62, 3]
  if (id === 'liner') {
    // Five split ground spoiler panels per wing. Vertex data carries the
    // local lever relative to each swept hinge for both render passes.
    for (let i = 0; i < 5; i++) {
      const start = 0.221 + i * 0.106
      const hinge = 0.547 + i * 0.008
      const point = (u, v) => upper(start + u * 0.103, hinge + v * 0.161, 0.013)
      const lever = (u, v, p) => {
        const a = point(u, 0)
        return [(p[1] - a[1]) * 2048, (p[2] - a[2]) * 2048]
      }
      body.surface(7, 5, point, [0.775, 0.797, 0.834, 15], lever)
      for (const edge of [0, 1])
        body.surface(
          1,
          5,
          (u, v) => {
            const p = point(edge, v)
            p[1] -= u * 0.032
            return p
          },
          [0.22, 0.25, 0.29, 15],
          (_, v, p) => lever(edge, v, p),
        )
      body.surface(
        7,
        1,
        (u, v) => {
          const p = point(u, 1)
          p[1] -= v * 0.032
          return p
        },
        [0.33, 0.35, 0.37, 15],
        lever,
      )
    }
    for (const u of [0.24, 0.41, 0.62, 0.79]) {
      const [x, y, z] = profile(0.75 * u, 0.654)
      body.oval([x, y - 0.14, z + 0.28], [0.135, 0.164, 1.25 - 0.43 * u], [0.83, 0.851, 0.885], 20)
      body.oval([x, y - 0.149, z + 1.24 - 0.43 * u], [0.089, 0.102, 0.42], [0.54, 0.57, 0.611], 16)
    }
    return
  }
  if (id === 'sail') {
    // Telescopic blade with two lift arms, recessed slot and flush cover.
    const slot = (u, v, h) => upper(0.278 + u * 0.235, 0.548 + v * 0.046, h)
    body.surface(16, 2, (u, v) => slot(u, v, 0.0022), dark)
    const stroke = (_, v) => [2048 * (1 - v), 0]
    body.surface(16, 1, (u, v) => slot(u, 0.47, 0.005 - 0.004 * v), [0.86, 0.126, 0.048, 16], stroke)
    for (const anchor of [0.092, 0.89])
      body.surface(
        1,
        1,
        (u, v) => slot(anchor + 0.019 * u, 0.51, 0.006 - 0.004 * v),
        [0.31, 0.338, 0.36, 16],
        stroke,
      )
    body.surface(
      16,
      2,
      (u, v) => slot(u, 0.06 + 0.88 * v, 0.006),
      [0.87, 0.896, 0.918, 16],
      () => [2048, 0],
    )
    return
  }
  // Separate filler surround, recessed lock and fasteners. Keep the upper
  // surface clear of the registration and outside the wing root fairing.
  if (id !== 'bi') {
    const u = id === 'twin' ? 0.55 : id === 'jet' ? 0.38 : 0.318
    const [x, y, z] = upper(u, 0.625)
    const radius = (id === 'extra' ? 0.049 : 0.067) * scale
    const disk = (a, b, h, colour) => {
      body.surface(
        32,
        1,
        (t, v) => {
          const r = radius * mix(a, b, v)
          const d = r * Math.cos(t * 2 * PI)
          const dz = r * Math.sin(t * 2 * PI)
          return [x + d, y + h - 0.106 * dz + side * d * 0.08, z + dz]
        },
        colour,
      )
    }
    disk(0.82, 1.12, 0.009, dark)
    disk(0.55, 0.88, 0.011, silver)
    disk(0, 0.56, 0.01, panel)
    body.tube(
      [x - radius * 0.35, y + 0.013, z],
      [x + radius * 0.35, y + 0.013, z],
      0.007,
      reflector,
      0.007,
      8,
    )
    for (let i = 0; i < 6; i++) {
      const d = Math.cos((i * PI) / 3) * radius * 0.72
      const dz = Math.sin((i * PI) / 3) * radius * 0.72
      body.oval(
        [x + d, y + 0.0115 - 0.106 * dz + side * d * 0.08, z + dz],
        [0.004, 0.002, 0.004],
        dark,
        8,
      )
    }
  }
  // Underwing probe with streamlined mount, polished tube and hollow tip.
  if (side < 0 && id !== 'jet' && id !== 'bi') {
    const [x, y, z] = profile(0.485, 0.916)
    body.oval([x, y - 0.006, z], [0.039, 0.022, 0.085], dark, 16)
    body.tube([x, y, z], [x, y - 0.164, z - 0.037], 0.031, panel, 0.016, 10)
    body.tube([x, y - 0.16, z - 0.021], [x, y - 0.16, z - 0.348], 0.019, silver, 0.01, 12)
    body.tube([x, y - 0.16, z - 0.35], [x, y - 0.16, z - 0.351], 0.008, dark, 0, 12)
  }
}

// Inlets use a continuous rounded lip with a recessed fan and outlet nozzle.
export function turbofan(body, s, center, r, distant, movingFan = false, lacquer, accent) {
  const [x, y, z] = center
  const at = (u, v, t) => [(x + r * u) * s, (y + r * v) * s, (z + t) * s]
  const spin = (k, a, t) => at(Math.sin(a) * k, Math.cos(a) * k, t)
  const shell = (rows, material, skin = false) => {
    body.surface(
      distant ? 28 : 56,
      rows.length - 1,
      (u, v) => {
        const k = Math.min(rows.length - 2, Math.floor(v * (rows.length - 1)))
        const f = v * (rows.length - 1) - k
        return spin(mix(rows[k][1], rows[k + 1][1], f), 2 * PI * u, mix(rows[k][0], rows[k + 1][0], f))
      },
      material,
      skin ? (u, v) => [2048 * u, 2048 * (rows[Math.round(v * (rows.length - 1))][0] + 1)] : null,
    )
  }
  const steel = [0.361, 0.398, 0.438]
  // Two flush enamel bands behind the polished intake lip.
  if (lacquer && accent) {
    shell(
      [
        [-0.604, 0.983],
        [-0.51, 1.019],
        [-0.438, 1.028],
      ],
      lacquer,
    )
    shell(
      [
        [-0.427, 1.03],
        [-0.399, 1.034],
      ],
      accent,
    )
  }
  shell(
    [
      [-0.66, 0.94],
      [-0.605, 0.979],
      [-0.51, 1.015],
      [-0.375, 1.032],
      [-0.145, 1.031],
      [0.218, 0.986],
      [0.466, 0.914],
      [0.535, 0.878],
    ],
    [0.925, 0.941, 0.96, 17],
    true,
  )
  shell(
    [
      [-0.66, 0.94],
      [-0.69, 0.918],
      [-0.701, 0.891],
      [-0.702, 0.862],
      [-0.695, 0.828],
      [-0.674, 0.804],
      [-0.65, 0.793],
    ],
    reflector,
  )
  shell(
    [
      [-0.65, 0.793],
      [-0.576, 0.795],
      [-0.458, 0.768],
      [-0.407, 0.759],
    ],
    lightTrim,
  )
  shell(
    [
      [-0.408, 0.76],
      [-0.407, 0],
    ],
    [0.016, 0.022, 0.032],
  )
  shell(
    [
      [0.534, 0.878],
      [0.548, 0.871],
      [0.564, 0.865],
      [0.566, 0.773],
      [0.53, 0.739],
    ],
    steel,
  )
  shell(
    [
      [0.528, 0.774],
      [0.527, 0],
    ],
    [0.035, 0.042, 0.051],
  )
  shell(
    [
      [0.47, 0.624],
      [0.662, 0.591],
      [0.865, 0.49],
      [0.91, 0.465],
      [0.91, 0.41],
      [0.78, 0.392],
    ],
    steel,
  )
  shell(
    [
      [0.779, 0.407],
      [0.779, 0],
    ],
    [0.046, 0.052, 0.068],
  )
  shell(
    [
      [0.715, 0.301],
      [0.912, 0.215],
      [1.053, 0.049],
      [1.059, 0],
    ],
    lightTrim,
  )
  shell(
    [
      [-0.411, 0.21],
      [-0.475, 0.187],
      [-0.516, 0.139],
      [-0.536, 0.07],
      [-0.543, 0],
    ],
    steel,
  )
  if (distant) return
  for (let i = 0; i < 22; i++) {
    body.surface(
      7,
      3,
      (u, v) =>
        spin(
          0.183 + 0.574 * u,
          (2 * PI * i) / 22 + 0.39 * u * u + 0.222 * v,
          -0.464 + 0.051 * v + 0.027 * u,
        ),
      movingFan ? [0.144, 0.167, 0.202, 13] : [0.144, 0.167, 0.202],
      movingFan ? (u, v) => [2048 * u, 2048 * v] : null,
    )
  }
  for (const t of [-0.508, 0.217]) {
    const k = t < 0 ? 1.016 : 0.988
    shell(
      [
        [t - 0.003, k],
        [t + 0.003, k],
      ],
      panel,
    )
  }
}
