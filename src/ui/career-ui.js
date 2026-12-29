import {
  assignments,
  Career,
  LandingRecords,
  maxStars,
  medals,
  missionWeather,
  ranks,
  sortie,
} from '../flight/career.js'
import { airports, fleet, weatherNames, clock } from '../flight/data.js'
import { port, tour } from '../flight/voyage.js'
import { clamp } from '../engine/math.js'
import '@fontsource/barlow-condensed/latin-600.css'
import './career.css'

const type = { landing: 'Landetraining', circuit: 'Platzrunde', trip: 'Streckenflug' }
const art = ['clear', 'alps', 'low', 'rain', 'tower', 'storm', 'front']
const base = import.meta.env.BASE_URL
const number = (n) => n.toLocaleString('de-CH', { maximumFractionDigits: 1 })
const offset = (n) =>
  Math.abs(n) < 0.1 ? 'Mitte' : number(Math.abs(n)) + ' m ' + (n > 0 ? 'rechts' : 'links')
const stars = (n) => '★'.repeat(n) + '☆'.repeat(3 - n)
function node(parent, tag, cls, text) {
  const item = document.createElement(tag)
  item.className = cls
  if (text != null) item.textContent = text
  parent.append(item)
  return item
}
function button(parent, label, fn, cls = 'action') {
  const b = node(parent, 'button', cls, label)
  b.onclick = fn
  return b
}
function pair(root, title, value) {
  const item = node(root, 'div', 'metric')
  node(item, 'small', '', title)
  node(item, 'strong', '', value)
  return item
}

