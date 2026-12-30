import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

function loadSW() {
  const source = readFileSync('public/sw.js', 'utf8')
  const handlers = new Map()
  const store = new Map()
  const deleted = []
  let networkCalls = 0
  const caches = {
    async open(name) {
      if (!store.has(name)) store.set(name, new Map())
      const map = store.get(name)
      return {
        async match(req) {
          return map.get(req.url)
        },
        async put(req, res) {
          map.set(req.url, res)
        },
      }
    },
    async keys() {
      return [...store.keys()]
    },
    async delete(name) {
      deleted.push(name)
      return store.delete(name)
    },
  }
  const makeResponse = (body) => ({
    ok: true,
    body,
    clone() {
      return makeResponse(body)
    },
  })
  const fetch = async (req) => {
    networkCalls++
    return makeResponse('net:' + req.url)
  }
  const self = {
    location: { origin: 'https://example.test' },
    skipWaiting() {},
    clients: { async claim() {} },
    addEventListener(type, fn) {
      handlers.set(type, fn)
    },
  }
  vm.runInNewContext(source, { self, caches, fetch, URL, Promise })
  const dispatchFetch = async (url, method = 'GET') => {
    let responsePromise = null
    const event = {
      request: { url, method },
      respondWith(p) {
        responsePromise = p
      },
    }
    handlers.get('fetch')(event)
    return responsePromise ? await responsePromise : null
  }
  const dispatchActivate = async () => {
    let done = null
    handlers.get('activate')({
      waitUntil(p) {
        done = p
      },
    })
    await done
  }
  return {
    store,
    deleted,
    get networkCalls() {
      return networkCalls
    },
    dispatchFetch,
    dispatchActivate,
  }
}

test('Service Worker nutzt cache-first für statische Binaries, Bilder und Bundles', async () => {
  const sw = loadSW()
  for (const path of ['/cumulus.bin', '/fleet/falcon.webp', '/assets/main-abc.js']) {
    const url = 'https://example.test' + path
    const before = sw.networkCalls
    const first = await sw.dispatchFetch(url)
    assert.equal(first.body, 'net:' + url)
    assert.equal(sw.networkCalls, before + 1)
    const second = await sw.dispatchFetch(url)
    assert.equal(second.body, 'net:' + url)
    assert.equal(sw.networkCalls, before + 1, path + ' should be served from cache')
  }
})

test('Service Worker nutzt stale-while-revalidate für HTML-Shell', async () => {
  const sw = loadSW()
  const url = 'https://example.test/'
  const first = await sw.dispatchFetch(url)
  assert.equal(first.body, 'net:' + url)
  assert.equal(sw.networkCalls, 1)
  const second = await sw.dispatchFetch(url)
  assert.equal(second.body, 'net:' + url)
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(sw.networkCalls, 2)
})

test('Service Worker löscht alte trapanotto-Caches bei activate', async () => {
  const sw = loadSW()
  sw.store.set('trapanotto-v0.0.1', new Map())
  sw.store.set('other-app-v1', new Map())
  await sw.dispatchFetch('https://example.test/cumulus.bin')
  await sw.dispatchActivate()
  assert.deepEqual(sw.deleted, ['trapanotto-v0.0.1'])
  assert.equal(sw.store.has('other-app-v1'), true)
  assert.equal(sw.store.size, 2)
})
