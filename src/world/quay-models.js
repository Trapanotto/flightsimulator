import { Shape } from '../aircraft/aircraft.js'

const ivory = [0.94, 0.964, 0.966],
  blue = [0.045, 0.313, 0.704],
  navy = [0.037, 0.082, 0.157],
  tire = [0.052, 0.057, 0.065],
  metal = [0.43, 0.47, 0.51]
const glass = [0.044, 0.105, 0.174, 1],
  light = [1, 0.899, 0.646, 2],
  route = [1, 0.733, 0.175, 3],
  hull = [1, 1, 1, 4],
  fabric = [1, 1, 1, 5]
const shadow = [0, 0, 0, 6],
  rubber = [0.144, 0.163, 0.187]

export class Kit extends Shape {
  box(x, y, z, w, h, d, mat) {
    const o = [x, y, z],
      size = [w, h, d]
    for (let i = 0; i < 3; i++)
      for (let sign of [-0.5, 0.5]) {
        this.surface(
          1,
          1,
          (u, v) => o.map((p, j) => p + size[j] * [sign, u - 0.5, v - 0.5][(j - i + 3) % 3]),
          mat,
        )
      }
  }
  section(rows, mat) {
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1],
        b = rows[i]
      for (let j = 0; j < 8; j++) {
        this.surface(
          1,
          1,
          (u, v) => {
            const [x, w, lo, hi] = a.map((q, k) => q + u * (b[k] - q))
            const coords = [
              [-0.87, 0],
              [0.87, 0],
              [1, 0.14],
              [1, 0.86],
              [0.87, 1],
              [-0.87, 1],
              [-1, 0.86],
              [-1, 0.14],
              [-0.87, 0],
            ]
            const [r, s] = coords[j],
              [rr, ss] = coords[j + 1]
            return [x, lo + (hi - lo) * (s + (ss - s) * v), w * (r + (rr - r) * v)]
          },
          mat,
        )
      }
    }
  }
  under(w, d, y) {
    this.surface(
      1,
      1,
      (u, v) => [(u - 0.5) * w, y, (v - 0.5) * d],
      shadow,
      (u, v) => [2048 * u, 2048 * v],
    )
  }
}

function tram(cab) {
  const g = new Kit()
  const end = cab ? 3.38 : 4.76
  g.under(11.45, 3.55, -0.012)
  g.box(-0.21, 0.52, 0, 9.13, 0.61, 1.73, tire)
  g.section(
    [
      [-4.77, 1.12, 0.53, 3.19],
      [end, 1.12, 0.53, 3.19],
      ...(cab
        ? [
            [4.18, 1.05, 0.53, 3.12],
            [4.86, 0.818, 0.75, 2.98],
          ]
        : []),
    ],
    ivory,
  )
  for (const u of [-1, 1]) {
    const z = u * 1.127
    g.box(-0.68, 1.12, z, 8.16, 0.651, 0.037, blue)
    g.box(-0.67, 2.88, z, 8.2, 0.076, 0.031, blue)
    for (const x of [-4.1, -2.83, -1.57, -0.31, 0.95, 2.21, 3.44, 4.16]) {
      if (x > end - 0.3) continue
      const door = x === -2.83 || x === 2.21
      g.box(x, door ? 1.71 : 2.157, z * 1.008, 1.226, door ? 2.26 : 1.258, 0.027, navy)
      if (door) {
        for (const sign of [-1, 1]) {
          const a = x + sign * 0.282
          g.box(a, 1.809, z * 1.029, 0.515, 1.91, 0.034, glass)
          g.box(a, 1.143, z * 1.048, 0.506, 0.098, 0.017, blue)
          g.box(a, 1.529, z * 1.052, 0.056, 0.162, 0.019, light)
        }
        g.box(x, 0.584, z * 1.018, 1.274, 0.063, 0.145, metal)
      } else {
        g.box(x, 2.148, z * 1.029, 1.146, 1.134, 0.027, glass)
        g.box(x, 2.496, z * 1.048, 1.17, 0.037, 0.025, navy)
      }
    }
    for (const bogie of [-3.28, 3.28])
      for (const sign of [-1, 1]) {
        const a = bogie + 0.494 * sign
        g.tube([a, 0.333, 0.48 * u], [a, 0.333, 0.84 * u], 0.336, tire, 0.336, 14)
        g.tube([a, 0.333, 0.848 * u], [a, 0.333, 0.859 * u], 0.232, metal, 0.232, 14)
        g.oval([a, 0.333, 0.861 * u], [0.211, 0.211, 0.036], rubber, 8)
      }
    if (cab) {
      g.surface(2, 1, (u, v) => [3.28 + 1.34 * u, 1.61 + v * 1.135, z * (1.053 - 0.201 * u)], glass)
      g.box(3.896, 1.103, z * 0.888, 1.094, 0.613, 0.186, blue)
      g.tube([4, 2.64, z * 0.921], [4.21, 2.8, z * 1.21], 0.032, tire)
      g.box(4.22, 2.67, z * 1.21, 0.116, 0.27, 0.184, navy)
      g.oval([4.886, 1.116, u * 0.59], [0.06, 0.136, 0.175], light, 8)
    }
  }
  // Glazed cab, destination display, wiper and tow link.
  if (cab) {
    g.box(4.83, 1.742, 0, 0.18, 2.217, 1.637, ivory)
    g.box(4.931, 1.111, 0, 0.037, 0.706, 1.667, blue)
    g.box(4.963, 0.839, 0, 0.15, 0.153, 1.63, rubber)
    g.box(4.951, 2.12, 0, 0.07, 1.303, 1.578, glass)
    g.surface(
      1,
      1,
      (u, v) => [4.995, 2.74 - 0.267 * v, (0.5 - u) * 1.5],
      route,
      (u, v) => [u * 2048, v * 2048],
    )
    g.tube([5, 1.54, -0.46], [5, 2.05, -0.052], 0.017, tire)
    g.tube([5, 1.768, -0.234], [5, 2.34, 0.141], 0.024, tire)
    for (let s of [-1, 1]) g.box(4.987, 1.154, s * 0.57, 0.046, 0.144, 0.269, light)
  }
  for (const sign of cab ? [-1] : [-1, 1]) {
    for (let j = 0; j < 6; j++)
      g.box(
        sign * (4.792 + j * 0.043),
        1.841,
        0,
        0.052,
        2.617,
        2.07 + (j % 2) * 0.074,
        j % 2 ? rubber : tire,
      )
  }
  for (let x of [-3.29, 0.76]) {
    g.box(x, 3.201, 0, 2.111, 0.288, 1.72, metal)
    for (let i = -5; i <= 5; i++) g.box(x + i * 0.147, 3.354, 0, 0.069, 0.05, 1.42, rubber)
  }
  if (!cab) {
    g.box(3.36, 3.21, 0, 1.732, 0.193, 1.647, navy)
    for (const s of [-0.44, 0.44]) {
      g.tube([3.61, 3.28, s], [1.831, 4.362, s], 0.046, metal)
      g.tube([1.831, 4.362, s], [3.59, 5.548, s], 0.036, tire)
      g.tube([2.98, 3.28, s], [1.683, 4.471, s], 0.03, rubber)
    }
    g.tube([3.59, 5.548, -0.786], [3.59, 5.548, 0.786], 0.054, metal)
  }
  return g
}

