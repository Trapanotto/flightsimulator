import { apronFor } from './apron-layout.js'
import { airports, ends } from '../flight/data.js'

export function runway(grid, code) {
  const [name, number, lon, lat] = airports[code]
  const [toLon, toLat, width] = ends[code]
  const [x, , z] = grid.pos(lon, lat)
  const [tx, , tz] = grid.pos(toLon, toLat)
  const length = Math.hypot(tx - x, tz - z)
  const dx = (tx - x) / length,
    dz = (tz - z) / length
  return {
    code,
    apronID: apronFor(code)?.id ?? 0,
    name,
    number,
    x,
    z,
    dx,
    dz,
    length,
    width,
    heading: Math.atan2(dx, -dz),
    relative(px, pz) {
      const along = (px - x) * dx + (pz - z) * dz,
        side = (px - x) * -dz + (pz - z) * dx
      return { along, side, inside: along >= 0 && along <= length && Math.abs(side) <= width / 2 }
    },
  }
}

export function landingReport(f, rwy) {
  const { x, z, vs } = f.touchdown
  const { inside, side } = rwy.relative(x, z)
  return (
    (inside ? rwy.code + ' · Piste ' + rwy.number : 'Aussenlandung') +
    '   /   ' +
    Math.round(Math.abs(vs) * 196.85) +
    ' ft/min' +
    (inside ? '   /   ' + Math.abs(side).toFixed(1) + ' m zur Mittellinie' : '')
  )
}
