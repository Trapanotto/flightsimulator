import { Kit, quayModels } from './quay-models.js'

// X is forward. Material tags are shared with the instanced quay shader.
const shell = [0.912, 0.92, 0.91],
  rubber = [0.055, 0.066, 0.083],
  ink = [0.075, 0.12, 0.147]
const stripe = [0.89, 0.056, 0.064],
  glass = [0.042, 0.089, 0.126, 1],
  metal = [0.54, 0.59, 0.62]
const lamp = [1, 0.933, 0.783, 2],
  beacon = [1, 0.48, 0.025, 8],
  lightPool = [1, 0.895, 0.682, 9]
const stone = [0.74, 0.703, 0.618, 17],
  rail = [0.286, 0.317, 0.352]
const cabin = [0.04, 0.091, 0.156, 22]
const windscreen = [0.045, 0.063, 0.091, 23]
const sides = [-1, 1]
function wheel(g, x, z, r, h = r) {
  const side = Math.sign(z),
    y = h
  g.tube([x, y, z - side * 0.22], [x, y, z], r, rubber, r, 14)
  g.oval([x, y, z], [r * 0.71, r * 0.71, 0.052], metal, 8)
  g.oval([x, y, z + side * 0.045], [r * 0.36, r * 0.36, 0.041], ink, 8)
}
function beam(g, x, width, length) {
  g.surface(
    1,
    1,
    (u, v) => [x + u * length, 0.074 + u * 0.19, (v - 0.5) * (width + u * 7)],
    lightPool,
    (u, v) => [2048 * u, 2048 * v],
  )
}
function express(cab) {
  const g = new Kit()
  const end = cab ? 5.84 : 8.62
  g.under(18, 4.1, -0.043)
  g.box(-0.24, 0.62, 0, 16.28, 0.59, 2.53, rubber)
  g.section(
    [
      [-8.62, 1.406, 0.625, 4.04],
      [end, 1.406, 0.625, 4.04],
      ...(cab
        ? [
            [7.08, 1.327, 0.635, 3.87],
            [8.66, 1.01, 0.735, 1.98],
            [8.75, 0.1, 0.95, 1.55],
          ]
        : []),
    ],
    shell,
  )
  g.box(-0.11, 4.11, 0, 10.9, 0.25, 1.82, metal)
  for (const z of sides) {
    const side = z * 1.415
    g.box(-0.31, 1.25, side, 15.613, 0.204, 0.035, stripe)
    g.box(-1.12, 3.385, side, 14.477, 0.035, 0.025, stripe)
    g.box(-1.145, 2.55, side, 14.55, 1.347, 0.047, ink)
    for (let i = 0; i < 10; i++) {
      const x = i * 1.428 - 7.62
      if (i === 1 || i === 8) {
        g.box(x, 2.056, side * 1.017, 1.42, 2.638, 0.046, stripe)
        for (const dir of sides) g.box(x + dir * 0.304, 2.45, side * 1.04, 0.48, 1.257, 0.036, glass)
        g.box(x, 2.03, side * 1.042, 0.031, 2.45, 0.041, rubber)
        g.box(x, 0.769, side * 1.036, 1.37, 0.086, 0.19, metal)
      } else {
        g.box(x, 2.52, side * 1.021, 1.284, 1.067, 0.055, cabin)
        g.box(x, 2.934, side * 1.041, 1.223, 0.031, 0.035, metal)
      }
    }
    for (const x of [-6.16, -4.48, 4.48, 6.16]) wheel(g, x, z * 1.26, 0.45)
    if (cab) {
      g.box(6.58, 2.42, z * 1.393, 0.99, 1.35, 0.089, stripe)
      g.box(6.58, 2.678, z * 1.446, 0.764, 0.692, 0.052, glass)
      g.tube([7.34, 2.58, z * 1.24], [8.433, 1.89, z * 1.105], 0.174, stripe, 0.149)
      g.box(-3.28, 3.57, z * 1.407, 2.11, 0.17, 0.032, stripe)
      g.oval([8.545, 1.59, z * 0.729], [0.18, 0.14, 0.225], lamp, 10)
    }
  }
  for (const x of [-8.79, 8.79]) if (x < 0 || !cab) g.box(x, 2.359, 0, 0.282, 3.16, 2.373, rubber)
  if (cab) {
    g.section(
      [
        [7.12, 1.31, 3.53, 3.878],
        [8.223, 1.164, 2.243, 2.65],
      ],
      glass,
    )
    g.tube([7.175, 3.888, 0], [8.262, 2.661, 0], 0.051, metal)
    g.box(8.723, 1.64, 0, 0.16, 0.29, 1.176, stripe)
    g.box(8.84, 1.08, 0, 0.411, 0.296, 0.412, rubber)
    g.box(8.755, 1.649, 0, 0.148, 0.225, 0.062, shell)
    g.box(8.755, 1.649, 0, 0.148, 0.062, 0.225, shell)
    g.box(7.194, 3.886, 0, 0.102, 0.081, 0.48, lamp)
    beam(g, 8.15, 2.32, 21)
    for (const z of sides) {
      g.tube([-2.45, 4.2, z * 0.55], [-3.89, 4.94, z * 0.43], 0.071, ink)
      g.tube([-3.89, 4.94, z * 0.43], [-2.51, 5.615, z * 0.25], 0.048, ink)
    }
    g.tube([-2.51, 5.615, -1.27], [-2.51, 5.615, 1.27], 0.056, ink)
  }
  return g
}
function rails() {
  const g = new Kit()
  g.box(0, -0.158, 0, 1, 0.41, 8.03, [0.319, 0.305, 0.268, 19])
  for (const dir of sides) {
    for (const z of sides) g.box(0, 0.118, dir * 2.17 + 0.722 * z, 1, 0.164, 0.09, metal)
    g.box(0, 5.858, dir * 2.17, 1, 0.024, 0.024, rubber)
  }
  return g
}
function catenary() {
  const g = new Kit()
  for (const side of sides) {
    const z = side * 4.37
    g.box(0, 0.17, z, 0.63, 0.94, 0.63, stone)
    g.box(0, 3.68, z, 0.167, 7.38, 0.173, rail)
    g.tube([0, 6.11, z], [0, 6.11, side * 1.95], 0.043, rail)
    g.tube([0, 7.174, z], [0, 6.11, side * 2.47], 0.047, metal)
    g.box(0, 5.98, side * 2.17, 0.164, 0.275, 0.113, rubber)
  }
  return g
}

