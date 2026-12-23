import { keyMap } from './flight-menu.js'
import { handheld } from '../engine/pacing.js'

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
