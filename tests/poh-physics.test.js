import assert from 'node:assert/strict'
import test from 'node:test'
import { fleet } from '../src/flight/data.js'
import { Flight } from '../src/flight/flight.js'
import { calibrationReport, pohReference } from '../src/flight/poh-calibration.js'

const report = calibrationReport()

test('POH · every fleet aircraft has reference data and valid envelope results', () => {
  assert.equal(report.length, 9)
  for (const row of report) {
    assert.ok(pohReference[row.id], `missing POH ref for ${row.id}`)
    assert.ok(row.ref.source.length > 5)
    assert.ok(Number.isFinite(row.measured.cruiseKt) && row.measured.cruiseKt > 40)
  }
})

test('POH · fixed-wing clean stall speeds match published Vs1 within 10%', () => {
  for (const row of report) {
    if (row.id === 'heli') continue
    const ratio = row.measured.stallKt / row.ref.vs1Kt
    assert.ok(
      ratio >= 0.9 && ratio <= 1.1,
      `${row.id} stall ${row.measured.stallKt.toFixed(1)} kt vs POH ${row.ref.vs1Kt} kt (ratio ${ratio.toFixed(2)})`,
    )
  }
})

const near = (id, name, value, goal, below, above) =>
  assert.ok(
    value >= goal * (1 - below) && value <= goal * (1 + above),
    `${id} ${name} ${value.toFixed(0)} vs reference ${goal}`,
  )
for (const [mode, rows] of [
  ['assisted', report],
  ['manual', calibrationReport(false)],
])
  test('POH · cruise, climb and take-off roll match the references · ' + mode, () => {
    for (const { id, measured, ref } of rows) {
      if (id === 'sail' || id === 'heli') continue
      near(id, 'cruise kt', measured.cruiseKt, ref.vcruiseKt, 0.03, 0.03)
      near(id, 'climb fpm', measured.rocFpm, ref.rocFpm, 0.1, 0.1)
      // The strong engines leave the ground a little early.
      near(id, 'roll m', measured.rollM, ref.rollM, 0.3, 0.3)
    }
  })

test('POH · thin air lengthens the take-off, lowers the indicated speed and keeps the stall', () => {
  const a = report.find((r) => r.id === 'sport')
  const spec = fleet.find((s) => s.id === 'sport')
  const roll = (alt) => {
    const f = new Flight(spec, { alt, heading: 0 }, 1)
    const input = { roll: 0, yaw: 0, trim: 0, brake: 0, power: 1 }
    for (let i = 0; i < 120 * 90 && f.onGround; i++)
      f.step(
        1 / 120,
        { ...input, pitch: f.indicated > spec.stall * 1.06 ? 0.7 : 0 },
        { assist: true, wind: 0, weather: 0 },
        alt,
      )
    return Math.hypot(f.pos[0], f.pos[2])
  }
  const ratio = roll(1707) / roll(0)
  assert.ok(ratio > 1.35 && ratio < 1.75, 'Samedan roll ×' + ratio.toFixed(2))
  const high = new Flight(spec, { alt: 2590, heading: 0 })
  assert.ok(Math.abs(high.indicated / high.airspeed - 0.868) < 0.005)
  assert.ok(a.measured.stallKt < a.ref.vs1Kt * 1.05)
})

test('POH · ASK 21 B still-air glide ratio matches ~34:1 and H125 hovers near zero speed', () => {
  const sail = report.find((r) => r.id === 'sail')
  const heli = report.find((r) => r.id === 'heli')
  assert.ok(
    sail.measured.glideRatio >= 26 && sail.measured.glideRatio <= 42,
    `ASK 21 B L/D = ${sail.measured.glideRatio.toFixed(1)}`,
  )
  assert.ok(
    heli.measured.hoverSpeedKt < 5,
    `H125 hover speed = ${heli.measured.hoverSpeedKt.toFixed(1)} kt`,
  )
})
