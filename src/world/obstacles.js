import { basis, orient, add, mul, sub, clamp } from '../engine/math.js'
import { apronStart, localPosition, runwayWindsocks } from './apron.js'
import { terminals, terminalSolids } from './airport-terminal.js'
import { fleet } from '../flight/data.js'
import { gearLayout } from '../aircraft/undercarriage.js'
import { monuments } from './living-motion.js'
import { close, collectTriangles, solidBox, sweep } from './solid.js'

function part(name, x, y, z, w, h, d) {
  const half = [w / 2, h / 2, d / 2]
  return { name, center: [x, y, z], half, radius: Math.hypot(...half) }
}
const cache = new Map()
export function aircraftParts(a, gear = true) {
  const key = a.id + Number(gear)
  if (cache.has(key)) return cache.get(key)
  const { length: l, span, id, clearance } = a
  const big = id === 'liner',
    jet = id === 'jet',
    high = id === 'sport',
    heli = id === 'heli',
    bi = id === 'bi',
    sail = id === 'sail',
    twin = id === 'twin'
  const r =
    ({
      liner: 0.054,
      jet: 0.057,
      sail: 0.05,
      heli: 0.09,
      falcon: 0.069,
      twin: 0.062,
      extra: 0.062,
      bi: 0.083,
      sport: 0.072,
    }[id] ?? 0.065) * l
  const pieces = [
    part('Nase', 0, 0, -l * 0.394, 1.34 * r, 1.35 * r, l * 0.207),
    part('Rumpf', 0, 0, -l * 0.065, 1.92 * r, 2 * r, l * 0.51),
    part('Heck', 0, l * 0.028, l * 0.325, r, r, l * 0.31),
    part('Leitwerk', 0, l * 0.12, l * 0.421, r * 0.4, l * 0.19, l * 0.103),
    part(
      'Leitwerk',
      0,
      l * (jet ? 0.158 : 0.035),
      l * 0.402,
      Math.min(span * 0.42, l * 0.48),
      l * 0.024,
      l * 0.106,
    ),
  ]
  for (const side of [-1, 1]) {
    const sideName = side < 0 ? 'links' : 'rechts'
    if (heli) {
      // Swept disk represented by parallel chords. The rotor mast is forward of the reference point.
      for (let j = 0; j < 6; j++) {
        const u = (j + 0.5) / 6
        pieces.push(
          part(
            'Rotor',
            side * u * span * 0.5,
            l * 0.16,
            -l * 0.18,
            span / 12,
            0.11,
            span * Math.sqrt(1 - u * u),
          ),
        )
      }
      pieces.push(part('Kufe', side * 0.94, -clearance + 0.12, -0.7, 0.16, 0.24, 3.1))
      continue
    }
    const root = (big ? -1.12 : jet ? -1.38 : high ? -1.58 : bi ? -1.15 : -1.61) * l * 0.1
    const sweep = (big ? 2.52 : jet ? 1.72 : sail ? 0.45 : high ? 0.33 : bi ? 0.18 : 0.83) * l * 0.1
    const chord = (big ? 1.86 : jet ? 1.78 : sail ? 1.17 : bi ? 1.8 : 2.06) * l * 0.1
    const taper = big ? 0.24 : high ? 0.799 : bi ? 0.9 : sail ? 0.33 : 0.529
    for (let i = 0; i < 4; i++) {
      const u = (i + 0.5) / 4,
        depth = chord * (1 - u * (1 - taper))
      const y = (high ? 0.56 : bi ? -0.52 : -0.36) + (big ? 0.46 : bi ? 0.05 : 0.292) * u
      pieces.push(
        part(
          sideName,
          side * u * span * 0.5,
          y * l * 0.1,
          root + sweep * u + depth * 0.5,
          span / 8,
          0.139 * depth,
          depth,
        ),
      )
      if (bi)
        pieces.push(
          part(sideName, side * u * span * 0.5, 0.122 * l, -0.02 * l, span / 8, 0.118 * depth, depth),
        )
    }
    if (twin || big)
      pieces.push(
        part(
          'Triebwerk',
          side * span * 0.16,
          -l * (big ? 0.065 : 0.021),
          -l * 0.104,
          l * 0.062,
          l * 0.061,
          l * 0.14,
        ),
      )
    if (jet)
      pieces.push(
        part('Triebwerk', side * l * 0.083, l * 0.04, l * 0.216, l * 0.054, l * 0.056, l * 0.159),
      )
    if (gear) {
      const { x, z, r } = gearLayout(a)
      pieces.push(part('Fahrwerk', x * side, -clearance * 0.61, z, r * 1.21, clearance * 0.76, r * 2))
    }
  }
  if (!heli && gear)
    pieces.push(
      part(
        'Fahrwerk',
        0,
        -clearance * 0.64,
        l * (['extra', 'bi'].includes(id) ? 0.421 : -0.255),
        0.25,
        clearance * 0.7,
        0.46,
      ),
    )
  if (['falcon', 'sport', 'extra', 'bi'].includes(id))
    pieces.push(part('Propeller', 0, 0, -0.478 * l, 1.4 * clearance, 1.4 * clearance, 0.125))
  cache.set(key, pieces)
  return pieces
}