function bus(service) {
  const g = new Kit()
  const paint = service ? [1, 0.805, 0.039] : [0.98, 0.667, 0.036]
  const w = service ? 1 : 1.212,
    l = service ? 2.67 : 5.873,
    h = service ? 2.19 : 3.08
  g.under(l * 2.34, w * 2.57, 0.033)
  g.section(
    [
      [-l - 0.09, 0.05, 0.56, 1.971],
      [-l, w, 0.23, h],
      [l - 0.33, w, 0.24, h],
      [l, w * 0.953, 0.44, h - 0.28],
      [l + 0.041, 0.044, 0.91, h - 0.532],
    ],
    paint,
  )
  for (const d of sides) {
    g.box(d * (l + 0.037), 1.36 + (h - 2.19) * 0.35, 0, 0.089, (h - 1.27) * 0.89, w * 1.786, windscreen)
    if (service && d === -1) {
      g.box(-l - 0.094, 1.37, 0, 0.032, 1.14, 0.073, ink)
      g.box(-l - 0.098, 0.51, 0, 0.034, 0.212, 0.46, shell)
      for (let i = -4; i <= 4; i++)
        g.box(-l - 0.113, 0.82, i * 0.19, 0.04, 0.181, 0.17, i % 2 ? rubber : paint)
    }
    g.box(d * l, 0.422, 0, 0.17, 0.227, w * 1.89, ink)
    g.box(d * (l + 0.085), 0.832, 0, 0.094, 0.265, 1, ink)
    for (const z of sides)
      g.box(d * (l + 0.072), 0.722, z * 0.779, 0.12, 0.156, 0.36, d > 0 ? lamp : [1, 0.08, 0.035, 2])
    g.box(0, 0.881, d * (w + 0.019), l * 1.97, 0.12, 0.05, service ? rubber : stripe)
    g.box(l - 0.377, 1.261, d * (w + 0.091), 0.234, 0.141, 0.241, rubber)
    g.box(l - 0.462, 1.267, d * (w + 0.115), 0.089, 0.107, 0.199, metal)
    const n = service ? 4 : 9
    for (let i = 0; i < n; i++) {
      const x = ((i - (n - 1) / 2) * (2 * l - 0.49)) / n
      g.box(
        x,
        h * (service ? 0.736 : 0.696),
        d * (w + 0.012),
        (2 * l - 0.65) / n - 0.046,
        h * (service ? 0.316 : 0.367),
        0.05,
        service ? windscreen : cabin,
      )
      if (service) {
        g.box(x - 0.56, 1.35, d * 1.032, 0.027, 1.242, 0.019, ink)
        g.box(x - 0.267, 1.188, d * 1.047, 0.177, 0.044, 0.043, ink)
        for (let j = 0; j < 5; j++)
          g.box(x + 0.236 * (j - 2), 0.81 + 0.212 * ((i + j) % 2), d * 1.056, 0.236, 0.212, 0.038, ink)
      }
    }
    if (!service) {
      for (const a of [-1.122, 4.59]) {
        g.box(a, 1.395, d * 1.237, 1.18, 2.21, 0.061, ink)
        for (const b of sides) g.box(a + b * 0.29, 1.47, d * 1.28, 0.49, 1.91, 0.047, glass)
      }
    }
    for (const x of [-l * 0.635, l * 0.62]) wheel(g, x, d * (w + 0.024), service ? 0.361 : 0.45)
  }
  if (service) {
    g.box(0.63, 2.275, 0, 0.325, 0.118, 1.641, rubber)
    for (const z of sides) g.oval([0.62, 2.403, z * 0.59], [0.18, 0.122, 0.207], beacon, 12)
  } else g.box(-1.08, 3.176, 0, 5.2, 0.265, 1.716, shell)
  beam(g, l, 1.98, 14)
  return g
}

