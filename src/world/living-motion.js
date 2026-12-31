import { clamp } from '../engine/math.js'
import { localPosition, apronFor } from './apron.js'
import { routePoint } from './routes.js'

// Authored scenery corridors in longitude, latitude. They indicate a local
// alignment, not a live timetable or surveyed centre lines.
export const railway = [
  [
    'Zürich West',
    [
      [8.5045, 47.3868],
      [8.511, 47.3853],
      [8.5183, 47.3827],
      [8.524, 47.3804],
      [8.5327, 47.3788],
      [8.539, 47.3783],
    ],
  ],
  [
    'Interlaken',
    [
      [7.842, 46.6749],
      [7.8503, 46.6781],
      [7.8555, 46.6836],
      [7.8635, 46.6905],
      [7.8733, 46.6909],
      [7.881, 46.6924],
    ],
  ],
  [
    'Samedan',
    [
      [9.8597, 46.5204],
      [9.866, 46.5274],
      [9.8761, 46.5342],
      [9.881, 46.5375],
      [9.8878, 46.5437],
    ],
  ],
  [
    'Bern',
    [
      [7.414, 46.951],
      [7.4209, 46.9531],
      [7.4299, 46.9517],
      [7.4399, 46.949],
      [7.4455, 46.9493],
    ],
  ],
  [
    'Genève',
    [
      [6.1341, 46.2061],
      [6.1388, 46.2095],
      [6.1429, 46.2112],
      [6.1472, 46.2151],
      [6.149, 46.2209],
      [6.1507, 46.2253],
    ],
  ],
  [
    'Luzern',
    [
      [8.3108, 47.049],
      [8.3125, 47.0453],
      [8.3147, 47.0414],
      [8.312, 47.0387],
      [8.3062, 47.0371],
      [8.2988, 47.0375],
    ],
  ],
  [
    'Lugano',
    [
      [8.9399, 46.0164],
      [8.9424, 46.012],
      [8.9468, 46.0083],
      [8.9475, 46.0054],
      [8.9446, 46.0013],
    ],
  ],
  [
    'Sion',
    [
      [7.3298, 46.221],
      [7.339, 46.224],
      [7.3547, 46.2271],
      [7.3654, 46.2285],
      [7.371, 46.2285],
    ],
  ],
  [
    'Brienz',
    [
      [8.0262, 46.7521],
      [8.0314, 46.7542],
      [8.0384, 46.7562],
      [8.0477, 46.7554],
      [8.0538, 46.7531],
      [8.0609, 46.7505],
    ],
  ],
]

export const monuments = [
  ['jet', 6.16687, 46.2074, 0, 372],
  ['tower', 9.3431, 47.2494, 0.14],
  ['sphinx', 7.9855, 46.5473, -0.49],
  ['palace', 7.4443, 46.9466, -0.055],
  ['bridgeTower', 8.30756, 47.05132, 0.15, 433.7],
  ['chapel', 8.30766, 47.05141, -0.42, 433.7],
]

export const pastures = [
  [7.8591, 46.6655],
  [7.8713, 46.679],
  [9.8714, 46.5268],
  [9.849, 46.514],
  [8.021, 46.7495],
  [9.406, 47.287],
  [7.7557, 46.039],
  [8.112, 46.7483],
  [8.453, 47.046],
  [8.499, 47.4775],
  [7.485, 46.91],
  [9.551, 47.479],
  [7.927, 46.529],
]
const tau = Math.PI * 2
const wrap = (v, l) => v - Math.floor(v / l) * l
const random = (i) => wrap(Math.sin(i * 124.31 + 1.45) * 39477.2, 1)

// Round bends at the control points before resampling at sleeper spacing.
// Distances are accumulated in metres so the speed stays constant in bends.
export function railTrack(grid, [name, points]) {
  const local = points.map(([lon, lat]) => grid.pos(lon, lat))
  const path = []
  let length = 0,
    prev
  const push = (x, z) => {
    if (prev) length += Math.hypot(prev.x - x, prev.z - z)
    path.push((prev = { x, z, d: length }))
  }
  push(local[0][0], local[0][2])
  for (let i = 1; i < local.length - 1; i++) {
    const a = local[i - 1],
      b = local[i],
      c = local[i + 1]
    for (let j = 0; j <= 10; j++) {
      const t = j / 10,
        u = 1 - t
      const axis = (k) => b[k] + 0.38 * (u * u * (a[k] - b[k]) + t * t * (c[k] - b[k]))
      push(axis(0), axis(2))
    }
  }
  push(local.at(-1)[0], local.at(-1)[2])
  return { name, length, path }
}