export function monumentSolids(out, world, pos, range) {
  const grid = world?.grid
  if (!grid?.pos) return
  for (const [kind, lon, lat, yaw, fixedH] of monuments) {
    if (kind === 'jet') continue
    const base = grid.pos(lon, lat, 0)
    if (Math.hypot(pos[0] - base[0], pos[2] - base[2]) > range + 120) continue
    const h = fixedH ?? world.visibleSurface?.([base[0], 0, base[2]])?.h
    if (h == null || Math.abs(pos[1] - h) > range + 150) continue
    const axes = basis(yaw || 0)
    const box = (name, c, w, bh, d) =>
      solidBox(out, name, add([base[0], h, base[2]], orient(axes, c)), axes, w, bh, d)
    if (kind === 'tower') {
      box('Säntisturm Basis', [0, 8.5, 0], 51, 17, 31)
      box('Säntisturm Schaft', [0, 33, 0], 16, 46, 16)
      box('Säntisturm Antenne', [0, 92, 0], 7, 74, 7)
    } else if (kind === 'sphinx') {
      box('Sphinx Basis', [0, 6.8, 0], 19, 16.4, 13)
      box('Sphinx Kuppel', [2.2, 14, 0], 13.4, 12, 11.1)
    } else if (kind === 'palace') {
      box('Bundeshaus', [0, 13, 0], 110, 26, 42)
      box('Bundeshaus Kuppel', [0, 38, 0], 24, 34, 24)
    } else if (kind === 'bridgeTower') {
      box('Wasserturm', [0, 17, 0], 13, 34, 13)
    } else if (kind === 'chapel') {
      box('Kapellbrücke', [0, 4, 0], 170, 8, 5)
    }
  }
}

const pedestrian = [part('Rundgang', 0, 0, 0, 0.5, 1.58, 0.5)]
const upright = basis(0)
export function airfieldSolids(out, world, lights, pos, range) {
  const s = world.runway,
    p = lights?.plan,
    e = lights?.equipment
  if (typeof s?.relative !== 'function' || !lights) return
  const { along, side } = s.relative(pos[0], pos[2])
  const near = (a, b, r = 0) => Math.abs(along - a) < range + r && Math.abs(side - b) < range + r
  function put(a, b, yaw, fn) {
    const [x, z] = localPosition(s, a, b)
    const q = world.visibleSurface([x, 0, z])
    if (!q || q.z < 11 || Math.abs(pos[1] - q.h) > range + 18) return
    const axes = basis(s.heading + yaw)
    fn((name, c, w, h, d) => solidBox(out, name, add([x, q.h, z], orient(axes, c)), axes, w, h, d))
  }
  const traffic = lights.fieldTraffic
  const active = traffic?.enabled && traffic.strip === s
  if (active) {
    for (const ai of traffic.flights) {
      if (!ai.visible || ai.agl > 15 || !near(ai.a, ai.b, ai.spec.length * 0.63)) continue
      put(ai.a, ai.b, ai.yaw, (box) => {
        for (const item of aircraftParts(ai.spec, ai.gear !== 0))
          box(
            ai.spec.reg,
            add(item.center, [0, ai.agl + ai.spec.clearance - (ai.compression ?? 0), 0]),
            ...mul(item.half, 2),
          )
      })
    }
    const tug = traffic.departure?.tug
    if (tug && near(tug.a, tug.b, 2))
      put(tug.a, tug.b, tug.yaw, (box) => box('Schlepper', [0, 0.8, 0], 1.86, 1.6, 3.2))
  }
  if (!p || lights.strip !== s || !e) {
    for (const m of runwayWindsocks(s))
      if (near(m.a, m.b, 1))
        put(m.a, m.b, 0, (box) => {
          box('Windsackmast', [0, 3.86, 0], 0.17, 7.72, 0.17)
          box('Windsacksockel', [0, 0.17, 0], 1.12, 0.34, 1.12)
        })
    return
  }
  for (const item of p.signs)
    if (near(item.a, item.b, 2))
      put(item.a, item.b, 0, (box) => box('Rollwegschild ' + item.label, [0, 0.6, 0], 3.3, 1.1, 0.2))
  for (const m of p.windsocks)
    if (near(m.a, m.b, 1))
      put(m.a, m.b, 0, (box) => {
        box('Windsackmast', [0, 3.86, 0], 0.17, 7.72, 0.17)
        box('Windsacksockel', [0, 0.17, 0], 1.12, 0.34, 1.12)
      })
  if (!near(p.dock + 2 * p.spacing, -p.width - p.depth * 0.55, 180)) return
  for (const item of p.masts)
    if (near(item.a, item.b, 1))
      put(item.a, item.b, -Math.PI / 2, (box) => {
        const h = p.id === 1 ? 15.2 : 8
        box('Lichtmast', [0, h * 0.5, 0], 0.32, h, 0.32)
        box('Flutlicht', [0, h - 0.16, 0], 1.74, 0.62, 0.42)
      })
  for (const i of active ? [3] : [1, 3]) {
    const point = p.stands[i]
    if (!near(point.a, point.b, 10)) continue
    const spec = fleet.find((a) => a.id === (i === 1 ? 'jet' : 'sport'))
    put(point.a, point.b, -Math.PI * 0.5, (box) => {
      for (const item of aircraftParts(spec))
        box(
          i === 1 ? 'Citation CJ4' : 'Cessna 172',
          add(item.center, [0, spec.clearance, 0]),
          item.half[0] * 2,
          item.half[1] * 2,
          item.half[2] * 2,
        )
    })
  }
  if (e.crew?.strip === s) {
    for (const t of e.crew.services.trains)
      for (const [i, unit] of t.units.entries()) {
        if (!near(unit.a, unit.b, 2)) continue
        put(unit.a, unit.b, unit.yaw, (box) => {
          if (i) box('Gepäckwagen', [0, 0.91, 0], 1.47, 1.74, 2.36)
          else {
            box('Schlepper', [0, 0.46, 0], 1.86, 0.88, 3.2)
            box('Schlepper', [0, 1.16, -0.56], 1.7, 0.95, 1.62)
          }
        })
      }
    for (const person of e.crew.actors)
      if (near(person.a, person.b, 2))
        put(person.a, person.b, person.yaw, (box) =>
          box('Bodenpersonal', [0, 0.95, 0], 1.42, 1.91, 1.42),
        )
  }
  if (terminals[s.code] && e.lounge?.active && e.lounge.strip === s) {
    const a = apronStart(s.code).along
    const side = terminals[s.code].side
    if (!near(a, side, 80)) return
    const axes = { r: [s.dx, 0, s.dz], u: [0, 1, 0], f: [s.dz, 0, -s.dx] }
    for (const [name, i, j, h, w, d, base = 0] of terminalSolids(s.code)) {
      if (
        !near(a + i, side + j, 0.5 * Math.max(w, d)) ||
        Math.abs(pos[1] - e.lounge.base - base - h / 2) > range + h * 0.5
      )
        continue
      const [x, z] = localPosition(s, a + i, side + j)
      solidBox(out, name, [x, e.lounge.base + base + h / 2, z], axes, w, h, d)
    }
  }
}

