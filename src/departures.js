import { airports, places } from './data.js'

// The first curated flight for an aerodrome supplies its air-start fallback.
// The runway coordinates themselves always come from launch().
export const airfields = Object.keys(airports).map((code) => places.find((p) => p.airport === code))
export const startModes = ['In der Luft', 'Auf der Piste', 'Landeanflug', 'Kaltstart']
export const departureName = (place, start) => (start ? airports[place.airport][0] : place.name)
export function nextDeparture(place, start, d) {
  const list = start ? airfields : places
  const i = list.findIndex((p) => (start ? place.airport === p.airport : place.name === p.name))
  return list[i < 0 ? (d < 0 ? list.length - 1 : 0) : (i + d + list.length) % list.length]
}

export function normal(s) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([aou])e/g, '$1')
    .trim()
}
export function matches(query, start) {
  const words = normal(query).split(/\s+/)
  return (start ? airfields : places).filter((p) => {
    const [airport] = airports[p.airport]
    const terms = normal(start ? [airport, p.airport].join(' ') : [p.name, p.region].join(' '))
    return words.every((word) => terms.includes(word))
  })
}

export function customPlace({ lon, lat, label }) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || typeof label !== 'string') return
  const name = label.replace(/<[^>]+>/g, '').trim()
  if (!name) return
  const distance = (k) => Math.hypot((airports[k][2] - lon) * 0.68, airports[k][3] - lat)
  const airport = Object.keys(airports).sort((a, b) => distance(a) - distance(b))[0]
  return { name, region: 'Schweiz', lon, lat, alt: 3900, heading: 135, airport, custom: true }
}
