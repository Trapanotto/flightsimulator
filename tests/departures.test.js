import test from 'node:test'
import assert from 'node:assert/strict'
import { airports, places, launch } from '../src/flight/data.js'
import { customPlace, departureName, matches } from '../src/flight/departures.js'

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

test('Startort · Die Liste zeigt jeden Flugplatz einmal und der Name stimmt mit dem Start überein', () => {
  for (const mode of [1, 2, 3]) {
    const listed = matches('', mode)
    assert.deepEqual(
      listed.map((p) => p.airport),
      Object.keys(airports),
    )
    for (const selected of listed) {
      const expected = airports[selected.airport][0]
      assert.equal(departureName(selected, mode), expected)
      assert.equal(launch(selected, mode).name, expected)
    }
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
