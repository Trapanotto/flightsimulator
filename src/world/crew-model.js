import { Shape } from '../aircraft/aircraft.js'
import { add, mul, mix, cross, norm, basis, modelMatrix } from '../engine/math.js'

const navy = [0.065, 0.104, 0.158],
  fabric = [0.087, 0.145, 0.221],
  seam = [0.173, 0.231, 0.289]
const sole = [0.043, 0.052, 0.064],
  boot = [0.118, 0.11, 0.098],
  rubber = [0.027, 0.041, 0.052],
  silver = [0.665, 0.732, 0.757]
const yellow = [0.932, 0.996, 0.093, 1],
  band = [0.864, 0.902, 0.901, 2],
  orange = [1, 0.327, 0.019, 3]
const face = [0.761, 0.493, 0.328, 4],
  lips = [0.359, 0.157, 0.113],
  lens = [0.037, 0.101, 0.147, 5]
const wand = [1, 0.182, 0.025, 6],
  lamp = [1, 0.585, 0.105, 7],
  white = [0.897, 0.912, 0.93]
export const jointCount = 14
const sin = Math.sin,
  cos = Math.cos,
  pi = Math.PI

// Closed elliptical sections give the jacket, face and trouser legs a
// different front and side profile without a faceted cylindrical outline.
function clothes(g, rows, mat, n) {
  for (let j = 1; j < rows.length; j++) {
    const a = rows[j - 1],
      b = rows[j]
    g.surface(
      n,
      1,
      (u, v) => {
        const angle = u * 2 * pi
        return [
          cos(angle) * mix(a[1], b[1], v),
          mix(a[0], b[0], v),
          sin(angle) * mix(a[2], b[2], v) + mix(a[3] ?? 0, b[3] ?? 0, v),
        ]
      },
      mat,
    )
  }
}
export function crewMesh(gl, detailed) {
  const g = new Shape(),
    n = detailed ? 18 : 8
  const part = (index, fn) => {
    const first = g.v.length
    fn()
    for (let i = first; i < g.v.length; i += 12) g.v[i + 10] = index
  }
  const oval = (p, r, m, k = detailed ? 12 : 6) => g.oval(p, r, m, k)
  const line = (a, b, r, c, s = r) => g.tube(a, b, r, c, s, detailed ? 10 : 6)
  const rounded = (a, b, r, c) => {
    line(a, b, r, c)
    oval(b, [r, r, r], c, 6)
  }
  part(0, () => {
    // Pelvis, jacket hem, two horizontal reflective stripes and windproof collar.
    oval([0, 0.963, 0], [0.188, 0.139, 0.138], navy)
    clothes(
      g,
      [
        [0.946, 0.166, 0.139],
        [0.995, 0.195, 0.148],
        [1.066, 0.171, 0.127],
        [1.32, 0.209, 0.146],
        [1.427, 0.246, 0.136],
        [1.49, 0.204, 0.105],
        [1.512, 0.079, 0.084],
      ],
      navy,
      n,
    )
    clothes(
      g,
      [
        [0.982, 0.203, 0.157],
        [1.044, 0.194, 0.151],
        [1.157, 0.186, 0.143],
        [1.331, 0.211, 0.15],
        [1.423, 0.229, 0.144],
        [1.488, 0.202, 0.115],
        [1.516, 0.082, 0.084],
      ],
      yellow,
      n,
    )
    for (const y of [1.076, 1.173]) {
      clothes(
        g,
        [
          [y, 0.194, 0.155],
          [y + 0.048, 0.194, 0.155],
        ],
        band,
        n,
      )
    }
    for (const s of [-1, 1]) {
      for (const z of [-1, 1]) {
        g.surface(
          1,
          5,
          (u, v) => {
            const x = 0.099 + 0.052 * u + 0.017 * v
            const taper = v < 0.68 ? 0.139 + 0.016 * v : 0.15 - (v - 0.68) * 0.096
            return [s * x, 1.21 + v * 0.287, z * taper * Math.sqrt(1 - (x / 0.233) ** 2)]
          },
          band,
        )
      }
      line([s * 0.081, 1.502, -0.09], [s * 0.02, 1.36, -0.153], 0.009, navy)
    }
    line([0, 1.463, 0], [0, 1.559, 0], 0.087, navy, 0.082)
    line([0, 1.537, 0], [0, 1.649, 0], 0.063, face)
    line([0, 0.987, -0.159], [0, 1.385, -0.156], 0.009, navy)
    if (!detailed) return
    line([0.016, 1.006, -0.158], [0.016, 1.361, -0.154], 0.0036, seam)
    for (const y of [1.02, 1.14, 1.26, 1.36]) oval([0.018, y, -0.159], [0.005, 0.005, 0.003], silver)
    for (const s of [-1, 1]) {
      line([s * 0.044, 1.03, -0.155], [s * 0.13, 1.052, -0.128], 0.007, navy)
      oval([s * 0.049, 1.032, -0.159], [0.005, 0.011, 0.008], silver)
    }
    // Chest radio, coiled cord, badge holder and pocket.
    oval([0.113, 1.336, -0.135], [0.048, 0.077, 0.027], rubber)
    for (let i = 0; i < 4; i++)
      line([0.087, 1.33 + i * 0.008, -0.161], [0.136, 1.33 + i * 0.008, -0.161], 0.0025, seam)
    line([0.144, 1.371, -0.148], [0.132, 1.486, -0.143], 0.0043, sole)
    oval([0.101, 1.299, -0.16], [0.009, 0.006, 0.006], orange)
    line([-0.104, 1.309, -0.139], [-0.104, 1.357, -0.141], 0.041, navy)
    line([-0.106, 1.312, -0.181], [-0.106, 1.345, -0.181], 0.017, white)
    for (let k = 0; k < 3; k++)
      line([-0.119, 1.313 + k * 0.007, -0.199], [-0.098, 1.313 + k * 0.007, -0.199], 0.0018, navy)
  })
  part(1, () => {
    clothes(
      g,
      [
        [0, 0.043, 0.057, -0.042],
        [0.015, 0.062, 0.075, -0.032],
        [0.048, 0.081, 0.093, -0.016],
        [0.119, 0.088, 0.113],
        [0.177, 0.083, 0.105],
        [0.212, 0.061, 0.074],
        [0.221, 0.003, 0.003],
      ],
      face,
      n,
    )
    // Cap crown and visor.
    oval([0, 0.193, 0.006], [0.103, 0.076, 0.122], navy)
    oval([0, 0.165, -0.11], [0.104, 0.012, 0.08], fabric)
    line([-0.046, 0.193, -0.109], [0.046, 0.193, -0.109], 0.0085, orange)
    if (detailed) {
      oval([0, 0.084, -0.109], [0.017, 0.024, 0.019], face)
      line([-0.02, 0.041, -0.111], [0.02, 0.041, -0.111], 0.0035, lips)
      line([-0.071, 0.116, -0.096], [0.071, 0.116, -0.096], 0.009, sole)
      for (const s of [-1, 1]) {
        oval([s * 0.045, 0.108, -0.094], [0.042, 0.024, 0.022], lens)
        line([s * 0.054, 0.116, -0.112], [s * 0.027, 0.116, -0.116], 0.0024, silver)
        line([s * 0.078, 0.114, -0.084], [s * 0.092, 0.109, -0.004], 0.004, sole)
        line([s * 0.119, 0.098, 0.004], [s * 0.1, 0.22, 0.014], 0.01, rubber)
        line([s * 0.1, 0.22, 0.014], [s * 0.053, 0.26, 0.005], 0.01, rubber)
      }
      line([-0.053, 0.26, 0.005], [0.053, 0.26, 0.005], 0.01, rubber)
      line([0.125, 0.084, -0.014], [0.108, 0.048, -0.095], 0.004, rubber)
      rounded([0.108, 0.048, -0.095], [0.04, 0.04, -0.136], 0.006, rubber)
      oval([0.037, 0.04, -0.136], [0.02, 0.011, 0.013], sole)
    }
    for (const s of [-1, 1]) {
      oval([s * 0.102, 0.093, 0.004], [0.033, 0.065, 0.051], rubber)
      oval([s * 0.117, 0.092, 0.004], [0.029, 0.057, 0.042], orange)
      if (detailed) oval([s * 0.138, 0.092, 0.004], [0.012, 0.028, 0.023], navy)
    }
  })
  for (const s of [-1, 1]) {
    const start = s === -1 ? 2 : 8
    part(start, () => {
      oval([0, 0, 0], [0.078, 0.079, 0.078], fabric)
      clothes(
        g,
        [
          [0, 0.076, 0.077],
          [0.07, 0.084, 0.079],
          [0.19, 0.065, 0.07],
          [0.27, 0.066, 0.062],
          [0.316, 0.062, 0.063],
        ],
        fabric,
        n,
      )
      line([0, 0.083, 0], [0, 0.128, 0], 0.085, band, 0.08)
      if (detailed) line([0, 0.241, 0], [0, 0.258, 0], 0.072, navy, 0.064)
    })
    part(start + 1, () => {
      oval([0, 0, 0], [0.064, 0.064, 0.067], navy)
      clothes(
        g,
        [
          [0, 0.064, 0.066],
          [0.062, 0.07, 0.065],
          [0.197, 0.049, 0.047],
          [0.251, 0.051, 0.047],
          [0.278, 0.041, 0.037],
        ],
        fabric,
        n,
      )
      line([0, 0.143, 0], [0, 0.187, 0], 0.061, band, 0.053)
      line([0, 0.245, 0], [0, 0.291, 0], 0.052, navy, 0.043)
    })
    part(start + 2, () => {
      oval([0, 0.038, 0], [0.05, 0.074, 0.053], sole)
      oval([0.036 * s, 0.045, -0.03], [0.027, 0.044, 0.026], rubber)
      if (detailed)
        for (let j = 0; j < 4; j++) oval([0, 0.017 + j * 0.021, -0.028], [0.042, 0.013, 0.032], boot, 6)
      // These grip and LED sections use separate surface codes. The shader
      // suppresses them for workers without signal wands.
      line([0, 0.094, 0], [0, 0.178, 0], 0.025, [0.057, 0.078, 0.083, 8])
      line([0, 0.158, 0], [0, 0.187, 0], 0.031, lamp)
      line([0, 0.183, 0], [0, 0.531, 0], 0.029, wand, 0.023)
      line([0, 0.515, 0], [0, 0.548, 0], 0.025, lamp, 0.016)
      oval([0, 0.541, 0], [0.017, 0.015, 0.017], lamp, 6)
    })
    part(start + 3, () => {
      oval([0, 0, 0], [0.099, 0.102, 0.1], navy)
      clothes(
        g,
        [
          [0, 0.099, 0.106],
          [0.131, 0.108, 0.108],
          [0.298, 0.088, 0.093],
          [0.382, 0.085, 0.082],
          [0.438, 0.076, 0.079],
        ],
        navy,
        n,
      )
      if (detailed) line([0, 0.26, 0], [0, 0.283, 0], 0.098, fabric, 0.096)
    })
    part(start + 4, () => {
      oval([0, 0, 0], [0.077, 0.081, 0.08], fabric)
      clothes(
        g,
        [
          [0, 0.077, 0.078],
          [0.09, 0.084, 0.079],
          [0.26, 0.064, 0.069],
          [0.39, 0.063, 0.068],
          [0.432, 0.059, 0.063],
        ],
        navy,
        n,
      )
      line([0, 0.238, 0], [0, 0.283, 0], 0.077, band, 0.076)
      line([0, 0.32, 0], [0, 0.336, 0], 0.074, band)
    })
    part(start + 5, () => {
      oval([0, 0.045, -0.056], [0.079, 0.039, 0.157], sole)
      oval([0, 0.086, -0.054], [0.075, 0.065, 0.148], boot)
      line([0, 0.085, 0], [0, 0.179, 0], 0.07, boot, 0.076)
      if (detailed) {
        for (let j = 0; j < 3; j++)
          line([-0.039, 0.143, -0.06 - j * 0.017], [0.039, 0.143, -0.06 - j * 0.017], 0.003, sole)
        oval([0, 0.082, -0.148], [0.074, 0.041, 0.061], sole)
      }
    })
  }
  return g.build(gl)
}

