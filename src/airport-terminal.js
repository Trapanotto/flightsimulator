// Hand-authored scenery for the two playable aprons. Coordinates in metres,
// x parallel to the runway, z towards the stand. These are game buildings.
export const terminals = {
  LSZH: {
    side: -369.4,
    elevation: 424,
    tower: [68, -20, 32, 7.5],
    board: [4.5, 4.17, 5.8],
    blocks: [
      ['Hangar 05', -35.5, -18.5, 12.9, 40, 36],
      ['Empfang', 0, -12.6, 9.45, 32, 25.55],
      ['Vordach', 0, 1.96, 0.34, 32.9, 4.21, 4.1],
      ['Bürotrakt', 35.5, -16, 12.8, 39, 32],
      ['Verbindung', 59.6, -20, 6.8, 9, 8],
    ],
  },
  LSZS: {
    side: -122.5,
    elevation: 1707,
    tower: [19.5, -7, 11.2, 4.3],
    board: [4.03, 3.33, 4.1],
    blocks: [
      ['Hangar Samedan', -33, -12.5, 10.1, 36, 25],
      ['Empfang Samedan', 0, -8, 8.3, 30, 16],
      ['Vordach', 0, 1.55, 0.38, 30.6, 3.4, 3.61],
      ['Flugbetrieb', 35, -9, 7, 24, 18],
    ],
  },
}

export function terminalSolids(code) {
  const {
    tower: [x, z, h, r],
    blocks,
    board: [by, bz, bw],
  } = terminals[code]
  return [
    ...blocks,
    ['Einparkhilfe', 0, bz, bw * 0.235, bw, 0.23, by - bw * 0.1175],
    ['Turmschaft', x, z, h, r * 1.13, r * 1.13],
    ['Kanzel', x, z, r * 0.89, r * 2, r * 2, h],
    ['Funkmast', x, z, r * 0.88, 0.26, 0.26, h + r * 0.89],
  ]
}

export function dockMessage(code, guide) {
  const stand = code === 'LSZS' ? 'S5' : 'E5'
  if (!guide?.incoming) return [stand, code, 'idle']
  const { mode, remaining } = guide
  if (mode === 'stop') return [stand, 'STOP', mode]
  return [stand, (remaining < 10 ? remaining.toFixed(1) : Math.round(remaining)) + ' m', mode]
}

// A single reusable panel. Upload only on a change of direction, gate or
// distance readout, using the same target as the marshaller.
export function drawDockPanel(c, stand, message, mode) {
  const colour = mode === 'stop' ? '#ff4032' : mode === 'ahead' ? '#58ff9b' : '#ffcc3d'
  c.fillStyle = '#0b120f'
  c.fillRect(0, 0, 512, 128)
  c.fillStyle = '#ffd035'
  c.fillRect(5, 5, 132, 118)
  c.fillStyle = '#141a19'
  c.font = '900 84px Arial'
  c.textBaseline = 'middle'
  c.textAlign = 'center'
  c.fillText(stand, 71, 69, 116)
  c.fillStyle = colour
  c.shadowColor = colour
  c.shadowBlur = 7
  const arrow = !['idle', 'stop'].includes(mode)
  c.font = 'bold 90px Arial'
  c.fillText(message, arrow ? 383 : 325, 70, arrow ? 239 : 325)
  if (arrow) {
    c.save()
    c.translate(202, 64)
    c.rotate(mode === 'left' ? -Math.PI / 2 : mode === 'right' ? Math.PI / 2 : 0)
    c.beginPath()
    for (const [x, y] of [
      [0, -49],
      [42, -5],
      [24, -5],
      [24, 4],
      [10, 4],
      [10, 46],
      [-10, 46],
      [-10, 4],
      [-24, 4],
      [-24, -5],
      [-42, -5],
    ])
      c.lineTo(x, y)
    c.fill()
    c.restore()
  }
  c.shadowBlur = 0
}

