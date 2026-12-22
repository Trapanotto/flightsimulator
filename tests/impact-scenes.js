// Reproducible crash frames on local terrain, no requests to the live service.
// node tests/impact-scenes.js --profile
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'

assert.ok(offline.proxy)
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4694, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'impact-fixture',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/world/world.js'))
          return (
            "import { replayFetch } from '/tests/route-fixture.js'\n" +
            src.replace('await fetch(url, options)', 'await replayFetch(url, options)')
          )
        if (id.endsWith('/src/main.js'))
          return src
            .replace(
              'const ui = interfaceUI(app)',
              `
              const ui = interfaceUI(app)
              window.strikeFrame = (age) => {
                const f = app.flight
                if (!f.wreck) {
                  f.speed = 59
                  f.vs = -36
                  f.onGround = false
                  startImpact(f, false)
                }
                while (f.wreck.age + .001 < age) f.wreck.step(1/120)
                f.pos = f.wreck.core.pos.slice()
                return [f.wreck.age, f.wreck.fire, f.wreck.particles.length, gl.getError()]
              }
            `,
            )
            .replace("if (app.state === 'impact') {", "if (app.state === 'impact') {return;")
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
    viewport: { width: 1360, height: 792 },
    ...offline,
  })
  const url = server.resolvedUrls.local[0]
  const errors = []
  await browser.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()))
  const p = await browser.newPage()
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.setDefaultTimeout(20000)
  await p.goto(url)
  await p.waitForSelector('#hangar:not([inert])')
  await p.fill('#departure-query', 'LSZH')
  await p.keyboard.press('Enter')
  await p.click('#fly')
  await p.waitForSelector('#flightbar')
  for (const age of [0.1, 0.37, 0.85, 1.75, 3.5]) {
    const result = await p.evaluate((t) => window.strikeFrame(t), age)
    console.log('Impact', result)
    assert.equal(result[1], true)
    assert.equal(result[3], 0)
    await p.evaluate(
      () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    await p.screenshot({ path: '.playwright/crash-' + age + '.jpg', quality: 94 })
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
