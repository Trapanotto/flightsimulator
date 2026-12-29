import test from 'node:test'
import assert from 'node:assert/strict'
import { CloudBudget } from '../src/engine/cloud-budget.js'
import { gradientVolume } from '../src/world/terrain-material.js'
import { partitionForest, drawStands } from '../src/world/forest-batches.js'
import { basis } from '../src/engine/math.js'

test('Geländerelief bewahrt die Rauschwerte und die Ableitungen über alle sechs Ränder', () => {
  const src = Uint8Array.from(
    { length: 64 ** 3 },
    (_, i) => (i * 17 + (i >> 6) * 7 + (i >> 12) * 11) % 256,
  )
  const dst = gradientVolume(src)
  for (let i = 0; i < src.length; i++) assert.equal(dst[4 * i], src[i])
  const id = (x, y, z) => ((x + 64) % 64) + 64 * ((y + 64) % 64) + 4096 * ((z + 64) % 64)
  for (const x of [0, 31, 63])
    for (const y of [0, 31, 63])
      for (const z of [0, 31, 63]) {
        const p = [x, y, z]
        for (let i = 0; i < 3; i++) {
          const left = p.slice(),
            right = p.slice()
          left[i]--
          right[i]++
          assert.equal(
            dst[4 * id(...p) + i + 1],
            Math.floor((256 + src[id(...right)] - src[id(...left)]) / 2),
          )
        }
      }
})

test('Wolkenauflösung reagiert verzögert auf GPU-Last, Ausreisser und Erholung', () => {
  const budget = new CloudBudget()
  let t = 0
  const frames = (n, elapsed, gpu) => {
    for (let j = 0; j < n; j++) budget.sample((t += elapsed), 2, gpu)
  }
  frames(200, 16.67, null)
  assert.equal(budget.level, 0)
  frames(1, 210, 190)
  frames(36, 16, 12)
  assert.equal(budget.level, 0)
  frames(36, 16, 12)
  assert.equal(budget.level, 1)
  frames(160, 11, 4)
  assert.equal(budget.level, 1)
  frames(250, 11, 4)
  assert.equal(budget.level, 0)
  frames(320, 24, null)
  assert.equal(budget.level, 4)
  assert.equal(budget.begin(2, false, 0), 1)
})

test('Hohe CPU-Last bei schnellen Wolken löst keine unnötige Absenkung aus', () => {
  const budget = new CloudBudget()
  for (let i = 1; i <= 220; i++) budget.sample(i * 25, 1, 2)
  assert.equal(budget.level, 0)
})

test('CloudBudget senkt Auflösung bei langsamen GPU-Timer-Samples trotz 8-Frame-Abständen', () => {
  const budget = new CloudBudget()
  budget.query = {}
  let t = 0
  for (let i = 0; i < 12; i++) budget.sample((t += 150), 2, 18)
  assert.ok(budget.level >= 1, `expected cloudBudget level >= 1, got ${budget.level}`)
})

test('Waldgruppen erhalten alle Bäume und unterscheiden Nahbereich, Ferne und verdeckte Hänge', () => {
  const points = []
  for (let i = 0; i < 50; i++) {
    for (const z of [-950, -140, 320, -2700]) points.push(5 + i, 500, z, 18)
  }
  const { points: sorted, groups } = partitionForest(Float32Array.from(points))
  const list = (array) =>
    Array.from({ length: array.length / 4 }, (_, k) => array.slice(k * 4, k * 4 + 4).join(',')).sort()
  assert.deepEqual(list(sorted), list(points))
  const camera = { ...basis(0), pos: [0, 510, 0], tan: 0.52, aspect: 1.78 }
  const draw = []
  drawStands(groups, camera, 1800, 365, (i, n, far) => draw.push([sorted[4 * i + 2], n, far]))
  assert.deepEqual(draw, [
    [-950, 50, true],
    [-140, 50, false],
  ])
  const rear = []
  drawStands(groups, { ...camera, ...basis(Math.PI) }, 1800, 365, (i, n, far) =>
    rear.push([sorted[4 * i + 2], n, far]),
  )
  assert.deepEqual(rear, [[320, 50, false]])
})

test('Benachbarte Baumgruppen verschmelzen nur bei lückenloser Folge und identischer Detailstufe', () => {
  const groups = [-190, -210, 210, -220, -790, -860].map((z, i) => ({
    start: i * 22,
    count: 22,
    mid: [0, 0, z],
    radius: 42,
  }))
  const draw = []
  drawStands(groups, { ...basis(0), pos: [0, 0, 0], tan: 0.5, aspect: 1.6 }, 1300, 365, (...args) =>
    draw.push(args),
  )
  assert.deepEqual(draw, [
    [0, 44, false],
    [66, 22, false],
    [88, 44, true],
  ])
})