// Bones are rigid in their own frame. Joint origins, limb axes and an
// orthonormal basis are evaluated once per character, not once per vertex.
function axisFrame(direction) {
  const y = norm(direction)
  const x = norm(cross(y, [0, 0, 1])),
    z = cross(x, y)
  return [...x, ...y, ...z]
}
export function pose(actor, out, row = 0) {
  const { role, phase: t } = actor
  const walking = role === 'walk',
    moving = walking ? actor.move : 0
  const cycle = t * 2 * pi * 1.03
  const dy = 0.004 * sin(t * 2.14) + moving * 0.024 * cos(2 * cycle)
  const sway = 0.012 * cos(t * 1.65) + moving * 0.025 * sin(cycle)
  const lift = role === 'guide' && actor.incoming ? 1 : 0
  const body = [sway, dy, 0]
  const set = (id, p, r) => {
    const k = (row * jointCount + id) * 16
    out.set([r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, ...p, 1], k)
  }
  const neutral = modelMatrix(basis(0))
  set(0, body, neutral)
  const headYaw = (lift ? 0.047 : 0.29) * sin(0.947 * t)
  const headPitch = (role === 'inspect' ? -0.32 : lift ? 0.128 : 0) + 0.08 * sin(t * 0.94)
  set(1, add(body, [0, 1.558, -0.02]), modelMatrix(basis(headYaw, headPitch)))
  for (const side of [-1, 1]) {
    const id = side < 0 ? 2 : 8
    const shoulder = add(body, [side * 0.206, 1.427, 0.003])
    let upper = [side * 0.18, -1, -0.08],
      fore = [side * 0.04, -0.9, -0.37],
      hand = [side * 0.032, -0.9, -0.23]
    if (role === 'guide') {
      const stop = actor.halt
      const pin = (actor.left && side > 0) || (actor.right && side < 0)
      const lift = actor.incoming
      if (lift) {
        const wave = pin ? 0 : actor.wave
        upper = [side * mix(1, 0.32, stop), mix(0.23 + wave * 0.63, 0.96, stop), -0.13]
        fore = [
          side * mix(pin ? 1 : 0.39 - 0.82 * wave, -0.64, stop),
          mix(pin ? 0.15 : 1, 1, stop),
          -0.24 - 0.1 * side * stop,
        ]
        hand = [
          side * mix(pin ? 1 : 0.38 - 0.66 * wave, -0.725, stop),
          mix(pin ? 0.14 : 1, 1, stop),
          -0.15 - 0.11 * side * stop,
        ]
      } else {
        upper = [side * 0.37, -0.96, -0.13]
        fore = [side * 0.24, -0.936, -0.3]
        hand = [side * 0.3, -0.97, 0.1]
      }
    } else if (role === 'radio' && side === 1) {
      upper = [0.46, -0.75, -0.86]
      fore = [-0.58, 0.98, 0.68]
      hand = [-0.19, 0.86, 0.12]
    } else if (walking) {
      upper = [side * 0.21, -1, side * sin(cycle) * 0.44 * moving]
      fore = [side * 0.095, -1, side * sin(cycle) * 0.48 * moving - 0.19]
    } else if (role === 'inspect' || side < 0) {
      upper = [side * 0.193, -0.87, -0.48]
      fore = [-side * 0.614, -0.013, -0.738]
      hand = [-side * 0.69, 0.32, -0.63]
    }
    const elbow = add(shoulder, mul(norm(upper), 0.316))
    const wrist = add(elbow, mul(norm(fore), 0.28))
    set(id, shoulder, axisFrame(upper))
    set(id + 1, elbow, axisFrame(fore))
    set(id + 2, wrist, axisFrame(hand))
    const stride = side * moving * sin(cycle)
    const liftFoot = 0.105 * moving * Math.max(0, side * cos(cycle))
    const foot = [side * 0.15, liftFoot, -stride * 0.29 - 0.02 * side]
    const ankle = add(foot, [0, 0.132, 0])
    const hip = add(body, [side * 0.106, 0.944, 0])
    const delta = ankle.map((n, j) => n - hip[j])
    const bend = Math.sqrt(Math.max(0, 0.434 ** 2 - delta.reduce((a, n) => a + n * n, 0) * 0.25))
    const knee = add(add(hip, mul(delta, 0.5)), mul(norm([0, -delta[2], delta[1]]), bend))
    set(id + 3, hip, axisFrame(knee.map((n, j) => n - hip[j])))
    set(id + 4, knee, axisFrame(ankle.map((n, j) => n - knee[j])))
    set(id + 5, foot, modelMatrix(basis(side * 0.114, 0.105 * liftFoot)))
  }
  return out
}
