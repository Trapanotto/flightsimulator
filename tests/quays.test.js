import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tramCars, walkers, marina, floats } from '../src/world/quay-motion.js'
import { spans, deckAt, waterLevel } from '../src/world/limmat.js'

function local(b, { x, z }) {
  x -= b.start[0]
  z -= b.start[1]
  return [x * b.cos + z * b.sin, z * b.cos - x * b.sin]
}
test('Die Trams halten Spur, Wagenabstand und Kontakt zum gewölbten Brückendeck', () => {
  const b = spans[1]
  assert.equal(tramCars(3).length, 6)
  for (let i = 0; i <= 200; i++) {
    const all = tramCars(i * 0.25)
    for (const sign of [-1, 1]) {
      const train = all.filter((t) => t.sign === sign)
      if (!train.length) continue
      assert.deepEqual(
        train.map((t) => t.model),
        ['cab', 'middle', 'cab'],
      )
      for (const t of train) {
        const [s, u] = local(b, t)
        assert.ok(Math.abs(u - sign * 1.444) < 1e-7)
        assert.ok(Math.abs(s - train[0].s + sign * t.part * 10.04) < 1e-7)
        for (const bogie of [-3.28, 3.28]) {
          const y = t.y + t.tilt * bogie
          const at = s + bogie * sign * (t.part === 2 ? -1 : 1)
          assert.ok(Math.abs(y - deckAt(b, at) - 0.06) < 1e-7)
        }
      }
    }
  }
})
test('Fussgänger bleiben auf beiden erhöhten Gehwegen. Nachts nimmt der Betrieb ab', () => {
  assert.ok(walkers(3, 1).length < walkers(3, 0).length)
  for (let i = 0; i < 50; i++)
    for (const p of walkers(i * 2, 0)) {
      assert.ok(
        spans.some((b, index) => {
          const [s, u] = local(b, p)
          const lateral = b.width / 2 - Math.abs(u)
          return (
            s >= 0 &&
            s <= b.length &&
            lateral > 0.38 &&
            lateral < (index === 1 ? 3.45 : 2.2) - 0.2 &&
            Math.abs(p.y - deckAt(b, s) - 0.126) < 1e-6
          )
        }),
      )
    }
})
test('Bei ausgeschaltetem Schiffsverkehr bleiben nur die Stege. Boote schaukeln am Liegeplatz', () => {
  const moorings = marina(0, false)
  assert.equal(moorings.length, floats.length)
  assert.ok(moorings.every((t) => t.model === 'jetty'))
  const a = marina(0),
    b = marina(1)
  assert.ok(a.length > moorings.length)
  a.forEach((v, i) => {
    assert.equal(v.x, b[i].x)
    assert.equal(v.z, b[i].z)
    assert.ok(Math.abs(v.y - waterLevel) < 0.06)
    if (v.model === 'skiff') assert.notEqual(v.tilt, b[i].tilt)
  })
})
