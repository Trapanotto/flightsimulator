import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { scenicFlights } from '../src/world/scenic.js'
mkdirSync('.playwright', { recursive: true })
const thumbs = !!process.env.THUMBNAILS
const server = await createServer({
  cacheDir: 'node_modules/.vite-scenic',
  server: { host: '127.0.0.1', port: 4622, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'scenic',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js'))
          return (
            src +
            `
 window.sceneState=()=>({scene:app.spot.scene,view:app.view,ready:app.lod,weather:settings.weather,hour:settings.hour,err:gl.getError(),speed:app.flight.speed,mode:app.state,airframe:app.spec.id})`
          )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('.playwright/scenic-cache', {
  channel: 'msedge',
  headless: true,
  viewport: thumbs ? { width: 640, height: 384 } : { width: 1440, height: 900 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
try {
  const p = browser.pages()[0],
    errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e)
  })
  p.setDefaultTimeout(32000)
  for (const scene of scenicFlights) {
    await p.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await p.click('[data-kind="tour"]')
    const card = p.getByRole('button', { name: new RegExp('^' + scene.label) })
    if (!thumbs) {
      assert.equal(
        await p
          .locator('.tour img')
          .evaluateAll((nodes) =>
            Promise.all(nodes.map((el) => el.decode().then(() => 1))).then((n) => n.length),
          ),
        3,
      )
      if (scene === scenicFlights[1])
        await p.screenshot({ path: '.playwright/tour-menu.jpg', quality: 95 })
    }
    await card.click()
    await p.waitForTimeout(4600)
    await p.click('#fly')
    await p.waitForSelector('#flightbar')
    await p.keyboard.press('h')
    await p.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
    await p.waitForTimeout(thumbs ? 1580 : 1920)
    const t = await p.evaluate(() => window.sceneState())
    console.log(t)
    assert.equal(t.view, 2)
    assert.equal(t.scene, scene.key)
    assert.equal(t.weather, scene.weather)
    assert.equal(t.hour, scene.hour)
    assert.equal(t.err, 0)
    assert.ok(t.speed > 0 && t.mode === 'flight')
    await p.screenshot({
      path: (thumbs ? 'public/' : '.playwright/') + 'tour-' + scene.key + '.jpg',
      quality: thumbs ? 85 : 96,
    })
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
