import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { preview } from 'vite'
mkdirSync('.playwright', { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 4194, strictPort: true } })
const browser = await chromium.launchPersistentContext('.playwright/cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const page = browser.pages()[0]
const errors = []
const shot = (name) => page.screenshot({ path: '.playwright/' + name + '.jpg', quality: 94 })
const key = (k) => page.keyboard.press(k)
const click = (sel) => page.locator(sel).first().click()
page.on('pageerror', (e) => {
  console.log(e)
  errors.push(e.message)
})
page.on('console', (m) => {
  if (m.type() === 'error' || /Gebäudekachel|Gebäude nicht verfügbar|GL_INVALID/.test(m.text()))
    errors.push(m.text())
  if (!['debug', 'info'].includes(m.type())) console.log(m.text())
})
let requests = 0,
  buildingTiles = 0,
  trees = 0
page.on('response', (r) => {
  if (r.url().includes('.geo.admin.ch/')) {
    requests++
    if (r.url().endsWith('i3dm')) trees++
    if (r.url().endsWith('b3dm')) buildingTiles++
    if (r.status() >= 400) console.log(r.status(), r.url())
  }
})
page.setDefaultTimeout(13000)
try {
  await page.goto('http://127.0.0.1:4194/')
  await page.waitForSelector('#load', { state: 'hidden' })
  await page.waitForTimeout(3100)
  console.log('Start', requests)
  await shot('menu')
  await shot('fleet')
  await click('.aircraft-option')
  await click('#settings')
  await click('.switch:nth-child(2)')
  await click('.switch:nth-child(2)')
  await page.locator('.switch').last().uncheck()
  await click('dialog .primary')
  await click('#fly')
  await page.waitForSelector('#flightbar')
  await page.keyboard.down('ArrowRight')
  await page.waitForTimeout(710)
  await page.keyboard.up('ArrowRight')
  await shot('chase')
  await key('c')
  await page.waitForTimeout(1500)
  await shot('cockpit')
  await key('c')
  await key('m')
  await page.waitForTimeout(1200)
  await shot('map')
  await key('Escape')
  await page.getByText('Zur Flugauswahl').click()
  await click('#map')
  await click('.departure-list .option:nth-child(3)')
  await click('#start')
  await click('dialog .option:nth-child(2)')
  await click('#fly')
  await page.waitForSelector('#flightbar')
  await page.keyboard.down('w')
  await page.waitForTimeout(4600)
  await page.keyboard.up('w')
  await shot('runway')
  assert.match(await page.locator('#scene').getAttribute('aria-label'), /Am Boden/)
  console.log('Buildings', buildingTiles)
  await page.mouse.move(640, 360)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(890, 328)
  await page.waitForTimeout(1900)
  await shot('city')
  await page.mouse.up({ button: 'right' })
  await page.waitForTimeout(900)
  await key('c')
  await page.waitForTimeout(1100)
  await shot('taxi')
  await key('c')
  await key('c')
  // Let it gather speed, then pull until the aircraft leaves the ground.
  await page.waitForTimeout(12000)
  await page.keyboard.down('ArrowDown')
  await page.locator('#scene[aria-label^="In der Luft"]').waitFor({ timeout: 30000 })
  await page.waitForTimeout(1300)
  await page.keyboard.up('ArrowDown')
  await shot('takeoff')
  assert.match(await page.locator('#scene').getAttribute('aria-label'), /In der Luft/)
  console.log('Buildings, vegetation', buildingTiles, trees)
  assert.ok(buildingTiles > 0 && trees > 0)
  await key('Escape')
  await shot('pause')
  await page.getByText('Zur Flugauswahl').click()
  await click('#start')
  await click('dialog .option:nth-child(3)')
  await click('#fly')
  await page.waitForSelector('#flightbar')
  await page.waitForTimeout(3200)
  await shot('approach')
  assert.deepEqual(errors, [])
  console.log('Anfragen gesamt', requests)
} finally {
  await browser.close()
  await server.close()
}
