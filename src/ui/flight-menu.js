import { fleet, weatherNames } from '../flight/data.js'
import { normal } from '../flight/departures.js'
import { icon } from './icons.js'

export const keyMap = {
  Touchscreen: [
    ['Knüppel', 'Rechts unten · fliegen, am Boden lenken, zu Fuss gehen'],
    ['Schub', 'Hebel links nach oben oder unten schieben'],
    ['◀ ▶', 'Seitenruder halten'],
    ['Ziehen', 'Auf der Landschaft umsehen'],
    ['Spreizen', 'Mit zwei Fingern zoomen'],
    ['Mehr', 'Checkliste, Karte, Flughelfer, Parkbremse, Licht und Trimmung'],
    ['Bedienung', 'Tasten aus- und einblenden'],
  ],
  'Fliegen & Rollen': [
    ['W S', 'Schub oder Kollektiv erhöhen / senken'],
    ['↑ ↓', 'Nase senken / heben'],
    ['← →', 'Links / rechts rollen · im manuellen Flug zum Ausleiten gegensteuern'],
    ['A D', 'Seitenruder oder am Boden lenken'],
    ['Q E', 'Trimmung senken / heben'],
    ['B', 'Bremsen halten'],
    ['Shift B', 'Mit gelöster Parkbremse zurückschieben'],
    ['G F', 'Fahrwerk / Klappenstufe'],
    ['L', 'Flughelfer umschalten · MAN manuell / STAB automatische Stabilisierung'],
    ['Ziehen', 'Mit linker Maustaste fliegen oder lenken'],
  ],
  'Kamera & Anzeigen': [
    ['C H', 'Kamera / Anzeigen wechseln'],
    ['Rechts', 'Mit rechter Maustaste umsehen'],
    ['Mausrad', 'Kamera zoomen · über Drehknöpfen den Wert ändern'],
    ['Shift Ziehen', 'Sitz verschieben · R zentriert'],
    ['F7', 'Filmkamera ein- und ausschalten'],
    ['N', 'Detailkameras an der Maschine · C zurück'],
    ['T', 'Begleitkamera mit Blick auf Kondensstreifen'],
    ['M', 'Navigationskarte'],
    ['Shift M', 'Minimap ein- oder ausblenden'],
    ['F8', 'Ladezustand von Piste und Umgebung'],
  ],
  'Cockpit & Navigation': [
    ['1 2 3 4', 'Batterie, Kraftstoff, Motor, Avionik'],
    ['5 6 7 8', 'Position, Landelicht, Panellicht, Parkbremse'],
    ['0', 'Bordnavigation öffnen / schliessen'],
    ['V K', 'Instrumentenansicht / Checkliste'],
    ['Shift V', 'TBM und Citation · Mittelkonsole und Leistungshebel'],
    ['F9', 'Scheibenwischer · A320, King Air und H125'],
    ['F6', 'Turmfunk / ATIS und Verkehrsmeldung abrufen'],
    ['Y', 'Streckenkarte bei aktivem Flugplan'],
    ['J', 'Hinweise zur Platzrunde ein / aus'],
    ['Z', 'Platzrunde · Rollhilfe bis zum nächsten Halt'],
  ],
  'Kabine & Absprung': [
    ['I', 'Kabine betreten / zum Pilotensitz zurück'],
    ['U', 'Am Boden aussteigen / einsteigen'],
    ['Shift U', 'Im Stand abstellen und aussteigen'],
    ['E', 'Beim Rundgang die Tür öffnen · TBM und Skyhawk'],
    ['W A S D', 'Gehen / Fallschirm steuern'],
    ['X', 'Aus dem fliegenden Flugzeug abspringen'],
    ['Leertaste', 'Fallschirm öffnen'],
  ],
  'Menü & Ton': [
    ['F1', 'Steuerung öffnen / schliessen'],
    ['P Esc', 'Pause und Flugmenü'],
    ['O', 'Ton ein- oder ausschalten'],
    ['/', 'Startort suchen'],
    ['Strg Enter', 'Aus der Flugauswahl direkt starten'],
  ],
}

// Use the rendered column count so the same keys work across breakpoints.
export function navigateChoices(event) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
  const button = event.target.closest('button.option')
  if (!button) return
  if (button.matches('.live-weather')) {
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      button.parentElement.querySelector('.weather-list .option:last-child')?.focus()
    }
    return
  }
  const grid = button.parentElement
  const buttons = [...grid.querySelectorAll(':scope > .option:not([hidden])')]
  const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
  const index = buttons.indexOf(button)
  const target = {
    ArrowLeft: index - 1,
    ArrowRight: index + 1,
    ArrowUp: index - columns,
    ArrowDown: index + columns,
    Home: 0,
    End: buttons.length - 1,
  }[event.key]
  if (target == null) return
  event.preventDefault()
  if (target < 0) grid.parentElement.querySelector('input[type=search]')?.focus()
  else if (target >= buttons.length && grid.matches('.weather-list')) {
    if (index !== buttons.length - 1) buttons.at(-1).focus()
    else grid.parentElement.querySelector('.live-weather')?.focus()
  } else buttons[target]?.focus()
}

