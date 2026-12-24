import { PI, add, basis, clamp, modelMatrix, mul, sub } from '../engine/math.js'

export const skySeat = [-0.269, 0.82, -1.53]
export const hinge = [-0.634, 0, -2.081]
const dark = [0.079, 0.086, 0.093],
  rubber = [0.031, 0.036, 0.041],
  trim = [0.55, 0.54, 0.51, 3],
  buckle = [0.82, 0.807, 0.767, 3],
  shell = [0.813, 0.783, 0.691],
  leather = [0.27, 0.169, 0.108, 7],
  saddle = [0.52, 0.32, 0.195, 7],
  piping = [0.777, 0.599, 0.381],
  granite = [0.202, 0.219, 0.224],
  fabric = [0.122, 0.151, 0.18, 7],
  red = [0.83, 0.05, 0.025],
  white = [0.927, 0.929, 0.91],
  lamp = [0.99, 0.755, 0.423, 8],
  strap = [0.14, 0.154, 0.169, 7],
  navy = [0.055, 0.087, 0.135]
const ease = (t) => clamp(t) ** 2 * (3 - 2 * clamp(t))

function trimLine(m, a, b, r, c = trim) {
  m.tube(a, b, r, c, r, 9)
}
function tack(m, p, r = 0.007) {
  m.oval(p, [r, r, r], trim, 8)
}
function rounded(m, o, sizes, color, n = 16) {
  const curve = (t) => Math.sign(t) * Math.abs(t) ** 0.38
  m.surface(
    n,
    10,
    (u, v) => {
      const a = (v - 0.5) * PI,
        b = u * 2 * PI,
        k = curve(Math.cos(a))
      return add(o, [
        sizes[0] * k * curve(Math.sin(b)),
        sizes[1] * curve(Math.sin(a)),
        sizes[2] * k * curve(Math.cos(b)),
      ])
    },
    color,
  )
}
function cushion(m, x, z, rear, side) {
  const p = (dx, h, dz) => [x + dx, h, z + dz]
  const pad = (dx, y, dz, w, h, d, color) => rounded(m, p(dx, y, dz), [w, h, d], color, 20)
  for (const k of [-1, 1]) {
    const rail = k * 0.129
    trimLine(m, p(rail, -0.168, -0.26), p(rail, -0.168, 0.34), 0.014, trim)
    trimLine(m, p(rail, -0.16, -0.17), p(rail, 0.021, 0.132), 0.019, dark)
    trimLine(m, p(rail, -0.16, 0.16), p(rail, 0.015, -0.14), 0.019, trim)
  }
  pad(0, 0.002, 0, 0.211, 0.041, 0.222, dark)
  pad(0, 0.066, 0, 0.217, 0.056, 0.232, leather)
  pad(0, 0.103, -0.017, 0.171, 0.038, 0.194, saddle)
  // Tapered backrests, upholstered bolsters and contrasting welt.
  pad(0, 0.373, 0.202, 0.203, 0.309, 0.063, leather)
  pad(0, 0.374, 0.155, 0.156, 0.257, 0.042, saddle)
  for (const k of [-1, 1]) {
    pad(k * 0.172, 0.353, 0.146, 0.038, 0.268, 0.054, leather)
    trimLine(m, p(k * 0.148, 0.147, 0.099), p(k * 0.148, 0.56, 0.108), 0.0028, piping)
    trimLine(m, p(k * 0.074, 0.616, 0.211), p(k * 0.074, 0.749, 0.211), 0.008, buckle)
    for (let i = 0; i < 19; i++) {
      const y = 0.186 + 0.019 * i
      trimLine(m, p(k * 0.188, y, 0.255), p(k * 0.188, y + 0.012, 0.255), 0.0016, piping)
    }
  }
  pad(0, 0.748, 0.221, 0.139, 0.081, 0.069, leather)
  pad(0, 0.755, 0.187, 0.121, 0.064, 0.046, saddle)
  trimLine(m, p(-0.121, 0.764, 0.291), p(0.121, 0.764, 0.291), 0.0027, piping)
  for (let i = 0; i < 6; i++) {
    const y = 0.207 + 0.06 * i
    trimLine(m, p(-0.129, y, 0.113), p(0.129, y, 0.113), 0.0022, leather)
    trimLine(m, p(-0.14, 0.141, -0.17 + i * 0.052), p(0.14, 0.141, -0.17 + i * 0.052), 0.0019, leather)
  }
  // Shoulder harness and lap buckle.
  const belt = (a, b, axis) => {
    m.surface(1, 1, (u, v) => a.map((q, k) => q + (b[k] - q) * v + axis[k] * (u - 0.5)), strap)
  }
  belt(p(0.132 * side, 0.646, 0.094), p(0.056 * side, 0.152, 0.084), [0.041, 0, 0])
  belt(p(0.176 * side, 0.146, -0.022), p(-0.087 * side, 0.148, -0.137), [0, 0, 0.044])
  pad(-0.068 * side, 0.155, -0.127, 0.031, 0.011, 0.03, buckle)
  pad(-0.068 * side, 0.168, -0.132, 0.021, 0.005, 0.016, red)
  if (rear) return
  // Rear document pouch and folded flight chart.
  rounded(m, p(0, 0.329, 0.272), [0.155, 0.112, 0.016], dark)
  rounded(m, p(-0.019, 0.4, 0.28), [0.107, 0.076, 0.009], shell)
  for (let i = 0; i < 4; i++)
    trimLine(m, p(-0.1, 0.461 - 0.008 * i, 0.291), p(0.039, 0.461 - 0.008 * i, 0.291), 0.0012, navy)
  rounded(m, p(0, 0.313, 0.29), [0.15, 0.105, 0.014], saddle)
  trimLine(m, p(-0.14, 0.41, 0.302), p(0.14, 0.41, 0.302), 0.003, piping)
  for (let i = 0; i < 4; i++)
    trimLine(m, p(-0.129, 0.25 + i * 0.025, 0.301), p(0.129, 0.25 + i * 0.025, 0.301), 0.0016, leather)
}
function rim(m, side, x, z, y, w, h, c) {
  const arc = (t) => {
    const a = t * 2 * PI
    const curve = (v) => Math.sign(v) * Math.abs(v) ** 0.229
    return [side * x, y + h * curve(Math.cos(a)), z + w * curve(Math.sin(a))]
  }
  for (let i = 0; i < 48; i++) trimLine(m, arc(i / 48), arc((i + 1) / 48), 0.011, c)
}
function room(m) {
  rounded(m, [0, -0.218, -1.131], [0.572, 0.039, 1.27], fabric)
  rounded(m, [0, -0.175, -1.35], [0.061, 0.014, 0.91], dark)
  for (let i = 0; i < 28; i++)
    trimLine(
      m,
      [-0.039, -0.156, -1.88 + i * 0.032],
      [0.039, -0.156, -1.88 + i * 0.032],
      0.0018,
      granite,
    )
  // Header, central map lamps and vent grilles.
  rounded(m, [0, 1.111, -1.176], [0.519, 0.022, 0.769], shell)
  rounded(m, [0, 1.08, -1.331], [0.109, 0.029, 0.364], granite)
  for (let i = 0; i < 14; i++)
    trimLine(m, [-0.065, 1.051, -1.29 - i * 0.015], [0.065, 1.051, -1.29 - i * 0.015], 0.004, rubber)
  for (const side of [-1, 1]) {
    const p = (x, y, z) => [side * x, y, z]
    cushion(m, 0.269 * side, -1.482, false, side)
    cushion(m, 0.239 * side, -0.506, true, side)
    m.oval(p(0.049, 1.053, -1.105), [0.036, 0.017, 0.037], dark, 16)
    m.oval(p(0.049, 1.046, -1.105), [0.029, 0.015, 0.029], lamp, 16)
    rounded(m, p(0.537, 1.065, -1.42), [0.064, 0.046, 0.56], shell)
    trimLine(m, p(0.513, 1.023, -1.08), p(0.513, 1.023, -1.778), 0.015, trim)
    trimLine(m, p(0.51, 1.011, -1.163), p(0.51, 1.011, -1.411), 0.019, leather)
    // Inset rear window and B pillar, plus an unbroken door sill.
    rounded(m, p(0.587, 0.151, -0.572), [0.028, 0.362, 0.471], shell)
    rounded(m, p(0.561, 0.167, -0.577), [0.026, 0.183, 0.428], fabric)
    rounded(m, p(0.532, 0.327, -0.647), [0.041, 0.044, 0.308], leather)
    rounded(m, p(0.596, 0.712, -1.047), [0.03, 0.328, 0.047], shell)
    rounded(m, p(0.578, 0.987, -0.6), [0.026, 0.021, 0.414], shell)
    rounded(m, p(0.548, 0.59, -0.118), [0.021, 0.31, 0.04], shell)
    rim(m, side, 0.575, -0.572, 0.75, 0.417, 0.244, dark)
    for (const z of [-2.08, -1.075]) {
      trimLine(m, p(0.61, -0.204, z), p(0.61, 1.024, z), 0.017, dark)
      for (const y of [-0.14, 0.041, 0.269, 0.476, 0.954]) tack(m, p(0.59, y, z))
    }
    trimLine(m, p(0.613, -0.192, -2.082), p(0.613, -0.192, -1.077), 0.022, trim)
    for (let j = 0; j < 4; j++)
      trimLine(
        m,
        p(0.547 + j * 0.015, -0.17, -2.082),
        p(0.547 + j * 0.015, -0.17, -1.077),
        0.006,
        granite,
      )
    // Retractable shoulder belt anchored to the window pillar.
    rounded(m, p(0.554, 0.834, -1.066), [0.026, 0.053, 0.044], dark)
    m.surface(1, 1, (u, v) => p(0.535 - v * 0.024, 0.825 - v * 0.799, -1.064 + u * 0.04), strap)
    for (const y of [0.069, 0.81]) tack(m, p(0.519, y, -1.047), 0.011)
    rounded(m, p(0.565, 0.211, -2.182), [0.024, 0.372, 0.103], fabric)
    m.surface(
      8,
      1,
      (u, v) => p(0.578 - 0.04 * u + (0.034 + 0.04 * u) * v, 0.505 + 0.53 * u, mixPillar(u, v)),
      shell,
    )
  }
  // Rear shelf, a restrained travel case, elastic retainers and parcel net.
  rounded(m, [0, 0.18, -0.036], [0.548, 0.366, 0.085], granite)
  rounded(m, [0, 0.32, -0.073], [0.529, 0.033, 0.106], leather)
  rounded(m, [0, 0.401, -0.069], [0.234, 0.066, 0.086], navy)
  for (const x of [-0.15, 0.15]) rounded(m, [x, 0.415, -0.071], [0.015, 0.058, 0.087], leather)
  for (let i = -6; i <= 6; i++)
    trimLine(m, [i * 0.072, 0.16, -0.158], [i * 0.072, 0.33, -0.163], 0.003, dark)
  for (let k = 0; k < 4; k++)
    trimLine(m, [-0.474, 0.171 + k * 0.048, -0.16], [0.474, 0.171 + k * 0.048, -0.16], 0.003, dark)
  m.surface(10, 6, (u, v) => [(u - 0.5) * 1.077, 0.527 + 0.485 * v, -0.011 - 0.188 * v], shell)
  for (let i = 0; i < 9; i++)
    trimLine(
      m,
      [-0.182, 0.731 + 0.016 * i, -0.117 - 0.006 * i],
      [0.182, 0.731 + 0.016 * i, -0.117 - 0.006 * i],
      0.005,
      dark,
    )
}
function mixPillar(u, v) {
  // Reach under the windscreen post in front and the door seal behind.
  const front = -2.49 + 0.4 * u
  return front + (-2.071 - front) * v
}
function door(m) {
  // Door coordinates relative to the front hinge. +z points aft, +x inboard.
  const pad = (x, y, z, w, h, d, c) => rounded(m, [x, y, z], [w, h, d], c)
  pad(0.024, 0.149, 0.499, 0.016, 0.351, 0.498, white)
  pad(0.043, 0.125, 0.499, 0.015, 0.317, 0.466, shell)
  pad(0.052, 0.147, 0.5, 0.013, 0.209, 0.408, fabric)
  for (const y of [0.397, 0.366]) trimLine(m, [0.068, y, 0.073], [0.068, y, 0.9], 0.006, piping)
  // Painted exterior stripes, flush handle, key barrel and riveted hinge.
  for (const z of [0.032, 0.97]) {
    pad(0.013, 0.751, z, 0.019, 0.273, 0.028, white)
    trimLine(m, [0.016, -0.194, z], [0.016, 1.017, z], 0.012, dark)
    for (const h of [-0.138, 0.095, 0.409, 0.542, 0.924]) tack(m, [0.033, h, z], 0.005)
  }
  pad(0.015, 1.012, 0.5, 0.019, 0.023, 0.494, white)
  pad(0.015, 0.49, 0.5, 0.019, 0.026, 0.494, white)
  rim(m, 1, 0.027, 0.5, 0.747, 0.451, 0.239, dark)
  trimLine(m, [0.053, 0.462, 0.055], [0.053, 0.462, 0.942], 0.024, leather)
  trimLine(m, [0.06, 0.481, 0.066], [0.06, 0.481, 0.934], 0.006, piping)
  trimLine(m, [0.066, 0.472, 0.541], [0.066, 0.999, 0.541], 0.009, trim)
  for (const z of [0.659, 0.81]) trimLine(m, [0.029, 0.337, z], [-0.033, 0.337, z], 0.014, trim)
  trimLine(m, [-0.037, 0.337, 0.669], [-0.037, 0.337, 0.812], 0.015, buckle)
  m.oval([-0.013, 0.287, 0.797], [0.018, 0.02, 0.021], trim, 12)
  for (const y of [0.018, 0.434]) {
    trimLine(m, [-0.008, y, 0.018], [-0.008, y + 0.076, 0.018], 0.013, trim)
    tack(m, [-0.008, y + 0.076, 0.018], 0.011)
  }
  // Armrest, interior pull, window crank and two stitched side pockets.
  pad(0.077, 0.24, 0.511, 0.034, 0.04, 0.316, leather)
  pad(0.091, 0.247, 0.507, 0.032, 0.028, 0.281, saddle)
  for (const z of [0.271, 0.461]) trimLine(m, [0.058, 0.339, z], [0.099, 0.339, z], 0.013, buckle)
  trimLine(m, [0.095, 0.339, 0.271], [0.095, 0.339, 0.461], 0.015, dark)
  pad(0.073, 0.027, 0.383, 0.019, 0.068, 0.24, leather)
  pad(0.072, 0.031, 0.724, 0.019, 0.064, 0.086, saddle)
  for (let i = 0; i < 30; i++)
    trimLine(m, [0.092, 0.085, 0.172 + 0.014 * i], [0.092, 0.085, 0.182 + 0.014 * i], 0.0017, piping)
  m.oval([0.065, 0.344, 0.799], [0.021, 0.034, 0.038], granite, 16)
  trimLine(m, [0.085, 0.343, 0.796], [0.086, 0.371, 0.698], 0.011, trim)
  m.oval([0.092, 0.371, 0.698], [0.024, 0.013, 0.014], rubber, 14)
}

export function skyhawkCabin(part) {
  const interior = part(room)
  const leaf = part(door)
  return (shader, f) => {
    interior(shader, mul(skySeat, -1))
    const angle = 1.335 * ease((f.hatch ?? 0) / 0.94)
    leaf(shader, sub(hinge, skySeat), modelMatrix(basis(angle)))
    // The fixed right leaf mirrors the pilot door but shares its detailing.
    leaf(shader, sub([0.634, 0, hinge[2]], skySeat), [-1, 0, 0, 0, 1, 0, 0, 0, 1])
  }
}
