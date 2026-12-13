import test from 'node:test'
import assert from 'node:assert/strict'
import { airports, places, launch } from '../src/data.js'
import { airfields, customPlace, departureName, nextDeparture, matches } from '../src/departures.js'

test('Startort · ICAO, Umlaute und Kombinationen werden lokal gefunden', () => {
  for (const text of ['Zürich', 'Zurich', 'ZUERICH', 'lszh', 'zur LSZH']) {
    assert.deepEqual(
      matches(text, 1).map((p) => p.airport),
      ['LSZH'],
    )
  }
  assert.equal(matches('oberland', 0)[0].name, 'Interlaken')
  assert.equal(matches('Sion', 2)[0].airport, 'LSGS')
  assert.equal(matches('LSMM', 0).length, 0)
  assert.equal(matches('', 0).length, places.length)
})

test('Startort · Jeder Flugplatz kommt pro Runde nur einmal vor und Name und Start stimmen überein', () => {
  for (const mode of [1, 2, 3]) {
    const seen = new Set()
    let selected = airfields[0]
    for (let i = 0; i < airfields.length; i++) {
      const expected = airports[selected.airport][0]
      assert.equal(departureName(selected, mode), expected)
      assert.equal(launch(selected, mode).name, expected)
      seen.add(selected.airport)
      selected = nextDeparture(selected, mode, 1)
    }
    assert.equal(selected, airfields[0])
    assert.equal(nextDeparture(selected, mode, -1), airfields.at(-1))
    assert.equal(seen.size, Object.keys(airports).length)
  }
})

test('Startort · freier Ort behält die Suchkoordinaten und erhält den nächsten Flugplatz', () => {
  const p = customPlace({ lon: 8.53, lat: 47.47, label: '<b>Kloten</b>' })
  assert.equal(p.name, 'Kloten')
  assert.equal(p.airport, 'LSZH')
  assert.equal(launch(p, 0).lat, 47.47)
  assert.equal(launch(p, 1).name, 'Zürich')
  assert.equal(customPlace({ lon: NaN, lat: 47, label: 'Test' }), undefined)
})
