// Test-only driver. No assignments to aircraft state. Coordinates are
// relative to the runway used in the game, in metres along and to the right.
import { apronFor, apronStart } from '../src/world/apron.js'
import { angle, clamp } from '../src/engine/math.js'
export function taxiPilot(strip) {
  const l = apronFor(strip.code),
    s = apronStart(strip.code)
  const stops = [
    [s.along, s.side],
    [s.along, -l.width - 5],
    [l.dock, -l.width - 5],
  ]
  const entry = l.lane < 0 ? l.exits[0] : l.dock
  if (l.lane < 0) stops.push([l.dock, l.lane], [entry, l.lane])
  stops.push([entry, 0], [entry + 72, 0])
  const route = []
  let start = stops[0]
  function line(q) {
    const steps = Math.ceil(Math.hypot(q[0] - start[0], q[1] - start[1]))
    for (let k = 0; k < steps; ++k) route.push(start.map((a, i) => a + ((q[i] - a) * k) / steps))
    start = q
  }
  for (let k = 1; k < stops.length - 1; k++) {
    const a = stops[k - 1],
      c = stops[k],
      b = stops[k + 1],
      r = k <= 2 ? 10 : Math.min(26, l.radius)
    const endpoint = (p) => c.map((x, i) => x + Math.sign(p[i] - x) * r)
    const from = endpoint(a),
      to = endpoint(b)
    line(from)
    for (let i = 0; i < 40; i++) {
      const t = (Math.PI * 0.5 * i) / 40
      route.push(
        c.map((x, j) => x + (from[j] - x) * (1 - Math.sin(t)) + (to[j] - x) * (1 - Math.cos(t))),
      )
    }
    start = to
  }
  line(stops.at(-1))
  route.push(stops.at(-1))
  let index = 0,
    stopped = false,
    worst = 0
  return (f, input) => {
    const { side, along } = strip.relative(f.pos[0], f.pos[2])
    const distance = ([u, v]) => Math.hypot(u - along, v - side)
    while (index < route.length - 1 && distance(route[index + 1]) < distance(route[index])) index++
    worst = Math.max(worst, distance(route[index]))
    let j = index
    while (j < route.length - 1 && distance(route[j]) < 6.5) j++
    const [u, v] = route[j]
    const e = angle(strip.heading + Math.atan2(v - side, u - along) - f.heading)
    if (distance(route.at(-1)) < 3.5) stopped = true
    const power = stopped ? 0 : clamp(0.031 + (4.1 - f.speed) * 0.2, 0, 0.45)
    const yaw = stopped ? 0 : clamp(e * 2.54, -1, 1)
    const control = {
      ...input,
      power: clamp((power - f.throttle) * 9, -1, 1),
      brake: stopped ? 1 : 0,
      yaw,
    }
    return { control, done: stopped && f.speed < 0.05 && f.throttle < 0.003, worst }
  }
}
