import { engines } from './performance.js'

// Civilian references and sources in docs/Flotte.md. Length and span in metres.
// The helicopter uses fuselage length and rotor diameter. Speeds in m/s are
// tuning values for this game, not certified limits or an aircraft manual.
// `stall` is the clean stall speed, `limit` the highest indicated airspeed.
/** @type {import('../types').AircraftSpec[]} */
export const fleet = /** @type {any[]} */ ([
  ['falcon', 'Daher TBM 960', 'Turboprop', 10.74, 12.83, 104, 41.5, 136.8, 1.72, 1.7, 'HB-FLX'],
  ['sport', 'Cessna 172 Skyhawk', 'Hochdecker', 8.3, 11, 61, 27.6, 83.9, 1.4, 1.32, 'HB-LUX'],
  ['jet', 'Cessna Citation CJ4 Gen3', 'Businessjet', 16.26, 15.77, 180, 48, 156.9, 1.02, 2, 'HB-MER'],
  ['heli', 'Airbus H125', 'Helikopter', 10.93, 10.69, 64, 0, 79.7, 1.32, 1.6, 'HB-SAR'],
  ['sail', 'Schleicher ASK 21 B', 'Segelflugzeug', 8.35, 17, 34, 19, 77.7, 1.4, 0.65, 'HB-3108'],
  ['liner', 'Airbus A320-200', 'Verkehrsflugzeug', 37.57, 35.8, 205, 75, 180, 0.59, 4.1, 'HB-ALP'],
  [
    'twin',
    'Beechcraft King Air 360',
    'Zweimot. Turboprop',
    14.2,
    17.65,
    113,
    49.5,
    133.8,
    0.96,
    2.14,
    'HB-CPR',
  ],
  ['bi', 'Aviat Pitts S-2C', 'Doppeldecker', 5.41, 6.096, 66, 29.5, 96.2, 2.45, 1.16, 'HB-IBX'],
  ['extra', 'EXTRA 330LX', 'Kunstflug', 6.9, 8, 102, 28.3, 113.2, 3.14, 1.25, 'HB-XRA'],
]).map(([id, name, type, length, span, cruise, stall, limit, agility, clearance, reg]) => ({
  id,
  name,
  type,
  length,
  span,
  cruise,
  stall,
  limit,
  thrust: id === 'heli' ? 4.2 : (engines[String(id)]?.static ?? 0),
  agility,
  clearance,
  reg,
  retract: ['falcon', 'jet', 'liner', 'twin'].includes(String(id)),
}))
// Runway ends adapted from public domain OurAirports data. Only for the simulation.
export const airports = {
  LSZH: ['Zürich', '16', 8.53595, 47.475601, 155, 424],
  LSZS: ['Samedan', '03', 9.878102, 46.527025, 29, 1707],
  LSMM: ['Meiringen', '10', 8.095898, 46.743372, 96, 575],
  LSGS: ['Sion', '07', 7.314575, 46.216698, 73, 480],
  LSZA: ['Lugano', '01', 8.90776, 45.998501, 19, 273],
  LSZB: ['Bern-Belp', '14', 7.490825, 46.91931, 140, 508],
  LSGG: ['Genf', '04', 6.09092, 46.2258, 46, 430],
  LSZC: ['Buochs', '06', 8.385802, 46.97072, 62, 450],
  LSZR: ['Altenrhein', '10', 9.551606, 47.486, 99, 398],
}
// Far threshold (longitude, latitude) and nominal runway width in metres.
export const ends = {
  LSZH: [8.55673, 47.4454, 60],
  LSZS: [9.889842, 46.541489, 40],
  LSMM: [8.121932, 46.741313, 40],
  LSGS: [7.339386, 46.221981, 40],
  LSZA: [8.91339, 46.009998, 30],
  LSZB: [7.505365, 46.907389, 30],
  LSGG: [6.12699, 46.250401, 50],
  LSZC: [8.408055, 46.978015, 40],
  LSZR: [9.568962, 47.4842, 30],
}
export const places = [
  ['Interlaken', 'Berner Oberland', 7.866, 46.665, 2510, 151, 'LSMM'],
  ['Zermatt', 'Wallis', 7.746, 46.023, 3650, 221, 'LSGS'],
  ['Zürich', 'Stadt & Flughafen', 8.535, 47.405, 1490, 154, 'LSZH'],
  ['Samedan', 'Oberengadin', 9.807, 46.468, 3050, 35, 'LSZS'],
  ['Luzern', 'Vierwaldstättersee', 8.309, 47.067, 1980, 141, 'LSZC'],
  ['Lugano', 'Tessin', 8.927, 46.044, 1650, 178, 'LSZA'],
  ['Genf', 'Genfersee', 6.123, 46.174, 1870, 47, 'LSGG'],
  ['Bern', 'Mittelland', 7.387, 46.985, 1600, 127, 'LSZB'],
  ['Säntis', 'Alpstein', 9.424, 47.299, 2570, 201, 'LSZR'],
  ['Aletsch', 'Berner Alpen', 8.074, 46.39, 3770, 318, 'LSGS'],
  ['Zürichsee', 'Schiffe & Stadtlichter', 8.5467, 47.35482, 528, 345, 'LSZH'],
  ['Gotthard', 'Kondensstreifen · 9 200 m', 8.548, 46.557, 9200, 293, 'LSZC'],
  ['Jungfrau', 'Wolkenflug', 7.931, 46.524, 5120, 266, 'LSMM'],
  ['Brienzersee', 'Seeüberflug', 7.929, 46.714, 748, 62, 'LSMM'],
  ['Limmat', 'Altstadt & Turmuhren', 8.5461, 47.36335, 524, 341, 'LSZH'],
].map(([name, region, lon, lat, alt, heading, airport]) => ({
  name,
  region,
  lon,
  lat,
  alt,
  heading,
  airport,
}))
export const weatherNames = [
  'Klar',
  'Leicht bewölkt',
  'Bewölkt',
  'Regen',
  'Wolkentürme',
  'Gewitter',
  'Alpenfront',
]
export const clock = (hour) =>
  String(Math.floor(hour)).padStart(2, '0') + ':' + String(Math.round((hour % 1) * 60)).padStart(2, '0')
export const pad = (v) => String(Math.round(((v % 360) + 360) % 360) % 360).padStart(3, '0')
export function launch(place, start) {
  if (!start) return place
  if (start === 3) start = 1
  const [name, rwy, lon, lat, , alt] = airports[place.airport]
  const [x, z] = ends[place.airport]
  const a = Math.atan2((x - lon) * 111320 * Math.cos((lat * Math.PI) / 180), (z - lat) * 111150)
  const heading = (a * 180) / Math.PI,
    d = start === 1 ? 95 : -3400
  return {
    name,
    region: place.airport + '  ·  RWY ' + rwy,
    heading,
    alt: alt + (start === 1 ? 0 : 225),
    lon: lon + (Math.sin(a) * d) / (111320 * Math.cos((lat * Math.PI) / 180)),
    lat: lat + (Math.cos(a) * d) / 111150,
  }
}
