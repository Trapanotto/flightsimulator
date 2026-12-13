// Keep the first frame and all failure cases reproducible without live data.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { cached, offline } from './offline.js'

assert.ok(cached && offline.proxy)
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4672, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'startup-fixture',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js'))
          return src.replace(
            '  previewFrame(world, app.lod)',
            '  window.pan=()=>({wait:app.waitForPan,t:app.showcase.time}); window.mapState=()=>({ready:!!instruments.minimap?.chart,mini:settings.minimap,full:app.showMap}); if (previewLoading) window.launchFrame={drawn:world.drawList.length, missing:world.missingImages,lod:app.lod, time:app.showcase.time,gl:gl.getError()}\n  previewFrame(world, app.lod)',
          )
        if (!id.endsWith('/src/world.js')) return
        assert.ok(src.includes('await fetch(url,'))
        return (
          "import { replayFetch } from '/tests/route-fixture.js'\n" +
          src.replace('await fetch(url, options)', 'await window.testTiles(replayFetch, url, options)')
        )
      },
    },
  ],
})
await server.listen()
let browser
try {
  browser = await chromium.launchPersistentContext('', {
    channel: 'msedge',
    headless: true,
    serviceWorkers: 'block',
    viewport: { width: 1600, height: 900 },
    ...offline,
  })
  const origin = new URL(server.resolvedUrls.local[0]).origin
  const external = [],
    errors = []
  await browser.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    external.push(route.request().url())
    return route.abort()
  })
  const page = await browser.newPage()
  page.setDefaultTimeout(90000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    const mode = location.search
    if (mode === '?no-gl') {
      const original = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : original.call(this, type, ...args)
      }
    }
    const gate = new Promise((resolve) => {
      window.release = resolve
    })
    const detailed = new Promise((resolve) => {
      window.refine = resolve
    })
    window.testTiles = async (fetch, url, options) => {
      if (mode === '?slow') await gate
      if (mode === '?hold' && /\/4326\/1[4-7]\//.test(url) && url.endsWith('.jpeg')) {
        window.refining = true
        await detailed
      }
      if (mode === '?hold' && /\/4326\/1[2-7]\//.test(url) && url.endsWith('.jpeg')) {
        window.held = url
        await gate
      }
      return fetch(url, options)
    }
    window.samples = []
    document.addEventListener('DOMContentLoaded', () => {
      const bar = document.querySelector('#startup [role=progressbar]')
      const record = () => window.samples.push(Number(bar.getAttribute('aria-valuenow')))
      new MutationObserver(record).observe(bar, { attributes: true })
      record()
    })
  })
  const shot = (name) => page.screenshot({ path: '.playwright/startup-' + name + '.jpg', quality: 94 })
  async function menu(skipped = false) {
    await page.waitForSelector('#startup', { state: 'detached' })
    assert.equal(await page.locator('#hangar').evaluate((e) => e.inert), false)
    assert.ok(await page.locator('#fly').isVisible())
    const launch = await page.evaluate(() => window.launchFrame)
    assert.equal(launch.time, 0)
    assert.equal(launch.gl, 0)
    if (!skipped) {
      assert.ok(launch.drawn > 0)
      assert.equal(launch.missing, 0)
      assert.ok(launch.lod >= 10)
    }
    console.log('Erstes Bild', launch)
    const values = await page.evaluate(() => window.samples)
    assert.equal(values.at(-1), 100)
    assert.deepEqual(
      values,
      values.slice().sort((a, b) => a - b),
    )
    console.log('Menü', [...new Set(values)].join(' → '))
  }
  await page.goto(origin + '/?hold')
  await page.waitForFunction(() => !!window.held && window.launchFrame?.drawn > 0)
  assert.match(await page.title(), /Trapanotto Flight Simulator/)
  assert.match(await page.locator('.startup-title strong').textContent(), /Trapanotto Flight Simulator/)
  assert.equal(await page.locator('#fly').isVisible(), false)
  await page.keyboard.press('Tab')
  assert.ok(!(await page.evaluate(() => document.activeElement.closest('#hangar'))))
  await page.waitForTimeout(6100)
  assert.equal(await page.locator('#fly').isVisible(), false)
  await shot('desktop')
  await page.evaluate(() => window.release())
  await menu()
  assert.match(await page.locator('.brand').textContent(), /Trapanotto Flight Simulator/)
  await page.waitForFunction(() => window.refining)
  assert.deepEqual(await page.evaluate(() => window.pan()), { wait: true, t: 0 })
  await page.route('https://api.open-meteo.com/**', (r) =>
    r.fulfill({
      json: {
        elevation: 585,
        current: {
          time: '2026-12-13T12:15',
          temperature_2m: -2,
          cloud_cover: 92,
          relative_humidity_2m: 97,
          visibility: 3600,
          precipitation: 0.32,
          snowfall: 0.23,
          weather_code: 73,
          wind_speed_10m: 6,
          wind_direction_10m: 180,
          wind_gusts_10m: 13,
        },
      },
    }),
  )
  await page.click('#weather')
  await page.click('.live-weather')
  await page.locator('.live-report').filter({ hasText: 'Schnee' }).waitFor({ timeout: 10000 })
  await shot('live')
  await page.click('.live-weather')
  await page.click('dialog .primary')
  await page.evaluate(() => window.refine())
  await page.waitForFunction(() => !window.pan().wait && window.pan().t > 0, null, { timeout: 40000 })
  await page.click('#fleet')
  await page.keyboard.press('Escape')
  await page.click('#fly')
  await page.waitForSelector('#flightbar')
  // A heading-up aircraft on the compact north-up vector map, a separate
  // chart on M, and no map when the pilot disables the overlay.
  const overlay = () => page.evaluate(() => window.mapState())
  await page.waitForFunction(() => window.mapState().ready)
  assert.deepEqual(await overlay(), { ready: true, mini: true, full: false })
  await shot('minimap')
  await page.keyboard.press('Shift+M')
  assert.equal((await overlay()).mini, false)
  await page.keyboard.press('m')
  assert.equal((await overlay()).full, true)
  await page.keyboard.press('m')
  await page.keyboard.press('Shift+M')
  assert.deepEqual(await overlay(), { ready: true, mini: true, full: false })
  await page.keyboard.press('F7')
  await page.locator('#toast').filter({ hasText: 'Filmkamera' }).waitFor()
  await shot('cinematic')
  await page.keyboard.press('F7')
  await page.locator('#toast').filter({ hasText: 'Verfolgerkamera' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByText('Zur Flugauswahl', { exact: true }).click()
  await page.waitForSelector('#hangar')
  assert.equal(await page.locator('#startup').count(), 0)
  await page.goto(origin + '/?slow')
  await page.waitForFunction(() => window.samples.includes(50))
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [390, 844],
    [2048, 864],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(120)
    await shot(width)
  }
  await page.waitForSelector('#startup button')
  assert.equal(await page.locator('#fly').isVisible(), false)
  assert.ok((await page.evaluate(() => window.samples.at(-1))) < 100)
  await shot('no-service')
  await page.locator('#startup button').click()
  await menu(true)
  await page.setViewportSize({ width: 1360, height: 768 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(origin + '/?no-gl')
  await page.waitForSelector('#startup.failed a')
  assert.match(await page.innerText('#startup'), /WebGL 2/)
  await shot('unavailable')
  await page.goto(origin + '/')
  assert.equal(
    await page.locator('#startup img').evaluate((e) => getComputedStyle(e).animationName),
    'none',
  )
  await menu()
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  console.log('Vorschau, Rückkehr, Zeitlimit, WebGL-Fehler und reduzierte Bewegung geprüft.')
} finally {
  await browser?.close()
  await server.close()
}
