import { Shape } from './aircraft.js'
import { dialDrive, fleetDrive } from './dial-drive.js'
import { add, basis, clamp, modelMatrix, PI } from '../engine/math.js'
import { at, hardware, fleetPanel, fleetControls, powerGrip } from './fleet-panel.js'

const rubber = [0.038, 0.043, 0.052],
  iron = [0.145, 0.16, 0.175],
  carbon = [0.069, 0.077, 0.091],
  aluminium = [0.595, 0.608, 0.62, 3],
  silver = [0.76, 0.748, 0.69, 3],
  red = [0.78, 0.067, 0.036]
const tau = 2 * PI

// Each cutout has an actual recessed glass face. Reuse the coordinates
// beneath it on the common instrument texture, including the bevel margin.
function plate(shape, p, buttons, solid) {
  const point = (...args) => at(p, ...args)
  const uv = (x, y) => [(2048 * x) / p.width, (2048 * y) / p.height]
  function face(x, y, w, h, z, id) {
    shape.surface(
      1,
      1,
      (u, v) => point(x + u * w, y + v * h, z),
      [1, 1, 1, id],
      (u, v) => uv(x + u * w, y + v * h),
    )
  }
  const k = p.scale
  const screw = (x, y, z, r = 0.003) => {
    const a = point(x, y, z)
    shape.tube(add(a, [0, 0, -0.0025]), a, r, aluminium, r * 0.93, 8)
    shape.tube(a, add(a, [0, 0, 0.0007]), r * 0.93, aluminium, 0, 8)
    const axis = [Math.sin(y - x) * r * 0.73, Math.cos(y - x) * r * 0.73, 0.0006]
    shape.tube(add(a, axis), add(a, [-axis[0], -axis[1], axis[2]]), r * 0.18, rubber, r * 0.18, 6)
  }
  face(0, 0, p.width, p.height, 0, 11)
  for (const [, x, y, w, h] of p.windows) {
    solid(shape, point(x + w / 2, y + h / 2, 0.008), (w + 32) * k, (h + 32) * k, 0.014, 0.008, iron)
    solid(shape, point(x + w / 2, y + h / 2, 0.011), (w + 15) * k, (h + 15) * k, 0.009, 0.005, rubber)
    face(x, y, w, h, 0.0116, 13)
    for (const i of [x - 10, x + w + 10]) {
      for (const j of [y - 9, y + h + 9]) screw(i, j, 0.0094, 0.0026)
      if (h > 160)
        for (let j = 0; j < 9; j++) {
          const l = y + h * 0.5 + 10 * (j - 4)
          shape.tube(point(i - 3, l, 0.008), point(i + 3, l, 0.008), 0.0012, rubber)
        }
    }
  }
  let slot = 0
  for (const dial of p.dials) {
    const [, x, y, r] = dial
    const drive = fleetDrive(dial, slot)
    if (drive) {
      dialDrive(shape, point(x, y, 0.0073), r * k, /** @type {any} */ (drive))
      slot += drive.length - 1
    }
    const polar = (u, n) => [x + n * Math.cos(u * tau), y + n * Math.sin(u * tau)]
    const lip = (n, d, z, mat) =>
      shape.surface(
        52,
        8,
        (u, v) => point(...polar(u, n + d * Math.cos(tau * v)), z + k * d * Math.sin(tau * v)),
        mat,
      )
    lip(r + 1, 7, 0.004, carbon)
    lip(r - 2, 2, 0.008, aluminium)
    lip(r - 4, 2, 0.008, iron)
    // Captive retaining ring, serrated thumb section and anti-rotation pins.
    lip(r + 4, 1.5, 0.007, silver)
    for (let i = 0; i < 28; i++) {
      const u = 0.078 + i * 0.0055
      shape.tube(
        point(...polar(u, r - 2), 0.009),
        point(...polar(u, r + 6), 0.009),
        0.00068,
        carbon,
        0.00063,
        6,
      )
    }
    for (let i = 0; i < 3; i++) {
      const u = 0.25 + i / 3
      shape.oval(point(...polar(u, r + 1), 0.009), [0.0016, 0.0016, 0.0012], aluminium, 8)
    }
    shape.surface(
      52,
      4,
      (u, v) => point(...polar(u, v * r), 0.005 + 0.0018 * (1 - v * v)),
      [1, 1, 1, 12],
      (u, v) => uv(...polar(u, v * r)),
    )
    for (const i of [-1, 1]) for (const j of [-1, 1]) screw(x + i * 0.88 * r, y + j * 0.88 * r, 0.002)
  }
  for (const { x, y, w, h } of buttons) {
    solid(shape, point(x, y, 0.007), k * (w + 1), k * (h + 1), 0.011, 0.003, rubber)
    face(x - w / 2, y - h / 2, w, h, 0.0074, 14)
  }
  for (const x of [13, p.width - 13]) {
    for (let y = 17; y <= p.height - 10; y += 132) screw(x, y, 0.0018, 0.0037)
  }
}