export function careerControls(app, panel, { open, close, home, resume, restart, refresh }) {
  const career = new Career()
  const records = new LandingRecords()
  const bar = document.getElementById('approach-aid')
  const entry = document.getElementById('career')
  const s = app.settings
  let origin = null,
    previous,
    redraw = 0
  function leave() {
    if (!origin) return
    Object.assign(s, origin.weather)
    Object.assign(app, origin.selection)
    app.assignment = null
    if (origin.live) app.liveWeather.enable()
    origin = null
  }
  function depart(m) {
    if (m.need > career.total) return
    const { place, start, spec, plan, apron, practice } = app
    const live = app.liveWeather.active
    app.liveWeather.disable()
    origin = {
      live,
      selection: { place, start, spec, plan, apron, practice },
      weather: Object.fromEntries(Object.keys(missionWeather(m)).map((k) => [k, s[k]])),
    }
    app.assignment = m
    Object.assign(app, sortie(m))
    Object.assign(s, missionWeather(m))
    close()
    app.reset()
    restart()
    if (m.failure) app.flight.failures.trigger(m.failure, app.flight, 0)
  }
  function practiceLanding(code, model) {
    app.spec = fleet.find((a) => a.id === model) ?? app.spec
    app.place = port(code)
    app.start = 2
    app.plan = null
    app.practice = false
    app.apron = false
    app.assignment = null
    close()
    app.reset()
    restart()
  }
  function board(selected = career.next, tab = 'missions') {
    open('Karriere', 'career-board', close)
    const h = panel.querySelector('.dialogtitle')
    const badge = node(
      h,
      'div',
      'rank-label',
      career.rank + '   ·   ' + career.total + ' / ' + maxStars + ' ★',
    )
    const closeBtn = h.querySelector('button')
    h.insertBefore(badge, closeBtn)
    const recList = records.entries()
    const tabs = node(h, 'div', 'board-tabs')
    const missionsBtn = button(tabs, 'Missionen', () => board(selected, 'missions'), 'board-tab')
    const recordsBtn = button(
      tabs,
      recList.length ? 'Landerekorde (' + recList.length + ')' : 'Landerekorde',
      () => board(selected, 'records'),
      'board-tab',
    )
    missionsBtn.setAttribute('aria-pressed', String(tab === 'missions'))
    recordsBtn.setAttribute('aria-pressed', String(tab === 'records'))
    h.insertBefore(tabs, closeBtn)
    if (tab === 'records') {
      const sum = records.summary()
      const info = node(panel, 'div', 'flight-data records-summary')
      pair(info, 'Landungen', String(sum.totalLandings))
      pair(info, 'Flugplätze', String(sum.airportsCount))
      pair(info, 'Bester Score', sum.bestScore ? sum.bestScore + ' / 100' : '–')
      pair(info, 'Sanfteste Landung', sum.smoothestSink == null ? '–' : sum.smoothestSink + ' ft/min')
      if (!recList.length) {
        const empty = node(panel, 'div', 'records-empty')
        node(empty, 'h3', '', 'Noch keine persönlichen Landerekorde')
        node(
          empty,
          'p',
          '',
          'Jede abgeschlossene Pistenlandung im freien Flug oder im Anflugtraining wird automatisch pro Flugplatz und Flugzeugmuster gespeichert.',
        )
        return
      }
      const list = node(panel, 'div', 'records-list')
      for (const r of recList) {
        const row = node(list, 'div', 'record-row')
        const place = node(row, 'div', 'record-place')
        node(place, 'strong', '', (airports[r.code]?.[0] ?? r.code) + ' · ' + r.code)
        node(place, 'small', '', fleet.find((a) => a.id === r.model)?.name ?? r.model)
        node(row, 'span', 'duty-stars', stars(medals(r.best)))
        node(row, 'span', 'record-stat', r.best + ' / 100')
        node(row, 'span', 'record-stat', r.bestSink + ' ft/min')
        node(row, 'span', 'record-stat', r.landings + '×')
        button(row, 'Anflug', () => practiceLanding(r.code, r.model), 'action')
      }
      return
    }
    const layout = node(panel, 'div', 'duty-layout')
    const list = node(layout, 'div', 'duty-list')
    const detail = node(layout, 'div', 'briefing')
    let current
    function select(m, b) {
      current?.setAttribute('aria-pressed', 'false')
      current = b
      current.setAttribute('aria-pressed', 'true')
      detail.replaceChildren()
      const locked = career.total < m.need
      const record = career.data[m.id]
      const photo = node(detail, 'div', 'duty-photo')
      photo.style.backgroundImage =
        'linear-gradient(0deg,#12263c,transparent 72%),url("' +
        base +
        'weather/' +
        art[m.weather] +
        '.webp")'
      const plane = node(photo, 'img', '')
      plane.src = base + 'fleet/' + m.spec.id + '.webp'
      plane.alt = m.spec.name
      node(photo, 'span', 'ribbon', m.spec.name)
      const brief = node(detail, 'div', 'duty-body')
      node(
        brief,
        'small',
        'kicker',
        type[m.kind] +
          (m.failure ? ' · Notfall-Szenario' : '') +
          '  /  ' +
          (m.kind === 'trip' ? tour(m.route).from + ' → ' : '') +
          m.code +
          '  ·  Piste ' +
          airports[m.code][1],
      )
      node(brief, 'h3', '', m.title)
      node(brief, 'p', '', m.task)
      const info = node(brief, 'div', 'flight-data')
      pair(info, 'Ortszeit', clock(m.hour))
      pair(info, 'Himmel', m.weather === 1 ? 'Heiter' : weatherNames[m.weather])
      pair(info, 'Westwind', Math.round(m.wind * 1.944) + ' kt')
      const score = record
        ? 'Bestwert ' +
          record.best +
          ' / 100   ·   Zuletzt ' +
          record.last +
          '   ·   Flüge ' +
          record.flights
        : '1 ★ für den Abschluss   ·   2 ★ ab 70   ·   3 ★ ab 90'
      node(
        brief,
        'p',
        'duty-score',
        locked ? 'Noch ' + (m.need - career.total) + ' Sterne bis zur Freigabe' : score,
      )
      const go = button(
        brief,
        locked ? 'Ab ' + m.need + ' Sternen' : record ? 'Mission wiederholen' : 'Mission starten',
        () => depart(m),
        'primary',
      )
      go.disabled = locked
    }
    for (const [i, m] of assignments.entries()) {
      const best = career.data[m.id]?.best
      const b = button(list, '', () => select(m, b), 'duty')
      node(b, 'span', 'no', String(i + 1).padStart(2, '0'))
      const name = node(b, 'span', '')
      node(name, 'strong', '', m.title)
      node(name, 'small', '', type[m.kind] + ' · ' + airports[m.code][0])
      const locked = Number(m.need) > career.total
      const tag = node(
        b,
        'span',
        locked ? 'locked' : 'duty-stars',
        locked ? m.need + ' ★' : stars(medals(best)),
      )
      tag.setAttribute(
        'aria-label',
        locked ? 'Ab ' + m.need + ' Sternen' : medals(best) + ' von 3 Sternen',
      )
      if (m === selected) select(m, b)
    }
    const next = ranks.find(([n]) => Number(n) > career.total)
    node(
      panel,
      'div',
      'rank-next',
      career.memoryOnly
        ? 'Fortschritt nur für diese Sitzung verfügbar.'
        : (next ? next[1] + ' ab ' + next[0] + ' Sternen' : 'Alle Sterne gesammelt') +
            '   ·   Fortschritt lokal in diesem Browser',
    )
    if (current)
      list.scrollTop = Math.max(0, current.offsetTop - list.clientHeight + current.offsetHeight)
  }
  entry.onclick = () => board()
  const backToBoard = () => {
    home()
    board()
  }
  function award() {
    const result = app.landing.result
    if (result && app.assignment) career.complete(app.assignment, result, app.circuit)
  }
  function message(r) {
    if (!r.award) return ''
    const a = r.award
    return [
      a.rank ? 'Neuer Rang · ' + a.rank : '',
      a.unlocked.length ? 'Neu verfügbar · ' + a.unlocked.join(', ') : '',
      career.memoryOnly ? 'Nur für diese Sitzung gespeichert' : '',
    ]
      .filter(Boolean)
      .join('   ·   ')
  }
  function report() {
    const r = app.landing.result
    if (!r) return
    const mission = app.assignment
    const landing = !app.plan && !app.practice
    const runway = app.landing.rwy
    app.pause()
    refresh()
    open(r.success ? 'Landeauswertung' : 'Landung ausserhalb des Ziels', 'debrief', resume)
    const title = panel.querySelector('.dialogtitle')
    const badge = node(title, 'div', 'rank-label', r.score + ' / 100   ' + stars(medals(r.score)))
    title.insertBefore(badge, title.querySelector('button'))
    node(
      panel,
      'div',
      'kicker',
      runway.name + '   ·   ' + r.code + ' / ' + runway.number + '   ·   ' + app.spec.name,
    )
    const data = node(panel, 'div', 'flight-data')
    pair(data, 'Sinkrate', Math.round(r.sink) + ' ft/min')
    pair(data, 'Mittellinie', offset(r.side))
    pair(data, 'Aufsetzpunkt', Math.round(r.along) + ' m')
    pair(data, 'Kursabweichung', number(r.alignment) + '°')
    pair(data, 'Ausrollweg', Math.round(r.rollout) + ' m')
    trajectory(panel, r, runway)
    node(panel, 'p', 'advice', r.advice)
    const last = r.award?.previous ?? r.previous ?? r.personal?.previousLast
    const delta =
      last == null
        ? ''
        : (r.score >= last ? '+' : '') + (r.score - last) + ' Punkte zum letzten Versuch'
    const best = r.award
      ? 'Bestwert ' + r.award.best + '   ·   ' + career.total + ' / ' + maxStars + ' ★'
      : r.personal
        ? r.personal.isNewBest && r.personal.previousBest != null
          ? 'Neuer Bestwert ' + r.personal.best + ' / 100'
          : 'Bestwert ' +
            r.personal.best +
            ' / 100 · ' +
            r.personal.landings +
            (r.personal.landings === 1 ? ' Landung' : ' Landungen')
        : ''
    const complete = [delta, best, message(r)].filter(Boolean).join('   ·   ')
    if (complete) node(panel, 'div', 'award-line', complete)
    const row = node(panel, 'div', 'recap-actions')
    if (landing && app.start === 2) button(row, 'Anflug wiederholen', restart, 'primary')
    if (r.trace.length > 1)
      button(row, '3D-Wiederholung', async () => {
        const view = panel.firstChild
        try {
          const { replay } = await import('./landing-replay.js')
          if (!panel.open || panel.firstChild !== view) return
          replay(app, panel, r, open, report)
        } catch {
          if (panel.firstChild === view)
            node(panel, 'p', 'advice', 'Die Wiederholung konnte nicht geladen werden.')
        }
      })
    if (mission) button(row, 'Zur Karriere', backToBoard)
    else button(row, 'Zur Flugauswahl', home)
    button(row, 'Weiterfliegen', resume)
  }
  function record() {
    const r = app.landing.result
    const key = [r.code, r.model, s.weather, s.wind, s.hour, s.cloudDepth, s.baseShift].join('/')
    r.previous = previous?.key === key ? previous.score : null
    previous = { key, score: r.score }
    r.displayed = true
    r.personal = records.record(r)
    award()
    report()
  }
  function extra(stack) {
    if (app.landing?.result && !app.flight.wreck) button(stack, 'Landeauswertung', report)
    if (app.assignment) button(stack, 'Zur Karriere', backToBoard)
  }
  function log(root) {
    if (!app.assignment) return
    award()
    const r = app.landing.result
    if (!r) return
    const text = r.award
      ? [r.score + ' Punkte  ' + stars(medals(r.score)), career.rank, message(r)]
          .filter(Boolean)
          .join('   ·   ')
      : 'Missionsziel verfehlt · Alle Wegpunkte und das ursprüngliche Ziel sind erforderlich.'
    node(root, 'div', 'award-line', text)
  }
  function update(ts) {
    const f = app.flight,
      r = app.landing.result
    const active = app.state === 'flight' && !app.walk
    if (
      active &&
      r?.finished &&
      !r.recordedBest &&
      f.spec.id !== 'heli' &&
      (app.start === 2 || r.trace.length > 5)
    ) {
      r.recordedBest = true
      if (!app.circuit && !app.plan) {
        record()
        return
      }
      r.personal = records.record(r)
    }
    if (
      !active ||
      !app.hud ||
      app.showMap ||
      app.start !== 2 ||
      app.circuit ||
      f.spec.id === 'heli' ||
      app.navVisible ||
      app.checklist
    ) {
      bar.hidden = true
      return
    }
    if (!bar.hidden && ts < redraw) return
    redraw = ts + 90
    bar.hidden = false
    const g = app.landing.guidance(f)
    const runway = app.landing.rwy
    const flare = g.height < 12 && g.distance < 140
    const head = runway.code + '  /  ' + runway.number
    const cue = f.onGround
      ? f.speed > 2
        ? 'S  Schub abbauen   ·   B  Bremsen'
        : 'Ausrollen'
      : g.distance < -app.landing.aim
        ? 'Durchstarten   ·   W'
        : flare
          ? 'Abfangen   ·   Schub abbauen'
          : Math.abs(g.error) < 6
            ? 'Auf Gleitpfad'
            : Math.abs(Math.round(g.error)) + ' m zu ' + (g.error > 0 ? 'hoch' : 'tief')
    bar.children[0].textContent = head
    bar.children[1].textContent = f.onGround
      ? Math.max(0, Math.round(runway.length + g.distance)) + ' m übrig'
      : Math.max(0, Math.round(g.distance)) + ' m'
    bar.children[2].textContent = cue
    bar.children[3].textContent = offset(g.side)
    bar.children[4].textContent = f.onGround ? '' : g.target + ' kt Ziel'
    bar.style.setProperty('--offset', clamp(g.side, -40, 40) + '%')
    bar.classList.toggle('far', Math.abs(g.side) > runway.width * 0.5)
  }
  return { board, leave, extra, update, log, backToBoard, report }
}

