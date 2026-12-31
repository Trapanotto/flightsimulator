import type { Runway } from './contracts.ts'
import { lonLatToWorld } from './geo.ts'

export interface Place {
  id: string
  name: string
  region: string
  lon: number
  lat: number
  /** Start altitude above sea level in metres and heading in degrees. */
  alt: number
  heading: number
  /** Nearest airfield for runway starts. */
  runway: string
}

export const places: readonly Place[] = [
  {
    id: 'jungfrau',
    name: 'Jungfrau',
    region: 'Berner Oberland',
    lon: 7.905,
    lat: 46.655,
    alt: 2450,
    heading: 158,
    runway: 'LSMM',
  },
  {
    id: 'matterhorn',
    name: 'Matterhorn',
    region: 'Wallis',
    lon: 7.752,
    lat: 46.035,
    alt: 3500,
    heading: 224,
    runway: 'LSGS',
  },
  {
    id: 'luzern',
    name: 'Luzern',
    region: 'Vierwaldstättersee',
    lon: 8.309,
    lat: 47.067,
    alt: 1350,
    heading: 141,
    runway: 'LSZC',
  },
  {
    id: 'engadin',
    name: 'Engadin',
    region: 'Graubünden',
    lon: 9.895,
    lat: 46.552,
    alt: 2700,
    heading: 215,
    runway: 'LSZS',
  },
  {
    id: 'lugano',
    name: 'Lugano',
    region: 'Tessin',
    lon: 8.927,
    lat: 46.044,
    alt: 1250,
    heading: 188,
    runway: 'LSZA',
  },
  {
    id: 'zuerich',
    name: 'Zürich',
    region: 'Zürichsee',
    lon: 8.525,
    lat: 47.42,
    alt: 950,
    heading: 154,
    runway: 'LSZH',
  },
]

// Runway ends adapted from public-domain OurAirports data. For simulation only.
// code, name, number, lon, lat, lon, lat, width
const raw: [string, string, string, number, number, number, number, number][] = [
  ['LSZH', 'Zürich', '16', 8.53595, 47.475601, 8.55673, 47.4454, 60],
  ['LSZS', 'Samedan', '03', 9.878102, 46.527025, 9.889842, 46.541489, 40],
  ['LSMM', 'Meiringen', '10', 8.095898, 46.743372, 8.121932, 46.741313, 40],
  ['LSGS', 'Sion', '07', 7.314575, 46.216698, 7.339386, 46.221981, 40],
  ['LSZA', 'Lugano', '01', 8.90776, 45.998501, 8.91339, 46.009998, 30],
  ['LSZB', 'Bern', '14', 7.490825, 46.91931, 7.505365, 46.907389, 30],
  ['LSGG', 'Genf', '04', 6.09092, 46.2258, 6.12699, 46.250401, 50],
  ['LSZC', 'Buochs', '06', 8.385802, 46.97072, 8.408055, 46.978015, 40],
  ['LSZR', 'Altenrhein', '10', 9.551606, 47.486, 9.568962, 47.4842, 30],
]
export const runways: readonly Runway[] = raw.map(
  ([code, name, number, lon, lat, lon2, lat2, width]) => {
    const start = lonLatToWorld(lon, lat)
    const end = lonLatToWorld(lon2, lat2)
    const dx = end[0] - start[0]
    const dz = end[1] - start[1]
    return {
      code,
      name,
      number,
      start,
      end,
      width,
      length: Math.hypot(dx, dz),
      heading: Math.atan2(dx, -dz),
    }
  },
)
