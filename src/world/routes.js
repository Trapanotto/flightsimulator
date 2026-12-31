import { roadSurface, riverFrame, quayRoad } from './limmat.js'
import { clamp } from '../engine/math.js'
import { readPacked } from './towns.js'
import { readLakes, lakeContains, lakeCandidates } from './lakes.js'

export function unpackRoutes(buffer) {
  const bytes = new DataView(buffer),
    tiles = new Map()
  let at = 0
  while (at < buffer.byteLength) {
    const id = at
    const n = bytes.getUint16(at, true),
      kind = bytes.getUint16(at + 2, true)
    let x = bytes.getInt32(at + 4, true),
      y = bytes.getInt32(at + 8, true)
    at += 12
    let x0 = x,
      x1 = x,
      y0 = y,
      y1 = y
    const start = at
    for (let i = 1; i < n; i++, at += 4) {
      x += bytes.getInt16(at, true)
      y += bytes.getInt16(at + 2, true)
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
    const entry = {
      id,
      kind,
      n,
      start,
      bytes,
      west: x0 * 1e-5,
      east: x1 * 1e-5,
      south: y0 * 1e-5,
      north: y1 * 1e-5,
    }
    for (let i = Math.floor(x0 / 10000); i <= Math.floor(x1 / 10000); i++)
      for (let j = Math.floor(y0 / 10000); j <= Math.floor(y1 / 10000); j++) {
        const key = i + 1000 * j
        if (!tiles.has(key)) tiles.set(key, [])
        tiles.get(key).push(entry)
      }
  }
  return tiles
}
export function localRoute(r, grid, lakes) {
  const { id, kind, n, start, bytes } = r
  const path = []
  let lng = bytes.getInt32(start - 8, true),
    lat = bytes.getInt32(start - 4, true)
  let length = 0,
    prev
  for (let i = 0; i < n; i++) {
    if (i) {
      lng += bytes.getInt16(start + 4 * (i - 1), true)
      lat += bytes.getInt16(start + 4 * (i - 1) + 2, true)
    }
    const [x, , z] = grid.pos(lng * 0.00001, lat * 0.00001)
    if (prev) {
      const d = Math.hypot(x - prev.x, z - prev.z)
      if (d < 0.5) continue
      length += d
    }
    path.push((prev = { x, z, d: length }))
  }
  const seed = (Math.imul(id, 2654435761) >>> 0) / 4294967296
  const ship = kind === 3
  const speed = [10, 14, 24, 5.5][kind] * (0.86 + seed * 0.33)
  const water = ship ? lakeCandidates(lakes, r) : null
  const bridge = kind === 1 ? quayRoad(grid, path) : undefined
  if (bridge) length = bridge
  const gaps = [210, 132, 84, 3800][kind]
  const count = bridge ? 10 : Math.max(1, Math.ceil(length / gaps))
  return { id, kind, path, seed, speed, ship, length, count, water, bridge }
}
export function routePoint(track, distance) {
  const list = track.path
  let a = 0,
    b = list.length - 1
  while (b - a > 1) {
    const mid = (a + b) >> 1
    if (distance < list[mid].d) b = mid
    else a = mid
  }
  const u = list[a],
    v = list[b],
    t = clamp((distance - u.d) / (v.d - u.d))
  return [u.x + (v.x - u.x) * t, u.z + (v.z - u.z) * t]
}
export class Mobility {
  constructor() {
    this.active = []
    this.vehicles = []
    this.ready = Promise.all([readPacked('routes'), readLakes()])
      .then(([paths, lakes]) => {
        this.tiles = unpackRoutes(paths)
        this.lakes = lakes
      })
      .catch((e) => console.warn('Verkehrsdaten', e))
  }
  select(grid, pos) {
    if (!this.tiles) return
    if (grid === this.grid && Math.hypot(this.x - pos[0], this.z - pos[2]) < 670) return
    this.grid = grid
    this.frame = riverFrame(grid)
    this.x = pos[0]
    this.z = pos[2]
    const [lng, lat] = grid.geo(pos),
      x = Math.floor(lng * 10),
      y = Math.floor(lat * 10)
    const found = new Set()
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = y - 1; j <= y + 1; j++)
        for (const r of this.tiles.get(i + j * 1000) ?? []) {
          if (found.has(r)) continue
          const dx = Math.max(lng - r.east, r.west - lng, 0) * grid.east
          const dz = Math.max(lat - r.north, r.south - lat, 0) * grid.north
          if (Math.hypot(dx, dz) < (r.kind === 3 ? 6800 : 4180)) found.add(r)
        }
    this.active = [...found].map((r) => localRoute(r, grid, this.lakes))
  }
  update(world, cam, s, time) {
    if (cam.pos[1] > 5700 || (!s.roadTraffic && !s.ships)) {
      this.vehicles = []
      return
    }
    this.select(world.grid, cam.pos)
    const [px, py, pz] = cam.pos
    const cars = [],
      boats = []
    for (const t of this.active) {
      const { seed, length, speed, count, ship, kind } = t
      if (ship ? !s.ships : !s.roadTraffic) continue
      const buffer = ship ? 1140 : kind === 0 ? 174 : 67
      const period = length + buffer
      for (let i = 0; i < count; i++) {
        const f = (seed + i / count) % 1
        const sign = (i + Math.floor(seed * 151)) % 2 ? 1 : -1
        let travel = (time * speed + f * period) % period
        if (travel > length) continue
        const d = sign > 0 ? travel : length - travel
        const [cx, cz] = routePoint(t, d)
        const range = Math.hypot(cx - px, cz - pz)
        if (range > (ship ? 6200 : 3700) || cam.f[0] * (cx - px) + cam.f[2] * (cz - pz) < -450) continue
        const offset = ship ? 19 : 4
        const [x0, z0] = routePoint(t, d - offset),
          [x1, z1] = routePoint(t, d + offset)
        const scale = sign / Math.max(0.01, Math.hypot(x1 - x0, z1 - z0))
        const dx = (x1 - x0) * scale,
          dz = (z1 - z0) * scale
        const edge = ship ? 0 : t.bridge ? 5.18 : kind === 2 ? 3.1 : 1.34
        const x = cx - dz * edge,
          z = cz + dx * edge
        const vehicle = {
          x,
          z,
          dx,
          dz,
          range,
          seed: f,
          speed,
          ship,
          d,
          kind,
          bridge: t.bridge,
          visibility: clamp(Math.min(travel, length - travel) / (ship ? 49 : 9)),
        }
        if (ship) {
          const [lon, lat] = world.grid.geo([x, 0, z])
          const lake = t.water.find((l) => lakeContains(l, lon, lat))
          if (!lake || !lake.h) continue
          vehicle.y = lake.h
          if (boats.some((b) => Math.hypot(b.x - x, b.z - z) < 286)) continue
          boats.push(vehicle)
        } else cars.push(vehicle)
      }
    }
    const nearby = (a, b) => a.range - b.range
    const chosen = boats.sort(nearby).slice(0, 16)
    const max = [32, 100, 165, 220][s.quality === 3 ? 3 : s.quality === 2 ? 2 : s.quality === 1 ? 1 : 0]
    cars.sort(nearby)
    for (const v of cars) {
      if (chosen.length >= max + Math.min(16, boats.length)) break
      const surface = world.elevation([v.x, 0, v.z])
      if (!surface || surface.z < 11 || Math.abs(py - surface.h) > 4900) continue
      v.y =
        s.buildings && v.bridge && this.frame ? roadSurface(this.frame, v.x, v.z, surface.h) : surface.h
      if (!v.bridge && v.range < 560) {
        const lead = world.elevation([v.x + v.dx * 2, 0, v.z + v.dz * 2])
        const end = world.elevation([v.x - v.dx * 2, 0, v.z - v.dz * 2])
        if (lead && end) {
          const slope = lead.h - end.h
          if (Math.abs(slope) > 1.74) continue
          v.tilt = Math.atan2(slope, 4)
        }
      }
      chosen.push(v)
    }
    this.vehicles = chosen
  }
}