function pier() {
  const g = new Kit()
  g.box(0.5, 0.175, 0, 1, 0.47, 1.825, [0.301, 0.273, 0.222])
  g.box(0.5, 0.441, 0, 1, 0.107, 1.974, [0.69, 0.498, 0.316, 7])
  for (let sign of [-1, 1])
    for (let j = 0; j < 5; j++) {
      const t = 0.039 + j * 0.231
      g.box(t, 0.41, 0.951 * sign, 0.008, 0.9, 0.138, navy)
      g.box(t, 0.861, 0.951 * sign, 0.009, 0.091, 0.153, ivory)
      g.box(t, 0.598, 0.65 * sign, 0.014, 0.177, 0.14, metal)
    }
  return g
}
function skiff() {
  const g = new Kit()
  g.section(
    [
      [-3.08, 0.01, 0.21, 0.23],
      [-3.06, 1.1, -0.213, 0.48],
      [-1.42, 1.254, -0.34, 0.513],
      [1.34, 1.243, -0.32, 0.533],
      [2.46, 0.778, -0.071, 0.659],
      [3.21, 0.038, 0.245, 0.756],
    ],
    ivory,
  )
  g.section(
    [
      [-3.077, 1.119, 0.112, 0.26],
      [-1.42, 1.272, 0.08, 0.22],
      [1.34, 1.25, 0.102, 0.247],
      [2.46, 0.795, 0.205, 0.358],
      [3.22, 0.046, 0.46, 0.571],
    ],
    hull,
  )
  g.section(
    [
      [-2.66, 0.05, 0.53, 0.56],
      [-2.35, 0.985, 0.5, 1.059],
      [0.556, 1, 0.512, 1.05],
      [1.51, 0.861, 0.51, 0.606],
      [2.64, 0.181, 0.57, 0.632],
    ],
    hull,
  )
  g.section(
    [
      [-0.42, 0.962, 1.031, 1.39],
      [0.49, 0.969, 1.016, 1.373],
      [1.136, 0.916, 0.807, 0.84],
    ],
    glass,
  )
  for (const s of [-0.947, 0.947]) g.tube([0.464, 1.375, s], [1.139, 0.832, s], 0.027, metal)
  g.box(-3.167, 0.455, 0, 0.467, 0.638, 0.492, rubber)
  g.box(-3.165, 0.77, 0, 0.521, 0.167, 0.535, navy)
  return g
}
function walker() {
  const g = new Kit()
  const skin = [0.801, 0.557, 0.427],
    jeans = [0.123, 0.167, 0.231]
  g.under(0.88, 0.73, 0.018)
  g.oval([0, 1.174, 0], [0.153, 0.351, 0.195], fabric, 8)
  g.oval([-0.133, 1.216, 0], [0.107, 0.216, 0.157], navy, 6)
  g.oval([-0.038, 1.427, 0], [0.129, 0.092, 0.154], fabric, 6)
  g.oval([0.012, 1.626, 0], [0.123, 0.157, 0.113], skin, 8)
  g.oval([-0.019, 1.702, 0], [0.127, 0.104, 0.127], rubber, 8)
  g.tube([0, 1.422, 0], [0, 1.57, 0], 0.08, skin, 0.064, 7)
  for (const sign of [-1, 1]) {
    const z = 0.093 * sign
    const limb = (a, b, r, c, id) => g.tube(a, b, r, [...c, sign * id], r * 0.82, 6)
    limb([0, 0.966, z], [0.03, 0.549, z], 0.094, jeans, 10)
    limb([0.03, 0.549, z], [0, 0.117, z], 0.083, jeans, 11)
    g.box(0.062, 0.085, z, 0.271, 0.108, 0.129, [...tire, 11 * sign])
    limb([0, 1.367, 0.207 * sign], [0, 1.071, 0.261 * sign], 0.073, fabric.slice(0, 3), 12)
    limb([0, 1.07, 0.26 * sign], [0.123, 0.803, 0.248 * sign], 0.058, skin, 12)
  }
  return g
}
export const quayModels = {
  cab: () => tram(true),
  middle: () => tram(false),
  jetty: pier,
  skiff,
  walk: walker,
}
