import { PI, add, mul, sub } from '../engine/math.js'
const powder = [0.775, 0.79, 0.802],
  black = [0.047, 0.051, 0.06],
  steel = [0.274, 0.293, 0.322],
  sleeve = [0.68, 0.73, 0.78, 3]
const seal = [0.092, 0.107, 0.124]
const bolt = [0.42, 0.441, 0.463, 10],
  hub = [0.794, 0.793, 0.77, 10],
  tire = [0.076, 0.078, 0.084, 9],
  dark = [0.086, 0.096, 0.113, 10]
const painted = [0.963, 0.74, 0.293, 10]
// Radius, lateral offset, distance behind the reference point, nose wheel
// radius. Approximate visual proportions in metres for the game.
const layouts = {
  falcon: [0.292, 1.56, 0.387, 0.217],
  liner: [0.584, 3.764, 1.687, 0.385],
  twin: [0.349, 2.92, 0.59, 0.261],
  jet: [0.305, 1.71, 0.68, 0.214],
  sport: [0.255, 1.136, 0.325, 0.203],
  bi: [0.218, 0.795, -0.616, 0.097],
  extra: [0.223, 0.851, -0.67, 0.089],
  sail: [0.178, 0, 0.136, 0.078],
}
export function gearLayout(a) {
  const [r, x, z, nose] = layouts[a.id] ?? [0.18, 0, 0, 0.14]
  return { r, x, z, nose, center: [x, -a.clearance + r, z] }
}

// Closed, revolved sections. Only the rotating parts store axle-relative
// offsets in their UV attribute, leaving calipers, hoses and forks stationary.
function wheel(g, center, r, dual, outer) {
  const start = g.v.length
  const p = (x, y, z) => add(center, mul([x, y, z], r))
  const spin = (profile, mat, n = 56) => {
    g.surface(
      n,
      profile.length - 1,
      (u, v) => {
        const j = Math.min(profile.length - 2, Math.floor(v * (profile.length - 1)))
        const f = v * (profile.length - 1) - j
        const [x, rr] = profile[j].map((a, k) => a + (profile[j + 1][k] - a) * f)
        return p(x, rr * Math.sin(u * PI * 2), rr * Math.cos(u * PI * 2))
      },
      mat,
    )
  }
  const shoulder = [
    [0.267, 0.472],
    [0.291, 0.525],
    [0.323, 0.612],
    [0.325, 0.701],
    [0.312, 0.776],
    [0.293, 0.853],
    [0.26, 0.931],
    [0.223, 0.974],
    [0.188, 0.993],
  ]
  const grooves = []
  for (const x of [-0.128, -0.044, 0.044, 0.128])
    grooves.push([x - 0.016, 1], [x - 0.009, 0.976], [x + 0.009, 0.976], [x + 0.016, 1])
  spin([...shoulder.map(([x, y]) => [-x, y]), ...grooves, ...shoulder.slice().reverse()], tire)
  spin(
    [
      [-0.28, 0.485],
      [0.28, 0.485],
    ],
    hub,
    36,
  )
  for (const b of [-1, 1]) {
    const rim = (profile) => profile.map(([x, y]) => [x * b, y])
    spin(
      rim([
        [0.26, 0.497],
        [0.297, 0.488],
        [0.302, 0.453],
        [0.29, 0.427],
        [0.208, 0.399],
        [0.16, 0.224],
        [0.238, 0.175],
        [0.25, 0.115],
        [0.25, 0],
      ]),
      hub,
      40,
    )
    spin(
      rim([
        [0.262, 0.418],
        [0.261, 0.407],
        [0.23, 0.388],
      ]),
      bolt,
      36,
    )
    spin(
      rim([
        [0.246, 0.132],
        [0.292, 0.121],
        [0.326, 0.087],
        [0.332, 0],
      ]),
      bolt,
      28,
    )
    if (b !== outer && outer) continue
    for (let i = 0; i < 10; i++) {
      const radial = (x, k, a) => p(x * b, k * Math.sin(a), k * Math.cos(a))
      const t = PI * 0.2 * i
      g.oval(radial(0.198, 0.318, t), mul([0.023, 0.055, 0.055], r), dark, 12)
      g.tube(
        radial(0.192, 0.214, t + 0.157),
        radial(0.236, 0.214, t + 0.157),
        0.025 * r,
        bolt,
        0.024 * r,
        6,
      )
      g.oval(radial(0.239, 0.214, t + 0.157), mul([0.009, 0.02, 0.02], r), bolt, 8)
    }
    g.tube(p(0.237 * b, 0.383, 0.011), p(0.302 * b, 0.35, 0.011), 0.016 * r, dark)
    g.tube(p(0.316 * b, -0.572, 0.064), p(0.329 * b, -0.658, 0.064), 0.011 * r, painted)
    spin(
      rim([
        [0.322, 0.617],
        [0.326, 0.632],
        [0.326, 0.645],
      ]),
      [0.048, 0.049, 0.051, 9],
      40,
    )
  }
  for (let i = start; i < g.v.length; i += 12) {
    g.v[i + 10] = g.v[i + 1] - center[1]
    g.v[i + 11] = g.v[i + 2] - center[2]
  }
  if (!outer || dual) return
  g.tube(p(-outer * 0.31, 0, 0), p(-outer * 0.38, 0, 0), r * 0.419, steel, r * 0.419, 36)
  g.oval(p(-outer * 0.353, 0.213, 0.224), mul([0.072, 0.172, 0.146], r), seal, 16)
}

