import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4620, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'front-ui',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js'))
          return (
            src +
            `
 window.measure=()=>({speed:app.flight.speed,wind:conditionsAt(app.flight.pos).wind,now,epoch:settings.frontEpoch,map:!!instruments.cells,front:settings.weather,mode:app.state,error:gl.getError()})`
          )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('.playwright/front-ui-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
try {
  const p = browser.pages()[0],
    errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.setDefaultTimeout(22000)
  await p.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  const btn = (name) => p.locator('dialog').getByRole('button', { name })
  await p.getByRole('button', { name: /^Brienzersee/ }).click()
  await p.locator('.sky-grid').getByRole('button', { name: 'Alpenfront' }).click()
  await p.click('#weather')
  const slider = p.locator('#slider-frontOffset')
  assert.equal(await slider.inputValue(), '3')
  await slider.focus()
  for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowLeft')
  assert.equal(await slider.inputValue(), '0')
  await p.waitForTimeout(1100)
  const shot = (name) => p.screenshot({ path: '.playwright/front-menu-' + name + '.jpg', quality: 95 })
  await shot('options')
  await p.keyboard.press('Escape')
  await p.click('#fly')
  await p.waitForSelector('#flightbar')
  await p.keyboard.press('m')
  await p.waitForTimeout(3900)
  await shot('map')
  const read = () => p.evaluate(() => window.measure())
  const t = await read()
  console.log(t)
  assert.equal(t.mode, 'flight')
  assert.ok(t.front === 6 && t.now >= t.epoch && t.wind > 0 && t.speed > 0 && t.map && t.error === 0)
  await p.keyboard.press('Escape')
  const pause = await read()
  await p.waitForTimeout(420)
  assert.equal((await read()).now, pause.now)
  await btn(/Wetter & Zeit/).click()
  await btn(/^Klar/).click()
  await p.click('dialog .primary')
  await btn(/Weiterfliegen/).click()
  await p.waitForTimeout(1450)
  const clear = await read()
  assert.equal(clear.front, 0)
  assert.ok(clear.speed > 0 && clear.wind === 0 && clear.error === 0)
  console.log(clear)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
