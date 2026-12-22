import test from 'node:test'
import assert from 'node:assert/strict'
import { UploadBudget } from '../src/engine/upload-budget.js'

test('UploadBudget orders jobs by priority (lowest first)', () => {
  const budget = new UploadBudget()
  const order = []
  budget.push(10, () => order.push('low'))
  budget.push(1, () => order.push('high'))
  budget.push(5, () => order.push('mid'))
  budget.drain(50, true)
  assert.deepEqual(order, ['high', 'mid', 'low'])
  assert.equal(budget.uploaded, 3)
  assert.equal(budget.size, 0)
})

test('UploadBudget respects time budget and guarantees forward progress', () => {
  const budget = new UploadBudget()
  const ran = []
  const spin = (ms) => {
    const end = performance.now() + ms
    while (performance.now() < end) {
      // busy wait to simulate GPU upload time
    }
  }
  budget.push(1, () => {
    ran.push(1)
    spin(4)
  })
  budget.push(2, () => {
    ran.push(2)
    spin(4)
  })
  budget.push(3, () => {
    ran.push(3)
  })
  const first = budget.drain(1.5, false)
  assert.equal(first, 1)
  assert.deepEqual(ran, [1])
  assert.equal(budget.size, 2)
  assert.ok(budget.deferred > 0)
  const rest = budget.drain(50, true)
  assert.equal(rest, 2)
  assert.deepEqual(ran, [1, 2, 3])
})

test('UploadBudget cancels stale keyed jobs and replaces duplicates', () => {
  const budget = new UploadBudget()
  const events = []
  budget.push(
    2,
    () => events.push('run-old'),
    () => events.push('cancel-old'),
    'tile-1',
  )
  budget.push(
    1,
    () => events.push('run-new'),
    () => events.push('cancel-new'),
    'tile-1',
  )
  budget.push(
    3,
    () => events.push('run-other'),
    () => events.push('cancel-other'),
    'tile-2',
  )
  budget.cancel('tile-2')
  budget.drain(50, true)
  assert.deepEqual(events, ['cancel-old', 'cancel-other', 'run-new'])
  assert.equal(budget.cancelled, 2)
})