// Both tracks share a time axis. The upper graph shows height above the
// threshold, the lower graph lateral deviation. Scrub without resimulating.
function trajectory(panel, r, runway) {
  const list = r.trace
  if (list.length < 2) return
  const holder = node(panel, 'div', 'recorder')
  const canvas = node(holder, 'canvas', '')
  canvas.width = 1500
  canvas.height = 336
  canvas.setAttribute('aria-label', 'Anflughöhe und seitliche Abweichung im Zeitverlauf')
  const ctx = canvas.getContext('2d')
  ctx.scale(2, 2)
  const row = node(holder, 'div', 'scrubber')
  const play = button(row, 'Abspielen', toggle, 'play')
  const seek = node(row, 'input', '')
  seek.type = 'range'
  seek.min = 0
  seek.max = list.length - 1
  seek.value = seek.max
  seek.step = 1
  seek.setAttribute('aria-label', 'Zeitpunkt im Anflug')
  const value = node(row, 'output', '')
  const top = Math.max(50, ...list.map((p) => Math.max(p.height, (r.aim - p.along) * 0.058))) * 1.1
  const side = Math.max(runway.width, ...list.map((p) => Math.abs(p.side))) * 1.05
  const start = list[0].time,
    end = list.at(-1).time
  const x = (p) => 126 + (610 * (p.time - start)) / Math.max(0.0001, end - start)
  const h = (y) => 81 - (66 * y) / top,
    y = (s) => 127 + (s * 33) / side
  function line(fn, color, dashed = false) {
    ctx.beginPath()
    ctx.setLineDash(dashed ? [5, 5] : [])
    for (const p of list) ctx.lineTo(x(p), fn(p))
    ctx.lineWidth = dashed ? 1.5 : 2.5
    ctx.strokeStyle = color
    ctx.stroke()
    ctx.setLineDash([])
  }
  function draw() {
    const p = list[Number(seek.value)]
    ctx.clearRect(0, 0, 750, 168)
    ctx.fillStyle = '#ffffff0d'
    ctx.fillRect(126, 8, 610, 81)
    const w = (33 * runway.width * 0.5) / side
    ctx.fillRect(126, 127 - w, 610, 2 * w)
    ctx.fillStyle = '#b5cce3'
    ctx.font = '13px sans-serif'
    ctx.fillText('Höhe', 12, 32)
    ctx.fillText('Zur Mitte', 12, 119)
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 14px sans-serif'
    ctx.fillText(Math.round(p.height) + ' m', 12, 54)
    ctx.fillText(offset(p.side), 12, 141)
    ctx.save()
    ctx.beginPath()
    ctx.rect(126, 8, 612, 81)
    ctx.clip()
    line((d) => h(Math.max(0, r.aim - d.along) * 0.058), '#ffd17c', true)
    line((d) => h(d.height), '#7edffe')
    ctx.restore()
    line(() => 127, '#ffd17c', true)
    line((d) => y(d.side), '#7edffe')
    ctx.fillStyle = '#ffffffaa'
    ctx.fillRect(x(p), 6, 1, 154)
    for (const v of [h(p.height), y(p.side)]) {
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(x(p), clamp(v, 6, 160), 4, 0, Math.PI * 2)
      ctx.fill()
    }
    value.textContent = (p.time - end).toFixed(1) + ' s   ·   ' + Math.round(p.speed * 1.944) + ' kt'
  }
  let raf, started
  function stop() {
    cancelAnimationFrame(raf)
    raf = null
    play.textContent = 'Abspielen'
  }
  function step(now) {
    if (!holder.isConnected || !panel.open) return stop()
    const t = start + (now - started) * 0.004
    while (Number(seek.value) < list.length - 1 && list[Number(seek.value) + 1].time <= t) seek.stepUp()
    draw()
    if (t >= end) stop()
    else raf = requestAnimationFrame(step)
  }
  function toggle() {
    if (raf) return stop()
    if (seek.value === seek.max) seek.value = 0
    started = performance.now() - (list[Number(seek.value)].time - start) * 250
    play.textContent = 'Pause'
    raf = requestAnimationFrame(step)
  }
  seek.oninput = () => {
    stop()
    draw()
  }
  draw()
  node(
    holder,
    'div',
    'plot-key',
    'Blau · Flugspur     /     Gold · Ziel     /     Höhe über der Schwelle     /     Wiedergabe 4×',
  )
}