// Short names fit in the permanent gallery. Keep the full model and dimensions
// in the accessible name, tooltip and search index.
const shortNames = {
  sport: 'Cessna 172',
  jet: 'Citation CJ4',
  sail: 'ASK 21 B',
  liner: 'Airbus A320',
  twin: 'King Air 360',
  bi: 'Pitts S-2C',
}

function markCard(card, chosen) {
  card.classList.toggle('chosen', chosen)
  card.setAttribute('aria-pressed', String(chosen))
}

export function fleetMenu(root, select) {
  const query = root.querySelector('input')
  const grid = root.querySelector('.fleet-grid')
  const count = root.querySelector('.fleet-count')
  const empty = document.createElement('p')
  empty.hidden = true
  empty.textContent = 'Kein passendes Flugzeug gefunden.'
  root.append(empty)
  grid.onkeydown = navigateChoices
  const items = fleet.map((a, idx) => {
    const card = document.createElement('button')
    card.className = 'option aircraft-option'
    card.innerHTML =
      '<span class="fleet-view"><img alt="" draggable="false"></span><span class="fleet-caption"><strong></strong><small></small></span><i class="tick">' +
      icon('check') +
      '</i>'
    const img = card.querySelector('img')
    img.src = import.meta.env.BASE_URL + 'fleet/' + a.id + '.webp'
    img.decoding = 'async'
    if (idx >= 4) img.loading = 'lazy'
    img.fetchPriority = idx < 2 ? 'high' : 'low'
    const short = shortNames[a.id] || a.name
    card.querySelector('strong').textContent = short
    card.querySelector('small').textContent = a.id === 'twin' ? 'Turboprop' : String(a.type)
    const dimension = a.id === 'heli' ? 'Rotor' : 'Spannweite'
    const span = a.span.toLocaleString('de-CH', { maximumFractionDigits: 2 })
    card.title = [a.name, a.type, a.reg, dimension + ' ' + span + ' m'].join(' · ')
    card.setAttribute('aria-label', card.title)
    card.onclick = () => {
      if (query.value) {
        query.value = ''
        filter()
        card.scrollIntoView({ block: 'nearest' })
      }
      select(a)
    }
    grid.append(card)
    return {
      card,
      model: a,
      text: normal([a.name, a.type, a.reg, short].join(' ')).replace(/[- ]/g, ''),
    }
  })
  function filter() {
    const words = normal(query.value).replaceAll('-', '').split(/\s+/)
    for (const { card, text } of items) card.hidden = !words.every((word) => text.includes(word))
    const n = items.filter(({ card }) => !card.hidden).length
    count.textContent = n ? n + (n === 1 ? ' Modell' : ' Modelle') : 'Keine Treffer'
    empty.hidden = !!n
    grid.hidden = !n
    grid.scrollTop = 0
  }
  query.oninput = filter
  filter()
  query.onkeydown = (e) => {
    if (e.isComposing || e.ctrlKey || e.metaKey) return
    const first = grid.querySelector('button:not([hidden])')
    if (e.key === 'Enter') {
      e.preventDefault()
      first?.click()
    } else if (e.key === 'ArrowDown' && first) {
      e.preventDefault()
      first.focus()
    }
  }
  return (current) => {
    for (const { card, model } of items) markCard(card, model === current)
  }
}

export const hours = [
  ['Morgen', 6.75],
  ['Mittag', 13],
  ['Abend', 19.5],
  ['Nacht', 22.5],
]

export function skyMenu(root, app, refresh) {
  const { settings: s, liveWeather: live } = app
  const grid = root.querySelector('.sky-grid')
  const times = root.querySelector('.hour-presets')
  const report = root.querySelector('.live-report')
  grid.onkeydown = navigateChoices
  const sky = ['clear', 'alps', 'low', 'rain', 'tower', 'storm', 'front', 'live']
  const options = sky.map((name, i) => {
    const button = document.createElement('button')
    const automatic = name === 'live'
    const title = automatic ? 'Livewetter' : weatherNames[i]
    button.className = 'option sky-option' + (automatic ? ' live-choice' : '')
    button.innerHTML =
      icon(automatic ? 'live' : conditions[i]) +
      '<strong></strong><i class="tick">' +
      icon('check') +
      '</i>'
    button.querySelector('strong').textContent = i === 1 ? 'Heiter' : title
    button.setAttribute('aria-label', title)
    if (automatic) button.title = 'Livewetter mit gerundeter Flugposition von Open-Meteo abrufen'
    else
      button.style.backgroundImage = 'url("' + import.meta.env.BASE_URL + 'weather/' + name + '.webp")'
    button.onclick = () => {
      if (automatic) {
        if (live.active) live.disable()
        else live.enable()
      } else app.setWeather(i)
      refresh()
    }
    grid.append(button)
    return button
  })
  for (const [label, h] of hours) {
    const b = document.createElement('button')
    b.textContent = String(label)
    b.onclick = () => {
      s.hour = h
      refresh()
    }
    times.append(b)
  }
  return () => {
    options.forEach((b, i) => markCard(b, live.active ? i === options.length - 1 : i === s.weather))
    hours.forEach(([, h], i) => markCard(times.children[i], s.hour === h))
    report.textContent = live.active ? live.status : 'Livewetter mit gerundeter Position'
    root.classList.toggle('using-live', live.active)
  }
}

export const conditions = ['sun', 'cloud', 'overcast', 'rain', 'tower', 'storm', 'front']
