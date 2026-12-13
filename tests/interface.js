import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { preview } from 'vite'
mkdirSync('.playwright', { recursive: true })
const server = process.env.URL
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 4195, strictPort: true } })
const browser = await chromium.launchPersistentContext('.playwright/cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1120, height: 708 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const page = browser.pages()[0],
  errors = []
const url = process.env.URL || 'http://127.0.0.1:4195/'
const shot = (name) => page.screenshot({ path: '.playwright/' + name + '.jpg', quality: 90 })
const click = (selector) => page.locator(selector).first().click()
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (/Gebäudekachel|Gebäude nicht verfügbar|GL_INVALID/.test(m.text())) errors.push(m.text())
})
page.setDefaultTimeout(13500)
try {
  await page.goto(url)
  await page.waitForSelector('#load', { state: 'hidden' })
  const aircraft = []
  for (let i = 0; i < 9; i++) {
    await click('#fleet')
    await page.locator('.aircraft-option').nth(i).click()
    await page.waitForTimeout(290)
    aircraft.push(await page.locator('#aircraftName').innerText())
    await shot('model' + i)
  }
  assert.equal(new Set(aircraft).size, 9)
  console.log('Flotte', aircraft)
  await click('#weather')
  await page.locator('dialog').getByRole('button', { name: /Regen/ }).click()
  await page.locator('#slider-hour').focus()
  await page.keyboard.press('Home')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#conditions').innerText(), 'Regen')
  assert.equal(await page.locator('#hour-display').innerText(), '00:00')
  await shot('rain')
  await click('#map')
  await page.locator('input[type=search]').fill('Brig')
  await page.keyboard.press('Enter')
  await page.locator('.departure-results .option').first().waitFor()
  await click('#map')
  await page.locator('.departure-list .option').nth(2).click()
  await click('#start')
  await page.locator('dialog .option').nth(1).click()
  await page.waitForTimeout(4100)
  await shot('modelRunway')
  assert.equal(await page.locator('.departure-list .chosen strong').innerText(), 'Zürich')
  assert.equal(await page.locator('#position').innerText(), 'Auf der Piste')
  assert.deepEqual(errors, [])
  await page.route('https://*.geo.admin.ch/**', (route) =>
    route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': '*' } }),
  )
  await page.reload()
  await page.waitForSelector('#startup[data-state=warning]')
  assert.match(await page.locator('#startup').innerText(), /Geodaten eingeschränkt/)
  console.log('Wetter, Suche und HTTP 403 geprüft.')
} finally {
  await browser.close()
  await server?.close()
}
