import './planner.css'
import { airports, pad } from '../flight/data.js'
import { clamp, DEG } from '../engine/math.js'
import { Chart, canvasFrame, plot } from './route-chart.js'
import { samplePath } from './route-profile.js'
import {
  track,
  tour,
  tours,
  apronAircraft,
  standAt,
  validPlan,
  estimate,
  journal,
} from '../flight/voyage.js'

const fmt = (n) => Math.round(n).toLocaleString('de-CH')
const km = (n) => (n / 1000).toFixed(1).replace('.', ',') + ' km'
const duration = (t) =>
  Math.floor(t / 60) + ' min ' + String(Math.floor(t % 60)).padStart(2, '0') + ' s'
const key = 'alpine-route-v1'
function lastPlan() {
  try {
    const p = JSON.parse(localStorage.getItem(key))
    if (validPlan(p)) return p
  } catch {}
  return tour()
}
function button(group, text, action, title) {
  const b = document.createElement('button')
  b.textContent = text
  b.onclick = action
  if (title) b.title = b.ariaLabel = title
  group.append(b)
  return b
}
function select(el, options, value, choose) {
  el.replaceChildren()
  for (const [id, text] of options) el.add(new Option(text, id))
  el.value = value
  el.onchange = () => choose(el.value)
}

export function planner({ app, panel, open, back, apply, live }) {
  let p = structuredClone((live ? app.circuit.plan : app.plan) ?? lastPlan()),
    path,
    flight = app.flight,
    route = live ? app.circuit : null
  let chart,
    observer,
    timer,
    abort,
    samples = null,
    focus = null
  function normalise() {
    if (app.spec.id === 'sail') {
      p.start = 0
      p.apron = false
    }
    if (!standAt(p.from) || !apronAircraft(app.spec)) p.apron = false
    p.level = Math.max(
      p.level,
      Math.ceil((Math.max(airports[p.from][5], airports[p.to][5]) + 500) / 50) * 50,
    )
  }
  normalise()
  const stop = () => {
    clearTimeout(timer)
    abort?.abort()
    observer?.disconnect()
    chart?.close()
  }
  const exit = () => {
    stop()
    back()
  }
  open(live ? 'Streckenkarte' : 'Flugplanung', 'planner', exit)
  const head = panel.querySelector('.dialogtitle')
  const title = head.firstChild
  function history() {
    stop()
    open('Flugbuch', 'planner journal', () => planner({ app, panel, open, back, apply, live }))
    const entries = journal()
    const info = document.createElement('p')
    info.textContent = entries.length
      ? entries.length + ' abgeschlossene Flüge auf diesem Gerät · Die letzten 40 werden gespeichert.'
      : 'Nach der Landung am Ziel die Parkbremse setzen und den Motor abstellen. Bei der TBM in Zürich oder Samedan vorher bis zum Stand rollen.'
    panel.append(info)
    for (const r of entries) {
      const row = document.createElement('div')
      row.className = 'trip-record'
      row.innerHTML = '<strong></strong><span></span><small></small>'
      row.children[0].textContent = r.plan.from + ' → ' + r.plan.to
      row.children[1].textContent = new Date(r.date).toLocaleDateString('de-CH') + ' · ' + r.spec
      row.children[2].textContent =
        km(r.total) +
        '   /   ' +
        duration(r.time) +
        '   /   ' +
        fmt(r.fuel) +
        ' l   /   ' +
        fmt(r.sink) +
        ' ft/min'
      button(row, 'Erneut planen', () =>
        planner({ app: { ...app, plan: r.plan }, panel, open, back, apply, live: false }),
      )
      panel.append(row)
    }
    button(panel, 'Zurück zur Flugplanung', () =>
      planner({ app, panel, open, back, apply, live }),
    ).className = 'action'
  }
  const bar = document.createElement('div')
  bar.className = 'plan-tabs'
  if (!live) {
    if (app.plan)
      button(bar, 'Plan entfernen', () => {
        stop()
        apply(null)
      })
    button(bar, 'Flugbuch', history)
  }
  head.insertBefore(bar, head.lastElementChild)
  const container = document.createElement('div')
  container.className = 'plan-body'
  panel.append(container)
  container.innerHTML = `
 <section class="route-visual">
  <div class="route-map">
   <canvas aria-label="Flugkarte mit Wegpunkten"></canvas>
   <div class="route-tools"><button id="baseLayer">Landeskarte</button><button aria-label="Ganze Strecke" id="fit">Übersicht</button></div>
   <div class="route-zoom"><button id="in" aria-label="Vergrössern">+</button><button id="out" aria-label="Verkleinern">−</button></div>
   <span class="route-credit">© swisstopo</span>
  </div>
  <div class="profile-card">
   <div><strong>Geländeprofil</strong><output id="terrainStatus"></output></div>
   <canvas id="section" aria-label="Streckenprofil mit geplanter Flughöhe"></canvas>
  </div>
 </section>
 <section class="route-data">
 <div class="plan-form">
  <select id="itinerary" aria-label="Streckenvorschlag"></select>
  <div class="port-row"><select id="portA" aria-label="Startflugplatz"></select><button id="reverse" aria-label="Route umkehren">⇄</button><select id="portB" aria-label="Zielflugplatz"></select></div>
  <select id="launchAt" aria-label="Abflugposition"></select>
 </div>
 <div id="planStats"></div>
 <div class="plan-legs"><strong id="legTitle">Wegpunkte</strong><button id="clearPoints">Direktflug</button></div>
 <div id="fixList"></div>
 <div class="plan-load"></div>
 <div class="plan-target"></div>
 <div class="plan-hint"></div>
 <button class="primary" id="usePlan">${live ? 'Weiterfliegen' : 'Flugplan übernehmen'}</button>
 </section>`
  const $ = (selector) => container.querySelector(selector)
  const map = $('.route-map canvas'),
    graph = $('#section'),
    status = $('#terrainStatus')
  const hint = $('.plan-hint')
  const form = $('.plan-form')
  const opts = {
    live: route,
    flight,
    path: () => path,
    active: -1,
    change(i, q, done, onlyClick) {
      if (!onlyClick) {
        p.via[i] = { ...q, label: 'Punkt ' + (i + 1) }
        update(false, !done)
      }
      if (done) highlight(i, true)
    },
    add(i, q) {
      if (p.via.length >= 24) return
      p.via.splice(i, 0, { ...q, label: 'Punkt ' + (i + 1) })
      update(false)
      highlight(i, true)
    },
  }
  chart = new Chart(map, opts)
  function highlight(i, scroll = false) {
    opts.active = i
    for (const [j, row] of [...$('#fixList').children].entries()) {
      row.classList.toggle('selected', j === i)
      if (scroll && j === i) row.scrollIntoView({ block: 'nearest' })
    }
    chart.draw()
  }
  $('#in').onclick = () => chart.zoom(1.4)
  $('#out').onclick = () => chart.zoom(1 / 1.4)
  $('#baseLayer').onclick = (e) => {
    chart.layer = chart.layer === 'swissimage' ? 'pixelkarte-farbe' : 'swissimage'
    e.currentTarget.textContent = chart.layer === 'swissimage' ? 'Landeskarte' : 'Luftbild'
    chart.draw()
  }
  $('#fit').onclick = () => chart.fit()
  $('#reverse').onclick = () => {
    ;[p.from, p.to] = [p.to, p.from]
    p.via.reverse()
    update(true)
  }
  $('#clearPoints').onclick = () => {
    p.via = []
    update(true)
  }
  const controls = {}
  for (const [prop, name, min, max, step] of [
    ['level', 'Reisehöhe', 500, 10500, 50],
    ['fuel', 'Tank', 5, 100, 5],
    ['payload', 'Zuladung', 0, 100, 5],
  ]) {
    if (prop === 'fuel' && !app.spec.thrust) continue
    const label = document.createElement('label')
    label.innerHTML = `<span>${name}</span><input aria-label="${name}" type="range" min="${min}" max="${max}" step="${step}"><output></output>`
    controls[prop] = label.querySelector('input')
    controls[prop].oninput = (e) => {
      p[prop] = +e.target.value
      update(false, false, true)
    }
    $('.plan-load').append(label)
  }
  function update(fit = false, moving = false, keep = false) {
    normalise()
    path = route?.path ?? track(p)
    if (!keep && !moving) {
      const same = tours.findIndex((_, i) => {
        const a = tour(i)
        return p.from === a.from && p.to === a.to && JSON.stringify(p.via) === JSON.stringify(a.via)
      })
      select(
        $('#itinerary'),
        [[-1, 'Eigene Strecke'], ...tours.map(([label], i) => [i, label])],
        same,
        (id) => {
          if (id < 0) return
          p = { ...tour(+id), fuel: p.fuel, payload: p.payload, start: p.start, apron: p.apron }
          update(true)
        },
      )
      const ports = Object.entries(airports).map(([code, [name]]) => [code, code + ' · ' + name])
      for (const [id, a, b] of [
        ['#portA', 'from', 'to'],
        ['#portB', 'to', 'from'],
      ]) {
        select($(id), ports, p[a], (v) => {
          if (p[b] === v) p[b] = p[a]
          p[a] = v
          update(true)
        })
      }
      const starts = [[0, 'In der Luft · Reisehöhe']]
      if (app.spec.id !== 'sail')
        starts.push([1, 'Auf der Piste · Motor läuft'], [3, 'Kaltstart · Piste ' + airports[p.from][1]])
      if (apronAircraft(app.spec) && standAt(p.from))
        starts.push([4, 'Vorfeld · Kaltstart am Stand ' + standAt(p.from)])
      select($('#launchAt'), starts, p.apron ? 4 : p.start, (v) => {
        p.apron = v === '4'
        p.start = p.apron ? 3 : +v
        update(false, false, true)
      })
      opts.active = -1
      const list = $('#fixList')
      list.replaceChildren()
      $('#legTitle').textContent = live ? 'Flugabschnitte' : p.via.length + ' / 24 Wegpunkte'
      const items = live ? path.pts.slice(1) : path.pts.slice(2, -2)
      for (const [i, t] of items.entries()) {
        const li = document.createElement('div')
        li.innerHTML = '<span></span><strong></strong><small></small>'
        li.children[0].textContent = i + 1
        li.children[1].textContent = t.label
        li.children[2].textContent = pad(t.bearing * DEG) + '° · ' + km(t.d)
        list.appendChild(li)
        if (!live) {
          button(
            li,
            '×',
            () => {
              p.via.splice(i, 1)
              update(false)
            },
            t.label + ' entfernen',
          )
          li.onpointerenter = () => highlight(i)
          li.onpointerleave = () => highlight(-1)
        } else {
          button(
            li,
            i < route.index
              ? '–'
              : i === route.index
                ? 'Aktiv'
                : i === items.length - 1
                  ? 'Piste'
                  : 'Direkt',
            () => {
              if (i > route.index && !route.taxi && !route.result) {
                route.index = i
                update(false)
              }
            },
          ).disabled = i === items.length - 1 || i <= route.index || !!route.taxi || !!route.result
          li.classList.toggle('selected', i === route.index)
        }
      }
      if (live) list.children[route.index]?.scrollIntoView({ block: 'nearest' })
      if (!items.length) list.textContent = 'Auf der Karte einen Zwischenstopp setzen.'
    }
    title.textContent = p.from + '  →  ' + p.to
    if (!moving) {
      const { hours, need, litres, load, burnRate, reserveMinutes, fuelStatus } = estimate(
        p,
        app.spec,
        path,
        app.settings.wind,
        app.settings.hour,
      )
      const stats = $('#planStats')
      stats.replaceChildren()
      const remain = live ? route.guidance(flight).remaining : path.total
      const rows = [
        [live ? 'Noch' : 'Distanz', km(remain)],
        [
          live ? 'Flugzeit' : 'Dauer ≈',
          live ? duration(route.airborne) : Math.ceil(hours * 60) + ' min',
        ],
        [
          live ? 'Verbraucht' : 'Bedarf ≈',
          fmt(live ? route.initial.litres - flight.systems.tank : need) + ' l',
        ],
      ]
      if (app.spec.thrust) {
        rows.push([
          'Reserve ≈',
          live
            ? burnRate > 0
              ? Math.max(0, Math.round((flight.systems.tank / burnRate) * 60)) + ' min'
              : '–'
            : (reserveMinutes >= 0 ? reserveMinutes : 0) + ' min',
        ])
      }
      for (const [label, value] of rows) {
        const box = document.createElement('div')
        box.innerHTML = '<small></small><strong></strong>'
        box.children[0].textContent = label
        box.children[1].textContent = value
        stats.appendChild(box)
      }
      for (const [id, input] of Object.entries(controls)) {
        input.value = p[id]
        input.nextSibling.textContent =
          id === 'level'
            ? fmt(p.level) + ' m'
            : id === 'payload'
              ? fmt(load) + ' kg'
              : fmt(litres) + ' l'
      }
      $('.plan-target').textContent =
        app.spec.name +
        '   ·   ' +
        (live ? 'Tank ' + fmt(flight.systems.tank) + ' l' : p.to + '  /  Piste ' + airports[p.to][1])
      const isNight = app.settings.hour < 6 || app.settings.hour >= 20
      hint.textContent = live
        ? 'Orange zeigt den geflogenen Weg. «Direkt» überspringt Zwischenziele.'
        : fuelStatus === 'insufficient'
          ? 'Tankinhalt unter dem geschätzten Reiseverbrauch.'
          : fuelStatus === 'tight'
            ? 'Reserve unter ' +
              (isNight ? '45' : '30') +
              ' min (' +
              Math.max(0, reserveMinutes) +
              ' min verbleibend).'
            : !app.spec.thrust
              ? 'Gleitflug ohne Motor. Thermik und Reichweite selbst prüfen.'
              : 'Klick setzt einen Punkt. Zum Verschieben ziehen. Nur für die Simulation.'
      hint.classList.toggle(
        'caution',
        !live && (fuelStatus === 'insufficient' || fuelStatus === 'tight'),
      )
    }
    if (fit) chart.fit()
    else chart.draw()
    if (!keep) {
      clearTimeout(timer)
      abort?.abort()
      samples = null
      const ctrl = (abort = new AbortController())
      if (!moving)
        timer = setTimeout(async () => {
          try {
            const data = await samplePath(path, ctrl.signal)
            if (!ctrl.signal.aborted) {
              samples = data
              profile()
            }
          } catch {
            if (!ctrl.signal.aborted) status.textContent = 'Gelände nicht verfügbar'
          }
        }, 170)
    }
    profile()
  }
  function profile() {
    const { c, w, h } = canvasFrame(graph)
    const max =
      Math.ceil(
        Math.max(p.level, ...(samples || []).map((t) => t.h || 0), live ? flight.pos[1] : 0) / 1000,
      ) *
        1000 +
      320
    const x = (d) => 42 + ((w - 55) * d) / path.total,
      y = (v) => h - 19 - ((h - 27) * v) / max
    c.fillStyle = '#aebfd2'
    c.font = '11px "Inter Variable",sans-serif'
    c.textAlign = 'right'
    for (let v = 0; v <= max; v += max > 6200 ? 3000 : max > 4000 ? 2000 : 1000) {
      plot(
        c,
        [
          [40, y(v)],
          [w - 10, y(v)],
        ],
        '#ffffff21',
        1,
      )
      c.fillText(fmt(v), 35, y(v) + 3)
    }
    const count = Math.floor(w / 116)
    c.textAlign = 'center'
    for (let j = 0; j <= count; j++) {
      const d = (j * path.total) / count
      c.fillText(fmt(d / 1000) + (j === 0 ? ' km' : ''), x(d), h - 2)
    }
    const legs =
      samples || Array.from({ length: 121 }, (_, i) => ({ distance: (path.total * i) / 120 }))
    if (samples) {
      const gradient = c.createLinearGradient(0, 0, 0, h)
      gradient.addColorStop(0, '#7ab6a7')
      gradient.addColorStop(1, '#234452')
      let span = []
      const flush = () => {
        if (span.length) {
          plot(c, [[span[0][0], y(0)], ...span, [span.at(-1)[0], y(0)]], gradient, 0, true)
          plot(c, span, '#93c5b9', 1)
        }
        span = []
      }
      let peak = 0,
        gaps = 0,
        hits = 0
      for (const t of samples) {
        if (t.h == null) {
          gaps++
          flush()
          continue
        }
        peak = Math.max(peak, t.h)
        span.push([x(t.distance), y(t.h)])
        if (t.h > path.altitude(t.distance) && t.distance > 2400 && path.total - t.distance > 1200)
          hits++
      }
      flush()
      status.textContent =
        (gaps ? 'Datenlücken  ·  ' : '') +
        (hits
          ? 'Profil schneidet Gelände'
          : peak
            ? 'Höchster Messpunkt  ' + fmt(peak) + ' m'
            : 'Keine Höhen')
      status.classList.toggle('caution', !!(gaps || hits))
    } else status.textContent = 'Gelände wird geladen …'
    plot(
      c,
      legs.map((t) => [x(t.distance), y(path.altitude(t.distance))]),
      '#7ce8ff',
      2,
    )
    if (samples)
      for (const t of samples) {
        if (t.h > path.altitude(t.distance) && t.distance > 2400 && path.total - t.distance > 1200) {
          plot(
            c,
            [
              [x(t.distance), y(t.h)],
              [x(t.distance), y(path.altitude(t.distance))],
            ],
            '#ff657a',
            3,
          )
        }
      }
    for (const pt of path.pts.slice(2, -2)) {
      c.beginPath()
      c.arc(x(pt.at), y(pt.alt), 2.7, 0, Math.PI * 2)
      c.fillStyle = '#e2fcff'
      c.fill()
    }
    if (live) {
      const d = clamp(path.total - route.guidance(flight).remaining, 0, path.total)
      c.beginPath()
      c.arc(x(d), y(flight.pos[1]), 4.6, 0, Math.PI * 2)
      c.fillStyle = '#ffc467'
      c.fill()
    }
    if (focus && samples) {
      const t = samples[Math.round(focus * (samples.length - 1))]
      const a = x(t.distance)
      plot(
        c,
        [
          [a, 5],
          [a, y(0)],
        ],
        '#ffcc6a',
        1.5,
      )
      status.textContent =
        km(t.distance) +
        '  ·  ' +
        (t.h == null
          ? 'Keine Höhe'
          : 'Gelände ' + fmt(t.h) + ' m  ·  Plan ' + fmt(path.altitude(t.distance)) + ' m')
      chart.pin = t
      chart.draw()
    }
  }
  graph.onpointermove = (e) => {
    focus = clamp((e.offsetX - 42) / (graph.clientWidth - 55), 0.00001, 1)
    profile()
  }
  graph.onpointerleave = () => {
    focus = chart.pin = null
    profile()
    chart.draw()
  }
  if (live) {
    form.hidden = $('#clearPoints').hidden = $('.plan-load').hidden = true
    $('.route-data').classList.add('live')
    if (!flight.onGround && !route.result && !route.finished) {
      const box = document.createElement('div')
      box.className = 'alternate'
      const picker = document.createElement('select')
      picker.ariaLabel = 'Ausweichplatz'
      box.append(picker)
      const submit = button(box, 'Umleiten', () => {
        if (!route.divert(flight, picker.value)) return
        p = structuredClone(route.plan)
        fill()
        update(true)
      })
      const fill = () => {
        const choices = Object.keys(airports)
          .filter((id) => ![p.from, p.to].includes(id))
          .map((id) => {
            const [name, , lon, lat] = airports[id]
            const [x, , z] = route.path.grid.pos(lon, lat)
            const d = Math.hypot(x - flight.pos[0], z - flight.pos[2])
            return [id, id + ' · ' + name + ' · ' + km(d), d]
          })
          .sort((a, b) => Number(a[2]) - Number(b[2]))
        select(
          picker,
          [['', 'Ausweichplatz wählen'], ...choices],
          '',
          (value) => (submit.disabled = !value),
        )
        submit.disabled = true
      }
      fill()
      form.after(box)
    }
  }
  $('#usePlan').onclick = () => {
    if (live) return exit()
    if (!validPlan(p)) return
    try {
      localStorage.setItem(key, JSON.stringify(p))
    } catch {}
    stop()
    apply(p)
  }
  observer = new ResizeObserver(() => {
    chart.fit()
    profile()
  })
  update(true)
  observer.observe(map)
}
