import { airports } from '../flight/data.js'
import { matches, departureName, customPlace, normal } from '../flight/departures.js'
import { scenicFlights, loadScenic } from '../world/scenic.js'
import { icon } from './icons.js'
import { request } from '../world/world.js'

// Browsing a category or typing a search never changes the flight. Only a
// selection commits a new position and re-targets the terrain workers.
export function departurePicker(app, choose, option) {
  const root = /** @type {HTMLElement} */ (document.querySelector('.departures'))
  const search = /** @type {HTMLInputElement} */ (root.querySelector('input'))
  const tabs = /** @type {NodeListOf<HTMLButtonElement>} */ (root.querySelectorAll('[data-kind]'))
  const summary = /** @type {HTMLElement} */ (root.querySelector('.departure-count'))
  const body = /** @type {HTMLElement} */ (root.querySelector('.departure-body'))
  const grid = /** @type {HTMLElement} */ (root.querySelector('.departure-list'))
  const result = /** @type {HTMLElement} */ (root.querySelector('.departure-results'))
  const more = /** @type {HTMLButtonElement} */ (root.querySelector('.departure-search'))
  const tours = /** @type {HTMLElement} */ (root.querySelector('.tour-grid'))
  let remote, selected
  let kind = 'area'

  /** @returns {any[]} */
  function rows() {
    return [...grid.children, ...result.querySelectorAll('button'), ...tours.children]
  }
  function mark() {
    for (const row of rows()) {
      const active = row.place
        ? row.airport
          ? (app.start !== 0 || !!app.plan) && row.place.airport === app.place.airport
          : !app.start && row.place === app.place
        : !app.start && row.dataset.scene === app.place.scene
      row.classList.toggle('chosen', active)
      row.setAttribute('aria-pressed', String(active))
    }
  }
  function select(place, mode) {
    search.value = ''
    // Search results can point to a different category or the current place.
    selected = null
    choose(place, mode)
  }
  function addRow(parent, p, mode, detail) {
    const button = option(parent, departureName(p, mode), detail, false, () => select(p, mode), '')
    button.place = p
    button.airport = !!mode
    const tick = document.createElement('i')
    tick.className = 'tick'
    tick.innerHTML = icon('check')
    button.append(tick)
  }

  function render(automatic = false) {
    remote?.abort()
    result.replaceChildren()
    grid.replaceChildren()
    const q = search.value.trim()
    const runwayMode = app.start || (app.spec.id === 'sail' ? 2 : 1)
    const areas = matches(q, 0)
    const ports = matches(q, runwayMode)
    const scenes = scenicFlights.filter((s) =>
      normal([s.label, s.details, s.place].join(' ')).includes(normal(q)),
    )
    const groups = { area: areas, port: ports, tour: scenes }
    if (automatic && q && !groups[kind].length) {
      kind = Object.keys(groups).find((key) => groups[key].length) ?? kind
    }
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.kind === kind))
    const items = groups[kind]
    const custom = !q && kind === 'area' && !app.start && app.place.custom
    const count = items.length + (custom ? 1 : 0)
    const airport = kind === 'port'
    const touring = kind === 'tour'
    const nouns = {
      area: ['Fluggebiet', 'Fluggebiete'],
      port: ['Flugplatz', 'Flugplätze'],
      tour: ['Szene', 'Szenen'],
    }
    summary.textContent = count ? count + ' ' + nouns[kind][count === 1 ? 0 : 1] : 'Keine Treffer'
    tours.hidden = !touring
    grid.hidden = touring
    for (const card of /** @type {any} */ (tours.children))
      card.hidden = !scenes.some((s) => s.key === card.dataset.scene)
    if (!touring)
      for (const p of items) {
        const [, strip, , , , height] = airports[p.airport]
        addRow(
          grid,
          p,
          airport ? runwayMode : 0,
          airport ? p.airport + ' · Piste ' + strip + ' · ' + height + ' m' : p.region,
        )
      }
    if (custom) {
      addRow(grid, app.place, 0, 'Eigener Startort')
      grid.prepend(grid.lastElementChild)
    }
    more.hidden = q.length < 2 || (kind !== 'area' && !!items.length)
    more.textContent = '«' + q + '» bei swisstopo suchen'
    more.disabled = false
    body.scrollTop = 0
    mark()
  }

  for (const scene of scenicFlights) {
    const card = document.createElement('button')
    card.className = 'tour'
    card.dataset.scene = scene.key
    const thumb = new Image()
    thumb.alt = ''
    thumb.loading = 'lazy'
    thumb.decoding = 'async'
    thumb.src = import.meta.env.BASE_URL + 'tour-' + scene.key + '.jpg'
    const title = document.createElement('strong')
    title.textContent = scene.label
    const details = document.createElement('span')
    details.textContent = scene.place + ' · ' + scene.details
    card.append(thumb, title, details)
    card.onclick = () => select(loadScenic(app, scene), 0)
    tours.append(card)
  }
  for (const tab of tabs)
    tab.onclick = () => {
      kind = tab.dataset.kind
      search.value = ''
      render()
    }
  more.onclick = async () => {
    const q = search.value.trim()
    if (more.disabled || more.hidden) return
    remote?.abort()
    remote = new AbortController()
    const { signal } = remote
    more.disabled = true
    more.textContent = 'Ortssuche läuft …'
    const url =
      'https://api3.geo.admin.ch/rest/services/api/SearchServer?type=locations&sr=4326&origins=gg25,gazetteer&lang=de&limit=5&searchText='
    try {
      const { results } = await (await request(url + encodeURIComponent(q), signal)).json()
      if (signal.aborted) return
      result.replaceChildren()
      for (const item of results) {
        const p = customPlace(item.attrs)
        if (p)
          addRow(
            result,
            p,
            0,
            'In der Luft · ' + p.lat.toFixed(3) + '° N   ' + p.lon.toFixed(3) + '° E',
          )
      }
      more.hidden = true
      if (!result.childElementCount) result.textContent = 'Kein Ort gefunden.'
      else result.querySelector('button').focus({ preventScroll: true })
      result.scrollIntoView({ block: 'nearest' })
    } catch {
      if (!signal.aborted) more.textContent = 'Ortssuche nicht verfügbar'
    }
  }
  search.oninput = () => render(true)
  search.onkeydown = (e) => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
    const first =
      result.querySelector('button') ??
      (tours.hidden ? grid : tours).querySelector('button:not([hidden])')
    if (e.key === 'Enter') {
      e.preventDefault()
      if (first) first.click()
      else if (!more.hidden) more.click()
    } else if (e.key === 'ArrowDown' && first) {
      e.preventDefault()
      first.focus()
    }
  }
  body.onkeydown = (e) => {
    const target = /** @type {HTMLElement} */ (e.target)
    const list = target.parentElement
    if (![grid, result, tours].includes(list)) return
    const buttons = /** @type {NodeListOf<HTMLButtonElement>} */ (
      list.querySelectorAll('button:not([hidden])')
    )
    const buttonList = [...buttons]
    const columns = list === grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: columns, ArrowUp: -columns }[e.key]
    if (!offset) return
    e.preventDefault()
    const index = buttonList.indexOf(/** @type {HTMLButtonElement} */ (target)) + offset
    if (index < 0) search.focus()
    else buttonList[index]?.focus()
  }
  return () => {
    if (app.state !== 'home') {
      remote?.abort()
      selected = null
      return
    }
    if (selected?.place === app.place && selected.mode === app.start) {
      // An aircraft change must not discard the active search, category or
      // remote results. Only the launch mode of a runway row can change.
      if (selected.spec !== app.spec && kind === 'port') render()
      selected.spec = app.spec
      return
    }
    const keyboard =
      root.contains(document.activeElement) && document.activeElement.matches('button:focus-visible')
    selected = { place: app.place, mode: app.start, spec: app.spec }
    search.value = ''
    kind = app.start || app.plan ? 'port' : app.place.scene ? 'tour' : 'area'
    render()
    const active = /** @type {HTMLElement | null} */ (body.querySelector('.chosen'))
    if (active) {
      if (active.offsetTop + active.offsetHeight > body.clientHeight || body.scrollTop > 0)
        body.scrollTop = Math.max(0, active.offsetTop - body.clientHeight + active.offsetHeight)
      if (keyboard) active.focus({ preventScroll: true })
    }
  }
}
