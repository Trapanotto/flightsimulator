import { schemes } from './livery.js'
import { icon } from './icons.js'
import { departureSpot, port } from './voyage.js'
import { switches } from './systems.js'
import { places, airports, fleet, weatherNames, clock } from './data.js'
import { departurePicker } from './departure-picker.js'
import { startModes as starts, nextDeparture, departureName } from './departures.js'
const $ = (id) => document.getElementById(id)
const panel = $('panel')
const conditions = ['sun', 'cloud', 'overcast', 'rain', 'tower', 'storm', 'front']
const silhouettes = [
  'M30 2Q26 6 27 21L4 30v5l23-3 1 15-9 5v3h22v-3l-9-5 1-15 23 3v-5L33 21Q34 6 30 2',
  'M30 5q-4 0-4 12L3 19v9l24 1 1 17-10 4v4h24v-4l-10-4 1-17 24-1v-9l-23-2Q34 5 30 5',
  'M30 1Q26 5 27 24L4 38v4l23-8v3h-5v8h6v3l-8 6v3l10-2 10 2v-3l-8-6v-3h6v-8h-5v-3l23 8v-4L33 24Q34 5 30 1',
  'M30 7q-7 4-6 14L7 4l-2 2 17 20L4 44l2 2 18-17 4 5 1 15-6 3v2h14v-2l-6-3 1-15 4-5 18 17 2-2-18-18L55 6l-2-2-17 17Q37 10 30 7',
  'M30 12q-2 0-2 12L0 28v3l29-2v15l-7 2v2h16v-2l-7-2V29l29 2v-3l-28-4q0-12-2-12',
  'M30 1Q26 3 26 21l-8 5v-5h-5v8L1 37v4l25-9 2 14-10 7v3l12-2 12 2v-3l-10-7 2-14 25 9v-4l-12-8v-8h-5v5l-8-5Q34 3 30 1',
  'M30 5Q26 5 26 21h-7v-8h-5v9L1 24v6h25l2 14-11 4v5h26v-5l-11-4 2-14h25v-6l-13-2v-9h-5v8h-7Q34 5 30 5',
  'M30 6h-4v8H4v8h22v3H6v7h21l1 12-10 4v5h24v-5l-10-4 1-12h21v-7H34v-3h22v-8H34V6z',
]
function el(tag, cls, parent, text) {
  const child = document.createElement(tag)
  child.className = cls
  if (text != null) child.textContent = text
  parent.appendChild(child)
  return child
}
function option(parent, name, desc, chosen, fn, graphic = '') {
  const b = el('button', 'option' + (chosen ? ' chosen' : ''), parent)
  b.innerHTML = graphic
  const text = el('span', '', b)
  el('strong', '', text, name)
  if (desc) el('small', '', text, desc)
  if (chosen) el('i', 'tick', b).innerHTML = icon('check')
  b.onclick = fn
  return b
}
function action(parent, name, fn, primary = false) {
  const b = el('button', primary ? 'primary' : 'action', parent, name)
  b.onclick = fn
  return b
}
export const notify = (() => {
  let timer
  return (s, ms = 2400) => {
    clearTimeout(timer)
    $('toast').textContent = s
    $('toast').hidden = !s
    timer = setTimeout(() => ($('toast').hidden = true), ms)
  }
})()
export function interfaceUI(app) {
  const { settings: s } = app
  let back = null
  let anchor = null
  function close() {
    panel.close()
    anchor?.setAttribute('aria-expanded', 'false')
    anchor = null
    panel.style.removeProperty('bottom')
    panel.style.removeProperty('left')
    panel.style.removeProperty('max-height')
    back = null
  }
  function placeMenu() {
    if (!anchor) return
    const region = anchor.getBoundingClientRect()
    const bottom = Math.max(
      12,
      innerHeight - document.querySelector('.launchbar').getBoundingClientRect().top + 10,
    )
    panel.style.bottom = bottom + 'px'
    panel.style.maxHeight = Math.max(130, innerHeight - bottom - 14) + 'px'
    panel.style.left = Math.max(12, Math.min(innerWidth - panel.offsetWidth - 12, region.left)) + 'px'
  }
  window.addEventListener('resize', placeMenu)
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (anchor && !panel.contains(event.target) && !anchor.contains(event.target)) close()
    },
    true,
  )
  document.addEventListener('keydown', (event) => {
    if (!anchor || event.key !== 'Escape') return
    event.preventDefault()
    const previous = anchor
    close()
    previous.focus({ preventScroll: true })
  })
  function open(title, cls = '', onback = close, field = null) {
    if (anchor && anchor !== field) close()
    anchor = field
    back = onback
    panel.className = cls
    panel.replaceChildren()
    const head = el('div', 'dialogtitle', panel)
    el('h2', '', head, title)
    if (back) {
      const x = el('button', 'round', head)
      x.title = 'Zurück'
      x.innerHTML = icon('close')
      x.onclick = back
    }
    if (anchor) {
      panel.classList.add('launch-options')
      panel.setAttribute('aria-label', title)
      anchor.setAttribute('aria-expanded', 'true')
      if (!panel.open) panel.show()
      placeMenu()
    } else {
      panel.setAttribute('aria-label', title)
      if (!panel.open) panel.showModal()
    }
    panel.scrollTop = 0
  }
  panel.oncancel = (e) => {
    e.preventDefault()
    back?.()
  }
  panel.onclick = (e) => {
    if (e.target === panel) {
      const r = panel.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        back?.()
    }
  }
  function refresh() {
    const { place, spec, start } = app
    const port = airports[place.airport]
    $('place').textContent = app.plan ? place.name : departureName(place, start)
    const spot = app.spot
    $('place').title = $('place').textContent
    $('departure-detail').textContent = app.plan
      ? 'Flugplan · ' + app.plan.from + ' → ' + app.plan.to
      : start === 2
        ? 'Anflug · 3,4 km vor der Schwelle'
        : start
          ? port[5].toLocaleString('de-CH') +
            ' m ü. M. · ' +
            (app.apron
              ? 'Stand ' + (place.airport === 'LSZS' ? 'S5' : 'E5')
              : start === 3
                ? 'Triebwerk aus'
                : 'Startbereit auf der Piste')
          : place.custom
            ? 'Freiflug · ' + place.lat.toFixed(3) + '° N  ' + place.lon.toFixed(3) + '° E'
            : place.alt.toLocaleString('de-CH') + ' m ü. M.  ·  Kurs ' + Math.round(spot.heading) + '°'
    refreshDepartures()
    $('region').textContent =
      start && !app.plan ? place.airport + '  ·  Piste ' + port[1] : place.region
    $('planner').classList.toggle('active', !!app.plan)
    $('planner').querySelector('span').textContent = app.plan ? 'Flugplan bearbeiten' : 'Flugplanung'
    $('position').textContent = app.practice
      ? app.apron
        ? app.place.airport === 'LSZS'
          ? 'Platzrunde S5'
          : 'Platzrunde E5'
        : 'Übungsrunde'
      : app.apron
        ? 'Vorfeld'
        : starts[start]
    $('aircraftName').textContent = spec.name
    $('wicon').innerHTML = icon(conditions[s.weather])
    $('conditions').textContent = app.liveWeather.active
      ? s.live
        ? (app.liveWeather.failed ? 'Stand ' : 'Live · ') + s.live.name
        : app.liveWeather.failed
          ? 'Wetter offline'
          : 'Wetter lädt'
      : s.weather === 1
        ? 'Heiter'
        : weatherNames[s.weather]
    $('menu-hour').value = s.hour
    $('hour-display').textContent = clock(s.hour)
    $('menu-hour').setAttribute('aria-valuetext', clock(s.hour))
    $('menu-hour').style.setProperty('--time', (s.hour / 23.75) * 100 + '%')
    const report = panel.querySelector('.live-report')
    if (report)
      report.textContent = app.liveWeather.active
        ? app.liveWeather.status
        : 'Aktuelle Bedingungen am Flugort'
    $('sound').innerHTML = icon(s.sound ? 'sound' : 'mute')
    $('sound').title = s.sound ? 'Ton ausschalten' : 'Ton einschalten'
    $('sound').ariaLabel = $('sound').title
    $('flightSound').innerHTML = $('sound').innerHTML
    $('flightSound').ariaLabel = $('flightSound').title = $('sound').title + ' (O)'
    const launching = app.state === 'loading'
    const menu = app.state === 'home' || launching
    $('hangar').hidden = !menu
    $('hangar').toggleAttribute('data-launching', launching)
    for (const section of document.querySelectorAll(
      '#hangar header,.departures,#selection,.launchbar .field',
    ))
      section.inert = launching
    $('fly').querySelector('span').textContent = launching ? 'Abbrechen' : 'Flug starten'
    $('fly').querySelector('i').innerHTML = icon(launching ? 'close' : 'arrow')
    $('scene').hidden = menu
    if (menu) {
      $('load').hidden = true
      $('course').hidden = true
      $('checklist').hidden = true
    }
    $('flightbar').hidden = app.state !== 'flight' || !app.hud
    $('instruments').hidden =
      menu || app.state === 'impact' || (app.state === 'ended' && !!app.flight.wreck)
  }
  const choose = (place, start = 0, practice = false, apron = false) => {
    close()
    if (app.plan && place === app.place) place = places.find((p) => p.airport === place.airport)
    app.plan = null
    app.apron = apron
    app.practice = practice
    app.place = place
    app.start = start
    app.reset()
    refresh()
  }
  function shift(d) {
    choose(nextDeparture(app.place, app.start, d), app.start)
  }
  const refreshDepartures = departurePicker(app, choose, option)
  function hangar() {
    open('Flugzeug wählen', 'wide', close, $('fleet'))
    const grid = el('div', 'choices', panel)
    fleet.forEach((a, i) => {
      const svg =
        '<svg viewBox="0 0 60 60" aria-hidden="true"><path d="' +
        (silhouettes[i] ?? silhouettes[0]) +
        '"/></svg>'
      const b = option(
        grid,
        a.name,
        a.type +
          ' · ' +
          a.span.toLocaleString('de-CH', { maximumFractionDigits: 2 }) +
          ' m ' +
          (a.id === 'heli' ? 'Rotor' : 'Spannweite'),
        a === app.spec,
        () => {
          app.spec = a
          if (app.plan) {
            if (a.id === 'sail') app.plan.start = 0
            if (a.id !== 'falcon') app.plan.apron = false
            applyPlan(app.plan)
            return
          }
          if (a.id === 'sail' && app.start === 3) app.start = 1
          if (a.id === 'sail' && app.start === 1) {
            app.start = 0
            notify('Der Segler startet in der Luft.')
          }
          choose(
            app.place,
            app.start,
            app.practice && a.id === 'falcon',
            app.apron && a.id === 'falcon',
          )
        },
        svg,
      )
      b.classList.add('aircraft-option')
      b.style.setProperty('--lacquer', schemes[a.id].colour)
      b.style.setProperty('--stripe', schemes[a.id].accent)
    })
  }
  function position() {
    open('Startposition', '', close, $('start'))
    const grid = el('div', 'stack', panel)
    const port = airports[app.place.airport]
    const runway = port[0] + ' · ' + app.place.airport + ' / ' + port[1]
    const text = [
      app.place.name + ' · Reiseflug',
      runway,
      runway + ' · 3,4 km vor der Schwelle',
      runway + ' · Triebwerk aus, mit Checkliste',
    ]
    starts.forEach((name, i) => {
      if (i === 1 && app.spec.id === 'sail') return
      if (i === 3 && app.spec.id === 'sail') return
      option(
        grid,
        name,
        text[i],
        app.start === i && !app.practice && !app.apron,
        () => choose(app.place, i),
        icon(i === 1 ? 'takeoff' : 'plane'),
      ).dataset.mode = i
    })
    if (app.spec.id === 'falcon') {
      for (const [airport, stand, details] of [
        ['LSZH', 'E5', 'Zürich · Piste 16 und zurück zum Empfang'],
        ['LSZS', 'S5', 'Samedan · Piste 03 und Runde im Engadin'],
      ]) {
        const round = option(
          grid,
          'Platzrunde ab Stand ' + stand,
          details,
          app.practice && app.apron && app.place.airport === airport,
          () =>
            choose(
              places.find((p) => p.airport === airport),
              3,
              true,
              true,
            ),
          icon('pin'),
        )
        round.classList.add('full-flight')
      }
      for (const code of ['LSZH', 'LSZS']) {
        const p = places.find((t) => t.airport === code)
        option(
          grid,
          'Vorfeld ' + (code === 'LSZH' ? 'Zürich' : 'Samedan'),
          code + ' · Am Standplatz mit abgestelltem Triebwerk',
          app.apron && !app.practice && app.place.airport === code,
          () => choose(p, 3, false, true),
          icon('pin'),
        )
      }
    }
    if (app.spec.id === 'falcon')
      option(
        grid,
        'Übungsrunde Zürich',
        'LSZH / 16 · Sechs Wegpunkte ab dem Motorstart',
        app.practice && !app.apron,
        () =>
          choose(
            places.find((p) => p.airport === 'LSZH'),
            3,
            true,
          ),
        icon('pin'),
      )
    el(
      'div',
      'note',
      panel,
      app.spec.id !== 'sail'
        ? app.spec.id === 'falcon'
          ? 'Ab E5 und S5 führt dich die Rollkarte zur Piste. M öffnet die Karte, J schaltet die Hinweise um, Z aktiviert die Rollhilfe.'
          : 'Beim Kaltstart öffnet sich das 3D-Cockpit. V vergrössert die Instrumente, K schaltet die Checkliste um.'
        : 'Pistenstart und Anflug verwenden den zugeordneten Flugplatz. Der Segler startet immer in der Luft.',
    )
  }
  function slider(label, min, max, step, key, format) {
    const range = el('div', 'range', panel)
    const l = el('label', '', range, label)
    l.htmlFor = 'slider-' + key
    const value = el('output', '', l, format(s[key]))
    const input = el('input', '', range)
    Object.assign(input, { type: 'range', id: l.htmlFor, min, max, step, value: s[key] })
    input.oninput = () => {
      s[key] = +input.value
      value.textContent = format(s[key])
      if (key === 'hour')
        for (const b of panel.querySelectorAll('.times button')) b.classList.remove('active')
      if (['volume', 'motor', 'environment'].includes(key)) app.save()
      refresh()
    }
  }
  function weather() {
    const done = app.state === 'home' ? close : pause
    open('Wetter & Zeit', 'preview', done, app.state === 'home' ? $('weather') : null)
    const grid = el('div', 'choices weather-list', panel)
    weatherNames.forEach((w, i) =>
      option(
        grid,
        w,
        i === 6 ? 'Wandernde Schauer und Böen' : null,
        !app.liveWeather.active && s.weather === i,
        () => {
          app.setWeather(i)
          weather()
          refresh()
        },
        icon(conditions[i]),
      ),
    )
    const live = app.liveWeather
    const button = el('button', 'option live-weather' + (live.active ? ' chosen' : ''), panel)
    button.setAttribute('aria-pressed', String(live.active))
    button.innerHTML =
      icon('cloud') + '<span><strong>Livewetter</strong><small class="live-report"></small></span>'
    button.querySelector('small').textContent = live.active
      ? live.status
      : 'Aktuelle Bedingungen am Flugort'
    button.onclick = () => {
      if (live.active) live.disable()
      else live.enable()
      weather()
      refresh()
    }
    const meteo = el('p', 'live-source', panel)
    meteo.innerHTML =
      'Gerundete Flugposition an <a href="https://open-meteo.com/" rel="noopener noreferrer" target="_blank">Open-Meteo</a> · Modellwetter für die Simulation'
    const times = el('div', 'times', panel)
    for (const [label, h] of [
      ['Morgen', 6.75],
      ['Mittag', 13],
      ['Abend', 19.5],
      ['Nacht', 22.5],
    ]) {
      const b = el('button', s.hour === h ? 'active' : '', times, label)
      b.onclick = () => {
        s.hour = h
        refresh()
        weather()
      }
    }
    slider('Tageszeit', 0, 23.75, 0.25, 'hour', clock)
    if (live.active) {
      el(
        'p',
        'note',
        panel,
        'Bewölkung, Sicht, Niederschlag und Bodenwind werden alle 15 Minuten und bei grösseren Ortswechseln aktualisiert. Die Tageszeit bleibt frei wählbar.',
      )
      if (!anchor) action(panel, 'Fertig', done, true)
      return
    }
    if (s.weather === 6)
      slider('Front bei Flugbeginn', -12, 12, 0.5, 'frontOffset', (x) =>
        x === 0
          ? 'Am Start'
          : Math.abs(x).toLocaleString('de-CH') + ' km ' + (x < 0 ? 'westlich' : 'östlich'),
      )
    if (s.weather !== 0) {
      slider(
        'Wolkenbasis verschieben',
        -1300,
        2400,
        100,
        'baseShift',
        (x) => (x > 0 ? '+' : '') + x + ' m',
      )
      slider('Wolkenhöhe', 0.5, 1.5, 0.05, 'cloudDepth', (x) => Math.round(x * 100) + ' %')
    }
    slider('Westwind', 0, 18, 1, 'wind', (x) => Math.round(x * 1.944) + ' kt')
    el(
      'p',
      'note',
      panel,
      s.weather === 6
        ? 'Die Front zieht nach Osten. M zeigt das Regenband auf der Flugkarte. ' +
            (s.lightning ? 'Mit Blitz und Donner.' : 'Blitze sind ausgeschaltet.')
        : s.weather === 5
          ? s.lightning
            ? 'Gewitter mit Lichtblitzen und Donner. Die Blitze lassen sich in den Einstellungen abschalten.'
            : 'Gewitter ohne Blitze und Donner.'
          : 'Simulierte Bedingungen. Die Turbulenz nimmt bei dichter Bewölkung und Regen zu.',
    )
    if (!anchor) action(panel, 'Fertig', done, true)
  }
  const keys = [
    ['V K', 'Instrumentenansicht / Checkliste'],
    ['⇧ V', 'TBM und Citation · Mittelkonsole und Leistungshebel'],
    ['F7', 'Filmkamera ein- und ausschalten'],
    ['F8', 'Ladezustand von Piste und Umgebung'],
    ['F9', 'Scheibenwischer · A320, King Air und H125'],
    ['E', 'Beim Rundgang die Tür öffnen · TBM mit Treppe, Skyhawk mit Tritt'],
    ['Y', 'Streckenkarte bei aktivem Flugplan'],
    ['I', 'Kabine betreten / zum Pilotensitz zurück'],
    ['U', 'Am Boden aussteigen / einsteigen'],
    ['Shift U', 'Im Stand abstellen und aussteigen'],
    ['X', 'Abspringen · Leertaste öffnet den Fallschirm'],
    ['W A S D', 'Gehen / Fallschirm steuern · Maus ziehen zum Umsehen'],
    ['J', 'Hinweise zur Platzrunde ein / aus'],
    ['Z', 'Platzrunde · Rollhilfe bis zum nächsten Halt'],
    ['1 2 3 4', 'Batterie, Kraftstoff, Motor, Avionik'],
    ['5 6 7 8', 'Position, Landelicht, Panellicht, Parkbremse'],
    ['Shift Ziehen', 'Sitzposition verschieben · R zentriert'],
    ['↑ ↓', 'Nase senken / heben'],
    ['← →', 'Links / rechts rollen'],
    ['W S', 'Schub oder Kollektiv erhöhen / senken'],
    ['A D', 'Seitenruder oder am Boden lenken'],
    ['⇧ B', 'Im Stand mit gelöster Parkbremse zurückschieben'],
    ['Q E', 'Trimmung senken / heben'],
    ['B', 'Bremsen halten'],
    ['G F', 'Fahrwerk / Klappenstufe'],
    ['C H', 'Kamera / Anzeigen wechseln'],
    ['O', 'Ton ein- oder ausschalten'],
    ['N', 'Detailkameras an der Maschine · C zurück'],
    ['T', 'Begleitkamera mit Blick auf Kondensstreifen'],
    ['L', 'Flughelfer umschalten'],
    ['M', 'Navigationskarte'],
    ['⇧ M', 'Minimap ein- und ausblenden'],
    ['P Esc', 'Pause und Flugmenü'],
    ['Ziehen', 'Links ziehen zum Fliegen und zum Lenken beim Rollen'],
    ['Rechts', 'Mit rechter Maustaste umsehen'],
    ['Mausrad', 'Kamera zoomen'],
  ]
  function controls() {
    open('Steuerung', '', app.state === 'home' ? settings : pause)
    const table = el('div', 'keys', panel)
    for (const [key, desc] of keys) {
      const k = el('span', '', table)
      key.split(' ').forEach((n) => el('kbd', '', k, n))
      el('span', '', table, desc)
    }
    el(
      'p',
      'note',
      panel,
      'Für eine Rolle in der EXTRA 330LX ← oder → halten, für einen Looping mit Leistung ↓ ziehen. L schaltet die Stabilisierung ab. In der Kabine bleibt die Simulation aktiv. Nach dem Absprung öffnet sich der Schirm mit Leertaste oder bei aktiven Flughelfern automatisch in Bodennähe.',
    )
  }
  function mixer() {
    open('Klangmischer', '', settings)
    for (const [label, key] of [
      ['Gesamtlautstärke', 'volume'],
      ['Eigene Triebwerke', 'motor'],
      ['Wind, Wetter und Flugverkehr', 'environment'],
    ]) {
      slider(label, 0, 1, 0.01, key, (x) => Math.round(x * 100) + ' %')
    }
    el(
      'p',
      'note',
      panel,
      'O schaltet den Ton im Flug ein und aus. Der Klang folgt der Kameraposition. In der Kabine dämpfen die Scheiben hohe Frequenzen.',
    )
    action(panel, 'Fertig', settings, true)
  }
  function settings() {
    const done = app.state === 'home' ? close : pause
    open('Einstellungen', '', done)
    const grid = el('div', 'stack', panel)
    const row = (label, info) => {
      const r = el('label', 'row', grid),
        t = el('span', '', r)
      el('strong', '', t, label)
      if (info) el('small', '', t, info)
      return r
    }
    const select = el('select', '', row('Grafikqualität', 'Sichtweite, Auflösung und Wolken'))
    for (const name of ['Leistung', 'Hoch', 'Ultra']) el('option', '', select, name)
    select.selectedIndex = s.quality
    select.onchange = () => {
      s.quality = select.selectedIndex
      app.save()
    }
    for (const [name, info, key] of [
      ['Flughelfer', 'Automatisch stabilisieren und trimmen', 'assist'],
      ['Gebäude und Bäume', '3D-Gebäude im Tiefflug, Bäume ab Stufe Hoch', 'buildings'],
      ['Ton', 'Triebwerk, Wind, Fahrwerk und Wetter', 'sound'],
      ['Blitze', 'Lichtblitze und Donner beim Gewitter', 'lightning'],
      ['Flugverkehr', 'Simulierte Flüge in der Umgebung und auf der Karte', 'traffic'],
      ['Strassenverkehr', 'Autos, Lieferwagen und Zürcher Trams', 'roadTraffic'],
      ['Schiffsverkehr', 'Passagierschiffe und Boote an der Limmat', 'ships'],
      ['Kondensstreifen', 'In kalter Höhenluft · am Gotthard direkt sichtbar', 'trails'],
      ['Minimap', 'Kleine Navigationskarte im Flug · Umschalt + M', 'minimap'],
      ['Flugdaten', 'Bildrate und Geländestufe anzeigen', 'debug'],
    ]) {
      const box = el('input', 'switch', row(name, info))
      box.type = 'checkbox'
      box.checked = s[key]
      box.onchange = () => {
        s[key] = box.checked
        if (key === 'sound') app.audio()
        app.save()
        refresh()
      }
    }
    action(grid, 'Geodaten', () => network(settings))
    action(grid, 'Klangmischer', mixer)
    action(grid, 'Steuerung anzeigen', controls)
    action(panel, 'Fertig', done, true)
  }
  function pilot() {
    app.pause()
    refresh()
    const p = app.walk,
      f = app.flight
    open('Pilot', '', resume)
    const stack = el('div', 'stack', panel)
    const button = (name, fn) =>
      action(stack, name, () => {
        resume()
        fn()
      })
    if (p?.kind === 'jump') {
      if (!p.landed) {
        if (!p.deployed) button('Fallschirm öffnen · Leertaste', () => p.open())
        button('Kamera wechseln · C', app.camera)
        el(
          'p',
          'note',
          panel,
          'Mit A und D lenken, mit W und S die Fahrt verändern. Die Flughelfer öffnen den Schirm in Bodennähe automatisch.',
        )
      } else el('p', 'note', panel, 'Du bist gelandet. Mit WASD gehen und mit der Maus umsehen.')
    } else {
      if (!p) button(app.view === 6 ? 'Zur Verfolgerkamera · F7' : 'Filmkamera · F7', app.cinematic)
      if (!p) button('Detailkamera · N', app.inspect)
      if (!p) button(app.view === 4 ? 'Zur Verfolgerkamera · T' : 'Begleitkamera · T', app.escort)
      if (p) button('Zum Pilotensitz · I', app.returnToSeat)
      if (p?.kind !== 'cabin') button('Kabine betreten · I', app.toggleCabin)
      if (f.onGround) {
        if (p?.kind !== 'walk')
          button('Abstellen und aussteigen · Umschalt + U', () => app.toggleWalk(true))
      } else {
        el(
          'p',
          'note',
          stack,
          'Der Flug läuft beim Gang durch die Kabine mit Stabilisierung weiter. Nach dem Absprung steuerst du die Spielfigur. Mit der Leertaste öffnest du den Schirm.',
        )
        button('Abspringen · X', app.jump)
      }
    }
    action(panel, 'Zurück', resume, true)
  }
  function logbook() {
    const c = app.circuit
    if (!c?.record) return
    app.pause()
    refresh()
    if (c.plan) {
      const r = c.record
      open('Ankunft in ' + port(c.plan.to).name, 'logbook', resume)
      el(
        'p',
        'log-sub',
        panel,
        c.plan.from +
          '  →  ' +
          c.plan.to +
          '   ·   ' +
          r.spec +
          '   ·   ' +
          (c.saved ? 'Im Flugbuch gespeichert' : 'Lokaler Speicher nicht verfügbar'),
      )
      const stats = el('div', 'log-stats', panel)
      for (const [label, value] of [
        ['Zurückgelegt', (r.total / 1000).toFixed(1) + ' km'],
        ['Flugzeit', Math.floor(r.airborne / 60) + ' min ' + Math.floor(r.airborne % 60) + ' s'],
        ['Wegpunkte erreicht', r.visited + ' / ' + r.fixes],
        ['Verbrauch', r.fuel.toFixed(1) + ' l'],
        ['Aufsetzen', Math.round(r.sink) + ' ft/min'],
        ['Zur Pistenmitte', Math.abs(r.side).toFixed(1) + ' m'],
        ['Grösste Höhe', Math.round(r.maxAltitude) + ' m'],
        [
          'Parkposition',
          r.parking === null
            ? 'Piste ' + c.strip.number
            : c.stand + ' · ' + r.parking.toFixed(1) + ' m',
        ],
      ]) {
        const row = el('div', '', stats)
        el('small', '', row, label)
        el('strong', '', row, value)
      }
      if (r.traffic?.length)
        el(
          'p',
          'log-sub',
          panel,
          r.traffic
            .map(
              (t) =>
                t.code + ' · ' + t.movements + ' Bewegungen · ' + Math.round(t.wait) + ' s Wartezeit',
            )
            .join('    /    '),
        )
      const actions = el('div', 'stack', panel)
      action(
        actions,
        'Zum Rundgang',
        () => {
          resume()
          app.toggleWalk(true)
        },
        true,
      )
      action(actions, 'Im Cockpit bleiben', resume)
      action(actions, 'Zur Flugauswahl', home)
      return
    }
    const stand = c.strip.code === 'LSZS' ? 'S5' : 'E5'
    open('Zurück am Stand ' + stand, 'logbook', resume)
    const r = c.record
    const stamp = (seconds) =>
      Math.floor(seconds / 60) + ' min ' + String(Math.floor(seconds % 60)).padStart(2, '0') + ' s'
    const fmt = (x, n = 1) => x.toFixed(n).replace('.', ',')
    el(
      'p',
      'log-sub',
      panel,
      c.strip.name.toUpperCase() +
        '   /   ' +
        c.strip.code +
        '   ·   DAHER TBM 960   ·   ' +
        app.spec.reg,
    )
    const route = el('div', 'log-route', panel)
    for (const way of [
      stand,
      c.strip.number,
      c.points.length + ' / ' + c.points.length,
      c.strip.number,
      stand,
    ])
      el('span', '', route, way)
    const stats = el('div', 'log-stats', panel)
    for (const [label, value] of [
      ['Gesamtdauer', stamp(r.time)],
      ['Davon in der Luft', stamp(r.airborne)],
      ['Gesamtstrecke', fmt(r.total / 1000) + ' km'],
      ['Kraftstoffverbrauch', fmt(r.fuel) + ' l'],
      ['Sinkrate beim Aufsetzen', Math.round(c.result.sink) + ' ft/min'],
      ['Zur Pistenmitte', fmt(Math.abs(c.result.side)) + ' m'],
      ['Rollstrecke inkl. Startlauf', fmt((r.departure + r.return) / 1000, 2) + ' km'],
      ['Zum Haltepunkt ' + stand, fmt(r.parking) + ' m'],
    ]) {
      const cell = el('div', '', stats)
      el('small', '', cell, label)
      el('strong', '', cell, value)
    }
    const actions = el('div', 'stack', panel)
    action(
      actions,
      'Zum Rundgang',
      () => {
        resume()
        app.toggleWalk(true)
      },
      true,
    )
    action(actions, 'Im Cockpit bleiben', resume)
    action(actions, 'Zur Flugauswahl', home)
  }
  async function network(back) {
    if (!back) {
      app.pause()
      refresh()
      back = resume
    }
    open('Geodaten', 'link-panel', back)
    const view = panel.firstChild
    try {
      const { streamPanel } = await import('./stream-panel.js')
      if (panel.open && view === panel.firstChild) streamPanel(app, panel, back)
    } catch (e) {
      console.warn('Geodatenanzeige', e)
      if (view === panel.firstChild) el('p', '', panel, 'Die Anzeige konnte nicht geladen werden.')
    }
  }
  function pause(reason) {
    app.pause()
    refresh()
    open('Flug pausiert', '', resume)
    if (typeof reason === 'string') el('p', 'note', panel, reason)
    const trip = app.circuit?.plan
    const route = trip ? port(trip.from).name + ' → ' + port(trip.to).name : app.spot.name
    el('p', '', panel, app.spec.name + '   ·   ' + route)
    const stack = el('div', 'stack', panel)
    action(stack, 'Weiterfliegen', resume, true)
    if (app.plan) action(stack, 'Streckenkarte · Y', chart)
    action(stack, 'Geodaten · F8', () => network(pause))
    if (app.circuit?.full && app.circuit.record) action(stack, 'Flugauswertung', logbook)
    action(stack, 'Pilot und Kabine', pilot)
    action(stack, 'Steuerung', controls)
    action(stack, 'Wetter & Zeit', weather)
    action(stack, 'Einstellungen', settings)
    action(stack, 'Flug neu starten', restart)
    action(stack, 'Zur Flugauswahl', home)
  }
  function resume() {
    close()
    app.resume()
    refresh()
  }
  function home() {
    close()
    app.home()
    refresh()
  }
  function restart() {
    close()
    app.begin()
    refresh()
  }
  function end(reason) {
    open(reason, '', null)
    if (app.flight.wreck) {
      const { normal, speed, contact } = app.flight.wreck.hit
      const loc =
        contact.name === 'links'
          ? 'linke Seite'
          : contact.name === 'rechts'
            ? 'rechte Seite'
            : contact.name
      el(
        'p',
        'note',
        panel,
        'Erstkontakt · ' +
          (contact.obstacle ? contact.obstacle + ' · ' : '') +
          loc +
          '    /    ' +
          (speed * 1.94384).toFixed(0) +
          ' kt    /    ' +
          normal.toFixed(1) +
          ' m/s senkrecht zur Oberfläche',
      )
    }
    const stats = el('div', 'stats', panel)
    for (const [label, v] of [
      ['Flugzeit', Math.floor(app.flight.time / 60) + 'm ' + Math.floor(app.flight.time % 60) + 's'],
      ['Strecke', (app.flight.distance / 1000).toFixed(1) + ' km'],
      ['Flugzeug', app.spec.name],
    ]) {
      el('small', '', el('span', '', stats, v), label)
    }
    const stack = el('div', 'stack', panel)
    action(stack, 'Erneut fliegen', restart, true)
    action(stack, 'Zur Flugauswahl', home)
    refresh()
  }
  function applyPlan(plan) {
    close()
    if (!plan) {
      const place = places.find((p) => p.airport === app.place.airport)
      return choose(place)
    }
    app.plan = plan
    app.apron = plan.apron
    app.practice = false
    app.place = departureSpot(plan)
    app.start = plan.start
    app.reset()
    refresh()
  }
  async function showPlanner(live) {
    if (live) {
      app.pause()
      refresh()
    }
    try {
      const { planner } = await import('./route-panel.js')
      if (app.state !== (live ? 'paused' : 'home')) return
      planner({ app, panel, open, back: live ? resume : close, apply: applyPlan, live })
    } catch (err) {
      console.error(err)
      if (live) pause()
      notify('Flugplanung konnte nicht geladen werden.')
    }
  }
  const chart = () => showPlanner(true)
  $('planner').onclick = () => showPlanner(false)
  $('location').onclick = () => {
    $('departure-query').focus()
    $('departure-query').select()
  }
  $('previous').onclick = () => shift(-1)
  $('next').onclick = () => shift(1)
  $('settings').onclick = settings
  for (const [id, show] of [
    ['fleet', hangar],
    ['start', position],
    ['weather', weather],
  ]) {
    const field = $(id)
    field.setAttribute('aria-expanded', 'false')
    field.setAttribute('aria-controls', 'panel')
    field.setAttribute('aria-haspopup', 'dialog')
    field.onclick = () => {
      if (anchor === field) return close()
      show()
      const current = panel.querySelector('.chosen')
      if (current) current.scrollIntoView({ block: 'nearest' })
    }
  }
  $('menu-hour').oninput = (e) => {
    if (anchor) close()
    s.hour = +e.target.value
    refresh()
  }
  $('fly').onclick = () => (app.state === 'loading' ? home() : restart())
  $('pause').onclick = pause
  $('pilot').onclick = pilot
  $('camera').onclick = () => app.camera()
  $('flightSound').onclick = () => $('sound').click()
  $('sound').onclick = () => {
    s.sound = !s.sound
    app.audio()
    app.save()
    refresh()
  }
  $('fullscreen').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      notify('Vollbild ist hier nicht verfügbar.')
    }
  }
  let previousChecklist = ''
  function course() {
    const box = $('course'),
      c = app.circuit,
      f = app.flight
    box.hidden = !(c?.visible && app.hud && app.state === 'flight' && !app.walk)
    if (box.hidden) return
    box.classList.toggle('external', app.view !== 1)
    box.classList.toggle('taxi', !!c.taxi)
    if (c.plan && c.phase === 'outside') {
      box.classList.add('warning')
      box.firstElementChild.textContent = 'Ausserhalb der Zielpiste aufgesetzt'
      box.lastElementChild.textContent =
        'Flugplan bleibt aktiv  ·  ' + c.plan.to + '  /  Piste ' + c.path.dest.number
      return
    }
    box.classList.toggle('warning', !!c.taxi && (c.taxi.overspeed || c.taxi.miss > 13))
    if (c.taxi || c.result?.early) {
      const [label, value] = c.taxi
        ? c.taxi.prompt(f)
        : ['Start ausserhalb der Route', 'Beim Start auf Piste ' + c.strip.number + ' ausrichten']
      const instruction = c.taxi?.assist ? 'Rollhilfe   ·   ' + label : label
      if (box.firstElementChild.textContent !== instruction)
        box.firstElementChild.textContent = instruction
      if (box.lastElementChild.textContent !== value) box.lastElementChild.textContent = value
      return
    }
    const { heading, altitude, distance, side } = c.guidance(f)
    const r = c.result
    const title =
      r && c.plan
        ? c.finished
          ? 'Reise abgeschlossen'
          : 'Gelandet · Parkbremse und Motor aus'
        : r
          ? r.success
            ? c.finished
              ? 'Übungsrunde abgeschlossen'
              : 'Gelandet · Checkliste K'
            : 'Runde verfehlt'
          : c.index + 1 + ' / ' + c.points.length + '   ' + c.target.label
    const info = r
      ? Math.round(r.sink) + ' ft/min  ·  ' + Math.abs(r.side).toFixed(1) + ' m zur Achse'
      : (c.index === c.points.length - 1
          ? Math.round(Math.abs(side)) +
            ' m ' +
            (Math.abs(side) < 1 ? 'auf Achse' : side > 0 ? 'rechts' : 'links')
          : heading + '°') +
        '  ·  ' +
        distance.toFixed(1) +
        ' km  ·  ' +
        Math.round(altitude * 3.28084) +
        ' ft'
    if (box.firstElementChild.textContent !== title) box.firstElementChild.textContent = title
    if (box.lastElementChild.textContent !== info) box.lastElementChild.textContent = info
  }
  function checklist() {
    course()
    const f = app.flight,
      box = $('checklist')
    const show = app.state === 'flight' && app.checklist && app.hud && f.systems && !app.walk
    box.hidden = !show
    if (!show) return
    const { title, items } = app.circuit?.checklist(f) ?? f.systems.checklist(f, app.start === 2)
    const signature = JSON.stringify([title, items, app.circuit?.phase])
    if (previousChecklist === signature) return
    previousChecklist = signature
    box.replaceChildren()
    const head = el('div', 'checkhead', box)
    el('strong', '', head, title)
    const close = el('button', '', head, 'K ×')
    close.ariaLabel = 'Checkliste ausblenden'
    close.onclick = () => {
      app.checklist = false
    }
    const next = items.findIndex((row) => !row[2])
    for (const [i, [text, id, done]] of items.entries()) {
      const row = el('div', done ? 'checked' : i === next ? 'current' : '', box)
      el('span', '', row, text)
      const key = switches.find((s) => s[0] === id)?.[3] || id
      el('kbd', '', row, done ? '✓' : key)
    }
    if (next === -1)
      el(
        'strong',
        'done',
        box,
        f.onGround
          ? f.systems.wentFlying
            ? 'Geparkt · Motor aus'
            : app.circuit?.taxi
              ? 'Rollbereit · A / D lenken'
              : 'Startbereit · W für Schub'
          : title === 'Landeanflug'
            ? 'Landekonfiguration bereit'
            : 'Reiseflug',
      )
  }
  return { refresh, pause, end, resume, controls, checklist, logbook, chart, network }
}
