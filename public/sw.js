// Offline support. Caches of the previous generation were named trapanotto-*.
const SHELL = 'tfs-shell-1' // page, icons, hashed bundles
const DATA = 'tfs-data-1' // elevation and overview, emptied when the page names another data version
const IMAGES = 'tfs-images-1' // swisstopo tiles
const LIMIT = { [SHELL]: 80, [DATA]: 2100, [IMAGES]: 1500 }

const base = new URL('./', self.location.href)
const PAGE = base.href
const VERSION = PAGE + 'data-version'
const START = ['h/root.bin', 'h/index.bin', 'overview.webp']
const BUNDLE = /[\w.-]+-[\w-]{8}\.(?:js|css)\b/g

const sound = (r) => r && r.status === 200 && r.type !== 'opaque' && !r.redirected

self.addEventListener('install', (event) => {
  self.skipWaiting()
  // Offline copy of the page; a slow line must not hold up activation.
  const page = fetch(PAGE, { cache: 'no-cache' }).then(async (r) => {
    await checkData(r.clone())
    await storePage(r)
    // Loaded by the page before this worker existed, so mostly answered by the HTTP cache.
    await caches.open(DATA).then((c) => c.addAll(START))
  })
  event.waitUntil(Promise.race([page, wait(4000)]).catch(() => {}))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      const old = names.filter((n) => n.startsWith('trapanotto-'))
      const outdated = names.filter((n) => n.startsWith('tfs-') && !(n in LIMIT))
      await Promise.all([...old, ...outdated].map((n) => caches.delete(n)))
      await self.clients.claim()
      if (!old.length) return
      // The old worker has just served its cached page: move those tabs to the new version.
      // Not awaited, because the navigation itself waits for the end of this event.
      for (const client of await self.clients.matchAll({ type: 'window' })) {
        client.navigate(client.url).catch(() => {})
      }
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || request.headers.has('range')) return
  const url = new URL(request.url)
  if (url.origin !== base.origin) {
    if (/^wmts\d*\.geo\.admin\.ch$/.test(url.hostname)) event.respondWith(cacheFirst(event, IMAGES))
    return
  }
  if (!url.href.startsWith(PAGE)) return
  const path = url.pathname.slice(base.pathname.length)
  if (request.mode === 'navigate') {
    if (path === '' || path === 'index.html') event.respondWith(page(event))
  } else if (path.startsWith('assets/')) event.respondWith(cacheFirst(event, SHELL))
  else if (path.startsWith('h/') || path.startsWith('overview'))
    event.respondWith(cacheFirst(event, DATA))
  else if (/^(icon|manifest)/.test(path)) event.respondWith(networkFirst(event))
})

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Network first; the stored page after 2.5 s or without a connection. */
async function page(event) {
  const network = fetch(event.request, { cache: 'no-cache' })
  event.waitUntil(network.then((r) => storePage(r.clone())).catch(() => {}))
  const first = await Promise.race([network.catch(() => null), wait(2500)])
  if (first && first.status < 500) {
    await checkData(first.clone()).catch(() => {})
    return first
  }
  const stored = await (await caches.open(SHELL)).match(PAGE)
  return stored || network
}

/** A page built with newly baked data must never meet tiles of the old bake. */
async function checkData(response) {
  if (!sound(response)) return
  const version = (await response.text()).match(/name="data-version" content="(\w+)"/)?.[1]
  if (!version) return
  const shell = await caches.open(SHELL)
  const known = await shell.match(VERSION)
  if (known && (await known.text()) === version) return
  await caches.delete(DATA)
  await shell.put(VERSION, new Response(version))
}

/**
 * Stores a page only together with every bundle it needs, so that the offline copy never
 * points at files that a later release has removed from the server.
 */
async function storePage(response) {
  if (!sound(response) || !/html/.test(response.headers.get('content-type') || '')) return
  const html = await response.clone().text()
  const cache = await caches.open(SHELL)
  const seen = new Set()
  const load = async (names, required) => {
    await Promise.all(
      names.map(async (name) => {
        if (seen.has(name)) return
        seen.add(name)
        const url = new URL('assets/' + name, base).href
        let file = await cache.match(url)
        if (!file) {
          file = await fetch(url)
          if (!sound(file)) {
            if (required) throw new Error('Incomplete release')
            return
          }
          await cache.put(url, file.clone())
        }
        // Bundles name the chunks and workers they load later.
        if (name.endsWith('.js')) await load((await file.text()).match(BUNDLE) || [], false)
      }),
    )
  }
  await load(html.match(BUNDLE) || [], true)
  await cache.put(PAGE, response)
  // Older releases stay for tabs that are still open, up to the limit.
  await trim(SHELL)
}

/** Keys used since the worker started, spared by the next eviction. */
const recent = new Set()
const writes = {}

async function cacheFirst(event, name) {
  const { request } = event
  const cache = await caches.open(name).catch(() => null)
  const hit = cache && (await cache.match(request).catch(() => null))
  if (hit) {
    recent.add(request.url)
    return hit
  }
  // The HTTP cache may still hold a file of the previous bake: ask the server.
  const response = await fetch(request, name === DATA ? { cache: 'no-cache' } : undefined)
  if (cache && sound(response)) {
    const copy = response.clone()
    event.waitUntil(
      cache.put(request, copy).then(
        () => {
          writes[name] = (writes[name] || 0) + 1
          if (writes[name] % 50 === 0) return trim(name)
        },
        // Aborted transfers are not stored; a full disk gives up the oldest entries.
        (e) => (e && e.name === 'QuotaExceededError' ? trim(name, 0.5) : undefined),
      ),
    )
  }
  return response
}

async function networkFirst(event) {
  const cache = await caches.open(SHELL)
  try {
    const response = await fetch(event.request)
    if (sound(response)) event.waitUntil(cache.put(event.request, response.clone()).catch(() => {}))
    return response
  } catch (e) {
    const hit = await cache.match(event.request)
    if (hit) return hit
    throw e
  }
}

/** Keys come in insertion order: drops the oldest that were not used recently, a batch at a time. */
async function trim(name, share = 1) {
  const cache = await caches.open(name)
  const keys = await cache.keys()
  const limit = LIMIT[name] * share
  if (keys.length <= limit) return
  let excess = keys.length - Math.floor(limit * 0.85)
  const kept = [PAGE, VERSION, ...START.map((s) => PAGE + s)]
  const all = keys.filter((k) => !kept.includes(k.url))
  const idle = all.filter((k) => !recent.has(k.url))
  const order = idle.length >= excess ? idle : all
  await Promise.all(order.slice(0, excess).map((k) => cache.delete(k)))
  recent.clear()
}