function truck(tanker) {
  const g = new Kit()
  g.under(10.7, 3.8, 0.048)
  g.box(0, 0.674, 0, 9.2, 0.522, 2.21, rubber)
  g.box(3.11, 1.83, 0, 2.887, 2.71, 2.38, tanker ? shell : stripe)
  g.box(4.595, 2.268, 0, 0.09, 1.039, 2.17, windscreen)
  g.box(4.617, 1.123, 0, 0.08, 0.711, 1.44, ink)
  if (tanker) {
    g.tube([-4.433, 2.097, 0], [1.263, 2.097, 0], 1.166, metal, 1.166, 22)
    for (const x of [-4.43, 1.21]) g.oval([x, 2.097, 0], [0.255, 1.168, 1.168], shell, 16)
    for (const x of [-3.55, -0.92]) g.tube([x, 3.1, 0], [x, 3.39, 0], 0.367, ink)
    g.oval([3.6, 3.359, 0], [0.192, 0.21, 0.192], beacon, 10)
  } else {
    g.box(-1.49, 2.218, 0, 6.024, 2.67, 2.381, shell)
    g.box(-4.526, 2.222, 0, 0.077, 2.35, 2.11, metal)
  }
  for (const z of sides) {
    g.box(-1.57, 2.195, z * 1.187, 5.94, 0.208, 0.041, tanker ? stripe : ink)
    g.box(3.327, 2.299, z * 1.195, 1.78, 0.939, 0.027, windscreen)
    g.box(4.61, 0.864, z * 0.918, 0.093, 0.123, 0.37, lamp)
    g.box(-4.612, 0.751, z * 0.94, 0.066, 0.178, 0.36, [0.98, 0.035, 0.03, 2])
    for (const x of [-3.55, -2.14, 3.111]) wheel(g, x, z * 1.169, 0.514)
  }
  beam(g, 4.47, 1.92, 15)
  return g
}

