import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Flight } from '../src/flight/flight.js'
import { fleet } from '../src/flight/data.js'
import { localGrid } from '../src/engine/math.js'
import { bearing, computeVnav, course, ranges } from '../src/flight/fms.js'

function scene(spec = fleet[0]) {
  const flight = new Flight(spec, { alt: 2200, heading: 40 }, 0)
  const s = flight.systems
  const n = s.fms
  const app = { flight, world: { grid: localGrid(7.86, 46.665) }, place: { airport: 'LSMM' } }
  const cmd = (id) => s.operate('fms-' + id, flight)
  cmd('open')
  n.bind(app)
  return { flight, s, n, app, cmd }
}
test('Alle neun Cockpits · Zielvorschau, Direktkurs, Kursmarke und Rückkehr sind getrennt', () => {
  for (const spec of fleet) {
    const { n, cmd, s } = scene(spec)
    assert.equal(n.active.label, 'LSMM', spec.id)
    cmd('sites')
    cmd('row2')
    const target = n.rows[2]
    assert.equal(n.selected, target)
    assert.equal(n.direct, null)
    cmd('direct')
    assert.equal(n.active, target)
    const pilot = s.c172 ?? s.cj4
    if (pilot) {
      cmd('hdg')
      assert.equal(pilot.hdg, Math.round(n.brg) % 360)
    }
    cmd('close')
    assert.equal(n.open, false)
    assert.equal(n.direct, target)
    cmd('open')
    cmd('plan')
    assert.equal(n.active.label, 'LSMM')
    assert.equal(n.direct, null)
    cmd('legs')
    assert.deepEqual(n.rows, [])
  }
})
test('Etappen · aktiver Abschnitt, verbleibender Weg, Querabweichung und Missionsfortschritt', () => {
  const { n, cmd, flight, app } = scene()
  const pts = [
    { x: 0, z: 0, label: 'Start' },
    { x: 0, z: -4000, d: 4000, label: 'Fix' },
    { x: 3000, z: -4000, d: 3000, label: 'Ende' },
  ]
  app.circuit = { index: 0, path: { pts } }
  n.bind(app)
  cmd('legs')
  assert.equal(n.active, pts[1])
  assert.equal(n.remaining, 7000)
  assert.equal(n.ete, null)
  flight.pos[0] = 100
  n.gs = 60
  n.bind(app)
  assert.equal(n.xte, 100)
  assert.equal(n.ete, n.remaining / 60)
  assert.equal(n.dtk, 0)
  cmd('row1')
  cmd('direct')
  assert.equal(n.active, pts[2])
  assert.equal(app.circuit.index, 0)
  assert.equal(n.xte, 0)
  cmd('plan')
  assert.equal(n.active, pts[1])
  app.circuit.index++
  n.bind(app)
  assert.equal(n.active, pts[2])
  assert.equal(n.dtk, 90)
  assert.equal(n.remaining, n.distance)
})
test('Bodenspur, Kartengrenzen, Blättern, Stromverlust und neues Koordinatensystem', () => {
  const { n, s, flight, app, cmd } = scene()
  n.sample(0.5, flight)
  flight.pos[0] += 20
  n.sample(0.5, flight)
  assert.equal(n.track, 90)
  assert.equal(course(bearing(-12, 0)), '270°')
  assert.equal(course(359.99), '360°')
  for (let i = 0; i < 20; i++) {
    cmd('plus')
    cmd('next')
  }
  assert.equal(n.range, 0)
  assert.equal(n.rows.at(-1), n.list.at(-1))
  for (let i = 0; i < 20; i++) {
    cmd('minus')
    cmd('prev')
  }
  assert.equal(n.range, ranges.length - 1)
  assert.equal(n.offset, 0)
  assert.equal(s.wheelAction('fms-row1', -1), 'fms-prev')
  assert.equal(s.wheelAction('fms-map', -1), 'fms-plus')
  n.operate('fms-direct', { screens: false }, flight)
  assert.equal(n.direct, null)
  cmd('direct')
  assert.ok(n.direct)
  app.world.grid = localGrid(8.3, 47.2)
  n.bind(app)
  assert.equal(n.direct, null)
})

test('VNAV · berechnet 3°-TOD, benötigte Sinkrate und Zielhöhenstatus', () => {
  // 1000 m above target+pattern at 50 km -> well before TOD (~19.1 km).
  const pre = computeVnav(1724, 424, 50000, 100, 300)
  assert.equal(pre.status, 'PRE-TOD')
  assert.ok(pre.todDistM > 30000 && pre.todDistM < 32000)
  assert.equal(pre.goalFt, Math.round(724 * 3.28084))

  // Inside TOD window -> DESCENT with negative required vertical speed.
  const desc = computeVnav(1724, 424, 15000, 90, 300)
  assert.equal(desc.status, 'DESCENT')
  assert.ok(desc.vsReqFpm < -800 && desc.vsReqFpm > -1600)
  assert.ok(desc.angleDeg < -3)

  // At or below target altitude -> LEVEL.
  const lvl = computeVnav(700, 424, 10000, 80, 300)
  assert.equal(lvl.status, 'LEVEL')

  // Navigator attaches vnav with 300 m airport offset and 0 m waypoint offset.
  const { n, flight, app } = scene()
  flight.pos[1] = 2500
  n.gs = 85
  n.bind(app)
  assert.ok(n.vnav)
  assert.equal(n.vnav.goalFt, Math.round((n.active.alt + 300) * 3.28084))
  app.circuit = {
    index: 0,
    path: {
      pts: [
        { x: 0, z: 0, alt: 2500, label: 'Start' },
        { x: 0, z: -12000, d: 12000, alt: 1800, label: 'Fix' },
      ],
    },
  }
  n.bind(app)
  assert.equal(n.vnav.goalFt, Math.round(1800 * 3.28084))
})
