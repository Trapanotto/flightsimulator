import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'
import assert from 'node:assert/strict'

assert.ok(offline.proxy)
const server = await createServer({
  server: { host: '127.0.0.1', port: 4791, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'streaming-benchmark',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js'))
          return src.replace(
            'const ui = interfaceUI(app)',
            `const ui = interfaceUI(app)
      window.sbench = {
        get ready() { return graphicsReady && startAreaReady },
        get flying() { return app.state === 'flight' },
        get elapsed() { return app.flight.time },
        get groundAt() { return (x, z) => world.elevation([x, 0, z])?.h ?? 650 },
        get uploads() {
          return {
            worldUploaded: world.uploads.uploaded,
            worldDeferred: world.uploads.deferred,
            cityUploaded: buildings?.uploads.uploaded ?? 0,
            cityDeferred: buildings?.uploads.deferred ?? 0,
          }
        },
        setState(q, weather, hour) {
          settings.quality = q
          app.setWeather(weather)
          settings.hour = hour
        },
        flyAt(x, y, z, heading, speed) {
          app.flight.onGround = false
          app.flight.crashed = false
          app.flight.pos[0] = x
          app.flight.pos[1] = y
          app.flight.pos[2] = z
          app.flight.heading = heading
          app.flight.speed = speed
          app.flight.vs = 0
          app.flight.gamma = 0
        },
        renderer: gl.getExtension('WEBGL_debug_renderer_info')
          ? gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
          : gl.getParameter(gl.RENDERER),
        error: () => gl.getError(),
      }`,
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
  const url = server.resolvedUrls.local[0]
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  await page.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()))
  await page.goto(url)
  await page.waitForSelector('#hangar:not([inert])')
  await page.waitForFunction(() => window.sbench.ready, { timeout: 45000 })
  console.log('Renderer:', await page.evaluate(() => window.sbench.renderer))
  await page.click('#fly')
  await page.waitForSelector('#flightbar')

  const runProfile = async (name, quality, weather, hour) => {
    const res = await page.evaluate(
      async ({ quality, weather, hour }) => {
        window.sbench.setState(quality, weather, hour)
        const next = () => new Promise(requestAnimationFrame)
        const warmStart = performance.now()
        while (performance.now() - warmStart < 1500) await next()
        const frames = []
        const start = performance.now()
        let prev = start
        const baseUploads = window.sbench.uploads
        while (performance.now() - start < 8000 && window.sbench.flying) {
          const tSec = (performance.now() - start) / 1000
          const heading = Math.sin(tSec * 0.45) * 0.65
          // Fast low-altitude flight at 105 m/s safely above terrain to force tile/photo/shadow churn.
          const ground = window.sbench.groundAt(Math.sin(tSec * 0.3) * 1800, -tSec * 105)
          window.sbench.flyAt(
            Math.sin(tSec * 0.3) * 1800,
            Math.max(1450, ground + 420),
            -tSec * 105,
            heading,
            105,
          )
          await next()
          const now = performance.now()
          frames.push(now - prev)
          prev = now
        }
        const sorted = [...frames].sort((a, b) => a - b)
        const pct = (p) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]
        const endUploads = window.sbench.uploads
        return {
          frames: frames.length,
          fps: Math.round((1000 * frames.length) / (prev - start)),
          median: Number(pct(0.5).toFixed(2)),
          p95: Number(pct(0.95).toFixed(2)),
          p99: Number(pct(0.99).toFixed(2)),
          max: Number(sorted.at(-1).toFixed(2)),
          over16_7: frames.filter((x) => x > 16.7).length,
          over33_4: frames.filter((x) => x > 33.4).length,
          worldUploaded: endUploads.worldUploaded - baseUploads.worldUploaded,
          worldDeferred: endUploads.worldDeferred - baseUploads.worldDeferred,
          glError: window.sbench.error(),
        }
      },
      { quality, weather, hour },
    )
    console.log(name, JSON.stringify(res))
    assert.equal(res.glError, 0, `${name}: expected no WebGL error`)
    return res
  }

  const high = await runProfile('Hoch · Streaming 105 m/s · Wolkentürme', 1, 4, 16.5)
  const ultra = await runProfile('Ultra · Streaming 105 m/s · Wolkentürme', 2, 4, 16.5)
  assert.ok(high.p99 < 16.7, `Expected Hoch P99 < 16.7 ms, got ${high.p99} ms`)
  assert.ok(ultra.frames > 200, 'Expected Ultra streaming benchmark to sustain smooth frame count')
  assert.deepEqual(errors, [])
  console.log('Streaming benchmark PASS')
} finally {
  await browser?.close()
  await server.close()
}
