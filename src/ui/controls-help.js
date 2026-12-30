import { handheld } from '../engine/pacing.js'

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

export function renderControlsHelp(panel, el, open, onBack) {
  open('Steuerung', 'key-guide', onBack)
  const query = el('input', '', panel)
  query.type = 'search'
  query.placeholder = 'Funktion oder Taste suchen'
  query.setAttribute('aria-label', 'Steuerung durchsuchen')
  const groups = el('div', 'key-groups', panel)
  const rows = []
  const sections = Object.entries(keyMap)
  // The first section is for touch screens. With a keyboard it comes last.
  if (!handheld()) sections.push(sections.shift())
  for (const [title, bindings] of sections) {
    const group = el('section', '', groups)
    el('h3', '', group, title)
    const table = el('div', 'keys', group)
    for (const [key, desc] of bindings) {
      const k = el('span', '', table)
      key.split(' ').forEach((n) => el('kbd', '', k, n))
      const label = el('span', '', table, desc)
      rows.push({
        k,
        label,
        group,
        keys: key.toLowerCase().split(' '),
        terms: [key, desc, title].join(' ').toLowerCase(),
      })
    }
  }
  const empty = el('p', 'note', groups, 'Keine passende Steuerung gefunden.')
  empty.hidden = true
  query.oninput = () => {
    const term = query.value.toLowerCase().trim()
    for (const { group } of rows) group.hidden = true
    for (const { k, label, group, keys, terms } of rows) {
      k.hidden = label.hidden = !(term.length === 1 ? keys.includes(term) : terms.includes(term))
      if (!k.hidden) group.hidden = false
    }
    empty.hidden = rows.some(({ group }) => !group.hidden)
    groups.scrollTop = 0
  }
  if (matchMedia('(pointer:fine)').matches) query.focus()
}
