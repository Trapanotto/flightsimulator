import { places } from '../flight/data.js'

// Only an explicit selection here sets weather and clock. The regular
// place chooser always preserves the user's current weather and aircraft.
export const scenicFlights = [
  {
    key: 'bogen',
    label: 'Regenbogen',
    place: 'Brienzersee',
    details: 'Regenfront · 18 Uhr',
    weather: 6,
    wind: 3,
    frontOffset: 4,
    hour: 18,
    heading: 65,
    alt: 758,
    look: 0.07,
  },
  {
    key: 'limmat',
    label: 'Stadtlichter',
    place: 'Limmat',
    details: 'Altstadt · 20.45 Uhr',
    weather: 1,
    wind: 1,
    hour: 20.75,
    heading: 341,
    alt: 515,
    look: -0.156,
  },
  {
    key: 'morgen',
    label: 'Morgennebel',
    place: 'Samedan',
    details: 'Engadin · 7.15 Uhr',
    weather: 1,
    wind: 0,
    hour: 7.25,
    heading: 35,
    alt: 2320,
    look: -0.11,
  },
]
export function loadScenic(app, scene) {
  const { place, heading, alt, look, label, wind, hour, weather, frontOffset = 3, key } = scene
  const base = places.find((p) => p.name === place)
  app.setWeather(weather)
  Object.assign(app.settings, { wind, hour, frontOffset, baseShift: 0, cloudDepth: 1 })
  return { ...base, region: label + ' · ' + base.region, heading, alt, look, scene: key }
}
