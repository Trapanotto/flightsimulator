import { steadyView } from '../engine/camera-response.js'
import { PI, add, sub, mul, basis, cameraMatrix, modelMatrix, orient, clamp } from '../engine/math.js'
const trim = [0.54, 0.59, 0.64, 3],
  black = [0.031, 0.043, 0.059],
  shell = [0.744, 0.692, 0.59],
  leather = [0.29, 0.149, 0.091],
  caramel = [0.644, 0.395, 0.224],
  cream = [0.839, 0.772, 0.655],
  navy = [0.07, 0.092, 0.121],
  lamp = [1, 0.77, 0.443, 1],
  amber = [1, 0.474, 0.113, 1],
  red = [0.81, 0.026, 0.043]
const stepHinge = [-0.517, -0.281, 1.096],
  topHinge = [-0.425, 0.876, 1.096]
const ease = (t) => clamp(t) ** 2 * (3 - 2 * clamp(t))
function seating(m, box) {
  for (const s of [-1, 1]) {
    // Aft left position kept clear for the stairs.
    for (const z of [-0.83, -0.141, 0.614]) {
      const x = 0.358 * s
      const seat = (dx, y, dz, w, h, d, color) => m.oval([x + dx, y, z + dz], [w, h, d], color, 20)
      box(m, [x, -0.123, z], 0.24, 0.222, 0.315, black)
      seat(0, 0.014, 0, 0.246, 0.075, 0.241, leather)
      seat(0, 0.046, -0.025, 0.182, 0.054, 0.211, caramel)
      seat(0, 0.282, 0.15, 0.222, 0.315, 0.08, leather)
      seat(0, 0.295, 0.117, 0.157, 0.272, 0.053, caramel)
      for (const sign of [-1, 1]) {
        seat(0.181 * sign, 0.259, 0.111, 0.058, 0.272, 0.079, leather)
        m.tube(
          [x + 0.173 * sign, 0.116, z + 0.035],
          [x + 0.158 * sign, 0.461, z + 0.057],
          0.0027,
          cream,
        )
        m.tube([x + 0.061 * sign, 0.507, z + 0.159], [x + 0.061 * sign, 0.684, z + 0.159], 0.009, trim)
        seat(0.211 * sign, 0.193, -0.029, 0.035, 0.043, 0.177, navy)
        box(m, [x + 0.196 * sign, 0.117, z + 0.022], 0.024, 0.145, 0.034, trim)
      }
      seat(0, 0.624, 0.16, 0.165, 0.108, 0.081, leather)
      seat(0, 0.637, 0.117, 0.144, 0.082, 0.049, caramel)
      for (let i = 0; i < 5; i++)
        m.tube(
          [x - 0.099, 0.135 + i * 0.07, z + 0.071],
          [x + 0.099, 0.135 + i * 0.07, z + 0.071],
          0.0022,
          leather,
        )
      m.tube([x - 0.103, 0.635, z + 0.062], [x + 0.103, 0.635, z + 0.062], 0.0034, cream)
      box(m, [x, 0.273, z + 0.23], 0.284, 0.228, 0.014, navy)
      box(m, [x, 0.271, z + 0.242], 0.274, 0.204, 0.014, leather)
      box(m, [x, 0.371, z + 0.252], 0.277, 0.008, 0.006, trim)
      m.tube([x - 0.133, 0.112, z - 0.128], [x + 0.079, 0.109, z + 0.061], 0.014, black)
      box(m, [x + 0.06, 0.112, z + 0.055], 0.048, 0.021, 0.06, trim)
      box(m, [x + 0.06, 0.125, z + 0.055], 0.031, 0.006, 0.028, red)
    }
  }
}
function walls(m, box) {
  box(m, [0, -0.27, -0.199], 1.141, 0.086, 3.506, navy)
  box(m, [0, -0.219, -0.199], 0.301, 0.019, 3.488, black)
  box(m, [0, 0.333, 1.54], 1.073, 1.176, 0.084, navy)
  box(m, [0, 0.372, 1.49], 0.708, 0.919, 0.053, leather)
  box(m, [0, 0.388, 1.453], 0.665, 0.847, 0.051, caramel)
  box(m, [0, 0.55, 1.42], 0.278, 0.072, 0.017, black)
  box(m, [0, 0.532, 1.409], 0.208, 0.012, 0.009, lamp)
  box(m, [0, 0.997, 0.565], 0.664, 0.065, 2.007, shell)
  box(m, [0, 1.137, -0.958], 0.664, 0.065, 1.143, shell)
  box(m, [0, 1.067, -0.421], 0.664, 0.145, 0.052, shell)
  // A contoured front header joins the cabin headliner to the glareshield.
  box(m, [0, 1.1, -1.553], 0.661, 0.056, 0.047, navy)
  box(m, [0, 1.077, -1.554], 0.431, 0.008, 0.048, trim)
  for (const side of [-1, 1]) {
    const corner = [side * 0.319, 1.099, -1.546],
      foot = [side * 0.418, 0.816, -1.704]
    m.tube(foot, corner, 0.029, navy, 0.027)
    m.tube(add(foot, [-side * 0.025, 0, 0.014]), add(corner, [-side * 0.025, 0, 0.014]), 0.005, trim)
    m.surface(
      12,
      1,
      (u, v) => [side * (0.306 + 0.229 * u), 1.113 - 0.194 * u * u, -0.404 - 1.17 * v],
      shell,
    )
    m.tube([side * 0.331, 1.092, -0.418], [side * 0.331, 1.092, -1.548], 0.009, trim)
  }
  for (const side of [-1, 1]) {
    const x = side * 0.644
    const back = side < 0 ? 0.674 : 1.522
    const mid = (back - 1.735) * 0.5,
      length = back + 1.735
    box(m, [x, 0.018, mid], 0.056, 0.481, length, shell)
    box(m, [x * 0.963, 0.22, mid], 0.046, 0.052, length, leather)
    box(m, [x * 0.95, 0.254, mid], 0.031, 0.008, length, trim)
    box(m, [x * 0.74, 0.88, mid], 0.275, 0.139, length, shell)
    box(m, [x * 0.573, 0.924, -0.009], 0.076, 0.084, 3.046, navy)
    box(m, [x * 0.536, 0.882, -0.009], 0.016, 0.009, 3.046, lamp)
    for (const z of [-1.04, -0.178, 0.67, 1.526]) {
      if (z > back + 0.02) continue
      box(m, [x * 0.947, 0.546, z], 0.087, 0.572, 0.233, shell)
    }
    for (const z of [-1.403, -0.592, 0.254, 1.095]) {
      if (z > back) continue
      const border = (u, v) => {
        const a = u * PI * 2,
          y = Math.sin(a),
          r = Math.cos(a)
        const scale = 1 / Math.max(Math.abs(y), Math.abs(r))
        const curve = (t) => Math.sign(t) * Math.abs(t) ** 0.59
        return [
          x * (0.929 + 0.015 * v),
          0.531 + 0.191 * curve(y) * (1 - v) + 0.279 * y * scale * v,
          z + 0.224 * curve(r) * (1 - v) + 0.342 * r * scale * v,
        ]
      }
      m.surface(48, 3, border, shell)
      for (let i = 0; i < 40; i++)
        m.tube(border(i / 40, 0), border((i + 1) / 40, 0), 0.009, navy, 0.009, 6)
      box(m, [x * 0.661, 0.864, z], 0.071, 0.024, 0.138, navy)
      m.oval([x * 0.661, 0.846, z], [0.023, 0.012, 0.023], lamp, 12)
    }
    for (const z of [-0.231, 0.559, 1.25]) box(m, [0, 0.96, z], 0.666, 0.013, 0.012, trim)
    box(m, [side * 0.125, -0.205, -0.091], 0.006, 0.004, 3.046, lamp)
  }
  for (const z of [0.661, 1.522]) {
    m.tube([-0.562, -0.237, z], [-0.662, 0.232, z], 0.031, navy)
    m.tube([-0.662, 0.232, z], [-0.421, 0.886, z], 0.028, navy)
    m.tube([-0.601, 0.024, z], [-0.601, 0.39, z], 0.016, trim)
    for (const y of [-0.185, 0.161, 0.533, 0.78])
      m.oval(
        [y < 0.232 ? -0.562 - (y + 0.237) * 0.213 : -0.662 + (y - 0.232) * 0.368, y, z],
        [0.012, 0.017, 0.017],
        trim,
        10,
      )
  }
  box(m, [-0.526, -0.251, 1.092], 0.178, 0.039, 0.861, trim)
  box(m, [-0.609, -0.223, 1.092], 0.021, 0.012, 0.78, amber)
}
function door(m, _box) {
  // Coordinates relative to the continuous upper hinge.
  const p = (z, y, d = 0) => [
    0.426 - Math.sqrt(Math.max(0.09, 1 - ((y + 0.663) / 0.86) ** 2)) * (0.707 - 0.12 * z) + d,
    y,
    z,
  ]
  for (const [a, b, mat] of /** @type {any[]} */ ([
    [-1.209, -0.849, navy],
    [-0.849, -0.795, red],
    [-0.795, -0.708, cream],
    [-0.708, 0, red],
  ])) {
    m.surface(12, 18, (u, v) => p((u - 0.5) * 0.84, a + (b - a) * v), mat)
    m.surface(12, 18, (u, v) => p((u - 0.5) * 0.84, a + (b - a) * v, 0.037), shell)
  }
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 22; i++) {
      const z = 0.412 * sign,
        y = (-1.21 * i) / 22
      m.tube(p(z, y), p(z, y - 0.055), 0.024, navy)
    }
    const at = (y) => p(0.292 * sign, y, 0.063)
    m.tube(at(-0.781), at(-1.006), 0.017, trim)
    m.oval(at(-0.889), [0.024, 0.093, 0.024], black)
  }
  for (const [r, mat, d] of /** @type {any[]} */ ([
    [0.258, navy, -0.004],
    [0.234, [0.074, 0.157, 0.247], -0.009],
    [0.241, navy, 0.048],
  ])) {
    m.surface(
      40,
      5,
      (u, v) => {
        const curve = (t) => v * r * Math.sign(t) * Math.abs(t) ** 0.58
        return p(curve(Math.sin(u * PI * 2)), -0.337 + curve(Math.cos(u * PI * 2)) * 0.91, d)
      },
      mat,
    )
  }
  m.tube(p(-0.32, -0.712, -0.042), p(-0.166, -0.712, -0.042), 0.016, trim)
}
function stairs(m, box) {
  for (const s of [-1, 1]) {
    const z = s * 0.31
    m.tube([0, 0, z], [-1.192, -1.312, z], 0.034, navy)
    m.tube([0, 0.048, z], [-1.192, -1.264, z], 0.012, trim)
    m.tube([-0.24, -0.25, z], [-0.24, 0.512, z], 0.017, trim)
    m.tube([-1.087, -1.196, z], [-1.087, -0.271, z], 0.017, trim)
    m.tube([-0.24, 0.512, z], [-1.087, -0.271, z], 0.021, black)
    for (const p of [
      [-0.24, 0.512, z],
      [-1.087, -0.271, z],
    ])
      m.oval(p, [0.031, 0.031, 0.031], trim, 10)
  }
  for (let i = 1; i <= 4; i++) {
    const x = -0.236 * i,
      y = -0.258 * i
    box(m, [x, y, 0], 0.243, 0.043, 0.636, trim)
    box(m, [x, y + 0.024, 0], 0.205, 0.012, 0.571, black)
    box(m, [x - 0.115, y + 0.021, 0], 0.018, 0.009, 0.538, amber)
    for (let k = -3; k <= 3; k++) box(m, [x + 0.022 * k, y + 0.032, 0], 0.008, 0.004, 0.552, navy)
    for (const z of [-0.326, 0.326]) m.oval([x, y, z], [0.021, 0.021, 0.013], trim, 10)
  }
}
export function createLounge(gl, Shape, box) {
  const room = new Shape(),
    hatch = new Shape(),
    ladder = new Shape()
  walls(room, box)
  seating(room, box)
  door(hatch, box)
  stairs(ladder, box)
  return { room: room.build(gl), hatch: hatch.build(gl), ladder: ladder.build(gl) }
}
const _loungeU = {}
const _loungeLens = new Float32Array(2)
const _loungeAirframe = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])
const _loungeRoom = new Float32Array(3)
const _loungeZero3 = new Float32Array(3)

