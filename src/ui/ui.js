import { fleetMenu, skyMenu, conditions, hours, navigateChoices } from './flight-menu.js'
import {
  DEFAULT_KEYBINDS,
  DEFAULT_INPUT_CONFIG,
  KEYBIND_LABELS,
  detectGamepad,
} from '../flight/gamepad.js'
import { touchText } from './touch-text.js'
import { icon } from './icons.js'
import { port, standAt, apronAircraft } from '../flight/airport-spots.js'
import { switches } from '../aircraft/switch-defs.js'
import { places, airports, weatherNames, clock } from '../flight/data.js'
import { departurePicker } from './departure-picker.js'
import { startModes as starts } from '../flight/departures.js'
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id)
/** @type {HTMLDialogElement} */
const panel = $('panel')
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
    $('toast').textContent = s && document.body.classList.contains('touch-ui') ? touchText(s) : s
    $('toast').hidden = !s
    timer = setTimeout(() => ($('toast').hidden = true), ms)
  }
})()
export function interfaceUI(app) {
  const { settings: s } = app
  const deps = { open, close, home, resume, restart, refresh }
  let realCareer = null
  let careerLoading = null
  let failureDefs = null
  let failuresLoading = null
  const loadFailureDefs = () =>
    (failuresLoading ??= import('../flight/failures.js').then((m) => (failureDefs = m.FAILURE_DEFS)))
  const loadCareer = () =>
    (careerLoading ??= import('./career-ui.js').then(
      (m) => (realCareer = m.careerControls(app, panel, deps)),
    ))
  const careerBtn = $('career')
  if (careerBtn) careerBtn.onclick = () => void loadCareer().then((c) => c.board())
  const career = {
    leave: () => realCareer?.leave(),
    extra: (stack) => realCareer?.extra(stack),
    update: (ts) => realCareer?.update(ts),
    log: (p) => {
      if (realCareer) return realCareer.log(p)
      if (app.landing?.result) void loadCareer().then((c) => c.log(p))
    },
    backToBoard: () => void loadCareer().then((c) => c.backToBoard()),
    report: () => {
      if (realCareer) return realCareer.report()
      void loadCareer().then((c) => c.report())
    },
  }
  let realChallenges = null
  let challengesLoading = null
  const loadChallenges = () =>
    (challengesLoading ??= import('./challenge-ui.js').then(
      (m) => (realChallenges = m.challengeControls(app, panel, deps)),
    ))
  const challengeBtn = $('challenges')
  if (challengeBtn) challengeBtn.onclick = () => void loadChallenges().then((c) => c.board())
  const challenges = {
    board: (c) => void loadChallenges().then((m) => m.board(c)),
    start: (c, rec) => void loadChallenges().then((m) => m.start(c, rec)),
    finish: () => realChallenges?.finish(),
    report: () => {
      if (realChallenges) return realChallenges.report()
      void loadChallenges().then((m) => m.report())
    },
    leave: () => realChallenges?.leave(),
    extra: (stack) => realChallenges?.extra(stack),
    splitsFor: (id, model) => realChallenges?.splitsFor(id, model) ?? null,
    createSession: (course, grid, splits) =>
      realChallenges?.createSession(course, grid, splits) ?? null,
  }
  let back = null
  let anchor = null
  function close() {
    panel.close()
    if (panel.classList.contains('key-guide')) panel.replaceChildren()
    anchor?.setAttribute('aria-expanded', 'false')
    anchor = null
    panel.style.removeProperty('top')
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
  $('hangar').addEventListener('scroll', placeMenu)
  panel.addEventListener('keydown', (e) => {
    if (anchor || panel.classList.contains('preview')) navigateChoices(e)
  })
  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = /** @type {Node | null} */ (event.target)
      if (anchor && !panel.contains(target) && !anchor.contains(target)) close()
    },
    true,
  )
  document.addEventListener('keydown', (event) => {
    if (event.isComposing || event.defaultPrevented || event.altKey) return
    // A native search field consumes the first Escape when it contains text.
    // Leave the guide once and don't forward that key to the resumed flight.
    if (
      panel.open &&
      panel.classList.contains('key-guide') &&
      (event.key === 'Escape' || event.key === 'F1')
    ) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) back?.()
      return
    }
    if (event.key === 'F1' && !event.ctrlKey && !event.metaKey) {
      if ((!panel.open || anchor) && ['home', 'flight'].includes(app.state) && !$('hangar').inert) {
        event.preventDefault()
        if (!event.repeat) quickHelp()
      }
      return
    }
    if (app.state !== 'home' || $('hangar').inert || (panel.open && !anchor)) return
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.repeat) {
      event.preventDefault()
      restart()
      return
    }
    if (
      event.key === '/' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !(/** @type {Element | null} */ (event.target)?.matches('input,select,textarea'))
    ) {
      event.preventDefault()
      if (anchor) close()
      $('departure-query').focus()
      $('departure-query').select()
      return
    }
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
      x.setAttribute('aria-label', anchor ? 'Schliessen' : 'Zurück')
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
    const { spec, start } = app
    refreshDepartures()
    refreshFleet(spec)
    refreshSky()
    $('departure-name').textContent = app.plan ? app.place.name : (app.spot?.name ?? app.place.name)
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
    document.body.classList.toggle('touch-ui', !!s.touch)
    const launching = app.state === 'loading'
    const menu = app.state === 'home' || launching
    $('hangar').hidden = !menu
    $('hangar').toggleAttribute('data-launching', launching)
    for (const section of /** @type {NodeListOf<HTMLElement>} */ (
      document.querySelectorAll('#hangar header,.flight-setup,.launchbar .field')
    ))
      section.inert = launching
    $('fly').title = launching ? 'Abbrechen (Esc)' : 'Flug starten (Strg + Eingabe)'
    $('fly').querySelector('span').textContent = launching ? 'Abbrechen' : 'Flug starten'
    $('fly').querySelector('i').innerHTML = icon(launching ? 'close' : 'arrow')
    $('scene').hidden = menu
    if (app.state !== 'flight') $('approach-aid').hidden = true
    if (menu) {
      $('load').hidden = true
      $('course').hidden = true
      $('checklist').hidden = true
    }
    if (app.state !== 'flight') $('toast').classList.remove('below-nav')
    $('flightbar').hidden = app.state !== 'flight' || !app.hud
    $('instruments').hidden =
      menu || app.state === 'impact' || (app.state === 'ended' && !!app.flight?.wreck)
  }
  const choose = (place, start = 0, practice = false, apron = false) => {
    close()
    if (app.plan) notify('Freiflug gewählt · Flugplan deaktiviert')
    app.plan = null
    app.apron = apron
    app.practice = practice
    app.place = place
    app.start = start
    app.reset()
    refresh()
  }
  const refreshDepartures = departurePicker(app, choose, option)
  const refreshSky = skyMenu(document.querySelector('.sky-menu'), app, refresh)
  const refreshFleet = fleetMenu($('fleet'), (a) => {
    if (app.spec === a) return close()
    app.spec = a
    if (app.plan) {
      if (a.id === 'sail') app.plan.start = 0
      if (!apronAircraft(a)) app.plan.apron = false
      applyPlan(app.plan)
      return
    }
    if (a.id === 'sail' && app.start === 3) app.start = 1
    if (a.id === 'sail' && app.start === 1) {
      app.start = 0
      notify('Der Segler startet in der Luft.')
    }
    choose(app.place, app.start, app.practice && apronAircraft(a), app.apron && apronAircraft(a))
  })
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
      if (app.plan && i === 2) return
      if (i === 1 && app.spec.id === 'sail') return
      if (i === 3 && app.spec.id === 'sail') return
      option(
        grid,
        name,
        text[i],
        app.start === i && !app.practice && !app.apron,
        () => (app.plan ? applyPlan({ ...app.plan, start: i, apron: false }) : choose(app.place, i)),
        icon(i === 1 ? 'takeoff' : 'plane'),
      ).dataset.mode = i
    })
    if (app.plan) {
      const stand = standAt(app.plan.from)
      if (stand && apronAircraft(app.spec))
        option(
          grid,
          'Vorfeld ' + port[0],
          'Kaltstart am Stand ' + stand,
          !!app.apron,
          () => applyPlan({ ...app.plan, start: 3, apron: true }),
          icon('pin'),
        )
      el(
        'div',
        'note',
        panel,
        'Der Flugplan bleibt aktiv. Für einen freien Anflug oder eine Übungsrunde kannst du in der Flugplanung zum Freiflug wechseln.',
      )
      return
    }
    if (apronAircraft(app.spec)) {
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
    if (apronAircraft(app.spec))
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
        ? apronAircraft(app.spec)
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
      if (
        [
          'volume',
          'motor',
          'environment',
          'callouts',
          'gamepadDeadzone',
          'gamepadSensitivity',
        ].includes(key)
      )
        app.save()
      refresh()
    }
  }
  function weather() {
    const last = panel.querySelector('.weather-list') && panel.contains(document.activeElement)
    const scroll = last ? panel.scrollTop : 0
    const focused = last
      ? [...panel.querySelectorAll('button')].indexOf(
          /** @type {HTMLButtonElement} */ (document.activeElement),
        )
      : -1
    const done = pause
    open('Wetter & Zeit', 'preview', done)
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
    for (const [label, h] of hours) {
      const b = el('button', s.hour === h ? 'active' : '', times, label)
      b.onclick = () => {
        s.hour = h
        refresh()
        weather()
      }
    }
    slider('Tageszeit', 0, 23.75, 0.25, 'hour', clock)
    weatherOptions()
    action(panel, 'Fertig', done, true)
    if (focused >= 0) {
      panel.scrollTop = scroll
      panel.querySelectorAll('button')[focused]?.focus()
    }
  }
  function weatherDetails() {
    open('Wetterdetails', '', close)
    weatherOptions()
    action(panel, 'Fertig', close, true)
  }
  function swissWeather(back = weather) {
    open('Livewetter · Schweiz', '', back)
    const status = el(
      'p',
      'log-sub',
      panel,
      'Aktuelle Open-Meteo-Daten für alle 9 Flugplätze werden geladen …',
    )
    const list = el('div', 'swiss-weather-list', panel)
    app.liveWeather
      .loadSwissAirports(airports)
      .then((items) => {
        status.textContent = `${items.length} Schweizer Flugplätze · Modellwetter für die Simulation (5 min Cache)`
        list.replaceChildren()
        for (const item of items) {
          const row = el('div', 'swiss-weather-row', list)
          const head = el('div', 'swiss-weather-head', row)
          el('strong', '', head, `${item.name} · ${item.code}`)
          el(
            'span',
            'swiss-weather-badge',
            head,
            `${Math.round(item.direction)}° / ${Math.round(item.wind * 1.944)} kt · ${Math.round(item.temperature)} °C`,
          )
          el('code', 'metar-line', row, item.metar)
          const btn = action(row, 'Dort starten', () => {
            app.place = port(item.code)
            app.start = 1
            app.plan = null
            app.practice = false
            app.apron = false
            app.liveWeather.enable()
            app.liveWeather.applyObservation(item, app.place.lon, app.place.lat)
            app.reset()
            close()
            refresh()
          })
          btn.classList.add('swiss-go')
        }
      })
      .catch(() => {
        status.textContent = 'Wetterdienst aktuell nicht erreichbar. Bitte später erneut versuchen.'
      })
    action(panel, 'Zurück', back, true)
  }
  function weatherOptions() {
    if (app.liveWeather.active) {
      const live = s.live
      if (live) {
        el('code', 'metar-line', panel, app.liveWeather.formatMetar(app.place?.airport ?? 'LSZH', live))
        const grid = el('div', 'live-grid', panel)
        const tiles = [
          [
            'Wind / Böen',
            `${Math.round(live.direction)}° / ${Math.round(live.wind * 1.944)} kt` +
              (live.gust > 0.05 ? ` (G ${Math.round((live.wind + live.gust * 12) * 1.944)})` : ''),
          ],
          ['Sichtweite', `${(live.visibility / 1000).toFixed(1)} km`],
          ['Wolkenbasis', `${Math.round(live.base)} m MSL`],
          [
            'Temp / Taupunkt',
            `${Math.round(live.temperature)}° / ${Math.round(live.dewPoint ?? live.temperature)}°C`,
          ],
          ['QNH', live.qnh ? `${live.qnh} hPa` : 'Standard'],
          [
            '0°-Grenze / Eis',
            `${Math.round(live.freezingLevelM ?? 2000)} m · ` +
              (live.icingRisk === 'moderate'
                ? 'mässig'
                : live.icingRisk === 'light'
                  ? 'leicht'
                  : 'keine'),
          ],
        ]
        for (const [k, v] of tiles) {
          const tile = el('div', 'live-tile', grid)
          el('small', '', tile, k)
          el('strong', '', tile, v)
        }
      }
      const actions = el('div', 'live-actions', panel)
      if (!live && app.liveWeather.failed) {
        action(actions, 'Erneut versuchen', () => {
          const [lon, lat] = app.world?.grid
            ? app.world.grid.geo(app.flight.pos)
            : [app.place.lon, app.place.lat]
          app.liveWeather.refresh(lon, lat)
          refresh()
        })
      }
      if (live) {
        action(actions, 'Jetzt aktualisieren', () => {
          const [lon, lat] = app.world?.grid
            ? app.world.grid.geo(app.flight.pos)
            : [app.place.lon, app.place.lat]
          app.liveWeather.refresh(lon, lat)
          refresh()
        })
        action(actions, `Echtzeit (${live.time})`, () => {
          app.liveWeather.syncClock()
          refresh()
          weather()
        })
      }
      action(actions, '9 Schweizer Plätze', () => swissWeather(weather))
      el(
        'p',
        'note',
        panel,
        'Bewölkung, Sicht, Niederschlag, QNH und Wind (inkl. Höhenwind) werden alle 15 Minuten und bei grösseren Ortswechseln weich überblendet.',
      )
      return
    }
    const boardRow = el('div', 'live-actions', panel)
    action(boardRow, 'Livewetter · 9 Schweizer Plätze', () => swissWeather(weather))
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
  }
  function quickHelp() {
    if (app.state === 'flight') {
      app.pause()
      refresh()
      controls(resume)
    } else if (app.state === 'home') controls(close)
  }
  $('help').onclick = $('flightHelp').onclick = quickHelp
  function inputSettings() {
    let activeCleanup = null
    const cleanupAnd = (fn) => () => {
      activeCleanup?.()
      fn()
    }
    open('Eingabe & Joystick', '', cleanupAnd(settings))
    panel.addEventListener('close', () => activeCleanup?.(), { once: true })
    const pad = detectGamepad(navigator.getGamepads?.())
    el(
      'p',
      'note',
      panel,
      pad
        ? `Verbundenes Gerät: ${pad.id} (${pad.axesCount} Achsen, ${pad.buttonsCount} Tasten)`
        : 'Kein Gamepad oder Joystick erkannt. Schliesse ein USB-/Bluetooth-Gerät an und drücke eine Taste.',
    )
    slider('Totzone (Deadzone)', 0.02, 0.25, 0.01, 'gamepadDeadzone', (x) => Math.round(x * 100) + ' %')
    slider('Empfindlichkeit', 0.5, 1.8, 0.05, 'gamepadSensitivity', (x) => Math.round(x * 100) + ' %')
    const toggles = el('div', 'stack', panel)
    const toggleRow = (label, info, key) => {
      const r = el('label', 'row', toggles),
        t = el('span', '', r)
      el('strong', '', t, label)
      el('small', '', t, info)
      const box = el('input', 'switch', r)
      box.type = 'checkbox'
      box.checked = !!s[key]
      box.onchange = () => {
        s[key] = box.checked
        app.save()
      }
    }
    toggleRow('Nickachse invertieren', 'Ziehen/Drücken auf dem Joystick umkehren', 'invertPitch')
    toggleRow('Gierachse invertieren', 'Seitenruder-/Twist-Richtung umkehren', 'invertYaw')
    el('h3', '', panel, 'Tastenbelegung')
    el(
      'p',
      'note',
      panel,
      'Auf eine Taste klicken und dann die gewünschte neue Taste drücken (Esc bricht ab).',
    )
    const list = el('div', 'stack', panel)
    for (const [key, label] of KEYBIND_LABELS) {
      const row = el('div', 'row', list)
      const text = el('span', '', row)
      el('strong', '', text, label)
      const btn = el('button', '', row, s.keybinds?.[key] ?? DEFAULT_KEYBINDS[key])
      btn.onclick = () => {
        activeCleanup?.()
        btn.textContent = 'Taste drücken…'
        const onKey = (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
          cleanup()
          if (ev.code !== 'Escape') {
            s.keybinds = { ...(s.keybinds ?? DEFAULT_KEYBINDS), [key]: ev.code }
            app.save()
          }
          btn.textContent = s.keybinds?.[key] ?? DEFAULT_KEYBINDS[key]
        }
        const cleanup = () => {
          window.removeEventListener('keydown', onKey, true)
          activeCleanup = null
        }
        activeCleanup = cleanup
        window.addEventListener('keydown', onKey, true)
      }
    }
    action(panel, 'Standard wiederherstellen', () => {
      activeCleanup?.()
      s.keybinds = { ...DEFAULT_KEYBINDS }
      s.gamepadDeadzone = DEFAULT_INPUT_CONFIG.deadzone
      s.gamepadSensitivity = DEFAULT_INPUT_CONFIG.sensitivity
      s.invertPitch = false
      s.invertYaw = false
      app.save()
      inputSettings()
    })
    action(
      panel,
      'Fertig',
      () => {
        activeCleanup?.()
        settings()
      },
      true,
    )
  }
  function controls(done) {
    const onBack = typeof done === 'function' ? done : app.state === 'home' ? settings : pause
    void import('./controls-help.js').then(({ renderControlsHelp }) =>
      renderControlsHelp(panel, el, open, onBack),
    )
  }
  function mixer() {
    open('Klangmischer', '', settings)
    for (const [label, key] of [
      ['Gesamtlautstärke', 'volume'],
      ['Eigene Triebwerke', 'motor'],
      ['Wind, Wetter und Flugverkehr', 'environment'],
      ['Cockpit-Callouts & Warnungen', 'callouts'],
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
  function radioMenu(back = pause) {
    open('ATC-Funk · Schweiz', '', back)
    if (!app.atc && app.ensureAtc) {
      app.ensureAtc().then(() => {
        if (panel.open) radioMenu(back)
      })
    }
    const stInfo = app.atc?.nearestStation(app.world, app.flight)
    const code = stInfo?.code ?? 'LSZH'
    const st = app.atc?.station(code) ?? { callsign: 'Zürich Tower', rwy: '16/34', freq: '118.100' }
    const meta = el('div', 'radio-meta', panel)
    el('span', '', meta, `${st.callsign} · ${code} · Piste ${st.rwy}`)
    el('span', '', meta, `${st.freq} MHz`)
    if (s.atc === false) {
      el('p', 'note', panel, 'ATC-Funk ist in den Einstellungen ausgeschaltet.')
    } else if (
      app.flight?.systems &&
      (app.flight.systems.master === false || app.flight.systems.avionics === false)
    ) {
      el('p', 'note', panel, 'Funkgerät ohne Strom — Hauptschalter und Avionik einschalten.')
    }
    const stack = el('div', 'stack', panel)
    const send = (label, kind) => {
      const btn = action(stack, label, () => {
        const msg = app.atcAction?.(kind)
        if (msg) notify(`${msg.freq} ${msg.station} · ${msg.text}`, 6000)
        else notify('Keine Funkverbindung (ATC aus oder Avionik stromlos).', 3500)
        radioMenu(back)
      })
      btn.disabled = s.atc === false
    }
    send('ATIS / Wetter abfragen · F6', 'atis')
    send(app.flight?.onGround ? 'Startfreigabe anfordern' : 'Landefreigabe anfordern', 'clearance')
    send('Durchstarten melden (Go-Around)', 'goaround')
    send('Ausweichflugplatz anfragen (Divert)', 'divert')
    send('MAYDAY · Notfall erklären', 'mayday')
    const hist = app.atc?.history ?? []
    if (hist.length) {
      el('h3', 'settings-group', panel, 'Funkverlauf')
      const list = el('div', 'radio-history', panel)
      for (const m of hist.slice(0, 6)) {
        const item = el('div', `radio-entry is-${m.kind}`, list)
        el('small', '', item, `${m.freq} · ${m.station}`)
        el('div', '', item, m.text)
      }
    }
    action(panel, 'Zurück', back, true)
  }
  function settings() {
    const done = app.state === 'home' ? close : pause
    open('Einstellungen', '', done)
    const grid = el('div', 'stack', panel)
    const group = (title) => el('h3', 'settings-group', grid, title)
    const row = (label, info) => {
      const r = el('label', 'row', grid),
        t = el('span', '', r)
      el('strong', '', t, label)
      if (info) el('small', '', t, info)
      return r
    }
    const addToggle = (name, info, key) => {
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
    group('Grafik & Leistung')
    const select = el(
      'select',
      '',
      row(
        'Grafikqualität',
        'Ab Hoch mit zeitlicher Kantenglättung, Lichtstrahlen und automatischer Belichtung',
      ),
    )
    for (const name of ['Leistung', 'Hoch', 'Ultra']) el('option', '', select, name)
    select.selectedIndex = s.quality
    select.onchange = () => {
      s.quality = select.selectedIndex
      app.save()
    }
    addToggle(
      'Auflösung anpassen',
      'Weniger Bildpunkte, dann eine tiefere Grafikstufe, wenn das Gerät zu langsam ist',
      'adaptive',
    )
    addToggle('Bewegungsunschärfe', 'Kurze Belichtung wie bei einer Filmkamera', 'motionBlur')
    addToggle('Gebäude und Bäume', '3D-Gebäude im Tiefflug, Bäume ab Stufe Hoch', 'buildings')
    addToggle('Flugdaten', 'Bildrate und Geländestufe anzeigen', 'debug')

    group('Flug, Cockpit & HUD')
    const hudSel = el(
      'select',
      '',
      row('HUD-Anzeige', 'Instrumente im Blickfeld oder nur Warnungen und Funk'),
    )
    for (const [val, label] of [
      ['full', 'Vollständig'],
      ['compact', 'Kompakt'],
      ['off', 'Minimal (nur Warnungen)'],
    ]) {
      const opt = el('option', '', hudSel, label)
      opt.value = val
    }
    hudSel.value = s.hudMode ?? 'full'
    hudSel.onchange = () => {
      s.hudMode = hudSel.value
      app.save()
      refresh()
    }
    const liverySel = el(
      'select',
      '',
      row(`Lackierung (${app.spec.name})`, 'Sofortiger Farbwechsel ohne Neustart'),
    )
    const fillLiveries = (variants) => {
      liverySel.replaceChildren()
      variants.forEach((v, i) => {
        const opt = el('option', '', liverySel, v.name)
        opt.value = String(i)
      })
      liverySel.value = String(s.liveries?.[app.spec.id] ?? 0)
    }
    if (liveryMod) fillLiveries(liveryMod.liveryOptions(app.spec.id))
    else {
      fillLiveries([{ name: 'Standard' }])
      void import('../aircraft/livery.js').then((m) => {
        liveryMod = m
        if (liverySel.isConnected) fillLiveries(m.liveryOptions(app.spec.id))
      })
    }
    liverySel.onchange = () => {
      s.liveries = { ...(s.liveries ?? {}), [app.spec.id]: Number(liverySel.value) || 0 }
      app.save()
      refresh()
    }
    const assistEntry =
      app.spec.id === 'heli'
        ? ['Flughelfer H125', 'Stabilisierung mit aktivem SAS · L', 'assist']
        : ['Flughelfer', 'Automatisch aufrichten und trimmen · L', 'assist']
    addToggle(assistEntry[0], assistEntry[1], assistEntry[2])
    addToggle('Fallschirmautomatik', 'Schirm in Bodennähe automatisch öffnen', 'autoChute')
    addToggle(
      'Kopfbewegung im Cockpit',
      'G-Kräfte, Aufsetzstoss, Rollen und Böen sanft spüren',
      'headShake',
    )
    addToggle('Tageszeit läuft weiter', 'Sonnenstand wandert im Flug langsam weiter (20×)', 'timeCycle')

    group('Welt & Verkehr')
    addToggle('Flugverkehr', 'Simulierte Flüge in der Umgebung und auf der Karte', 'traffic')
    addToggle('Strassenverkehr', 'Autos, Busse, Lastwagen, Züge und Trams', 'roadTraffic')
    addToggle('Schiffsverkehr', 'Passagierschiffe und Boote an der Limmat', 'ships')
    addToggle('Kondensstreifen', 'In kalter Höhenluft · am Gotthard direkt sichtbar', 'trails')
    addToggle('Blitze', 'Lichtblitze und Donner beim Gewitter', 'lightning')
    addToggle('Minimap', 'Kleine Navigationskarte im Flug · Umschalt + M', 'minimap')

    group('Audio, Funk & Steuerung')
    addToggle('Ton', 'Triebwerk, Wind, Fahrwerk und Wetter', 'sound')
    addToggle('ATC-Funk & ATIS', 'Turmfunk, Freigaben und Wetteransage · F6', 'atc')
    addToggle('Touch-Steuerung', 'Schubhebel, Knüppel und Tasten auf dem Bildschirm', 'touch')
    action(grid, 'Klangmischer', mixer)
    action(grid, 'Eingabe & Joystick', inputSettings)
    action(grid, 'ATC-Funk & Verlauf', () => radioMenu(settings))
    action(grid, 'Störungen & Notfälle', () => emergencies(settings))
    action(grid, 'Geodaten', () => network(settings))
    action(grid, 'Steuerung anzeigen', controls)
    action(panel, 'Fertig', done, true)
  }
  function emergencies(back = pause) {
    open('Störungen & Notfälle', '', back)
    const stack = el('div', 'stack', panel)
    const modeRow = el('label', 'row', stack)
    const modeText = el('span', '', modeRow)
    el('strong', '', modeText, 'Zufällige Störungen')
    el('small', '', modeText, 'Optionale Ereignisse im Flug (Standard: Aus)')
    const modeSel = el('select', '', modeRow)
    const modes = [
      ['off', 'Aus'],
      ['rare', 'Selten'],
      ['realistic', 'Realistisch'],
      ['intense', 'Intensiv'],
    ]
    for (const [id, label] of modes) {
      const opt = el('option', '', modeSel, label)
      opt.value = id
    }
    modeSel.value = s.failureMode ?? 'off'
    modeSel.onchange = () => {
      s.failureMode = modeSel.value
      app.save()
    }
    const f = app.flight
    const fm = f?.failures
    const active = fm?.activeList() ?? []
    if (active.length) {
      el('p', 'note', panel, 'Aktiv: ' + active.map((a) => a.title).join(' · '))
      action(stack, 'Alle Störungen beheben', () => {
        fm.clearAll(f)
        notify('Alle Störungen behoben', 3500)
        emergencies(back)
      })
    }
    el('p', 'log-sub', panel, 'Gezielt für das Notfalltraining im aktuellen Flug auslösen:')
    if (!failureDefs) {
      el('p', 'note', panel, 'Störungen werden geladen …')
      void loadFailureDefs().then(() => {
        if (panel.open) emergencies(back)
      })
    } else {
      for (const def of Object.values(failureDefs)) {
        const canUse = Boolean(fm?.applicable(def.id, f) && !fm.active.has(def.id))
        const btn = action(stack, `${def.severity === 'warning' ? '⚠ ' : '• '}${def.title}`, () => {
          const ev = fm?.trigger(def.id, f, f.time)
          if (ev) notify(`${ev.title} · ${ev.advice}`, 5500)
          emergencies(back)
        })
        btn.title = def.advice
        btn.disabled = !canUse
      }
    }
    action(panel, 'Zurück', back, true)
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
          'Mit A und D lenken, mit W und S die Fahrt verändern. ' +
            (s.autoChute
              ? 'Der Schirm öffnet sich in Bodennähe automatisch.'
              : 'Schirm mit Leertaste öffnen.'),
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
      career.log(panel)
      const actions = el('div', 'stack', panel)
      career.extra(actions)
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
        '   ·   ' +
        app.spec.name.toUpperCase() +
        '   ·   ' +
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
    career.log(panel)
    const actions = el('div', 'stack', panel)
    career.extra(actions)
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
    if (!app.assignment) action(stack, 'Wetter & Zeit', weather)
    action(stack, 'ATC-Funk · F6', () => radioMenu(pause))
    career.extra(stack)
    challenges.extra(stack)
    action(stack, 'Störungen & Notfälle', () => emergencies(pause))
    action(stack, 'Einstellungen', settings)
    action(stack, app.start === 2 ? 'Anflug wiederholen' : 'Flug neu starten', restart)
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
    action(stack, app.start === 2 ? 'Anflug wiederholen' : 'Erneut fliegen', restart, true)
    if (app.challengeCourse)
      action(stack, 'Alle Parcours', () => {
        home()
        challenges.board(app.challengeCourse)
      })
    if (app.assignment) action(stack, 'Zur Karriere', career.backToBoard)
    action(stack, 'Zur Flugauswahl', home)
    refresh()
  }
  /** @type {any} */
  let liveryMod = null
  /** @type {any} */
  let voyageMod = null
  function applyPlan(plan) {
    close()
    if (!plan) {
      const place = places.find((p) => p.airport === app.place.airport)
      return choose(place)
    }
    if (!voyageMod) {
      void import('../flight/voyage.js').then((m) => {
        voyageMod = m
        applyPlan(plan)
      })
      return
    }
    app.plan = plan
    app.apron = plan.apron
    app.practice = false
    app.place = voyageMod.departureSpot(plan)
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
      const [{ planner }, voyage] = await Promise.all([
        import('./route-panel.js'),
        import('../flight/voyage.js'),
      ])
      voyageMod = voyage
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
  $('settings').onclick = settings
  $('weather').onclick = weatherDetails
  const field = $('start')
  field.setAttribute('aria-expanded', 'false')
  field.setAttribute('aria-controls', 'panel')
  field.setAttribute('aria-haspopup', 'dialog')
  field.onkeydown = (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (anchor !== field) field.click()
    else
      /** @type {HTMLElement | null} */ (
        panel.querySelector('.chosen') || panel.querySelector('.option')
      )?.focus()
  }
  field.onclick = () => {
    if (anchor === field) return close()
    position()
    const current = /** @type {HTMLElement | null} */ (
      panel.querySelector('.chosen') || panel.querySelector('.option')
    )
    current?.focus({ preventScroll: true })
    current?.scrollIntoView({ block: 'nearest' })
  }
  $('menu-hour').oninput = (e) => {
    if (anchor) close()
    s.hour = +(/** @type {HTMLInputElement} */ (e.target).value)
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
  let previousChecklist = '',
    previousFlight
  function course() {
    const box = $('course'),
      c = app.circuit,
      f = app.flight
    box.hidden = !(c?.visible && app.hud && !app.navVisible && app.state === 'flight' && !app.walk)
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
    $('toast').classList.toggle('below-nav', app.navVisible)
    const show =
      !app.navVisible && app.state === 'flight' && app.checklist && app.hud && f.systems && !app.walk
    box.hidden = !show
    if (!show) return
    const { title, items } = app.circuit?.checklist(f) ?? f.systems.checklist(f, app.start === 2)
    const signature = JSON.stringify([title, items, app.circuit?.phase, s.touch])
    if (previousChecklist === signature && previousFlight === f) return
    previousFlight = f
    previousChecklist = signature
    box.replaceChildren()
    const head = el('div', 'checkhead', box)
    el('strong', '', head, title)
    const close = el('button', '', head, s.touch ? '×' : 'K ×')
    close.ariaLabel = 'Checkliste ausblenden'
    close.onclick = () => {
      app.checklist = false
    }
    const next = items.findIndex((row) => !row[2])
    const panelControls = f.systems.panelControls(f)
    for (const [i, [text, id, done]] of items.entries()) {
      const row = el('div', done ? 'checked' : i === next ? 'current' : '', box)
      el('span', '', row, text)
      const control = panelControls.find((b) => b.id === id)
      const key = s.touch ? '›' : control?.label || switches.find((s) => s[0] === id)?.[3] || id
      if (
        i === next &&
        (control || switches.some((sw) => sw[0] === id)) &&
        !(id === 'engine' && f.systems.engine === 'starting')
      ) {
        const trigger = el('button', 'check-switch', row)
        trigger.setAttribute('aria-label', text)
        trigger.title = text + ' (' + key + ')'
        el('kbd', '', trigger, key)
        trigger.onclick = () => {
          if (app.state === 'flight' && app.flight === f && !app.walk) app.operate(id)
        }
      } else el('kbd', '', row, done ? '✓' : key)
    }
    if (next === -1)
      el(
        'strong',
        'done',
        box,
        (s.touch ? touchText : String)(
          f.onGround
            ? f.systems.wentFlying
              ? 'Geparkt · Motor aus'
              : app.circuit?.taxi
                ? 'Rollbereit · A / D lenken'
                : 'Startbereit · W für Schub'
            : title === 'Landeanflug'
              ? 'Landekonfiguration bereit'
              : 'Reiseflug',
        ),
      )
  }
  return {
    refresh,
    pause,
    end,
    resume,
    controls,
    checklist,
    logbook,
    chart,
    network,
    career,
    challenges,
  }
}
