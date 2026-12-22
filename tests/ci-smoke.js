import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'
import assert from 'node:assert/strict'

assert.ok(offline.proxy)
const server = await createServer({
  server: { host: '127.0.0.1', port: 4789, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'ci-smoke',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js'))
          return src.replace(
            'const ui = interfaceUI(app)',
            `const ui = interfaceUI(app)
      window.smoke = {
        get ready() { return graphicsReady && startAreaReady },
        get flying() { return app.state === 'flight' },
        get elapsed() { return app.flight?.time ?? 0 },
        get mode() { return app.state },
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
  const launchArgs = [
    ...(offline.args ?? []),
    ...(process.env.CI
      ? [
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
          '--ignore-gpu-blocklist',
        ]
      : []),
  ]
  if (process.env.CI) {
    browser = await chromium.launch({ headless: true, ...offline, args: launchArgs })
  } else {
    try {
      browser = await chromium.launch({
        channel: 'msedge',
        headless: true,
        ...offline,
        args: launchArgs,
      })
    } catch {
      browser = await chromium.launch({ headless: true, ...offline, args: launchArgs })
    }
  }
  const page = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 720 },
  })
  const url = server.resolvedUrls.local[0]
  const errors = []
  page.on('pageerror', (e) => {
    errors.push('pageerror: ' + e.message)
    console.error('pageerror:', e.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push('console: ' + m.text())
      console.error('console:', m.text())
    }
  })
  await page.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()))
  await page.goto(url)
  await page.waitForSelector('#hangar:not([inert])', { timeout: 20000 })
  await page.waitForFunction(() => window.smoke?.ready, { timeout: 45000 })
  await page.click('#fly')
  await page.waitForSelector('#flightbar', { timeout: 20000 })
  await page.waitForFunction(() => window.smoke?.flying, { timeout: 20000 })
  const waitFrames = (n) =>
    page.evaluate(
      (count) =>
        new Promise((resolve) => {
          let i = 0
          const tick = () => (++i >= count ? resolve() : requestAnimationFrame(tick))
          requestAnimationFrame(tick)
        }),
      n,
    )
  await waitFrames(4)
  for (const key of ['KeyW', 'ArrowLeft', 'KeyC', 'KeyV', 'KeyK', 'KeyM']) {
    await page.keyboard.press(key)
    await waitFrames(2)
  }
  await page.keyboard.press('Escape')
  await waitFrames(2)
  await page.keyboard.press('Escape')
  await waitFrames(2)
  const shot = await page.screenshot({ type: 'jpeg', quality: 75 })
  assert.ok(shot.length > 10000, 'Screenshot should be non-empty')
  const glError = await page.evaluate(() => window.smoke.error())
  assert.equal(glError, 0, 'Expected no WebGL errors')
  assert.deepEqual(errors, [], 'Expected no console/page errors')
  console.log('CI smoke OK', { bytes: shot.length, glError })
} finally {
  await browser?.close()
  await server.close()
}