function cow() {
  const g = new Kit()
  g.under(2.52, 1.18, 0.021)
  const fur = [0.442, 0.248, 0.129, 21],
    cream = [0.866, 0.824, 0.717, 21]
  g.oval([-0.08, 1.021, 0], [0.884, 0.446, 0.37], fur, 14)
  g.oval([-0.385, 0.962, 0], [0.31, 0.41, 0.373], cream, 12)
  for (const d of sides)
    for (const s of sides) {
      const x = d * 0.592,
        z = s * 0.227
      g.oval([x, 1.05, z], [0.232, 0.333, 0.164], fur, 8)
      g.tube([x, 1.047, z], [x - 0.086, 0.473, z], 0.132, [0.512, 0.339, 0.22, d * s * 14], 0.101, 8)
      g.tube([x - 0.086, 0.478, z], [x, 0.094, z], 0.083, [0.88, 0.817, 0.671, d * s * 14], 0.053, 8)
      g.oval([x, 0.091, z], [0.093, 0.087, 0.069], [0.111, 0.099, 0.081, d * s * 14], 8)
    }
  g.tube([-0.81, 1.239, 0], [-1.04, 0.398, 0], 0.023, fur)
  const neck = [0.396, 0.212, 0.126, 15]
  g.tube([0.477, 1.136, 0], [0.85, 1.185, 0], 0.296, neck, 0.222)
  g.oval([1.045, 1.136, 0], [0.312, 0.23, 0.197], neck, 12)
  g.oval([1.279, 1.032, 0], [0.148, 0.147, 0.177], [0.783, 0.563, 0.47, 15], 10)
  g.oval([0.771, 0.871, 0], [0.079, 0.123, 0.102], [0.962, 0.687, 0.199, 15], 8)
  for (const d of sides) {
    g.oval([0.928, 1.298, d * 0.246], [0.109, 0.073, 0.135], neck, 8)
    g.oval([1.127, 1.203, d * 0.171], [0.051, 0.053, 0.039], [0.048, 0.043, 0.04, 15], 8)
    g.tube(
      [0.902, 1.323, d * 0.162],
      [0.885, 1.478, d * 0.295],
      0.046,
      [0.986, 0.847, 0.672, 15],
      0.011,
      7,
    )
  }
  return g
}

function bird() {
  const g = new Kit()
  g.oval([0, 0, 0], [0.359, 0.085, 0.098], shell, 10)
  g.oval([0.246, 0.04, 0], [0.137, 0.092, 0.085], shell, 8)
  g.tube([0.322, 0.018, 0], [0.464, 0, 0], 0.047, [0.831, 0.56, 0.12], 0.008, 7)
  /** @type {Array<[number, number, number[]]>} */
  const wingBands = [
    [0, 0.7, [0.889, 0.862, 0.807]],
    [0.7, 1, [0.105, 0.117, 0.139]],
  ]
  for (const side of sides)
    for (const [a, b, c] of wingBands) {
      g.surface(
        5,
        3,
        (u, v) => {
          const t = a + (b - a) * u
          return [
            v * (0.456 - 0.374 * t) - 0.282 + 0.18 * Math.sin(t * 3.8),
            0.153 * Math.sin(t * 2.79),
            side * (0.039 + 0.941 * t),
          ]
        },
        [...c, 13 * side],
      )
    }
  return g
}
export const lifeModels = {
  walk: quayModels.walk,
  cow,
  bird,
  express: () => express(true),
  coach: () => express(false),
  rails,
  catenary,
  tanker: () => truck(true),
  lorry: () => truck(false),
  bus: () => bus(false),
  follow: () => bus(true),
  lampBeam: () => {
    const g = new Kit()
    beam(g, 2.2, 1.89, 12)
    return g
  },
}