function cockpitShell(shape, p, id, solid) {
  const W = p.scale * p.width,
    H = p.height * p.scale
  const { z, shift: x, top: y, trim } = p
  const wide = id === 'liner' || id === 'twin',
    heli = id === 'heli',
    sail = id === 'sail'
  const rim = id === 'twin' ? [0.22, 0.143, 0.105] : id === 'bi' ? [0.23, 0.102, 0.065] : carbon
  const padding = id === 'sail' ? [0.225, 0.203, 0.181] : rim
  const mid = y - H * 0.5
  solid(shape, [x, mid, z - 0.002], W + 0.035, H + 0.037, 0.268, 0.026, trim)
  solid(shape, [x, y + 0.011, z + 0.04], W + 0.058, 0.032, 0.273, 0.015, padding)
  solid(shape, [x, y - H - 0.024, z + 0.023], W + 0.062, 0.038, 0.264, 0.016, padding)
  shape.tube([x - W * 0.5, y + 0.014, z + 0.04], [x + W * 0.5, y + 0.014, z + 0.04], 0.005, iron)
  const count = Math.floor(W / 0.011)
  for (let i = 0; i < count; i++) {
    const a = x - W * 0.5 + (W * i) / count
    shape.tube(
      [a, y + 0.02, z + 0.042],
      [a + 0.006, y + 0.02, z + 0.042],
      0.00075,
      [0.53, 0.47, 0.39],
      0.00075,
      5,
    )
  }
  for (const side of [-1, 1]) {
    const edge = x + side * (W * 0.5 + 0.012)
    const wall = x + side * (W * 0.5 + (wide ? 0.205 : heli ? 0.342 : 0.144))
    // The H125 has open chin windows on either side of the instrument pedestal.
    const sill = heli ? -0.53 : wide ? -0.203 : -0.238
    shape.surface(1, 1, (u, v) => [wall, sill - v * 1.1, z - 0.24 + u * 1.9], trim)
    shape.tube([wall, sill, z - 0.24], [wall, sill, 0.52], 0.038, padding, 0.049, 20)
    shape.tube(
      [wall - side * 0.036, sill, z - 0.24],
      [wall - side * 0.036, sill, 0.52],
      0.004,
      aluminium,
    )
    if (!heli)
      solid(
        shape,
        [(edge + wall) / 2, mid - 0.116, z - 0.054],
        Math.abs(edge - wall) + 0.04,
        H + 0.18,
        0.23,
        0.018,
        trim,
      )
    solid(shape, [edge, mid, z + 0.015], 0.024, H + 0.033, 0.14, 0.01, iron)
    const n = wide ? 19 : 10
    for (let j = 0; j < n; j++) {
      const vent = x + side * (W * 0.33 + 0.007 * (j - n / 2))
      shape.tube([vent, y + 0.027, z - 0.044], [vent, y + 0.027, z - 0.121], 0.0022, rubber)
    }
    // Multi-section canopy bows with a bonded seal, cover and fasteners.
    const arch = (t) => {
      const curve = wide ? 0.22 * t : heli ? 0.11 * t : 0.34 * t ** 2
      const w = Math.abs(wall - x)
      return [
        x + side * w * (1 - curve),
        sill + (0.47 - sill) * t,
        z + (wide ? 0.065 : 0) + (wide ? 0.3 : heli ? 0.41 : 0.37) * t,
      ]
    }
    for (let i = 0; i < 22; i++) {
      const a = arch(i / 22),
        b = arch((i + 1) / 22),
        radius = wide ? 0.05 : heli ? 0.022 : 0.017
      const seal = [side * radius * 0.87, 0, -0.009],
        stripe = [-side * radius * 0.63, 0, radius * 0.71]
      shape.tube(a, b, radius, wide ? trim : padding, radius, 18)
      shape.tube(add(a, seal), add(b, seal), radius * 0.35, rubber)
      shape.tube(add(a, stripe), add(b, stripe), radius * 0.19, id === 'bi' ? red : iron)
      if (i % 5 === 2) shape.oval(add(a, [0, 0, radius]), [0.004, 0.004, 0.003], aluminium, 8)
    }
    if (id === 'bi') {
      const foot = [wall, sill, z + 0.06],
        top = [wall * 0.73, 0.34, z + 0.16]
      shape.tube(foot, top, 0.016, trim)
      shape.tube([wall, sill, z + 0.53], top, 0.012, trim)
    }
    if (heli) {
      shape.tube([edge, y - H, z], [wall, sill, z - 0.097], 0.02, iron)
      shape.tube([wall, sill, z - 0.097], [wall * 0.89, sill - 0.207, z + 0.18], 0.017, rubber)
    }
    // A leather armrest and polished grab rail on the window sill.
    const rail = wall - side * 0.043
    solid(shape, [rail, sill - 0.135, z + 0.45], 0.093, 0.055, 0.444, 0.018, padding)
    for (const t of [0.17, 0.43]) {
      shape.tube([wall, sill - 0.095, z + t], [rail - side * 0.014, sill - 0.072, z + t], 0.009, iron)
      shape.oval([rail - side * 0.014, sill - 0.072, z + t], [0.01, 0.01, 0.01], aluminium, 10)
    }
    shape.tube(
      [rail - side * 0.014, sill - 0.072, z + 0.17],
      [rail - side * 0.014, sill - 0.072, z + 0.43],
      0.009,
      aluminium,
    )
    // Double topstitching on padded armrests and a folded chart sleeve.
    for (const sign of [-1, 1]) {
      const sx = rail + sign * 0.031
      for (let j = 0; j < 22; j++) {
        const sz = z + 0.25 + j * 0.018
        shape.tube(
          [sx, sill - 0.108, sz],
          [sx, sill - 0.108, sz + 0.011],
          0.00078,
          [0.53, 0.49, 0.412],
          0.00078,
          5,
        )
      }
    }
    const pocket = wall - side * 0.021
    solid(shape, [pocket, sill - 0.384, z + 0.424], 0.037, 0.223, 0.344, 0.014, padding)
    for (let j = 0; j < 3; j++) {
      const a = pocket - side * (0.005 + j * 0.004)
      const level = sill - 0.251 + j * 0.011
      solid(
        shape,
        [a, level, z + 0.425],
        0.006,
        0.068,
        0.288 - j * 0.033,
        0.002,
        j === 1 ? [0.48, 0.63, 0.7] : [0.794, 0.764, 0.68],
      )
    }
    shape.tube(
      [pocket - side * 0.017, sill - 0.269, z + 0.254],
      [pocket - side * 0.017, sill - 0.269, z + 0.594],
      0.005,
      iron,
    )
    // Rudder pedals with ridges on the toe brakes.
    const px = side * 0.133
    solid(shape, [px, -0.87, z + 0.131], 0.132, 0.17, 0.03, 0.013, iron)
    for (let i = 0; i < 9; i++)
      shape.tube(
        [px - 0.05, -0.933 + 0.016 * i, z + 0.132],
        [px + 0.05, -0.933 + 0.016 * i, z + 0.132],
        0.0025,
        aluminium,
      )
    shape.tube([px, -1.16, z + 0.049], [px, -0.86, z + 0.108], 0.02, iron)
    if (!wide) {
      const inset = wall - side * 0.041
      shape.tube([inset, sill - 0.04, z], [inset, sill - 0.04, 0.26], 0.009, iron)
      for (let i = 0; i < 7; i++)
        shape.oval([inset, sill - 0.04, z + 0.15 * i], [0.006, 0.009, 0.006], silver, 8)
    }
  }
  if (!heli) solid(shape, [x, -1.05, z - 0.025], W + 0.35, 0.87, 0.34, 0.05, carbon)
  else solid(shape, [x, -1.127, z + 0.094], W * 0.77, 0.8, 0.45, 0.04, carbon)
  shape.surface(1, 1, (u, v) => [x + (u - 0.5) * 2.7, -1.09, z - 0.35 + v * 2.1], rubber)
  // Close the large open footwell below the instrument stack with
  // individual vent housings, fittings and adjustable pedal tracks.
  if (!heli) {
    const level = Math.min(-0.776, y - H - 0.111)
    for (const side of [-1, 1]) {
      const vx = x + side * W * 0.331
      const vw = Math.min(0.225, W * 0.23)
      solid(shape, [vx, level, z - 0.006], vw + 0.025, 0.132, 0.024, 0.014, iron)
      solid(shape, [vx, level, z - 0.002], vw, 0.109, 0.009, 0.008, rubber)
      for (let k = -3; k <= 3; k++) {
        const point = (s, h) => [vx + s * (vw * 0.49), level + 0.013 * k + h, z + 0.001]
        shape.tube(point(-1, 0), point(1, 0), 0.0027, [0.236, 0.254, 0.261], 0.0027, 7)
      }
      solid(shape, [vx + 0.019, level, z + 0.006], 0.012, 0.095, 0.008, 0.003, iron)
      solid(shape, [vx + 0.019, level, z + 0.011], 0.025, 0.014, 0.011, 0.004, silver)
      for (const u of [-1, 1])
        for (const v of [-1, 1])
          shape.oval(
            [vx + u * (vw * 0.5 + 0.005), level + v * 0.055, z - 0.004],
            [0.003, 0.003, 0.002],
            aluminium,
            8,
          )
      for (const sign of [-1, 1]) {
        const px = 0.133 * side + 0.046 * sign
        shape.tube([px, -1.06, z + 0.046], [px, -0.694, z + 0.024], 0.013, iron)
        shape.tube([px, -1.06, z + 0.054], [px, -0.697, z + 0.033], 0.007, aluminium)
        shape.tube([px, -0.925, z + 0.042], [px, -0.789, z + 0.119], 0.009, iron)
        shape.oval([px, -0.925, z + 0.048], [0.015, 0.015, 0.011], silver, 12)
      }
    }
  }
  if (!sail) {
    const a = at(p, p.width + 72, p.height - 203, 0.023)
    solid(shape, a, 0.086, 268 * p.scale + 0.06, 0.105, 0.019, iron)
    solid(shape, add(a, [0, 0, 0.003]), 0.024, 245 * p.scale + 0.02, 0.011, 0.009, rubber)
    for (let i = 0; i < 13; i++) {
      const y = (i - 6) * 19 * p.scale
      shape.tube(add(a, [0.017, y, 0.002]), add(a, [i % 3 ? 0.026 : 0.035, y, 0.002]), 0.0013, silver)
    }
  }
  if (sail) {
    // Small tape tab below the yaw string on the inside of the bubble.
    solid(shape, [0, -0.086, -0.913], 0.028, 0.011, 0.004, 0.002, [0.88, 0.864, 0.782])
  }
  if (wide) {
    // Windscreen pillar outboard of the flying pilot's sight line.
    const right = x + W * (id === 'liner' ? 0.238 : 0.305)
    shape.tube([right, y - 0.015, z - 0.142], [right * 0.84, 0.458, z + 0.165], 0.036, trim, 0.053, 24)
    shape.tube(
      [right - 0.034, y - 0.015, z - 0.142],
      [right * 0.84 - 0.049, 0.458, z + 0.165],
      0.006,
      rubber,
    )
    shape.oval([right, y + 0.036, z - 0.129], [0.021, 0.019, 0.012], carbon, 16)
  }
}

