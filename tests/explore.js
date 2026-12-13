import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = process.env.URL
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 4199, strictPort: true } })
const browser = await chromium.launchPersistentContext('.playwright/cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1480, height: 920 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const p = browser.pages()[0]
const errors = []
p.on('pageerror', (e) => {
  console.error(e)
  errors.push(e.message)
})
p.on('console', (m) => {
  if (m.type() === 'error' || /GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) {
    console.error(m.text())
    errors.push(m.text())
  }
})
p.setDefaultTimeout(15000)
const key = (k) => p.keyboard.press(k)
const hold = async (k, t) => {
  await p.keyboard.down(k)
  await p.waitForTimeout(t)
  await p.keyboard.up(k)
}
const click = (selector) => p.locator(selector).first().click()
const mode = (s) => p.locator('#scene[aria-label^="' + s + '"]').waitFor()
const shot = (name) => p.screenshot({ path: '.playwright/' + name + '.jpg', quality: 94 })
const back = async () => {
  await key('Escape')
  await p.getByText('Zur Flugauswahl').click()
}
try {
  await p.goto(process.env.URL || 'http://127.0.0.1:4199/')
  await p.waitForSelector('#load', { state: 'hidden' })
  await click('#fleet')
  await p.locator('dialog .aircraft-option').nth(8).click()
  await click('#fly')
  await mode('In der Luft')
  await key('c')
  await hold('ArrowRight', 930)
  await shot('roll')
  await p.waitForTimeout(3200)
  await key('i')
  await mode('Kabine')
  await p.waitForTimeout(2900)
  await shot('extra-cabin')
  await key('i')
  await mode('In der Luft')
  await key('x')
  await mode('Freier Fall')
  await p.waitForTimeout(3100)
  await shot('freefall')
  await key('Space')
  await mode('Fallschirm')
  await hold('d', 2200)
  await p.waitForTimeout(900)
  await shot('parachute')
  await back()
  await click('#fleet')
  await p.locator('dialog .aircraft-option').nth(5).click()
  await click('#start')
  await p
    .locator('dialog')
    .getByRole('button', { name: /Auf der Piste/ })
    .click()
  await click('#fly')
  await mode('Am Boden')
  await key('Shift+u')
  await mode('Rundgang')
  await hold('w', 700)
  await shot('airliner-walk')
  await key('i')
  await mode('Kabine')
  await p.waitForTimeout(3000)
  await shot('cabin')
  await hold('w', 3700)
  await shot('aisle')
  await hold('ArrowRight', 890)
  await shot('window')
  await hold('ArrowRight', 870)
  await shot('cabin-front')
  await key('i')
  await mode('Am Boden')
  assert.deepEqual(errors, [])
  console.log('Rolle, Kabinen, Absprung, Schirm, Bodenausstieg und Rückkehr geprüft')
} catch (e) {
  await shot('explore-error')
  console.log(await p.locator('body').innerText())
  throw e
} finally {
  await browser.close()
  await server?.close()
}
