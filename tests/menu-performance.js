import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

assert.ok(offline.proxy)
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4783, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'offline-benchmark',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js'))
          return src.replace(
            'const ui = interfaceUI(app)',
            `const ui = interfaceUI(app)
       window.bench={
        get ready(){return graphicsReady && startAreaReady},
        get elapsed(){return app.flight.time},
        get flying(){return app.state==='flight'},
        set quality(i){settings.quality=i},
        renderer:gl.getExtension('WEBGL_debug_renderer_info') ? gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        error:()=>gl.getError()
       }
     `,
          )
        if (id.endsWith('/src/world/world.js'))
          return (
            "import {replayFetch} from '/tests/route-fixture.js'\n" +
            src.replace('await fetch(url, options)', 'await replayFetch(url, options)')
          )
      },
    },
  ],
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true, ...offline })
  const page = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 1.25,
  })
  const url = server.resolvedUrls.local[0],
    errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  await page.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()))
  await page.addInitScript(() => {
    window.resizes = 0
    const desc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width')
    Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
      ...desc,
      set(value) {
        if (this.id === 'instruments') window.resizes++
        desc.set.call(this, value)
      },
    })
  })
  await page.goto(url)
  await page.waitForSelector('#hangar:not([inert])')
  console.log('Menu ms', await page.evaluate(() => Math.round(performance.now())))
  await page.waitForFunction(() => window.bench.ready)
  console.log(
    'Ready ms',
    await page.evaluate(() => Math.round(performance.now())),
    await page.evaluate(() => window.bench.renderer),
  )
  await page.screenshot({ path: '.playwright/columns-desktop.jpg', quality: 92 })
  await page.fill('#departure-query', 'LSZH')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.bench.ready)
  await page.locator('.aircraft-option').nth(2).click()
  await page.waitForFunction(() => window.bench.ready)
  await page.click('#fly')
  await page.waitForSelector('#flightbar')
  console.log('Render size', await page.locator('#scene').evaluate((c) => [c.width, c.height]))
  const sample = async (name, quality) => {
    const res = await page.evaluate(async (quality) => {
      window.bench.quality = quality
      const next = () => new Promise(requestAnimationFrame)
      const warm = performance.now()
      while (performance.now() - warm < 1000) await next()
      const simStart = window.bench.elapsed
      const init = window.resizes
      const frames = []
      const start = performance.now()
      let t = start
      while (window.bench.elapsed - simStart < 10 && t - start < 30000 && window.bench.flying) {
        await next()
        const n = performance.now()
        frames.push(n - t)
        t = n
      }
      frames.sort((a, b) => a - b)
      const percentile = (p) => frames[Math.ceil(frames.length * p) - 1].toFixed(2)
      return {
        frames: frames.length,
        seconds: (window.bench.elapsed - simStart).toFixed(2),
        wall: ((t - start) / 1000).toFixed(2),
        longest: frames.at(-1).toFixed(2),
        fps: Math.round((1000 * frames.length) / (t - start)),
        size: [document.querySelector('#scene').width, document.querySelector('#scene').height],
        median: percentile(0.5),
        p95: percentile(0.95),
        p99: percentile(0.99),
        over33: frames.filter((x) => x > 33.4).length,
        hudResizes: window.resizes - init,
        error: window.bench.error(),
      }
    }, quality)
    console.log(name, quality, JSON.stringify(res))
    assert.ok(+res.seconds > 9, 'Simulation läuft während der Messung')
    assert.equal(res.error, 0)
    assert.equal(res.hudResizes, 0, 'Unveränderte HUD-Grösse bei 125 % Skalierung')
  }
  await sample('CJ4 exterior', 1)
  await page.screenshot({ path: '.playwright/columns-piste.jpg', quality: 92 })
  await sample('CJ4 exterior', 0)
  await sample('CJ4 exterior', 2)
  await page.keyboard.press('c')
  await sample('CJ4 cockpit', 1)
  await page.screenshot({ path: '.playwright/columns-cockpit.jpg', quality: 92 })
  for (const [quality, weather] of [
    [1, 4],
    [2, 4],
    [2, 0],
  ]) {
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Zur Flugauswahl' }).click()
    await page.click('#map')
    await page.getByRole('button', { name: /^Jungfrau/ }).click()
    await page.locator('.sky-grid .option').nth(weather).click()
    await page.evaluate((i) => (window.bench.quality = i), quality)
    await page.waitForFunction(() => window.bench.ready)
    await page.click('#fly')
    await page.waitForSelector('#scene[aria-label^="In der Luft"]')
    await sample('CJ4 Jungfrau ' + (weather ? 'clouds' : 'clear'), quality)
    await page.screenshot({
      path: '.playwright/columns-flight-' + quality + '-' + weather + '.jpg',
      quality: 92,
    })
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
