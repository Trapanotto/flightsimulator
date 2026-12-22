import { chromium } from 'playwright-core'
import { createServer, preview } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import { offline } from './offline.js'
import assert from 'node:assert/strict'

const isCI = !!process.env.CI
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
let previewServer
try {
  await server.listen()
  const launchArgs = [
    ...(offline.args ?? []),
    ...(isCI
      ? [
          '--no-sandbox',
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
          '--ignore-gpu-blocklist',
        ]
      : []),
  ]
  if (isCI) {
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
    viewport: isCI ? { width: 800, height: 450 } : { width: 1280, height: 720 },
  })
  if (isCI) {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('alpine-flight-v1', JSON.stringify({ quality: 0 }))
      } catch {}
    })
  }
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
  await page.waitForSelector('#hangar:not([inert])', { timeout: 60000 })
  await page.waitForFunction(() => window.smoke?.ready, { timeout: 60000 })
  await page.click('#fly')
  await page.waitForSelector('#flightbar', { timeout: 60000 })
  await page.waitForFunction(() => window.smoke?.flying, { timeout: 60000 })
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
  await waitFrames(isCI ? 2 : 4)
  const keys = isCI
    ? ['KeyW', 'KeyC', 'KeyK', 'KeyM']
    : ['KeyW', 'ArrowLeft', 'KeyC', 'KeyV', 'KeyK', 'KeyM']
  for (const key of keys) {
    await page.keyboard.press(key)
    await waitFrames(isCI ? 1 : 2)
  }
  await page.keyboard.press('Escape')
  await waitFrames(isCI ? 1 : 2)
  await page.keyboard.press('Escape')
  await waitFrames(isCI ? 1 : 2)
  const shot = await page.screenshot({ type: 'jpeg', quality: 75, timeout: 60000 })
  assert.ok(shot.length > 5000, 'Screenshot should be non-empty')
  const glError = await page.evaluate(() => window.smoke.error())
  assert.equal(glError, 0, 'Expected no WebGL errors')
  assert.deepEqual(errors, [], 'Expected no console/page errors')
  console.log('CI smoke OK', { bytes: shot.length, glError })
  await page.close()

  // Also verify the built production dist/ bundle loads cleanly with zero module/syntax errors.
  if (existsSync('dist/index.html')) {
    const html = readFileSync('dist/index.html', 'utf8')
    const baseMatch = html.match(/src="(\/[^"]*?)assets\/index-[^"]+\.js"/)
    const base = baseMatch ? baseMatch[1] : '/'
    previewServer = await preview({
      base,
      preview: { host: '127.0.0.1', port: 4790, strictPort: true },
    })
    const previewUrl = `http://127.0.0.1:4790${base}`
    const distPage = await browser.newPage({
      serviceWorkers: 'block',
      viewport: { width: 1024, height: 600 },
    })
    const distErrors = []
    distPage.on('pageerror', (e) => {
      distErrors.push('pageerror: ' + e.message)
      console.error('dist pageerror:', e.message)
    })
    distPage.on('console', (m) => {
      if (m.type() === 'error') {
        const text = m.text()
        if (text === 'Failed to load resource: net::ERR_FAILED') return
        distErrors.push('console: ' + text)
        console.error('dist console:', text)
      }
    })
    distPage.on('response', (res) => {
      if (res.url().startsWith('http://127.0.0.1:4790/') && res.status() >= 400) {
        distErrors.push(`http ${res.status()}: ${res.url()}`)
        console.error('dist http:', res.status(), res.url())
      }
    })
    distPage.on('requestfailed', (req) => {
      if (req.url().startsWith('http://127.0.0.1:4790/')) {
        distErrors.push(`local requestfailed: ${req.url()} ${req.failure()?.errorText ?? ''}`)
        console.error('dist local requestfailed:', req.url(), req.failure()?.errorText)
      }
    })
    await distPage.route('**/*', (r) =>
      r.request().url().startsWith('http://127.0.0.1:4790/') ? r.continue() : r.abort(),
    )
    await distPage.goto(previewUrl)
    await distPage.waitForSelector('#hangar:not([inert])', { timeout: 60000 })
    const errHidden = await distPage.locator('#error').isHidden()
    assert.equal(errHidden, true, 'Expected #error to remain hidden on built dist/ bundle')
    assert.deepEqual(distErrors, [], 'Expected no console/page errors on built dist/ bundle')
    console.log('CI dist OK', { base })
    await distPage.close()
  }
} finally {
  previewServer?.httpServer.close()
  await browser?.close()
  await server.close()
}