function grip(shape, solid, id) {
  if (id === 'twin') {
    shape.tube([0, 0, -0.379], [0, 0, 0], 0.033, iron, 0.042, 28)
    for (const side of [-1, 1]) {
      shape.tube([0, 0, 0], [side * 0.141, -0.034, 0], 0.032, carbon, 0.021, 20)
      shape.tube([side * 0.141, -0.034, 0], [side * 0.162, 0.095, 0.01], 0.025, rubber, 0.024, 20)
      solid(shape, [side * 0.154, 0.097, 0.034], 0.068, 0.042, 0.054, 0.014, iron)
      shape.oval([side * 0.14, 0.098, 0.036], [0.011, 0.011, 0.007], side === 1 ? iron : red, 12)
    }
    solid(shape, [0, 0, 0.045], 0.106, 0.083, 0.068, 0.024, rubber)
    shape.oval([0, 0, 0.047], [0.024, 0.024, 0.004], silver, 20)
    return
  }
  const rotor = id === 'heli'
  shape.tube([0, 0, 0], [0, 0.272, -0.04], 0.019, aluminium, 0.017, 18)
  shape.tube([0, 0.26, -0.04], [0, 0.396, 0], 0.024, carbon, 0.031, 18)
  for (let i = 0; i < 8; i++)
    shape.oval([0, 0.28 + i * 0.012, -0.034 + i * 0.0036], [0.029, 0.009, 0.029], rubber, 14)
  solid(shape, [0, 0.405, 0.029], rotor ? 0.093 : 0.066, 0.071, 0.066, 0.023, carbon)
  shape.oval([-0.012, 0.405, 0.032], [0.012, 0.012, 0.006], red, 16)
  shape.tube([0.013, 0.41, 0.03], [0.013, 0.41, 0.044], 0.007, aluminium)
  shape.oval([0.013, 0.41, 0.045], [0.012, 0.012, 0.006], rubber, 16)
  if (rotor) shape.oval([0.029, 0.389, 0.03], [0.008, 0.008, 0.005], silver, 16)
}
// The local radius is shared by the skirt, grip and witness mark. The
// fitted scale is folded into the model matrix to reuse meshes across rows.
function fittings(gl) {
  const knob = new Shape()
  knob.tube([0, 0, 0], [0, 0, 0.68], 0.91, carbon, 0.85, 24)
  for (let i = 0; i < 24; i++) {
    const x = 0.873 * Math.cos((i * PI) / 12),
      y = 0.873 * Math.sin((i * PI) / 12)
    knob.tube([x, y, 0.04], [x, y, 0.69], 0.058, iron, 0.05, 5)
  }
  knob.tube([0, 0, 0.68], [0, 0, 0.785], 0.858, iron, 0.79, 28)
  knob.tube([0, 0, 0.785], [0, 0, 0.79], 0.79, carbon, 0, 28)
  knob.tube([0, 0.2, 0.8], [0, 0.77, 0.8], 0.081, silver)
  const meshes = [knob.build(gl)]
  for (const mat of [silver, red, [0.094, 0.405, 0.68]]) {
    const toggle = new Shape()
    toggle.tube([0, 0, 0], [0, 0, 1.08], 0.285, aluminium, 0.21)
    toggle.tube([0, 0, 0.923], [0, 0, 1.78], 0.275, mat, 0.4)
    toggle.oval([0, 0, 1.78], [0.4, 0.4, 0.206], mat, 12)
    meshes.push(toggle.build(gl))
  }
  return meshes
}
function switchGear(shader, p, buttons, f, parts) {
  const systems = f.systems.fleet
  for (const b of buttons) {
    if (!b.rail && !b.rotary) continue
    const { point, radius } = hardware(p, b)
    let twist = 0,
      tilt = 0
    if (b.rotary) {
      let ratio = (f.systems.mapZoom - 9) * 0.25
      if (b.id !== 'range') {
        const key = b.id.slice(6),
          [min, max] = systems.range(key)
        ratio = (systems[key] - min) / (max - min)
      }
      twist = (ratio - 0.5) * 4.66
    } else tilt = b.active ? -0.59 : 0.59
    const m = modelMatrix(basis(0, tilt, twist))
    shader.set(
      'rotation',
      m.map((n) => n * radius),
    )
    shader.set('offset', point)
    parts[
      b.rotary
        ? 0
        : b.id === 'parking' || b.id === 'engine'
          ? 2
          : b.id === 'flaps' || b.id === 'gear'
            ? 3
            : 1
    ].draw()
  }
}
export function fleetMesh(gl, f, solid) {
  const { id } = f.spec,
    p = fleetPanel(id),
    shape = new Shape(),
    stick = new Shape(),
    lever = new Shape()
  cockpitShell(shape, p, id, solid)
  plate(shape, p, fleetControls(f), solid)
  grip(stick, solid, id)
  const column = stick.build(gl)
  const parts = fittings(gl)
  const switchesGL = [column, ...parts]
  let yarn
  if (id === 'sail') {
    const thread = new Shape()
    for (let i = 0; i < 13; i++) {
      const knot = (j) => [0.0009 * Math.sin(j * 2.73), 0.0058 * j, 0.0033 * j]
      thread.tube(knot(i), knot(i + 1), 0.00145, [0.95, 0.057, 0.034], 0.00135, 6)
    }
    yarn = thread.build(gl)
    switchesGL.push(yarn)
  }
  let handle
  if (f.systems.capacity) {
    lever.tube([0, 0, -0.133], [0, 0, -0.015], 0.01, aluminium)
    lever.tube([-0.037, 0, 0], [0.037, 0, 0], 0.024, rubber, 0.024, 24)
    for (const sign of [-1, 1]) {
      lever.oval([sign * 0.037, 0, 0], [0.006, 0.024, 0.024], id === 'heli' ? red : iron, 16)
      lever.tube([sign * 0.024, -0.023, 0], [sign * 0.024, -0.023, 0.007], 0.0045, silver)
    }
    lever.tube([-0.029, 0, 0.024], [0.029, 0, 0.024], 0.0025, silver)
    handle = lever.build(gl)
    switchesGL.push(handle)
  }
  return {
    shell: shape.build(gl),
    switchesGL,
    drawFleet(shader, f, buttons) {
      if (handle) {
        shader.set('offset', powerGrip(p, f.throttle))
        handle.draw()
      }
      const s = f.systems,
        yoke = id === 'twin'
      shader.set(
        'rotation',
        modelMatrix(basis(0, yoke ? 0 : -s.pitch * 0.23, s.roll * (yoke ? 1.12 : 0.255))),
      )
      const x = id === 'liner' ? -0.42 : id === 'heli' ? 0.105 : 0
      shader.set('offset', yoke ? [0, -0.763, -0.666 + 0.041 * s.pitch] : [x, -0.886, -0.516])
      column.draw()
      if (yarn) {
        const air = clamp(f.speed / 14)
        const slip = clamp(f.beta * 3.3 - s.yaw * 0.09, -1.08, 1.08)
        const flutter = 0.03 * Math.sin(f.time * 24.7) + 0.022 * Math.sin(f.time * 43.61)
        shader.set('offset', [0, -0.086, -0.913])
        shader.set('rotation', modelMatrix(basis(0, 0, (slip + flutter) * air + PI * (1 - air))))
        yarn.draw()
      }
      switchGear(shader, p, buttons, f, parts)
    },
  }
}