export function railUnits(track, time, sign) {
  // Two lines, with dwell time at the centre and a smooth pull away.
  const half = track.length * 0.5
  const cruise = 22,
    ramp = 9,
    brake = cruise * ramp * 0.5,
    run = (half - brake) / cruise
  const period = 2 * (run + ramp) + 23
  const clock = wrap(time + run + ramp + (sign === 1 ? 0.5 : period * 0.34), period)
  const t = clock - (run + ramp)
  const distance = t < 0 ? -t : Math.max(0, t - 10)
  const travel =
    distance <= ramp ? (distance * distance * cruise) / (2 * ramp) : brake + (distance - ramp) * cruise
  const centre = half + sign * Math.sign(t) * travel
  const units = []
  for (let i = 0; i < 5; i++) {
    const d = centre + (2 - i) * 17.83 * sign
    const alpha = clamp(Math.min(d, track.length - d) / 26)
    if (!alpha) continue
    const [x, z] = routePoint(track, d)
    const [x0, z0] = routePoint(track, d - 6),
      [x1, z1] = routePoint(track, d + 6)
    const inv = 1 / Math.max(0.01, Math.hypot(x1 - x0, z1 - z0)),
      dx = (x1 - x0) * inv,
      dz = (z1 - z0) * inv
    const s = (i === 4 ? -1 : 1) * sign
    units.push({
      model: i === 0 || i === 4 ? 'express' : 'coach',
      x: x - dz * 2.17 * sign,
      z: z + dx * 2.17 * sign,
      cos: dx * s,
      sin: dz * s,
      alpha,
      seed: i === 4 ? 2 : 0,
      d,
      sign,
    })
  }
  return units
}

function ground(world, x, z) {
  const h = world.elevation([x, 0, z])
  return h && h.z >= 10 && Number.isFinite(h.h) ? h.h : null
}

// A closed service lane relative to the runway frame. Terminal bays at
// Zürich and Samedan stay on the outer side of the marked playing area.
export function serviceCars(strip, time) {
  const apron = apronFor(strip.code)
  const first = apron ? apron.dock + 6 : 44
  const far = apron ? apron.spacing * 4.7 : Math.min(400, strip.length * 0.31)
  const side = apron ? -apron.width - apron.depth - 16 : strip.width * 0.5 + 43
  const r = 6,
    arc = Math.PI * r,
    cycle = 2 * (far + arc)
  const cars = []
  const n = apron ? 3 : 2
  for (let i = 0; i < n; i++) {
    const signedTime = time * 6.3 + (i * cycle) / n + 33
    const d = wrap(signedTime, cycle)
    const reverse = d >= far + arc
    const s = reverse ? d - far - arc : d
    const angle = clamp((s - far) / r, 0, Math.PI)
    const a =
      first + (reverse ? -1 : 1) * (Math.min(s, far) + Math.sin(angle) * r) + (reverse ? far : 0)
    const b = side + (reverse ? 1 : -1) * r * Math.cos(angle)
    const heading = Math.atan2(strip.dz, strip.dx) + angle + (reverse ? Math.PI : 0)
    const [x, z] = localPosition(strip, a, b)
    cars.push({
      model: i === 1 ? 'tanker' : 'follow',
      x,
      z,
      cos: Math.cos(heading),
      sin: Math.sin(heading),
      phase: time * 6 + i,
      seed: i / 3,
    })
  }
  return cars
}

export function grazing(group, time, night) {
  const animals = []
  for (let i = 0; i < 11; i++) {
    const seed = random(i + group * 126)
    const x = ((i % 4) - 1.6) * 6 + 5 * seed
    const z = (Math.floor(i / 4) - 1) * 7 + 4 * random(i + 591)
    // The snout follows the grass during the slow part of the step cycle.
    const phase = time * (0.9 + seed * 0.31) + i * 17
    const angle = seed * tau + 0.18 * Math.sin(phase * 0.24)
    const age = i % 5 === 0 ? 0.72 : 1
    animals.push({
      model: 'cow',
      x: x + 0.51 * Math.cos(angle) * Math.sin(phase * 0.4),
      z: z + 0.51 * Math.sin(angle) * Math.sin(phase * 0.4),
      cos: Math.cos(angle),
      sin: Math.sin(angle),
      phase,
      seed,
      scale: age * (0.92 + seed * 0.17),
      alpha: 1 - night * 0.8,
    })
  }
  return animals
}

