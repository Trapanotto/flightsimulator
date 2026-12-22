import assert from 'node:assert/strict'
import test from 'node:test'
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

test('POH · fixed-wing cruise stays close to aircraft tuning envelope and ordered by class', () => {
  const byId = Object.fromEntries(report.map((r) => [r.id, r.measured]))
  for (const row of report) {
    if (row.id === 'heli' || row.id === 'sail') continue
    const ratio = row.measured.cruiseKt / row.measured.specCruiseKt
    assert.ok(
      ratio >= 0.8 && ratio <= 1.15,
      `${row.id} 75% cruise ${row.measured.cruiseKt.toFixed(1)} kt vs spec ${row.measured.specCruiseKt.toFixed(1)} kt`,
    )
  }
  assert.ok(byId.sail.cruiseKt < byId.sport.cruiseKt)
  assert.ok(byId.sport.cruiseKt < byId.falcon.cruiseKt)
  assert.ok(byId.falcon.cruiseKt < byId.jet.cruiseKt)
  assert.ok(byId.twin.cruiseKt < byId.liner.cruiseKt)
})

test('POH · powered aircraft achieve positive steady sea-level climb rate ordered sensibly', () => {
  const byId = Object.fromEntries(report.map((r) => [r.id, r.measured]))
  for (const row of report) {
    if (row.id === 'sail' || row.id === 'heli') continue
    assert.ok(
      row.measured.rocFpm > 500 && row.measured.rocFpm < 15000,
      `${row.id} steady ROC out of bounds: ${Math.round(row.measured.rocFpm)} fpm`,
    )
  }
  assert.ok(byId.sport.rocFpm < byId.extra.rocFpm, 'Extra 330LX outclimbs C172')
  assert.ok(byId.sport.rocFpm < byId.falcon.rocFpm, 'TBM 960 outclimbs C172')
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
