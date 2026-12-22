import { texture } from '../engine/gl.js'
import { Shape } from './aircraft.js'
import { tbmScreens } from './tbm.js'
import { add } from '../engine/math.js'
const dark = [0.049, 0.054, 0.063],
  graphite = [0.095, 0.106, 0.121],
  steel = [0.52, 0.56, 0.61, 3],
  warm = [0.684, 0.51, 0.347],
  rubber = [0.025, 0.028, 0.032],
  red = [0.774, 0.036, 0.047]
const round = (shape, o, r, d, mat) => {
  const rear = add(o, [0, 0, -d])
  shape.tube(rear, o, r, mat, r, 28)
  shape.tube(o, add(o, [0, 0, 0.0002]), r, mat, 0, 28)
}
function knob(shape, p) {
  round(shape, p, 0.014, 0.011, steel)
  round(shape, add(p, [0, 0, 0.009]), 0.0128, 0.009, rubber)
  round(shape, add(p, [0, 0, 0.016]), 0.008, 0.009, graphite)
  for (let i = 0; i < 18; i++) {
    const a = (i * Math.PI) / 9,
      offset = [0.0127 * Math.cos(a), 0.0127 * Math.sin(a), 0.001]
    shape.tube(add(p, offset), add(p, add(offset, [0, 0, 0.007])), 0.00075, graphite, 0.00075, 5)
  }
  shape.tube(add(p, [0, 0.003, 0.016]), add(p, [0, 0.007, 0.016]), 0.0009, steel)
}
// Painted legends use the same metre coordinates as the switches. The
// console has a separate static texture, the instrument screens update live.
function pedestalMaterial(gl) {
  const canvas = document.createElement('canvas')
  canvas.width = 584
  canvas.height = 812
  const c = canvas.getContext('2d')
  const g = c.createLinearGradient(0, 0, 584, 0)
  for (const [k, col] of /** @type {Array<[number, string]>} */ ([
    [0, '#171a20'],
    [0.14, '#36393e'],
    [0.5, '#27292d'],
    [0.86, '#36393e'],
    [1, '#171a20'],
  ]))
    g.addColorStop(k, col)
  c.fillStyle = g
  c.fillRect(0, 0, 584, 812)
  c.translate(292, 0)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const label = (s, x, y, size = 23, colour = '#e5e9ed') => {
    c.fillStyle = colour
    c.font = '650 ' + size + 'px Arial'
    c.fillText(s, x, y)
  }
  const frame = (x, y, w, h, col = '#8b959f') => {
    c.strokeStyle = col
    c.lineWidth = 2
    c.beginPath()
    c.roundRect(x, y, w, h, 11)
    c.stroke()
  }
  frame(-270, 20, 540, 768)
  frame(-245, 124, 490, 482, '#677179')
  label('P O W E R', 0, 66, 24)
  for (const s of [-1, 1]) {
    label('MAX', s * 184, 161, 21)
    label('50', s * 201, 357, 20)
    label('IDLE', s * 192, 552, 21, '#ffce90')
  }
  for (const s of [-1, 1]) frame(s * 129 - 116, 626, 232, 137)
  label('PARK', -126, 651, 22)
  label('FLAPS', 126, 651, 22)
  return texture(gl, canvas)
}
export function dash960(shape, panelPoint, plinth) {
  for (const x of tbmScreens) {
    for (const side of [-1, 1]) {
      plinth(shape, panelPoint(x + side * 218.5, 184, 0.011), 0.014, 0.245, 0.018, 0.004, graphite)
      plinth(shape, panelPoint(x, 181 + side * 127, 0.009), 0.369, 0.008, 0.018, 0.003, graphite)
      shape.tube(
        panelPoint(x + side * 210, 59, 0.0098),
        panelPoint(x + side * 210, 304, 0.0098),
        0.00081,
        steel,
      )
      for (const y of [63, 298])
        round(shape, panelPoint(x + side * 218, y, 0.012), 0.00285, 0.004, steel)
      for (let i = 0; i < 9; i++) {
        const y = 110 + i * 10
        plinth(shape, panelPoint(x + side * 218, y, 0.0111), 0.008, 0.0026, 0.003, 0.001, rubber)
      }
      if (x !== 720) knob(shape, panelPoint(x + side * 209, 329, 0.016))
    }
  }
  for (const x of [-0.402, 0.402]) {
    // Slide collars and pedestals, centred on the two primary displays.
    round(shape, [x, -0.678, -0.764], 0.067, 0.074, dark)
    round(shape, [x, -0.678, -0.751], 0.051, 0.014, steel)
    round(shape, [x, -0.678, -0.743], 0.046, 0.014, graphite)
    shape.tube([x, -0.678, -0.744], [x, -0.678, -0.564], 0.029, steel, 0.029, 28)
  }
  // Quadrant, longitudinal gate, throttle detents and edge fasteners.
  plinth(shape, [0, -0.802, -0.253], 0.332, 0.19, 0.424, 0.031, dark)
  shape.surface(
    1,
    1,
    (u, v) => [(u - 0.5) * 0.292, -0.704, -0.667 + 0.406 * v],
    [1, 1, 1, 4],
    (u, v) => [u * 2048, v * 2048],
  )
  for (const s of [-1, 1]) {
    plinth(shape, [s * 0.064, -0.701, -0.287], 0.072, 0.015, 0.04, 0.007, rubber)
    plinth(shape, [s * 0.064, -0.692, -0.289], 0.056, 0.014, 0.032, 0.005, s < 0 ? red : steel)
    for (let k = -3; k <= 3; k++)
      shape.tube(
        [s * 0.064 + 0.006 * k, -0.684, -0.292],
        [s * 0.064 + 0.006 * k, -0.684, -0.317],
        0.0009,
        s < 0 ? rubber : graphite,
      )
    shape.tube([0.146 * s, -0.707, -0.268], [0.146 * s, -0.707, -0.636], 0.008, steel)
    shape.tube([0.032 * s, -0.699, -0.383], [0.032 * s, -0.699, -0.597], 0.006, graphite)
    for (let j = 0; j < 11; j++) {
      const z = -0.39 - 0.0196 * j
      shape.tube(
        [s * 0.044, -0.698, z],
        [s * (j % 5 ? 0.057 : 0.078), -0.698, z],
        0.0016,
        j === 0 ? warm : steel,
      )
    }
    for (const z of [-0.278, -0.626])
      shape.oval([s * 0.128, -0.698, z], [0.004, 0.004, 0.004], steel, 10)
    // Footwell pedals with a perforated rubber tread.
    for (const k of [-1, 1]) {
      const x = s * 0.397 + k * 0.093
      plinth(shape, [x, -0.903, -0.65], 0.111, 0.127, 0.018, 0.009, graphite)
      for (let j = 0; j < 6; j++)
        shape.tube(
          [x - 0.048, -0.946 + j * 0.017, -0.645],
          [x + 0.048, -0.946 + j * 0.017, -0.645],
          0.0036,
          rubber,
        )
    }
  }
  shape.surface(1, 1, (u, v) => [(u - 0.5) * 0.054, -0.697, -0.607 + 0.246 * v], rubber)
}
export function controls960(gl, plinth) {
  const yoke = new Shape(),
    lever = new Shape()
  round(yoke, [0, 0, 0.009], 0.036, 0.106, graphite)
  round(yoke, [0, 0, 0.014], 0.028, 0.006, steel)
  round(yoke, [0, 0, 0.018], 0.024, 0.005, dark)
  for (const s of [-1, 1]) {
    yoke.tube([0.002 * s, 0.009, 0.019], [0.014 * s, -0.005, 0.019], 0.0018, steel)
    yoke.tube([0, -0.002, 0.019], [0.009 * s, -0.01, 0.019], 0.0015, warm)
    const path = [
      [0.025, 0, 0],
      [0.075, -0.014, 0.007],
      [0.124, 0.006, 0.009],
      [0.146, 0.037, 0.015],
      [0.15, 0.128, 0.036],
      [0.143, 0.148, 0.037],
    ]
    for (let j = 0; j < path.length - 1; j++) {
      const a = path[j].slice(),
        b = path[j + 1].slice()
      a[0] *= s
      b[0] *= s
      const radius = j === 3 ? 0.021 : 0.016
      yoke.tube(a, b, radius, j < 3 ? graphite : dark, radius, 24)
      yoke.oval(b, [radius, radius, radius], j < 3 ? graphite : dark, 16)
      if (j < 3)
        yoke.tube(add(a, [0, 0.002, 0.015]), add(b, [0, 0.002, 0.015]), 0.0031, steel, 0.003, 10)
    }
    for (let k = 0; k < 9; k++) {
      const y = 0.045 + 0.008 * k
      yoke.oval([s * 0.15, y, 0.016 + k * 0.0019], [0.022, 0.005, 0.021], rubber, 12)
    }
    plinth(yoke, [s * 0.137, 0.149, 0.062], 0.061, 0.044, 0.039, 0.012, graphite)
    round(yoke, [s * 0.146, 0.149, 0.065], 0.008, 0.005, s < 0 ? red : steel)
    plinth(yoke, [s * 0.123, 0.15, 0.067], 0.013, 0.023, 0.012, 0.003, rubber)
    for (let q = 0; q < 4; q++)
      yoke.tube(
        [s * 0.118, 0.143 + q * 0.005, 0.067],
        [s * 0.127, 0.143 + q * 0.005, 0.067],
        0.00076,
        steel,
      )
  }
  plinth(lever, [0, 0.081, 0.008], 0.021, 0.158, 0.016, 0.005, steel)
  lever.tube([-0.061, 0.157, 0], [0.061, 0.157, 0], 0.029, dark, 0.029, 32)
  for (const s of [-1, 1]) {
    lever.oval([s * 0.059, 0.157, 0], [0.016, 0.03, 0.03], graphite, 16)
    lever.tube([s * 0.057, 0.157, 0], [s * 0.061, 0.157, 0], 0.03, steel, 0.03, 32)
    lever.oval([s * 0.073, 0.157, 0], [0.003, 0.012, 0.012], s < 0 ? red : rubber, 16)
  }
  for (let j = 0; j < 15; j++) {
    const x = (j - 7) * 0.007
    lever.tube([x, 0.157, 0], [x + 0.002, 0.157, 0], 0.0297, graphite, 0.0297, 24)
  }
  return { yoke: yoke.build(gl), lever: lever.build(gl), labels: pedestalMaterial(gl) }
}
