import { airports } from './data.js'

/** @param {{ id: string }} spec */
export const apronAircraft = (spec) => spec.id === 'falcon' || spec.id === 'sport'

/** @param {string} code */
export function standAt(code) {
  return code === 'LSZH' ? 'E5' : code === 'LSZS' ? 'S5' : null
}

/** @param {string} code */
export function port(code) {
  const [name, number, lon, lat, , alt] = airports[code]
  return { name, number, lon, lat, alt, label: code, airport: code }
}