export function flock(index, time, night) {
  const birds = []
  for (let i = 0; i < 8; i++) {
    const seed = random(73 * index + i)
    if (night > 0.84) break
    const angle = time * (0.091 + seed * 0.017) + i * 0.43
    const radius = 84 + 33 * seed
    const h = 84 + 4 * i + 12 * Math.sin(angle * 0.56)
    birds.push({
      model: 'bird',
      x: radius * Math.cos(angle),
      z: radius * Math.sin(angle),
      y: h,
      cos: -Math.sin(angle),
      sin: Math.cos(angle),
      phase: time * 12 + i * 2.1,
      alpha: clamp((0.84 - night) * 4),
      seed,
      scale: 0.8 + seed * 0.33,
    })
  }
  return birds
}

export class LocalLife {
  reset(grid) {
    this.grid = grid
    this.lines = /** @type {Array<[string, Array<[number, number]>]>} */ (railway).map((track) =>
      railTrack(grid, track),
    )
    this.landmarks = /** @type {Array<[string, number, number, number, boolean?]>} */ (monuments).map(
      ([model, lon, lat, yaw, fixed]) => {
        const [x, , z] = grid.pos(lon, lat)
        return { x, z, model, cos: Math.cos(yaw), sin: Math.sin(yaw), fixed }
      },
    )
    this.farms = pastures.map(([lon, lat]) => grid.pos(lon, lat))
  }
  update(world, cam, s, u, network) {
    if (this.grid !== world.grid) this.reset(world.grid)
    const [cx, cy, cz] = cam.pos
    const time = u.time
    const actors = []
    const distance = (x, z) => Math.hypot(x - cx, z - cz)
    const add = (obj, far) => {
      const { x, z } = obj
      const y = obj.y ?? ground(world, x, z)
      if (y == null || !Number.isFinite(y)) return
      const range = Math.hypot(x - cx, y - cy, z - cz)
      if (range > far || (x - cx) * cam.f[0] + (z - cz) * cam.f[2] + (y - cy) * cam.f[1] < -100) return
      const alpha = (obj.alpha ?? 1) * clamp((1 - range / far) * 5)
      if (alpha > 0.01) actors.push({ ...obj, y, alpha })
    }
    if (s.buildings)
      for (const lm of this.landmarks) {
        if (distance(lm.x, lm.z) > 5600) continue
        const h = ground(world, lm.x, lm.z)
        if (h == null) continue
        const y = lm.fixed ?? h
        if (lm.fixed && Math.abs(y - h) > 18) continue
        if (lm.model === 'jet') {
          const power =
            clamp((s.hour - 7) * 2) * clamp((23.5 - s.hour) * 2) * clamp((19 - Math.abs(s.wind)) / 6)
          if (power < 0.025) continue
          const axis = s.live?.axis ?? [0.978, 0.208]
          for (let i = 0; i < 26; i++)
            add(
              {
                ...lm,
                y,
                cos: axis[0],
                sin: axis[1],
                phase: time * 0.55 + i * 2.4,
                seed: i / 26,
                scale: power,
                wind: Math.abs(s.wind),
              },
              4400,
            )
          add({ ...lm, y, model: 'pump' }, 2100)
        } else add({ ...lm, y }, lm.model === 'chapel' ? 3300 : 5400)
      }
    if (cy < 4600) {
      for (const [i, [x, , z]] of this.farms.entries()) {
        if (distance(x, z) > 1600) continue
        const h = ground(world, x, z)
        if (h == null) continue
        if (s.traffic && s.quality !== 0)
          for (const bird of flock(i, time, u.night))
            add({ ...bird, x: x + bird.x, y: h + bird.y, z: z + bird.z }, 1380)
        if (s.buildings && s.quality !== 0 && distance(x, z) < 570)
          for (const cow of grazing(i, time, u.night)) {
            const px = x + cow.x,
              pz = z + cow.z
            const y = ground(world, px, pz)
            if (y != null && Math.abs(y - h) < 5) add({ ...cow, x: px, y, z: pz }, 520)
          }
      }
      if (
        world.runway &&
        s.traffic &&
        distance(world.runway.x, world.runway.z) < world.runway.length + 1500
      )
        for (const vehicle of serviceCars(world.runway, time)) add(vehicle, 1830)
      if (s.traffic && s.quality > 0 && s.ships && u.night < 0.84) {
        for (const boat of network.vehicles.filter((v) => v.ship).slice(0, 2)) {
          if (distance(boat.x, boat.z) > 1020) continue
          for (const bird of flock(boat.seed, time, u.night).slice(0, 5)) {
            add(
              {
                ...bird,
                x: boat.x - boat.dx * 28 + bird.x * 0.33,
                z: boat.z - boat.dz * 28 + bird.z * 0.33,
                y: boat.y + bird.y * 0.2,
                scale: bird.scale * 0.75,
              },
              835,
            )
          }
        }
      }
    }
    if (!s.roadTraffic) return actors
    for (const line of this.lines) {
      const mid = line.path[Math.floor(line.path.length / 2)]
      if (distance(mid.x, mid.z) > line.length * 0.62 + 2700) continue
      if (!line.bed || (line.stamp !== world.loaded && Math.abs(time - line.time) > 1)) {
        line.bed = []
        let prior = null
        for (let d = 0; d < line.length + 17; d += 17) {
          const [x, z] = routePoint(line, Math.min(d, line.length))
          const y = ground(world, x, z)
          if (y != null && prior) {
            const dx = x - prior.x,
              dz = z - prior.z,
              dy = y - prior.y
            const l = Math.hypot(dx, dz)
            if (l > 0.5 && Math.abs(dy) < 3.4) {
              line.bed.push({
                model: 'rails',
                x: (x + prior.x) / 2,
                z: (z + prior.z) / 2,
                y: (y + prior.y) / 2 + 0.08,
                scale: Math.hypot(l, dy) + 0.12,
                tilt: Math.atan2(dy, l),
                cos: dx / l,
                sin: dz / l,
              })
              if (d % 51 === 0) line.bed.push({ model: 'catenary', x, z, y, cos: dx / l, sin: dz / l })
            }
          }
          prior = y == null ? null : { x, y, z }
        }
        line.stamp = world.loaded
        line.time = time
      }
      for (const bed of line.bed) add(bed, 2200)
      for (const sign of [-1, 1])
        for (const unit of railUnits(line, time, sign)) {
          const h1 = ground(world, unit.x + unit.cos * 6, unit.z + unit.sin * 6)
          const h2 = ground(world, unit.x - unit.cos * 6, unit.z - unit.sin * 6)
          if (h1 == null || h2 == null || Math.abs(h1 - h2) > 2.4) continue
          add({ ...unit, y: 0.22 + 0.5 * (h1 + h2), tilt: Math.atan2(h1 - h2, 12) }, 2300)
        }
    }
    if (cy > 4400) return actors
    let budget = [0, 19, 39, 56][s.quality === 3 ? 3 : s.quality === 2 ? 2 : s.quality === 1 ? 1 : 0]
    for (const path of network.active) {
      if (budget <= 0) break
      if (path.kind > 1 || path.bridge || path.length < 40) continue
      const first = path.path[0]
      if (distance(first.x, first.z) > path.length + 405) continue
      const count = Math.min(19, Math.ceil(path.length / 36))
      for (let i = 0; i < count && budget > 0; i++) {
        const seed = random(path.id + i)
        if (seed > 1 - u.night * 0.72) continue
        const sign = i % 2 ? 1 : -1
        const d = wrap(time * 1.33 * sign + seed * path.length, path.length)
        const [x, z] = routePoint(path, d)
        if (distance(x, z) > 405) continue
        const [a, b] = routePoint(path, d - 2),
          [c, e] = routePoint(path, d + 2)
        const r = sign / Math.max(0.1, Math.hypot(c - a, e - b))
        const cos = (c - a) * r,
          sin = (e - b) * r
        const edge = path.kind === 1 ? 4.66 : 3.54
        add(
          {
            model: 'walk',
            x: x - sin * edge,
            z: z + cos * edge,
            cos,
            sin,
            seed,
            phase: time * 5.7 + seed * 9,
            scale: 0.92 + seed * 0.16,
            alpha: clamp(Math.min(d, path.length - d) / 5),
          },
          405,
        )
        budget--
      }
    }
    return actors
  }
}