function strut(g, top, axle, r, b, front) {
  const between = (t) => add(top, mul(sub(axle, top), t))
  const d = r * (front ? 0.168 : 0.19)
  const arc = (start, end, r1, material, r2 = r1) =>
    g.tube(between(start), between(end), r1 * d, material, r2 * d, 18)
  arc(0, 0.6, 1.21, powder, 1.035)
  arc(0.53, 0.613, 1.27, steel)
  arc(0.6, 0.901, 0.84, sleeve)
  arc(0.6, 0.635, 0.947, seal)
  arc(0.844, 1, 1.01, powder, 1.32)
  arc(0.825, 0.875, 1.17, steel)
  arc(0.25, 0.279, 1.095, steel)
  const pin = (point) => {
    g.tube(add(point, [-1.4 * d, 0, 0]), add(point, [1.4 * d, 0, 0]), d * 0.52, steel)
    for (const side of [-1, 1])
      g.oval(add(point, [side * 1.41 * d, 0, 0]), [d * 0.132, d * 0.411, d * 0.411], sleeve, 12)
  }
  const knee = add(between(0.705), [0, 0, d * 2.48])
  for (const t of [0.54, 0.88]) {
    g.tube(between(t), knee, 0.49 * d, powder, 0.293 * d)
    pin(between(t))
  }
  pin(knee)
  // The brake line bows around the sliding piston.
  let prior
  for (let i = 0; i <= 14; i++) {
    const t = 0.17 + (0.815 * i) / 14
    const p = add(between(t), [
      b * 1.29 * d,
      0,
      -d * (0.46 + 1.71 * Math.exp(-((t - 0.71) ** 2) / 0.022)),
    ])
    if (prior) g.tube(prior, p, d * 0.136, black, d * 0.136, 7)
    prior = p
  }
}

export function runningGear(g, a) {
  const { r, x, z, nose } = gearLayout(a)
  const big = a.id === 'liner',
    tail = a.id === 'extra' || a.id === 'bi'
  const s = a.length * 0.1
  if (a.id === 'sail') {
    wheel(g, [0, r - a.clearance, z], r, false, 0)
    wheel(g, [0, 0.032, 3.97 * s], nose, false, 0)
    return
  }
  for (const b of [-1, 1]) {
    const y = r - a.clearance
    const axle = [b * x, y, z]
    const leg = add(axle, [big ? 0 : -b * 0.425 * r, 0, 0])
    const top = [b * (a.retract ? x * 0.86 : 0.396 * s), s * -0.334, z - 0.13 * s]
    strut(g, top, leg, r, b, false)
    const brace = add(top, [-b * x * 0.38, 0, -s * 0.264])
    const hinge = add(top, mul(sub(leg, top), 0.449))
    g.tube(brace, hinge, 0.096 * r, steel, 0.109 * r)
    g.oval(hinge, mul([0.229, 0.209, 0.225], r), powder, 16)
    const reach = (big ? 0.667 : 0.244) * r
    g.tube(add(leg, [-reach, 0, 0]), add(leg, [reach, 0, 0]), r * 0.15, steel)
    if (big) for (const sign of [-1, 1]) wheel(g, add(axle, [sign * 0.566 * r, 0, 0]), r, true, sign)
    else wheel(g, axle, r, false, b)
    if (tail || a.id === 'sport') {
      g.oval(
        add(axle, [0, 0.482 * r, 0.104 * r]),
        mul([0.4, 0.652, 1.24], r),
        [0.862, 0.037, 0.081],
        32,
      )
    }
  }
  const front = (tail ? 3.96 : big ? -3.329 : -3.29) * s
  const hub = [0, nose - a.clearance, front]
  const yOffset = big ? 0 : nose * 1.154
  const offset = add(hub, [0, yOffset, 0])
  strut(g, [0, (tail ? 0.21 : -0.312) * s, front - 0.138 * s], offset, nose, 1, true)
  if (!big)
    for (const b of [-1, 1]) {
      const fork = add(hub, [nose * 0.396 * b, 0, 0])
      const end = add(fork, [0, nose * 1.063, -nose * 0.36])
      g.tube(fork, end, 0.112 * nose, powder, 0.151 * nose)
      g.tube(end, offset, 0.156 * nose, powder)
    }
  g.tube(add(hub, [-nose * 0.6, 0, 0]), add(hub, [nose * 0.6, 0, 0]), nose * 0.116, steel)
  if (big) for (const b of [-1, 1]) wheel(g, add(hub, [b * nose * 0.48, 0, 0]), nose, true, b)
  else wheel(g, hub, nose, false, 0)
}
