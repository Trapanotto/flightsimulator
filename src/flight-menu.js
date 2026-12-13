import { fleet } from './data.js'
import { normal } from './departures.js'
import { icon } from './icons.js'

export const keyMap = {
  'Fliegen & Rollen': [
    ['W S', 'Schub oder Kollektiv erhöhen / senken'],
    ['↑ ↓', 'Nase senken / heben'],
    ['← →', 'Links / rechts rollen'],
    ['A D', 'Seitenruder oder am Boden lenken'],
    ['Q E', 'Trimmung senken / heben'],
    ['B', 'Bremsen halten'],
    ['Shift B', 'Mit gelöster Parkbremse zurückschieben'],
    ['G F', 'Fahrwerk / Klappenstufe'],
    ['L', 'Flughelfer umschalten'],
    ['Ziehen', 'Mit linker Maustaste fliegen oder lenken'],
  ],
  'Kamera & Anzeigen': [
    ['C H', 'Kamera / Anzeigen wechseln'],
    ['Rechts', 'Mit rechter Maustaste umsehen'],
    ['Mausrad', 'Kamera zoomen'],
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
    ['V K', 'Instrumentenansicht / Checkliste'],
    ['Shift V', 'TBM und Citation · Mittelkonsole und Leistungshebel'],
    ['F9', 'Scheibenwischer · A320, King Air und H125'],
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

export function fleetMenu(panel, current, select) {
  const header = panel.querySelector('.dialogtitle')
  const find = document.createElement('label')
  find.className = 'fleet-find'
  find.innerHTML = icon('search')
  const query = document.createElement('input')
  query.type = 'search'
  query.autocomplete = 'off'
  query.spellcheck = false
  query.placeholder = 'Modell, Typ oder Kennzeichen'
  query.setAttribute('aria-label', 'Flugzeug suchen')
  find.append(query)
  header.insertBefore(find, header.lastElementChild)
  const grid = document.createElement('div')
  grid.className = 'fleet-grid'
  const empty = document.createElement('p')
  empty.hidden = true
  empty.setAttribute('role', 'status')
  empty.textContent = 'Kein passendes Flugzeug gefunden.'
  panel.append(grid, empty)
  const items = fleet.map((a) => {
    const chosen = a === current
    const card = document.createElement('button')
    card.className = 'option aircraft-option' + (chosen ? ' chosen' : '')
    card.setAttribute('aria-pressed', String(chosen))
    card.innerHTML =
      '<span class="fleet-view"><img alt="" draggable="false"></span><span class="fleet-caption"><strong></strong><span class="registration"></span><small></small></span>'
    const img = card.querySelector('img')
    img.src = import.meta.env.BASE_URL + 'fleet/' + a.id + '.webp'
    card.querySelector('.registration').textContent = a.reg
    card.querySelector('strong').textContent = a.name
    const dimension = a.id === 'heli' ? 'Rotor' : 'Spannweite'
    const span = a.span.toLocaleString('de-CH', { maximumFractionDigits: 2 })
    card.querySelector('small').textContent = a.type + ' · ' + span + ' m ' + dimension
    card.setAttribute('aria-label', [a.name, a.type, a.reg, dimension + ' ' + span + ' m'].join(', '))
    if (chosen) {
      const mark = document.createElement('i')
      mark.className = 'tick'
      mark.innerHTML = icon('check')
      card.append(mark)
    }
    card.onclick = () => select(a)
    grid.append(card)
    return { card, text: normal([a.name, a.type, a.reg].join(' ')).replace(/[- ]/g, '') }
  })
  query.oninput = () => {
    const words = normal(query.value).replaceAll('-', '').split(/\s+/)
    for (const { card, text } of items) card.hidden = !words.every((word) => text.includes(word))
    empty.hidden = items.some(({ card }) => !card.hidden)
    grid.hidden = !empty.hidden
    grid.scrollTop = 0
  }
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
}
