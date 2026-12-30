import test from 'node:test'
import assert from 'node:assert/strict'
import { GeoStream } from '../src/world/geo-stream.js'
import { lifetime, tileURL } from '../src/world/tile-cache.js'
const next = () => new Promise((resolve) => setImmediate(resolve))

const url = 'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/14/12525/333.terrain?v=1.43646.0'
test('Kachelspeicher · nur öffentliche Kacheln und gültige Fristen', () => {
  assert.ok(tileURL(url))
  assert.ok(!tileURL(url + '&token=test'))
  assert.ok(!tileURL('https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/layer.json'))
  for (const control of ['no-store', 'no-cache', 'public, max-age=0'])
    assert.equal(lifetime(new Headers({ 'Cache-Control': control })), 0)
  assert.equal(lifetime(new Headers({ 'Cache-Control': 'max-age=60', Age: '8' })), 52000)
  assert.equal(lifetime(new Headers({ 'Cache-Control': 'max-age=864000' })), 7 * 86400000)
  assert.equal(lifetime(new Headers({ Expires: new Date(20000).toUTCString() }), 19000), 1000)
})
test('Kachelspeicher · gemeinsame lokale Treffer brauchen keinen Netzabruf', async () => {
  let resolve
  const disk = {
    read: () =>
      new Promise((r) => {
        resolve = r
      }),
  }
  const stream = new GeoStream(() => assert.fail('Netzabruf'), { disk })
  stream.tokens = 0
  const controller = new AbortController()
  const first = stream.request(url, controller.signal)
  const second = stream.request(url, undefined, 'runway')
  controller.abort()
  resolve({ data: new Blob(['test']), expires: Date.now() + 5000 })
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(await (await second).text(), 'test')
  assert.equal(stream.stats().diskHits, 1)
  assert.equal(stream.stats().requests, 0)
  assert.equal(stream.waiting, 0)
})
test('Kachelspeicher · abgelaufene Daten und Speicherfehler erlauben weiterhin Streaming', async () => {
  const disk = {
    async read(key) {
      if (key === url) return { data: new Blob(['alt']), expires: Date.now() - 100 }
      throw Error('offline')
    },
    async write() {
      throw Error('voll')
    },
  }
  const stream = new GeoStream(
    async () => new Response('neu', { headers: { 'Cache-Control': 'max-age=300' } }),
    { disk },
  )
  for (const key of [url, url + '1']) assert.equal(await (await stream.request(key)).text(), 'neu')
  await next()
  assert.equal(stream.stats().diskErrors, 3)
  assert.equal(stream.stats().requests, 2)
})

