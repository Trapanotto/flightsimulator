import {
  CHALLENGES,
  ChallengeRecords,
  ChallengeSession,
  challengeStartSpot,
  medalRank,
} from '../flight/challenges.js'
import { fleet, weatherNames, clock } from '../flight/data.js'

const art = ['clear', 'alps', 'low', 'rain', 'tower', 'storm', 'front']
const base = import.meta.env.BASE_URL
const fmtTime = (sec) => {
  const s = Math.max(0, sec)
  const m = Math.floor(s / 60)
  const r = s - m * 60
  return `${String(m).padStart(2, '0')}:${r.toFixed(1).padStart(4, '0')}`
}
const medalLabel = (m) =>
  m === 'gold' ? 'GOLD ★★★' : m === 'silver' ? 'SILBER ★★' : m === 'bronze' ? 'BRONZE ★' : 'ZIEL'
const medalStars = (m) => {
  const r = medalRank(m)
  return '★'.repeat(r) + '☆'.repeat(3 - r)
}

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

export function challengeControls(app, panel, { open, close, home, resume, restart, refresh }) {
  const records = new ChallengeRecords()
  const entry = document.getElementById('challenges')
  const s = app.settings
  let origin = null

  function leave() {
    if (!origin) return
    Object.assign(s, origin.weather)
    Object.assign(app, origin.selection)
    app.challengeCourse = null
    app.challenge = null
    if (origin.live) app.liveWeather.enable()
    origin = null
  }

  function start(course, useRecommended = true) {
    if (!origin) {
      const { place, start: st, spec, plan, apron, practice } = app
      const live = app.liveWeather.active
      app.liveWeather.disable()
      origin = {
        live,
        selection: { place, start: st, spec, plan, apron, practice },
        weather: {
          weather: s.weather,
          hour: s.hour,
          wind: s.wind,
          cloudDepth: s.cloudDepth,
          baseShift: s.baseShift,
          frontOffset: s.frontOffset,
        },
      }
    }
    app.challengeCourse = course
    app.assignment = null
    app.plan = null
    app.practice = false
    app.apron = false
    app.start = 0
    app.place = challengeStartSpot(course)
    if (useRecommended) {
      app.spec = fleet.find((a) => a.id === course.aircraft) ?? app.spec
    }
    Object.assign(s, {
      weather: course.weather,
      hour: course.hour,
      wind: course.wind,
      cloudDepth: 1,
      baseShift: 0,
      frontOffset: 3,
    })
    close()
    app.reset()
    restart()
  }

  function board(selected = CHALLENGES[0]) {
    const sum = records.summary()
    open('Alpen-Parcours', 'career-board', close)
    const h = panel.querySelector('.dialogtitle')
    const badge = node(
      h,
      'div',
      'rank-label',
      `${sum.completed} / ${sum.total}   ·   ${sum.gold}G ${sum.silver}S ${sum.bronze}B`,
    )
    h.insertBefore(badge, h.querySelector('button'))
    const layout = node(panel, 'div', 'duty-layout')
    const list = node(layout, 'div', 'duty-list')
    const detail = node(layout, 'div', 'briefing')
    let current
    let useRec = true

    function select(course, b) {
      current?.setAttribute('aria-pressed', 'false')
      current = b
      current.setAttribute('aria-pressed', 'true')
      detail.replaceChildren()
      const rec = records.get(course.id)
      const recSpec = fleet.find((a) => a.id === course.aircraft) ?? app.spec
      const photo = node(detail, 'div', 'duty-photo')
      photo.style.backgroundImage =
        'linear-gradient(0deg,#12263c,transparent 72%),url("' +
        base +
        'weather/' +
        art[course.weather] +
        '.webp")'
      const plane = node(photo, 'img', '')
      plane.src = base + 'fleet/' + recSpec.id + '.webp'
      plane.alt = recSpec.name
      node(photo, 'span', 'ribbon', recSpec.name)
      const brief = node(detail, 'div', 'duty-body')
      node(
        brief,
        'small',
        'kicker',
        `${course.gates.length} Tore  /  ${course.region}  ·  ${course.airport}`,
      )
      node(brief, 'h3', '', course.title)
      node(brief, 'p', '', course.desc)
      const info = node(brief, 'div', 'flight-data')
      pair(info, 'Ortszeit', clock(course.hour))
      pair(info, 'Himmel', course.weather === 1 ? 'Heiter' : weatherNames[course.weather])
      pair(info, 'Gold / Silber', `${fmtTime(course.gold)} / ${fmtTime(course.silver)}`)
      const score = rec
        ? `Bestzeit ${fmtTime(rec.bestTime)} (${medalLabel(rec.medal)}) · Genauigkeit ${rec.bestAccuracy}% · Versuche ${rec.attempts}`
        : `Bronze ab ${fmtTime(course.bronze)} · Bullseye −1,0 s · Verpasst +5,0 s`
      node(brief, 'p', 'duty-score', score)
      const row = node(brief, 'div', 'recap-actions')
      button(row, rec ? 'Erneut fliegen' : 'Parcours starten', () => start(course, useRec), 'primary')
      if (app.spec.id !== recSpec.id) {
        const clsRec = records.getForAircraft(course.id, app.spec.id)
        button(
          row,
          'Mit ' + app.spec.name + (clsRec ? ' (' + fmtTime(clsRec.bestTime) + ')' : ''),
          () => start(course, false),
        )
      }
    }

    for (const [i, course] of CHALLENGES.entries()) {
      const rec = records.get(course.id)
      const b = button(list, '', () => select(course, b), 'duty')
      node(b, 'span', 'no', String(i + 1).padStart(2, '0'))
      const name = node(b, 'span', '')
      node(name, 'strong', '', course.title)
      node(name, 'small', '', `${course.gates.length} Tore · ${course.region}`)
      node(b, 'span', rec ? 'duty-stars' : 'locked', rec ? medalStars(rec.medal) : fmtTime(course.gold))
      if (course === selected) select(course, b)
    }
    node(
      panel,
      'div',
      'rank-next',
      records.memoryOnly
        ? 'Bestzeiten nur für diese Sitzung verfügbar.'
        : '3D-Tore durchfliegen · Gold/Silber/Bronze lokal in diesem Browser gespeichert',
    )
  }

  function finish() {
    const ch = app.challenge
    if (!ch?.result || !app.challengeCourse) return
    const saved = records.record(app.challengeCourse, ch.result, app.spec.id)
    ch.result.saved = saved
    report()
  }
  function splitsFor(courseId, aircraftId) {
    return records.getForAircraft(courseId, aircraftId)?.splits ?? null
  }

  function report() {
    const course = app.challengeCourse
    const r = app.challenge?.result
    if (!course || !r) return
    app.pause()
    refresh()
    open('Parcours-Auswertung', 'debrief', resume)
    const title = panel.querySelector('.dialogtitle')
    const badge = node(title, 'div', 'rank-label', medalLabel(r.medal))
    title.insertBefore(badge, title.querySelector('button'))
    node(panel, 'div', 'kicker', `${course.title}   ·   ${course.region}   ·   ${app.spec.name}`)
    const data = node(panel, 'div', 'flight-data')
    pair(data, 'Nettozeit', fmtTime(r.netTime))
    pair(data, 'Rohzeit', fmtTime(r.rawTime))
    pair(data, 'Tore', `${r.passed} / ${r.total}`)
    pair(data, 'Bullseyes', `${r.bullseyes} (−${r.bonusSec.toFixed(1)} s)`)
    pair(data, 'Strafe', `+${r.penaltySec.toFixed(1)} s`)
    pair(data, 'Genauigkeit', `${r.accuracy}%`)
    if (r.saved?.isNewBest) {
      node(
        panel,
        'div',
        'award-line',
        r.saved.previousBest != null
          ? `Neue Bestzeit! ${(r.saved.previousBest - r.netTime).toFixed(1)} s schneller`
          : `Erste Bestzeit: ${fmtTime(r.netTime)}`,
      )
    }
    const row = node(panel, 'div', 'recap-actions')
    button(row, 'Neu versuchen', () => start(course, false), 'primary')
    button(row, 'Alle Parcours', () => {
      home()
      board(course)
    })
    button(row, 'Weiterfliegen', resume)
  }

  function extra(stack) {
    if (!app.challengeCourse) return
    button(stack, 'Parcours neu starten', () => start(app.challengeCourse, false))
    button(stack, 'Alle Parcours', () => {
      home()
      board(app.challengeCourse)
    })
  }

  const createSession = (course, grid, splits) => new ChallengeSession(course, grid, splits)
  if (entry) entry.onclick = () => board()
  return { board, start, finish, report, leave, extra, splitsFor, createSession }
}
