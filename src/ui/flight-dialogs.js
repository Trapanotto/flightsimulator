import './flight.css'
import {
  DEFAULT_KEYBINDS,
  DEFAULT_INPUT_CONFIG,
  KEYBIND_LABELS,
  detectGamepad,
} from '../flight/gamepad.js'
import { port } from '../flight/airport-spots.js'
import { conditions, hours } from './flight-menu.js'
import { icon } from './icons.js'
import { airports, weatherNames, clock } from '../flight/data.js'

export function createFlightDialogs(app, panel, deps) {
  const { settings: s } = app
  const {
    open,
    close,
    el,
    option,
    action,
    notify,
    refresh,
    resume,
    home,
    restart,
    controls,
    network,
    chart,
    career,
    challenges,
  } = deps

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
  /** @type {any} */
  let liveryMod = null
  /** @type {any} */
  let failureDefs = null
  /** @type {Promise<any> | null} */
  let failuresLoading = null
  const loadFailureDefs = () =>
    (failuresLoading ??= import('../flight/failures.js').then((m) => (failureDefs = m.FAILURE_DEFS)))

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
        'Ab Hoch mit HDR/TAA, auf Referenz mit Multi-Scattering-Wolken, 3K-Schatten & 4K-Schärfe',
      ),
    )
    for (const name of ['Leistung', 'Hoch', 'Ultra', 'Referenz']) el('option', '', select, name)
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
      ['compact', 'Minimal (Standard)'],
      ['full', 'Vollständig (Rundinstrumente)'],
      ['off', 'Aus (nur Warnungen)'],
    ]) {
      const opt = el('option', '', hudSel, label)
      opt.value = val
    }
    hudSel.value = s.hudMode ?? 'compact'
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

  return { settings, pilot, logbook, pause, end, weather, weatherDetails, swissWeather }
}
