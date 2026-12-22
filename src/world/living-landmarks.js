import { Kit } from './quay-models.js'

const metal = [0.485, 0.546, 0.567],
  dark = [0.154, 0.184, 0.204],
  white = [0.917, 0.929, 0.938]
const beacon = [1, 0.031, 0.015, 20],
  glass = [0.059, 0.117, 0.156, 1],
  light = [1, 0.806, 0.552, 2]
const stone = [0.718, 0.696, 0.592, 17],
  timber = [0.348, 0.201, 0.103, 7],
  tile = [0.46, 0.175, 0.107, 17]
const copper = [0.254, 0.453, 0.411],
  gold = [0.939, 0.742, 0.241]
const stripe = [0.861, 0.124, 0.061],
  ink = [0.131, 0.142, 0.136]
const sides = [-1, 1]
function disk(g, x, y, z, r, h, c, n = 24) {
  g.tube([x, y, z], [x, y + h, z], r, c, r, n)
  g.surface(
    1,
    n,
    (u, v) => [x + r * u * Math.cos(v * 6.283185), y + h, z + r * u * Math.sin(v * 6.283185)],
    c,
  )
}
function jet() {
  const g = new Kit()
  // A water parcel travels up and then falls through the wind. The vertex
  // shader fans these slender streams into a wind-dragged spray plume.
  g.surface(
    48,
    5,
    (t, v) => {
      const r = 0.123 + 0.77 * t
      const a = 2 * Math.PI * v
      return [r * Math.cos(a), t, r * Math.sin(a)]
    },
    [0.923, 0.962, 1, 16],
    (u, v) => [2048 * u, 2048 * v],
  )
  return g
}
function pump() {
  const g = new Kit()
  disk(g, 0, -0.6, 0, 3.89, 1.21, metal)
  disk(g, 0, 0.61, 0, 1.02, 0.47, dark)
  g.tube([0, 1, 0], [0, 17, 0], 0.152, [0.856, 0.922, 1, 2], 0.215)
  g.box(-32, 0.214, 0, 61, 0.521, 2.13, stone)
  for (const z of sides) {
    g.tube([-62, 1.48, z], [-3.58, 1.48, z], 0.059, metal)
    for (let i = 0; i < 18; i++) {
      const x = -4 - i * 3.38
      g.tube([x, 0.376, z], [x, 1.497, z], 0.052, metal)
      if (i % 3 === 0) g.oval([x, 1.52, z], [0.127, 0.123, 0.127], light, 8)
    }
  }
  return g
}
function tower() {
  const g = new Kit()
  g.box(0, 2, 0, 51, 17, 31, [0.444, 0.459, 0.462, 17])
  for (let i = 0; i < 3; i++) {
    g.box(0, 1.6 + i * 3.45, 0, 51.5, 1.92, 31.42, glass)
    for (const side of sides)
      for (let n = -24; n < 26; n += 3.6)
        g.box(n, 1.6 + i * 3.45, side * 15.81, 0.294, 2.53, 0.257, white)
  }
  disk(g, 0, 10, 0, 8, 46, stone)
  for (let i = 0; i < 4; i++) {
    const r = 12 - i * 1.26,
      y = 36 + i * 5.8
    disk(g, 0, y, 0, r, 1.3, white)
    for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI) / 8 + i
      const x = (r - 1.1) * Math.cos(a),
        z = (r - 1.1) * Math.sin(a)
      g.oval([x, y + 2.64, z], [1.19, 1.38, 1.19], metal, 10)
    }
  }
  for (let i = 0; i < 12; i++) {
    const y = 57 + i * 5.75,
      r = 3.51 - i * 0.219
    g.tube([0, y, 0], [0, y + 5.8, 0], r, i % 2 ? stripe : white, r - 0.216, 18)
  }
  disk(g, 0, 125, 0, 0.324, 4, metal)
  g.oval([0, 129.7, 0], [0.704, 0.834, 0.704], beacon, 10)
  for (const d of sides) {
    g.oval([d * 17, 11, 0], [5.3, 5.34, 5.32], white, 20)
    g.tube([0, 68, d * 3.15], [d * 29, 1, d * 28], 0.09, metal)
  }
  return g
}
function sphinx() {
  const g = new Kit()
  g.box(0, -1.45, 0, 19, 16.4, 13, stone)
  g.box(2.2, 8.13, 0, 13.4, 5.02, 11.14, metal)
  for (let n = 0; n < 4; n++) {
    g.box(0, 1.27 + 2.69 * n, 0, 20.18 - n * 0.67, 0.392, 14.15 - n * 0.58, white)
    for (const side of sides)
      for (let i = 0; i < 5; i++) {
        if (n === 3 && i === 0) continue
        g.box(
          -6.56 + i * 3.49,
          2.27 + n * 2.69,
          side * (n === 3 ? 5.62 : 6.53),
          2.39,
          1.19,
          0.09,
          glass,
        )
      }
  }
  disk(g, 2, 10.31, 0, 5.61, 3.42, metal)
  g.oval([2, 13.66, 0], [5.68, 5.62, 5.68], white, 28)
  for (const d of sides)
    g.surface(
      22,
      2,
      (u, v) => [
        2 + (5.44 + 0.025 * v) * Math.cos(u * Math.PI),
        13.69 + 5.535 * Math.sin(u * Math.PI),
        d * (1.51 + v * 0.635),
      ],
      dark,
    )
  g.box(0, 7.021, 0, 31, 0.314, 18, white)
  for (const z of sides) {
    for (let i = -15; i <= 15; i += 1.5) g.box(i, 7.82, z * 8.86, 0.082, 1.53, 0.082, metal)
    g.tube([-15, 8.54, z * 8.86], [15, 8.54, z * 8.86], 0.081, dark)
  }
  g.tube([-8, 6.62, -4], [-8, 20.45, -4], 0.175, metal, 0.087)
  g.oval([-8, 20.46, -4], [0.23, 0.24, 0.23], beacon, 10)
  return g
}
function palace() {
  const g = new Kit()
  g.box(0, 6.3, 0, 101, 29, 30, stone)
  for (const x of [-36, 0, 36]) {
    g.box(x, 16, 0, 26, 12, 34, stone)
    g.box(x, 21.63, 0, 27.1, 1.59, 35, copper)
    const r = x === 0 ? 13.47 : 6
    disk(g, x, 21.92, 0, r, 0.82 * r, stone)
    for (let i = 0; i < 24; i++) {
      const a = (i * Math.PI) / 12,
        b = x + r * Math.cos(a),
        c = r * Math.sin(a)
      g.tube([b, 22, c], [b, 22 + r * 0.83, c], 0.045 * r, i % 2 ? white : glass)
    }
    disk(g, x, 22 + 0.77 * r, 0, r * 1.09, 0.094 * r, stone)
    g.oval([x, 22 + 0.88 * r, 0], [r, 1.18 * r, r], copper, 32)
    for (let j = 0; j < 18; j++) {
      const a = (j * Math.PI) / 9
      let prev = [x + r * Math.cos(a), 22 + 0.88 * r, r * Math.sin(a)]
      for (let k = 1; k <= 8; k++) {
        const angle = (k * Math.PI) / 16,
          rr = r * Math.cos(angle)
        const p = [x + rr * Math.cos(a), 22 + r * (0.88 + 1.18 * Math.sin(angle)), rr * Math.sin(a)]
        g.tube(prev, p, 0.011 * r, metal, 0.011 * r, 6)
        prev = p
      }
    }
    disk(g, x, 22 + 2.01 * r, 0, 0.174 * r, 0.271 * r, gold)
    g.tube([x, 22 + 2.28 * r, 0], [x, 22 + 2.5 * r, 0], 0.211 * r, copper, 0.034 * r)
    g.oval([x, 22 + 2.55 * r, 0], [0.058 * r, 0.073 * r, 0.058 * r], gold, 8)
  }
  for (const d of sides) {
    for (let x = -48; x <= 48; x += 4) {
      const z = d * ([0, 36, -36].some((c) => Math.abs(c - x) <= 12) ? 17.1 : 15.1)
      for (const y of [3.7, 10.9, 17.46]) g.box(x, y, z, 2.19, 4.11, 0.23, glass)
      if (Math.abs(x) <= 12) {
        g.tube([x, 1, z + d * 2.04], [x, 18, z + d * 2.04], 0.88, stone, 0.716)
        g.box(x, 17.92, z + d * 2.04, 2.3, 0.793, 2.23, stone)
      }
    }
    g.box(0, 19, d * 18.36, 28.7, 1.496, 6.62, stone)
  }
  return g
}
function bridgeTower() {
  const g = new Kit()
  g.tube([0, -4, 0], [0, 21, 0], 7.73, stone, 7.58, 8)
  g.tube([0, 20.74, 0], [0, 33.8, 0], 8.83, tile, 0.214, 8)
  for (let j = 0; j < 8; j++) {
    const angle = (Math.PI * j) / 4
    const x = 7.59 * Math.cos(angle),
      z = 7.59 * Math.sin(angle)
    g.tube([x, 20.71, z], [0, 33.79, 0], 0.152, metal)
    g.box(x, 15, z, 0.451, 1.841, 0.495, ink)
  }
  g.tube([0, 32, 0], [0, 36.99, 0], 0.158, metal)
  g.oval([0, 37.09, 0], [0.415, 0.41, 0.411], gold, 10)
  return g
}
function chapel() {
  const g = new Kit()
  g.box(0, 2.54, 0, 204, 0.56, 4.07, timber)
  for (const d of sides) {
    g.surface(1, 1, (u, v) => [(u - 0.5) * 206, 7.58 - v * 2.06, d * v * 2.853], tile)
    g.box(0, 3.503, d * 1.964, 204, 1.096, 0.175, timber)
    for (let j = -100; j < 101; j += 5) {
      g.box(j, 4.082, d * 1.86, 0.216, 3.54, 0.216, timber)
      g.tube([j - 0.62, -2, d * 1.59], [j, 2.47, d * 1.58], 0.219, timber, 0.196, 8)
      if (j % 2 === 0) g.oval([j, 5.316, d * 1.832], [0.163, 0.191, 0.114], light, 8)
    }
  }
  return g
}
export const landmarkModels = { jet, pump, tower, sphinx, palace, bridgeTower, chapel }
