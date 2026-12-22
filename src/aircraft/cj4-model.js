import { Shape } from './aircraft.js'
import { texture } from '../engine/gl.js'
import { modelMatrix, basis, add, PI } from '../engine/math.js'
import {
  at,
  width,
  height,
  screens,
  screenW,
  screenH,
  screenY,
  rockers,
  starters,
  buttons,
  knobs,
  flapY,
  parkingZ,
  gearY,
  leverAngle,
  leverPivot,
  columns,
  isOn,
} from './cj4-layout.js'

const black = [0.022, 0.026, 0.034],
  rubber = [0.052, 0.055, 0.06],
  stone = [0.195, 0.212, 0.232],
  grey = [0.107, 0.119, 0.135],
  cream = [0.641, 0.582, 0.495],
  piping = [0.435, 0.356, 0.286],
  white = [0.88, 0.882, 0.85],
  aluminium = [0.562, 0.593, 0.633, 3],
  darkAlloy = [0.271, 0.29, 0.31, 3],
  pewter = [0.695, 0.675, 0.603, 3],
  red = [0.693, 0.066, 0.045],
  amber = [0.93, 0.57, 0.115]
function disc(m, p, r, depth, paint, count = 28) {
  m.tube(add(p, [0, 0, -depth]), p, r, paint, r, count)
  m.tube(p, add(p, [0, 0, 0.0003]), r, paint, 0, count)
}
function torus(m, p, r, b, paint, res = 40) {
  m.surface(
    res,
    10,
    (u, v) => {
      const a = PI * 2 * u,
        k = PI * 2 * v,
        rad = r + b * Math.sin(k)
      return add(p, [rad * Math.sin(a), rad * Math.cos(a), b * Math.cos(k)])
    },
    paint,
  )
}
function screw(m, p) {
  disc(m, p, 0.0034, 0.0026, darkAlloy, 10)
  const slot = [0.0022, 0.00098]
  for (const [dx, dy] of [slot, [slot[1], -slot[0]]])
    m.tube(add(p, [-dx, -dy, 0.0004]), add(p, [dx, dy, 0.0004]), 0.00048, black, 0.00048, 6)
}
function label(m, x, y, w, h, z, display = false) {
  m.surface(
    1,
    1,
    (u, v) => at(x + u * w, y + v * h, z),
    [1, 1, 1, display ? 10 : 9],
    (u, v) => [((x + u * w) * 2048) / width, ((y + v * h) * 2048) / height],
  )
}
function rotary(m, x, y) {
  const origin = at(x, y)
  disc(m, add(origin, [0, 0, 0.004]), 0.018, 0.005, black)
  disc(m, add(origin, [0, 0, 0.007]), 0.0164, 0.004, aluminium)
  disc(m, add(origin, [0, 0, 0.019]), 0.015, 0.013, black)
  for (let i = 0; i < 22; i++) {
    const a = (i * PI) / 11
    const p = add(origin, [0.0149 * Math.sin(a), 0.0149 * Math.cos(a), 0.0075])
    m.tube(p, add(p, [0, 0, 0.0108]), 0.00118, stone, 0.0011, 7)
  }
  torus(m, add(origin, [0, 0, 0.019]), 0.0119, 0.0008, darkAlloy)
  disc(m, add(origin, [0, 0, 0.027]), 0.0103, 0.008, grey)
  torus(m, add(origin, [0, 0, 0.0269]), 0.0099, 0.0005, stone)
  m.tube(at(x, y - 3, 27.45), at(x, y - 8, 27.45), 0.0008, white)
}
function mainPanel(m, block) {
  const mount = (x, y, z, w, h, d, r, mat) =>
    block(m, at(x, y, z), w / 1000, h / 1000, d / 1000, r / 1000, mat)
  mount(740, 315, -1, 1514, 648, 258, 19, grey)
  label(m, 0, 0, width, height, 0)
  // Rear of the footwells, continuous with the inner skins all the way
  // down to the carpet. The rods pivot above the non-slip tread plates.
  m.surface(1, 1, (u, v) => at(-78 + u * 1636, 496 + v * 540, -45), rubber)
  for (const x of screens) {
    const cx = x + 215,
      cy = screenY + 126
    mount(cx, cy, 5, 472, 288, 7, 14, black)
    mount(cx, cy, 8, 467, 283, 4, 12, grey)
    mount(cx, cy, 10, 440, 263, 4, 7, black)
    label(m, x, screenY, screenW, screenH, 10.35, true)
    for (const side of [-1, 1]) {
      const a = cx + side * 225.7
      m.tube(at(cx - 214, cy + side * 135, 8), at(cx + 214, cy + side * 135, 8), 0.00092, stone)
      m.tube(at(cx + side * 220, cy - 129, 10), at(cx + side * 220, cy + 129, 10), 0.00124, darkAlloy)
      for (const b of [cy - 127, cy + 127]) screw(m, at(a, b, 10))
      for (let n = 0; n < 21; n++) {
        const y = cy - 78 + n * 7.8
        m.tube(at(a - 3.4, y, 8.2), at(a + 3.4, y, 8.2), 0.00125, black, 0.00125, 8)
      }
    }
  }
  for (const [x, y] of knobs) rotary(m, x, y)
  for (const [x, y, , , w] of buttons) {
    mount(x, y, 5, w + 4, 32, 6, 5, black)
    mount(x, y, 13, w, 26, 9, 4, stone)
    label(m, x - w / 2 + 1.3, y - 12, w - 2.6, 24, 13.23)
  }
  for (const [x] of rockers) {
    mount(x, 401, 4, 32, 43, 5, 4, black)
    mount(x, 401, 6, 27, 40, 3, 3, stone)
    mount(x, 401, 7, 25.4, 39, 2, 3, black)
  }
  for (const [x] of starters) {
    disc(m, at(x, 402, 6), 0.019, 0.007, black)
    torus(m, at(x, 402, 6), 0.0165, 0.00174, aluminium)
    disc(m, at(x, 402, 11), 0.0146, 0.006, grey)
    label(m, x - 10.5, 396, 21, 12, 11.5)
  }
  for (const x of [19, 269, 518, 696, 778, 869, 955, 1177, 1460]) {
    for (const y of [364, 435]) screw(m, at(x, y, 2.25))
  }
  for (const x of [20, 134, 253, 389, 522, 746, 942, 1138, 1362, 1460]) screw(m, at(x, 51, 2.25))
  disc(m, at(737, 400, 5), 0.019, 0.006, darkAlloy)
  torus(m, at(737, 400, 6), 0.014, 0.002, rubber)
  mount(822, 401, 2, 11, 60, 3, 3, black)
  mount(914, 401, 2, 13, 54, 3, 3, black)
  // Recessed twin rudder pedals and the column telescopic sleeves.
  for (const cx of columns) {
    disc(m, at(cx, 507, 15), 0.065, 0.022, black)
    torus(m, at(cx, 507, 18), 0.051, 0.006, darkAlloy)
    disc(m, at(cx, 507, 55), 0.044, 0.04, rubber)
    for (let k = 0; k < 8; k++) torus(m, at(cx, 507, 52 + k * 6), 0.039 - k * 0.0014, 0.0042, grey)
    for (const s of [-1, 1]) {
      const px = cx + s * 97
      mount(px, 812, 153, 115, 134, 39, 11, grey)
      for (const dx of [-38, 38]) {
        m.tube(at(px + dx, 699, 47), at(px + dx, 796, 121), 0.0098, darkAlloy)
        m.tube(at(px + dx, 691, 46), at(px + dx, 637, 35), 0.013, grey)
      }
      for (let i = 0; i < 8; i++) {
        const y = 759 + i * 14
        m.tube(at(px - 46, y, 153), at(px + 46, y, 153), 0.0038, black)
      }
      for (const x of [px - 36, px + 36]) screw(m, at(x, 753, 155))
    }
  }
}
function surround(m, block) {
  // Padded, rolled brow with inboard stitching, defrost slots and centre
  // brace. Left and right side panes taper into the overhead lining.
  block(m, at(740, -18, 49), 1.515, 0.033, 0.285, 0.015, rubber)
  block(m, at(740, -11, 47), 1.496, 0.011, 0.055, 0.005, grey)
  m.tube(at(6, -20, 49), at(1474, -20, 49), 0.0023, black)
  for (let i = 0; i < 157; i++) {
    const x = 11 + i * 9.25
    m.tube(at(x, -15, 49.8), at(x + 5.8, -15, 49.8), 0.00073, piping, 0.00073, 6)
  }
  for (const side of [-1, 1]) {
    const p = (x, y, z) => at(740 + x * side, y, z)
    for (let i = 0; i < 43; i++) {
      const x = 160 + i * 10
      m.tube(p(x, -34, -11), p(x, -34, -118), 0.0024, black)
    }
    for (const [x, y, r, paint] of /** @type {any[]} */ ([
      [761, 8, 41, grey],
      [738, 2, 12, stone],
      [740, 21, 5, darkAlloy],
    ])) {
      m.tube(p(x, y, -124), p(x + 34, y, 1010), r * 0.001, paint)
    }
    const post = (k, d = 0, dz = 0) =>
      p(713 - 167 * k - 27 * k * k + d, -9 - 431 * k, -134 + 637 * k + dz)
    for (const [x, z, r, paint] of /** @type {any[]} */ ([
      [0, 0, 0.049, grey],
      [17, -21, 0.046, black],
      [-32, 26, 0.012, stone],
      [-38, 11, 0.009, rubber],
      [36, 24, 0.014, cream],
      [28, 42, 0.004, piping],
    ])) {
      m.surface(
        18,
        24,
        (v, u) => {
          const a = 2 * PI * u,
            d = r * 1000 * (1 - 0.22 * v)
          return post(v, x + d * Math.cos(a), z + d * Math.sin(a))
        },
        paint,
      )
    }
    for (const k of [0.13, 0.48, 0.83]) screw(m, post(k, -31, 39))
    for (let i = 0; i < 44; i++)
      m.tube(post(i / 44, 24, 47), post((i + 0.54) / 44, 24, 47), 0.0007, cream, 0.0007, 6)
    m.tube(p(0, -434, 485), p(539, -434, 497), 0.059, grey)
    m.tube(p(0, -392, 472), p(514, -392, 488), 0.009, black)
    m.tube(p(553, -448, 493), p(691, -390, 987), 0.09, cream)
    m.tube(p(788, 0, 1024), p(691, -391, 970), 0.078, cream)
    block(m, p(816, 495, 1132), 0.082, 1.003, 1.32, 0.032, grey)
    block(m, p(782, 177, 1121), 0.081, 0.157, 0.962, 0.032, stone)
    block(m, p(779, 107, 1120), 0.088, 0.021, 0.906, 0.009, piping)
    block(m, p(794, 110, 1124), 0.104, 0.011, 0.922, 0.005, darkAlloy)
    // Adjustable air outlets, with a louvred vane pack.
    const q = p(717, 33, 19)
    disc(m, q, 0.031, 0.023, black)
    torus(m, q, 0.023, 0.0041, darkAlloy)
    for (let i = -3; i <= 3; i++) {
      const h = i * 0.0047,
        w = Math.sqrt(0.019 ** 2 - h * h)
      m.tube(add(q, [-w, h, 0.003]), add(q, [w, h, 0.003]), 0.0015, stone)
    }
  }
  m.tube(at(740, -24, -160), at(740, -440, 481), 0.031, grey, 0.023, 18)
  m.tube(at(740, -22, -128), at(740, -430, 510), 0.009, black)
  for (let i = 0; i < 6; i++) screw(m, at(740, -56 - i * 60, -68 + i * 92))
  m.surface(14, 1, (u, v) => at(-32 + u * 1544, -462 + 110 * (u * 2 - 1) ** 2, 460 + v * 847), cream)
  m.surface(1, 1, (u, v) => at(-140 + u * 1760, 958, -250 + v * 1800), black)
}
function horn(m, block) {
  m.tube([0, 0, -0.24], [0, 0, 0], 0.024, aluminium, 0.024, 32)
  block(m, [0, 0, 0.014], 0.123, 0.091, 0.067, 0.025, rubber)
  block(m, [0, 0, 0.016], 0.115, 0.082, 0.024, 0.021, grey)
  disc(m, [0, 0, 0.021], 0.033, 0.006, black)
  torus(m, [0, 0, 0.022], 0.031, 0.0017, pewter)
  for (const s of [-1, 1]) {
    const path = [
      [0.036, -0.013, 0],
      [0.088, -0.04, 0.017],
      [0.134, -0.042, 0.025],
      [0.164, -0.019, 0.04],
      [0.164, 0.03, 0.058],
      [0.157, 0.084, 0.064],
      [0.154, 0.115, 0.063],
    ]
    const pts = path.map(([x, y, z]) => [x * s, y, z])
    pts.forEach((p, i) => {
      if (!i) return
      const r = i < 4 ? 0.017 : 0.019
      m.tube(pts[i - 1], p, r, i < 4 ? grey : rubber, r, 20)
      m.oval(p, [r, r, r], i < 4 ? grey : rubber, 16)
      if (i < 4) m.tube(add(pts[i - 1], [0, 0, 0.017]), add(p, [0, 0, 0.017]), 0.00142, darkAlloy)
    })
    for (let i = 0; i < 4; i++) {
      m.oval([0.165 * s, 0.009 + i * 0.018, 0.047 + i * 0.004], [0.019, 0.006, 0.018], black, 14)
    }
    block(m, [s * 0.15, 0.111, 0.085], 0.051, 0.054, 0.056, 0.012, grey)
    block(m, [s * 0.15, 0.111, 0.087], 0.045, 0.048, 0.015, 0.009, rubber)
    disc(m, [s * 0.149, 0.118, 0.092], 0.009, 0.006, s < 0 ? red : stone)
    block(m, [s * 0.149, 0.101, 0.095], 0.024, 0.009, 0.014, 0.002, darkAlloy)
    m.tube([s * 0.002, 0.012, 0.022], [s * 0.021, -0.009, 0.022], 0.0019, pewter)
    m.tube([s * 0.008, 0.002, 0.022], [s * 0.021, 0.002, 0.022], 0.00125, pewter)
  }
}
function quadrant(gl, m, block) {
  const canvas = document.createElement('canvas')
  canvas.width = 832
  canvas.height = 1184
  const c = canvas.getContext('2d')
  c.scale(2, 2)
  c.fillStyle = '#25292e'
  c.fillRect(0, 0, 416, 592)
  c.translate(208, 0)
  c.textBaseline = 'middle'
  c.textAlign = 'center'
  function text(t, x, y, size = 13, color = '#e6ecf2') {
    c.fillStyle = color
    c.font = '600 ' + size + 'px Arial'
    c.fillText(t, x, y)
  }
  function panel(x, y, w, h, r, col, border) {
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    c.fillStyle = col
    c.fill()
    c.strokeStyle = border
    c.stroke()
  }
  panel(-199, 9, 398, 572, 13, '#181e24', '#57636c')
  panel(-175, 34, 350, 95, 8, '#2c3036', '#6d797e')
  text('C I T A T I O N     C J 4', 0, 61, 17)
  text('L    /    F A D E C    /    R', 0, 93, 13, '#c5d3df')
  panel(-175, 151, 350, 365, 7, '#292e33', '#606970')
  for (const s of [-1, 1]) {
    panel(s * 39 - 14, 183, 28, 278, 9, '#0a0c0d', '#b8bec4')
    for (const [i, t] of ['T O', 'C L B', 'C R U', 'I D L E'].entries()) {
      const y = 204 + i * 76
      text(t, 116 * s, y, 13, i === 3 ? '#f9bf85' : '#ebedf0')
      for (let j = 0; j < (i === 3 ? 1 : 5); j++) {
        c.fillStyle = '#a7afb2'
        c.fillRect(s < 0 ? -82 : 60, y + j * 15.2, j === 0 ? 22 : 12, j === 0 ? 3 : 1)
      }
    }
  }
  text('T H R U S T', 0, 551, 15)
  const origin = leverPivot[0]
  block(m, [origin, -0.989, -0.144], 0.451, 0.445, 0.762, 0.032, grey)
  block(m, [origin, -0.786, -0.155], 0.436, 0.082, 0.649, 0.024, rubber)
  m.surface(
    1,
    1,
    (u, v) => [origin + 0.416 * (u - 0.5), -0.742, -0.772 + 0.592 * v],
    [1, 1, 1, 4],
    (u, v) => [2048 * u, 2048 * v],
  )
  for (const s of [-1, 1]) {
    m.tube([origin + s * 0.215, -0.742, -0.766], [origin + s * 0.215, -0.742, -0.18], 0.0082, darkAlloy)
    for (const z of [-0.766, -0.18])
      m.oval([origin + s * 0.215, -0.742, z], [0.0083, 0.0083, 0.0083], darkAlloy, 12)
    m.tube([origin + s * 0.039, -0.742, -0.582], [origin + s * 0.039, -0.742, -0.32], 0.0069, black)
    for (const z of [-0.748, -0.623, -0.251, -0.2])
      m.oval([origin + s * 0.186, -0.741, z], [0.004, 0.003, 0.004], aluminium, 12)
  }
  return texture(gl, canvas)
}
function throttles(m, block) {
  for (const s of [-1, 1]) {
    const x = s * 0.039
    block(m, [x, 0.146, 0.008], 0.014, 0.161, 0.016, 0.004, darkAlloy)
    block(m, [x, 0.208, 0.023], 0.063, 0.055, 0.058, 0.015, rubber)
    block(m, [x, 0.213, 0.027], 0.061, 0.044, 0.053, 0.012, grey)
    for (let k = -3; k <= 3; k++)
      m.tube(
        [x - 0.025, 0.211 + k * 0.0046, 0.028],
        [x + 0.025, 0.211 + k * 0.0046, 0.028],
        0.00133,
        black,
        0.00133,
        8,
      )
    m.tube([x + s * 0.031, 0.208, 0.002], [x + s * 0.034, 0.208, 0.002], 0.018, aluminium)
    m.tube([x + s * 0.034, 0.208, 0.002], [x + s * 0.035, 0.208, 0.002], 0.018, rubber, 0)
    m.oval([x + s * 0.035, 0.208, 0.002], [0.002, 0.007, 0.007], amber, 14)
  }
}
export function citationMesh(gl, block) {
  const shell = new Shape(),
    models = []
  mainPanel(shell, block)
  surround(shell, block)
  const labels = quadrant(gl, shell, block)
  const build = (fn) => {
    const m = new Shape()
    fn(m, block)
    const part = m.build(gl)
    models.push(part)
    return (shader, p, rot = basis(0)) => {
      shader.set('offset', p)
      shader.set('rotation', modelMatrix(rot))
      part.draw()
    }
  }
  const yoke = build(horn),
    lever = build(throttles)
  const toggles = [white, red, grey].map((color, i) =>
    build((m) => {
      block(m, [0, 0, 0.008], 0.022, 0.036, 0.018, 0.004, color)
      for (let j = 0; j < 3; j++)
        m.tube(
          [-0.008, -0.012 + 0.0023 * j, 0.008],
          [0.008, -0.012 + 0.0023 * j, 0.008],
          0.00081,
          i === 0 ? stone : black,
        )
      m.tube([-0.006, 0.012, 0.008], [0.006, 0.012, 0.008], 0.001, i === 0 ? black : white)
    }),
  )
  const brake = build((m) => {
    m.tube([0, 0, -0.058], [0, 0, -0.006], 0.006, aluminium)
    block(m, [0, 0, 0], 0.056, 0.021, 0.021, 0.007, red)
    block(m, [0, 0, 0.001], 0.041, 0.005, 0.0015, 0.001, black)
  })
  const flap = build((m) => {
    m.tube([0, 0, -0.04], [0, 0, 0], 0.004, aluminium)
    block(m, [0, 0, 0.005], 0.043, 0.013, 0.026, 0.005, white)
    m.tube([-0.017, 0, 0.005], [0.017, 0, 0.005], 0.0009, grey)
  })
  const gear = build((m) => {
    m.tube([0, 0, -0.056], [0, 0, -0.009], 0.005, darkAlloy)
    m.tube([-0.013, 0, 0], [0.013, 0, 0], 0.014, rubber)
    for (const x of [-0.014, 0.014]) m.oval([x, 0, 0], [0.0012, 0.011, 0.011], aluminium, 12)
    for (const x of [-0.009, -0.003, 0.003, 0.009]) m.tube([x, 0, 0], [x + 0.002, 0, 0], 0.0143, stone)
  })
  return {
    shell: shell.build(gl),
    labels,
    switchesGL: models,
    drawCitation(shader, f) {
      const s = f.systems
      for (const x of columns) yoke(shader, at(x, 507, 201 + s.pitch * 51), basis(0, 0, s.roll * 1.41))
      lever(shader, leverPivot, basis(0, -leverAngle(f.throttle)))
      for (const [x, id] of rockers)
        toggles[id === 'master' ? 1 : id.includes('fuel') ? 2 : 0](
          shader,
          at(x, 401, 11),
          basis(0, isOn(s, id) ? -0.42 : 0.42),
        )
      brake(shader, at(737, 401, parkingZ(s)))
      flap(shader, at(822, flapY(s), 35))
      gear(shader, at(914, gearY(f), 43))
    },
  }
}