test('Sitzungsspeicher · gleicher Abruf nur einmal, Abbruch betrifft ausschliesslich den Aufrufer', async () => {
  let ready
  const s = new GeoStream(
    async () =>
      new Promise((resolve) => {
        ready = resolve
      }),
  )
  const a = new AbortController()
  const first = s.request('tile', a.signal)
  const second = s.request('tile')
  a.abort()
  ready(new Response('12345'))
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(await (await second).text(), '12345')
  assert.equal(await (await s.request('tile')).text(), '12345')
  const state = s.stats()
  assert.equal(state.requests, 1)
  assert.equal(state.shared, 1)
  assert.equal(state.hits, 1)
  assert.equal(state.size, 5)
  assert.equal(state.saved, 5)
  assert.equal(state.bytes, 5)
  assert.equal(state.groups.maps, 5)
})
test('Speicher · Grenze, Häufigkeit, Auslaufen, Suchbegriffe und Cache-Control', async () => {
  let now = 1000
  const s = new GeoStream(
    async (u) =>
      new Response('abc', { headers: { 'Cache-Control': u === 'never' ? 'no-store' : 'max-age=5' } }),
    { clock: () => now, limit: 6 },
  )
  for (const id of ['a', 'b', 'a', 'c', 'never', 'SearchServer?q=home']) await s.request(id)
  assert.deepEqual([...s.cache.keys()], ['a', 'c'])
  now += 6000
  await s.request('a')
  assert.equal(s.requests, 6)
  assert.equal(s.size, 6)
})
test('HTTP 403 · blockiert sofort alle weiteren Abrufe und verwirft die Warteschlange', async () => {
  const s = new GeoStream(async (u) =>
    u === 'a'
      ? new Response(null, { status: 403 })
      : new Promise((resolve) => setTimeout(() => resolve(new Response('none')), 5)),
  )
  const results = await Promise.allSettled(
    Array.from({ length: 25 }, (_, i) => s.request(i ? 'b' + i : 'a')),
  )
  assert.ok(results.every((r) => r.status === 'rejected'))
  assert.equal(s.blocked, true)
  assert.equal(s.waiting, 0)
  await assert.rejects(s.request('c'), /pausiert/)
  assert.equal(s.requests, 12)
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(s.active.size, 0)
  assert.equal(s.size, 0)
})
test('HTTP 403 Cooldown läuft ab und abgelaufene Disk-Kacheln dienen als Offline-Fallback', async () => {
  let now = 0
  const s = new GeoStream(async () => new Response(null, { status: 403 }), { clock: () => now })
  await assert.rejects(s.request('x'), /403/)
  assert.equal(s.blocked, true)
  now = 181000
  assert.equal(s.blocked, false)

  const disk = {
    async read(key, opts) {
      if (key === url && opts?.allowStale)
        return { data: new Blob(['stale']), expires: Date.now() - 5000, stale: true }
      return undefined
    },
  }
  const offline = new GeoStream(
    async () => {
      throw Error('offline')
    },
    { disk },
  )
  assert.equal(await (await offline.request(url)).text(), 'stale')
  assert.equal(offline.stats().diskHits, 1)
})
test('HTTP 429 · Retry-After wird auch bei dringender Piste eingehalten', async () => {
  let now = 0
  const s = new GeoStream(
    async (u) =>
      u === 'busy'
        ? new Response(null, { status: 429, headers: { 'Retry-After': '35' } })
        : new Response('ok'),
    { clock: () => now },
  )
  await assert.rejects(s.request('busy'), /429/)
  assert.equal(s.cooldown, 35)
  now = 34500
  await assert.rejects(s.request('next', undefined, 'runway'), /pausiert/)
  assert.equal(s.requests, 1)
  now = 35001
  assert.equal(await (await s.request('next')).text(), 'ok')
})
test('Datensparmodus · Piste kommt vor dem Hintergrund, verwaiste Aufträge entfallen', async () => {
  let resolve
  const wait = new Promise((done) => {
    resolve = done
  })
  const calls = []
  const s = new GeoStream(
    async (url) => {
      calls.push(url)
      await wait
      return new Response('123')
    },
    { rate: 10000 },
  )
  s.mode = 'eco'
  const ctrl = new AbortController()
  const run = Array.from({ length: 7 }, (_, i) =>
    s.request(String(i), i === 5 ? ctrl.signal : undefined),
  )
  run.push(s.request('landing', undefined, 'runway'))
  assert.equal(s.active.size, 5)
  ctrl.abort()
  resolve()
  const done = await Promise.allSettled(run)
  assert.equal(done[5].status, 'rejected')
  assert.deepEqual(calls, ['0', '1', '2', '3', '4', 'landing', '6'])
  assert.equal(s.waiting, 0)
})
test('Bei träger Übertragung reduziert die Steuerung die gleichzeitigen Abrufe automatisch', async () => {
  let now = 0
  const s = new GeoStream(
    async (u) => {
      if (u === 'slow') now += 1100
      return new Response('1234')
    },
    { clock: () => now },
  )
  await s.request('slow')
  assert.equal(s.paced, true)
  await next()
  for (let i = 0; i < 4; i++) await s.request('fast' + i)
  assert.equal(s.paced, false)
})
test('setMemoryLimit begrenzt Byte- und Eintragszahl und verdrängt älteste Kacheln', () => {
  const s = new GeoStream(async () => new Response(''), { limit: 1024, clock: () => 0 })
  for (let i = 0; i < 5; i++) s.keep('tile-' + i, new Blob(['abcd']), 60000)
  assert.equal(s.cache.size, 5)
  assert.equal(s.size, 20)
  s.setMemoryLimit(1024, 3)
  assert.equal(s.cache.size, 3)
  assert.equal(s.size, 12)
  assert.equal(s.cache.has('tile-0'), false)
  assert.equal(s.cache.has('tile-4'), true)
  s.setMemoryLimit(8, 10)
  assert.equal(s.cache.size, 2)
  assert.equal(s.size, 8)
  assert.equal(s.cache.has('tile-2'), false)
  assert.equal(s.cache.has('tile-3'), true)
})
