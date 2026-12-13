import { resolve, dirname } from 'node:path'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import assert from 'node:assert/strict'
import { cached, offline } from './offline.js'

assert.ok(cached && offline.proxy)
mkdirSync('.playwright', { recursive: true })
const profile = mkdtempSync('.playwright/tile-test-')
const base = '/flightsimulator/'
const server = await createServer({
  base,
  server: { host: '127.0.0.1', port: 4673, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'restart',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js'))
          return src.replace(
            '  previewFrame(world, app.lod)',
            `
     if(previewLoading)window.firstDraw={count:world.drawList.length,missing:world.missingImages,stats:world.stream.stats(),gl:gl.getError(),downloads:window.downloads.slice()};window.snapshot=()=>({stats:world.stream.stats()})
     previewFrame(world, app.lod)`,
          )
        if (!id.endsWith('/src/world.js')) return
        return (
          "import {replayFetch} from '../tests/route-fixture.js'\n" +
          src.replace('await fetch(url, options)', `await window.fixture(replayFetch,url,options)`)
        )
      },
    },
  ],
})
await server.listen()
const origin = new URL(server.resolvedUrls.local[0]).origin
const errors = []
async function start(pass) {
  const browser = await chromium.launchPersistentContext(profile, {
    channel: 'msedge',
    headless: true,
    serviceWorkers: 'block',
    viewport: { width: 1600, height: 900 },
    ...offline,
  })
  try {
    await browser.route('**/*', (r) => {
      const url = new URL(r.request().url())
      if (url.origin === origin) return r.continue()
      errors.push(url.origin)
      return r.abort()
    })
    const p = browser.pages()[0]
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.url())
    })
    await p.addInitScript(() => {
      window.downloads = []
      window.fixture = async (replay, url, options) => {
        const res = await replay(url, options)
        if (res.ok) {
          window.downloads.push(url)
          res.headers.set('Cache-Control', 'public, max-age=7200')
        }
        return res
      }
    })
    await p.goto(origin + base)
    await p.waitForFunction(
      () => !document.querySelector('#startup') || document.querySelector('#startup.failed'),
      null,
      { timeout: 65000 },
    )
    assert.equal(await p.locator('#startup').count(), 0, errors.join('\n'))
    const t = await p.evaluate(() => Math.round(performance.now()))
    const { count, missing, gl, stats } = await p.evaluate(() => window.firstDraw)
    assert.ok(count > 0)
    assert.equal(missing, 0)
    assert.equal(gl, 0)
    assert.equal(stats.diskErrors, 0)
    const urls = await p.evaluate(() => window.firstDraw.downloads)
    console.log(pass, {
      ms: t,
      count,
      missing,
      tiles: urls.length,
      fromDisk: stats.diskHits,
      stored: stats.diskCount,
    })
    await p.waitForFunction(() => snapshot().stats.diskCount >= window.firstDraw.downloads.length)
    if (pass === 2) {
      const storage = await p.evaluate(async () => {
        const { TileCache } = await import('./src/tile-cache.js')
        const disk = new TileCache({ name: 'small', limit: 5, maxTiles: 2 })
        const url =
          'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/4326/10/12/'
        const save = (id, data) => disk.write(url + id + '.jpeg', new Blob([data]), Date.now() + 60000)
        await save(1, 'abc')
        await save(2, 'd')
        await save(2, 'cd')
        await save(3, 'efg')
        const state = [
          disk.count,
          disk.size,
          !!(await disk.read(url + '1.jpeg')),
          (await disk.read(url + '3.jpeg')).data.size,
        ]
        await disk.clear()
        return [...state, disk.count, disk.size]
      })
      assert.deepEqual(storage, [2, 5, false, 3, 0, 0])
    }
    return { urls, t, stats }
  } finally {
    await browser.close()
  }
}
try {
  const cold = await start(1)
  const warm = await start(2)
  assert.ok(cold.urls.length > 40)
  assert.equal(cold.stats.diskHits, 0)
  assert.ok(warm.stats.diskHits > 40)
  const first = new Set(cold.urls)
  assert.deepEqual(
    warm.urls.filter((url) => first.has(url)),
    [],
  )
  assert.deepEqual(errors, [])
} finally {
  await server.close()
  const tmp = resolve(profile)
  assert.equal(dirname(tmp), resolve('.playwright'))
  rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
}
