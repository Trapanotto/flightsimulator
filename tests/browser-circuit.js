import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
// A separate Vite instance plugs an automated controller into the normal simulation.
// Only input and elapsed simulation time are replaced. Physics, collision, tile
// selection, checklists and rendering are the same modules as in the game.
const server = await createServer({
  server: { host: '127.0.0.1', port: 4197, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'training-flight-test',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/main.js')) return
        const input = 'f.step(h, control, unattended, ground.h)'
        const clock = /accumulator \+= dt(?=\r?\n\s*const h = 1 \/ 120)/
        assert.ok(source.includes(input) && clock.test(source))
        return (
          "import {automaticInput} from '/tests/pilot.js'\n" +
          source
            .replace(input, 'f.step(h,automaticInput(app,control),settings,ground.h)')
            .replace(
              clock,
              'accumulator += Math.min(dt * 8, (app.flight.onGround || app.flight.pos[1]-ground.h<24) ? .18 : .4)',
            )
        )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('.playwright/circuit-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1400, height: 900 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const p = browser.pages()[0],
  errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.setDefaultTimeout(23000)
const key = (k) => p.keyboard.press(k)
const shot = (name) => p.screenshot({ path: '.playwright/' + name + '.jpg', quality: 94 })
const status = () => p.locator('#course').innerText()
try {
  await p.goto('http://127.0.0.1:4197/')
  await p.locator('#start').click()
  await p.getByRole('button', { name: /Übungsrunde Zürich/ }).click()
  await p.locator('#fly').click()
  await p.waitForSelector('#checklist')
  for (const k of ['1', '2', '3']) await key(k)
  await p
    .getByText('Avionik einschalten', { exact: true })
    .locator('..')
    .and(p.locator('.current'))
    .waitFor()
  for (const k of ['4', '5', '6', 'f', '8']) await key(k)
  await p.getByText('Im Flug', { exact: true }).waitFor()
  await key('k')
  for (let i = 1; i <= 6; i++) {
    await p
      .locator('#course strong')
      .filter({ hasText: i + ' / 6' })
      .waitFor({ timeout: 150000 })
    console.log(await status())
    if (i === 4) await key('k')
    if (i === 5) await p.getByText('Landekonfiguration bereit').waitFor()
    if (i > 1) {
      await p.waitForTimeout(1400)
      await shot('leg-' + i)
    }
  }
  await p.getByText('Nach der Landung', { exact: true }).waitFor()
  console.log(await status())
  await p
    .getByText('Parkbremse setzen', { exact: true })
    .locator('..')
    .and(p.locator('.current'))
    .waitFor()
  for (const k of ['8', 'f', 'f', '4', '3', '2', '1']) await key(k)
  await p.getByText('Übungsrunde abgeschlossen', { exact: true }).waitFor()
  await p.waitForTimeout(1700)
  await shot('parked')
  console.log(await status())
  assert.deepEqual(errors, [])
} catch (e) {
  await shot('circuit-failure')
  console.error(errors, await p.locator('body').innerText())
  throw e
} finally {
  await browser.close()
  await server.close()
}