// A faceted cab with outward-leaning panes, flared soffit, perimeter walk,
// independent glazing and rails. Scale differs by location.
export function tower(
  code,
  { g, box, bar, steel, zinc, frame, black, window, white, red, concrete, strip, wood },
) {
  const [x, z, h, r] = terminals[code].tower
  const alpine = code === 'LSZS'
  if (!alpine) {
    box(59.5, 3, -20, 9, 7.6, 8, frame)
    box(59.5, 3.7, -15.94, 8.9, 4, 0.13, window)
    for (let i = 0; i < 7; i++) box(55.35 + i * 1.41, 3.74, -15.77, 0.12, 4, 0.23, steel)
    box(59.5, 6.88, -20, 9.3, 0.15, 8.6, zinc)
  }
  box(x, h * 0.5 - 1.1, z, r * 1.13, h + 2.2, r * 1.13, alpine ? wood : concrete)
  for (const sign of [-1, 1]) {
    for (let i = -2; i <= 2; i++) {
      box(x + r * 0.573 * sign, h * 0.5, z + i * r * 0.196, 0.19, h, r * 0.052, frame)
      box(x + i * r * 0.196, h * 0.5, z + r * 0.573 * sign, r * 0.052, h, 0.19, frame)
    }
    box(x, h * 0.475, z + r * 0.588 * sign, r * 0.39, h * 0.95, 0.127, window)
    for (let y = 0.49; y < h - 0.2; y += 1.95)
      box(x, y, z + r * 0.605 * sign, r * 0.41, 0.097, 0.16, steel)
  }
  const sides = alpine ? 8 : 12
  const pole = (rad, y, angle) => [
    x + r * rad * Math.sin(angle),
    h + y * r,
    z + r * rad * Math.cos(angle),
  ]
  const ring = (radius, y, top, y2, mat) =>
    g.tube(pole(0, y, 0), pole(0, y2, 0), r * radius, mat, r * top, sides)
  ring(0.55, -0.29, 0.99, 0.045, zinc)
  ring(0.99, 0.045, 1.04, 0.065, frame)
  ring(1.04, 0.065, 1.04, 0.118, white)
  ring(1.04, 0.118, 0.001, 0.12, frame)
  ring(0.79, 0.12, 0.79, 0.28, alpine ? wood : steel)
  ring(0.79, 0.28, 0.82, 0.305, black)
  ring(0.66, 0.28, 0.66, 0.75, window)
  ring(0.99, 0.72, 0.001, 0.721, black)
  ring(1, 0.721, 1, 0.753, strip)
  ring(1, 0.753, 1.02, 0.866, frame)
  ring(1.02, 0.866, 0.001, 0.88, zinc)
  for (let i = 0; i < sides; i++) {
    const a = (i * Math.PI * 2) / sides,
      b = ((i + 1) * Math.PI * 2) / sides
    // Match tube's local basis, whose seam starts along -z.
    const loc = (u, v) => {
      const ra = 0.82 + 0.135 * v,
        y = 0.31 + 0.41 * v
      const start = pole(ra, y, a),
        end = pole(ra, y, b)
      return start.map((p, k) => p + u * (end[k] - p))
    }
    g.surface(1, 1, loc, window)
    bar(loc(0, 0), loc(0, 1), 0.069, black)
    if (!alpine) bar(loc(0.5, 0), loc(0.5, 1), 0.05, frame)
    bar(pole(0.981, 0.109, a), pole(0.981, 0.118 + 1.03 / r, a), 0.033, steel)
    for (const k of [0.54, 1.03])
      bar(pole(0.981, 0.118 + k / r, a), pole(0.981, 0.118 + k / r, b), 0.028, steel)
    if (i % 3 === 1) g.oval(pole(0.971, 0.91, a), [0.102, 0.12, 0.102], red, 8)
    if (i % 2 === 0) {
      bar(pole(0.78, 0.877, a), pole(0.78, 1.15, a), 0.05, steel)
      bar(pole(0.78, 1.15, a), pole(0.78, 1.42, a), 0.028, white)
    }
  }
  bar(pole(0, 0.845, 0), pole(0, 1.764, 0), 0.113, steel)
  for (const d of [1.12, 1.39, 1.62]) bar(pole(0, d, 0), pole(0, d + 0.078, 0), 0.12, red)
  g.oval(pole(0, 1.767, 0), [0.145, 0.176, 0.145], red, 10)
  // Rotation of the light cone is simulated in the fragment shader.
  const base = pole(-0.42, 0.91, 1.5)
  bar(base, [base[0], base[1] + 0.6, base[2]], 0.135, frame)
  box(base[0], base[1] + 0.74, base[2], 0.38, 0.38, 0.38, [1, 0.96, 0.81, 14])
}