export function drawLounge(gl, shader, models, app, cam, u, dir) {
  const f = app.flight,
    t = f.hatch || 0
  if (!t && !f.cabinView) return
  gl.enable(gl.DEPTH_TEST)
  const offset = sub(f.pos, cam.pos)
  _loungeLens[0] = cam.tan * cam.aspect
  _loungeLens[1] = cam.tan
  _loungeRoom[0] = f.cabinView ? 0 : -1
  const lu = Object.assign(_loungeU, u)
  lu.view = steadyView(cameraMatrix(cam), u.lens, u)
  lu.rotation = modelMatrix(dir)
  lu.offset = offset
  lu.lens = _loungeLens
  lu.airframe = _loungeAirframe
  lu.instruments = 0
  lu.sun = u.sun
  lu.room = _loungeRoom
  lu.brightness = u.light
  lu.time = u.time
  lu.inflation = -2
  shader.use(lu)
  models.room.draw()
  shader.set('room', _loungeZero3)
  if (t > 0.001 || f.cabinView) {
    const pivot = (o, a, scale = 1) => {
      const part = basis(0, 0, a)
      shader.set('rotation', [
        ...orient(dir, mul(part.r, scale)),
        ...orient(dir, mul(part.u, scale)),
        ...orient(dir, mul(part.f, -1)),
      ])
      shader.set('offset', add(offset, orient(dir, o)))
    }
    pivot(topHinge, 1.82 * ease(t / 0.761))
    models.hatch.draw()
    const extension = ease((t - 0.375) / 0.625)
    if (extension > 0.025) {
      pivot(stepHinge, -0.32 * (1 - extension), extension)
      models.ladder.draw()
    }
  }
}