// Reuse the exact tile lifetime. No collisions against a distant silhouette,
// the previous flight's coordinates or a city switched off by the player.
export class ObstacleScene {
  constructor() {
    this.faces = []
  }
  prepare(world, buildings, lights, pos, spec, enabled = true) {
    const out = this.faces
    out.length = 0
    const r = spec ? Math.max(spec.length, spec.span) * 0.62 + 8 : 4
    const ground = world.elevation(pos)
    if (ground && pos[1] - ground.h > 500) return
    if (enabled)
      for (const t of buildings.structures?.() ?? buildings.tiles.values()) {
        if (t.reveal < 0.78 || !t.collider || !close(t.collider.bounds, pos, r)) continue
        collectTriangles(out, t.collider, pos, r, t.name ?? 'Gebäude')
      }
    airfieldSolids(out, world, lights, pos, r)
    monumentSolids(out, world, pos, r)
  }
  walking(start, end) {
    return !sweep(this.faces, start, upright, sub(end, start), pedestrian)
  }
  aircraft(f, start, delta, margin = 0) {
    if (!this.faces.length) return
    return sweep(
      this.faces,
      start,
      f.attitude ?? basis(f.heading, f.pitch, f.roll),
      delta,
      aircraftParts(f.spec, f.gearPos > 0.57),
      margin,
    )
  }
  resolve(f, previous, grounded, backward = false) {
    if (!this.faces.length || f.crashed) return
    const delta = sub(f.pos, previous)
    if (grounded) delta[1] = 0
    const len = Math.hypot(...delta)
    if (len < 1e-8) return
    const slow = grounded && f.speed < 4.5
    const hit = this.aircraft(f, previous, delta, slow ? 0.24 : 0)
    if (!hit) return
    f.pos = add(previous, mul(delta, Math.max(0, hit.t - 0.012 / len)))
    if (slow || hit.obstacle === 'Bodenpersonal') {
      f.speed = f.throttle = 0
      f.push = 0
      return { halt: true, hit, backward }
    }
    f.contact = hit
    f.crashed = true
    return { halt: false, hit }
  }
}

export function pushback(f, h, manual, request) {
  if (
    !request ||
    !f.onGround ||
    f.systems.parking ||
    f.speed > 0.22 ||
    f.throttle > 0.025 ||
    f.spec.id === 'heli'
  ) {
    f.push = 0
    return false
  }
  const d = (f.push = clamp((f.push || 0) + h * 1.1, 0, 1.35)) * h
  f.heading -= manual.yaw * d * 0.095
  f.pos[0] -= Math.sin(f.heading) * d
  f.pos[2] += Math.cos(f.heading) * d
  f.distance += d
  f.wheelAngle -= d / f.wheelRadius
  return true
}
