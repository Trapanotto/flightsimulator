import { fleet, weatherNames } from '../flight/data.js'
import { normal } from '../flight/departures.js'
import { icon } from './icons.js'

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
  const isMobile = matchMedia('(max-width: 760px)').matches
  const hydrateImg = (img) => {
    if (img?.dataset.src) {
      img.src = img.dataset.src
      delete img.dataset.src
    }
  }
  const fleetIO =
    isMobile && typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue
              hydrateImg(entry.target.querySelector('img'))
              fleetIO.unobserve(entry.target)
            }
          },
          { rootMargin: '80px' },
        )
      : null
  const items = fleet.map((a, idx) => {
    const card = document.createElement('button')
    card.className = 'option aircraft-option'
    card.innerHTML =
      '<span class="fleet-view"><img alt="" draggable="false"></span><span class="fleet-caption"><strong></strong><small></small></span><i class="tick">' +
      icon('check') +
      '</i>'
    const img = card.querySelector('img')
    img.decoding = 'async'
    img.fetchPriority = idx < 2 ? 'high' : 'low'
    const src = import.meta.env.BASE_URL + 'fleet/' + a.id + (isMobile ? '-m.webp' : '.webp')
    if (idx >= 3 && fleetIO) {
      img.dataset.src = src
      fleetIO.observe(card)
    } else {
      img.src = src
    }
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
    for (const { card, text } of items) {
      const hidden = !words.every((word) => text.includes(word))
      card.hidden = hidden
      if (!hidden && query.value) hydrateImg(card.querySelector('img'))
    }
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
    else button.dataset.bg = import.meta.env.BASE_URL + 'weather/' + name + '.webp'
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
  const applyThumbs = () => {
    for (const b of options) {
      if (b.dataset.bg) {
        b.style.backgroundImage = 'url("' + b.dataset.bg + '")'
        delete b.dataset.bg
      }
    }
  }
  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          applyThumbs()
          io.disconnect()
        }
      },
      { rootMargin: '120px' },
    )
    io.observe(grid)
  } else applyThumbs()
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
