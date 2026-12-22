// Dimensions are in faceplate units. The three-dimensional fascia, glass,
// lettering and mouse targets are all derived from the same drawing.
import { switches } from './systems.js'
import { instruments } from './fleet-systems.js'

const panels = {
  liner: {
    width: 1600,
    height: 632,
    scale: 0.00089,
    top: -0.171,
    z: -0.974,
    shift: 0.107,
    paint: ['#65778a', '#3b5065'],
    trim: [0.31, 0.39, 0.48],
    title: 'A320    •    200',
    windows: [
      ['pfd', 45, 171, 488, 316],
      ['nd', 588, 171, 436, 316],
      ['ecam', 1080, 171, 475, 316],
    ],
    dials: [],
    plaque: [30, 26, 180, 78],
    bank: [224, 22, 1347, 86, 12],
    rail: [36, 526, 1528, 88],
    stripe: 133,
  },
  twin: {
    width: 1550,
    height: 683,
    scale: 0.00079,
    top: -0.18,
    z: -0.932,
    shift: 0.051,
    paint: ['#443d38', '#211e1d'],
    trim: [0.47, 0.384, 0.284],
    title: 'KING AIR   360',
    windows: [
      ['pfd', 47, 125, 504, 298],
      ['map', 603, 125, 358, 298],
      ['turbines', 1015, 125, 487, 298],
    ],
    dials: [],
    plaque: [49, 26, 232, 59],
    bank: [309, 19, 1192, 74, 12],
    rail: [38, 506, 1474, 100],
    stripe: 468,
    annunciator: [47, 623, 1456, 43],
  },
  heli: {
    width: 1160,
    height: 776,
    scale: 0.00063,
    top: -0.181,
    z: -0.821,
    shift: -0.062,
    paint: ['#434c51', '#22262a'],
    trim: [0.24, 0.26, 0.27],
    title: 'H125   •   B3e',
    windows: [
      ['vemd', 476, 39, 347, 426],
      ['map', 868, 39, 254, 214],
      ['hover', 868, 295, 254, 170],
    ],
    dials: [
      ['kt', 124, 133, 94],
      ['att', 328, 133, 94],
      ['alt', 124, 346, 94],
      ['vs', 328, 346, 94],
    ],
    plaque: [38, 504, 189, 74],
    bank: [244, 501, 886, 139, 6],
    rail: [31, 661, 1098, 93],
    annunciator: [38, 584, 189, 54],
  },
  sail: {
    width: 1024,
    height: 792,
    scale: 0.000567,
    top: -0.162,
    z: -0.751,
    shift: 0,
    paint: ['#a29e8d', '#736e62'],
    trim: [0.64, 0.613, 0.557],
    title: 'ASK   21  B',
    windows: [
      ['glide', 357, 100, 307, 185],
      ['map', 357, 320, 307, 226],
    ],
    dials: [
      ['kmh', 177, 169, 131],
      [0, 847, 169, 131],
      ['m', 177, 436, 120],
      ['hdg', 847, 436, 120],
    ],
    plaque: [365, 21, 295, 54],
    bank: [29, 577, 966, 124, 6],
    rail: [29, 710, 966, 68],
  },
  bi: {
    width: 1224,
    height: 791,
    scale: 0.000598,
    top: -0.18,
    z: -0.813,
    shift: 0,
    paint: ['#42322d', '#201c1c'],
    trim: [0.495, 0.054, 0.046],
    title: 'PITTS   S-2C',
    dials: [
      ['kt', 150, 147, 112],
      ['att', 394, 147, 112],
      ['alt', 638, 147, 112],
      [0, 879, 147, 108],
      [5, 1095, 147, 92],
      ['vs', 150, 391, 112],
      ['hdg', 394, 391, 112],
      [1, 628, 391, 104],
      [2, 837, 391, 89],
      [4, 1036, 391, 91],
    ],
    windows: [['oil', 839, 514, 349, 70]],
    plaque: [38, 530, 186, 56],
    annunciator: [245, 530, 556, 56],
    bank: [27, 604, 1170, 78, 12],
    rail: [36, 691, 1152, 83],
  },
  extra: {
    width: 1272,
    height: 766,
    scale: 0.000607,
    top: -0.174,
    z: -0.826,
    shift: 0,
    paint: ['#353941', '#181b1d'],
    trim: [0.195, 0.212, 0.25],
    title: 'EXTRA   330LX',
    windows: [
      ['pfd', 359, 102, 554, 328],
      ['engine', 967, 90, 260, 354],
    ],
    dials: [
      [5, 179, 146, 111],
      ['kt', 179, 392, 111],
    ],
    plaque: [351, 18, 270, 58],
    annunciator: [643, 20, 573, 50],
    bank: [37, 541, 1198, 88, 12],
    rail: [34, 652, 1204, 91],
    stripe: 516,
    readout: [360, 465, 863, 41],
  },
}
export const fleetPanel = (id) => panels[id]
export function at(panel, x, y, depth = 0) {
  return [
    panel.shift + (x - panel.width / 2) * panel.scale,
    panel.top - y * panel.scale,
    panel.z + depth,
  ]
}
export function fleetLens(p, aspect, focus) {
  const depth = -p.z,
    half = p.width * p.scale * 0.5,
    mid = p.top - p.height * p.scale * 0.5
  const dist = Math.hypot(depth, mid, p.shift)
  const close = Math.max((0.61 * p.height * p.scale) / dist, (1.25 * half) / (aspect * dist))
  return {
    yaw: Math.atan2(p.shift + (p === panels.sail ? 0 : 0.022), depth) * focus,
    pitch:
      -0.148 * (1 - focus) +
      Math.atan2(mid + (p.height > 680 ? 0.025 : 0), Math.hypot(depth, p.shift)) * focus,
    tan: 0.598 * (1 - focus) + close * focus,
  }
}
export function fleetControls(f, controls = instruments(f).controls) {
  const s = f.systems,
    p = panels[f.spec.id]
  const standard = switches
    .filter(([id]) => s.has(id))
    .map(([id, label, hint, key]) => {
      const active = !!s.active(id, f)
      const value =
        id === 'gear'
          ? Math.abs(+f.gear - f.gearPos) > 0.05
            ? '...'
            : active
              ? 'DN'
              : 'UP'
          : id === 'flaps'
            ? String(f.flaps)
            : id === 'engine' && active
              ? s.running
                ? 'RUN'
                : 'START'
              : active
                ? 'ON'
                : 'OFF'
      return {
        id,
        label,
        hint,
        key,
        value,
        active,
        warn: (id === 'parking' && active) || (id === 'engine' && active && !s.running),
      }
    })
  if (p.windows.some(([type]) => type === 'map' || type === 'nd'))
    standard.push({
      id: 'range',
      label: 'RANGE',
      value: String(s.mapZoom),
      hint: '',
      key: '',
      active: false,
      warn: false,
    })
  const grid = ([x, y, w, h, cols], buttons, rail) => {
    cols ??= buttons.length
    const dx = w / cols,
      dy = h / Math.ceil(buttons.length / cols)
    return buttons.map((b, i) => ({
      ...b,
      x: x + ((i % cols) + 0.5) * dx,
      y: y + (Math.floor(i / cols) + 0.5) * dy,
      w: dx - 6,
      h: dy - 6,
      rail,
      rotary: !!s.wheelAction(b.id, -1),
    }))
  }
  return [...grid(p.bank, controls, false), ...grid(p.rail, standard, true)]
}
export function hardware(p, b) {
  const r = Math.min(b.w * 0.13, b.h * (b.rotary ? 0.208 : 0.19))
  return { point: at(p, b.x - b.w * 0.315, b.y + b.h * 0.145, 0.008), radius: r * p.scale }
}
// Power grip is slightly closer to the seat than the fascia. It moves
// through an arc, so the hit zone follows the handle at either end stop.
export function powerGrip(p, t) {
  return at(p, p.width + 72, p.height - 89 - 228 * t, 0.095 - 0.031 * Math.cos(t * Math.PI))
}
export function pickFleet(head, ray, f) {
  const p = panels[f.spec.id]
  /** @param {ArrayLike<number>} pt @param {number} w @param {number} h */
  const hits = (pt, w, h) => {
    const [x, y, z] = [pt[0], pt[1], pt[2]]
    const k = (z - head[2]) / ray[2]
    return k > 0 && Math.abs(head[0] + ray[0] * k - x) <= w && Math.abs(head[1] + ray[1] * k - y) <= h
  }
  if (f.systems.capacity && hits(powerGrip(p, f.throttle), 0.046, 0.043)) return 'powerLever'
  for (const b of fleetControls(f)) {
    if (b.rail || b.rotary) {
      const { point, radius } = hardware(p, b)
      // Include the end of the lever even when its shaft is foreshortened.
      const grip = [
        point[0],
        point[1] + (b.rotary ? 0 : b.active ? radius : -radius),
        point[2] + radius * (b.rotary ? 0.78 : 1.49),
      ]
      if (hits(grip, radius, radius)) return b.id
    }
    if (hits(at(p, b.x, b.y, 0.008), (b.w + 3) * p.scale * 0.5, (b.h + 3) * p.scale * 0.5)) return b.id
  }
  return null
}