export function engadin({
  g,
  box,
  bar,
  sheet,
  label,
  windows,
  frame,
  steel,
  black,
  zinc,
  white,
  concrete,
  wood,
  glass,
  warm,
  window,
  inside,
  red,
  strip,
  panel,
  slate,
  twenty,
}) {
  // The hall sits between the corrugated hangar and the tower. Low stone
  // plinth, larch ribs, alpine eaves and glass atrium establish its silhouette.
  box(-2, -1.61, -10, 101, 3.68, 29, concrete)
  for (let j = 0; j < 3; j++) box(0, 0.17 - 0.105 * j, 4.48 + j * 0.32, 30, 0.105, 0.64, slate)
  box(0, 3.8, -10.4, 30, 7.6, 11, inside)
  box(0, 0.31, -2.26, 30, 0.19, 5.46, slate)
  box(0, 3.64, -0.98, 30.8, 0.28, 8.42, wood)
  box(0, 3.84, -0.98, 30.96, 0.17, 8.5, frame)
  box(0, 3.74, 3.227, 30.8, 0.045, 0.028, strip)
  box(0, 7.7, -2.8, 31, 0.31, 7.8, wood)
  for (const s of [-1, 1]) {
    box(14.84 * s, 4, -2.25, 0.35, 7.45, 5.66, wood)
    box(14.77 * s, 1.4, -2.31, 0.59, 2.21, 5.81, slate)
    box(14.64 * s, 2.05, 0.18, 0.471, 3.4, 0.76, zinc)
    box(7.51 * s, 1.31, -3.33, 5.69, 1.68, 1.12, wood)
    box(7.51 * s, 2.17, -3.33, 5.94, 0.12, 1.38, white)
    box(7.51 * s, 2.42, -3.33, 0.63, 0.43, 0.06, black)
    bar([s * 0.19, 1.36, 0.18], [s * 0.19, 2.21, 0.18], 0.032, steel)
  }
  for (const y of [0.43, 3.95]) {
    for (let j = -6; j <= 6; j++) {
      const x = j * 2.26
      box(x, y + 1.61, -4.77, 2.2, 3.38, 0.21, j % 3 === 1 ? wood : inside)
      box(x, y + 2.97, -4.59, 2.12, 0.04, 0.095, warm)
      if (j % 2 === 0) {
        bar([x, y + 2.48, -2.12], [x, y + 3.56, -2.12], 0.018, black)
        g.oval([x, y + 2.43, -2.12], [0.19, 0.26, 0.19], warm, 10)
      }
      if (y > 1) {
        box(x, y + 0.22, -2.45, 1.93, 0.44, 0.93, slate)
        box(x, y + 0.633, -2.89, 1.93, 0.54, 0.22, wood)
      }
    }
    sheet(0, y + 1.61, 0, 29.45, 3.22, glass, windows)
    box(0, y + 2.54, 0.068, 29.5, 0.082, 0.16, frame)
  }
  for (let j = -7; j <= 7; j++) {
    const x = j * 2
    box(x, 3.97, 0.08, 0.087, 7.17, 0.172, frame)
    if (j % 2 !== 0) {
      box(x, 5.8, 0.3, 0.18, 3.78, 0.73, wood)
      bar([x, 0.26, 2.68], [x, 3.7, 2.68], 0.12, wood)
      for (const s of [-1, 1]) bar([x, 2.32, 2.68], [x + s * 1.12, 3.51, 2.68], 0.073, wood)
      box(x, 0.52, 2.68, 0.41, 0.58, 0.41, slate)
    } else box(x, 3.49, 2.76, 0.73, 0.04, 0.12, warm)
  }
  box(0, 7.52, 1.16, 30.6, 1.696, 1.45, frame)
  label(0.77, 7.49, 1.936, 24.6, 1.26, [0, 0, 2048, 159])
  box(-13.42, 7.51, 1.921, 1.24, 1.24, 0.1, red)
  for (const w of [0.27, 0.9]) box(-13.42, 7.51, 2.01, w, 1.17 - w, 0.084, [1, 1, 1, 15])
  box(0, 8.42, -6.97, 31.16, 0.26, 18.44, steel)
  box(0, 8.584, -6.97, 31.26, 0.112, 18.54, frame)
  box(0, 8.319, 2.248, 30.96, 0.06, 0.041, warm)
  for (let i = -4; i <= 4; i++)
    for (let j = 0; j < 3; j++) {
      box(i * 3.13, 8.739, -3.31 - j * 3.22, 3.08, 0.19, 3.12, panel)
    }
  // Hangar concertina doors under two folded, pitched roof sheets.
  box(-33, 4.31, -12.7, 36, 8.81, 24.7, frame)
  for (const side of [-1, 1]) {
    const peak = (u, v) => [-33 + side * 18.48 * u, 11.31 - 2.41 * u, 1.35 - v * 27.11]
    g.surface(1, 1, peak, zinc)
    for (const dz of [-25.11, 0.19])
      g.surface(1, 1, (u, v) => [-33 + side * 18 * u, 8.4 + v * (2.85 - 2.37 * u), dz], wood)
    bar(peak(0, 0), peak(1, 0), 0.149, steel)
    for (let i = 0; i < 9; i++) {
      const u = (i + 0.5) / 9
      bar(peak(u, 0), peak(u, 1), 0.059, frame)
    }
  }
  box(-33, 8.435, 0.12, 36, 0.34, 0.85, steel)
  box(-33, 8.363, 0.564, 36, 0.052, 0.05, strip)
  label(-33, 9.85, 0.21, 11.2, 1.1, [0, 161, 1024, 146])
  for (let i = 0; i < 12; i++) {
    const x = -49.445 + 2.99 * i
    box(x, 4.39, -0.19, 2.944, 7.74, 0.57, zinc)
    box(x, 4.68, 0.139, 2.91, 1.33, 0.095, frame)
    for (const s of [-1, 1]) sheet(x + s * 0.71, 4.68, 0.204, 1.32, 1.13, window)
    box(x - 1.424, 4.384, 0.171, 0.094, 7.676, 0.241, frame)
    box(x, 0.56, 0.146, 2.93, 0.227, 0.12, black)
    if (i % 3 === 0) box(x, 8.232, 0.449, 1.27, 0.1, 0.17, warm)
  }
  // Service bays and illuminated door markers.
  box(35, 3.44, -9.22, 24, 6.86, 17.7, wood)
  box(35, 6.93, -8.98, 24.46, 0.34, 19.57, zinc)
  label(35, 5.927, -0.327, 11.31, 1.009, [1024, 161, 1024, 146])
  for (const x of [26.2, 32, 37.8, 43.6]) {
    box(x, 2.74, -0.27, 5.47, 4.87, 0.42, frame)
    for (let i = 0; i < 8; i++)
      box(x, 0.625 + i * 0.592, 0.008, 5.21, 0.552, 0.17, i === 4 ? window : zinc)
    box(x, 5.204, 0.112, 5.38, 0.054, 0.09, twenty)
    box(x, 6.71, 0.66, 1.21, 0.112, 0.132, warm)
  }
}
