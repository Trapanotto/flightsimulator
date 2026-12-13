import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = process.env.URL
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 4206, strictPort: true } })
const browser = await chromium.launchPersistentContext('.playwright/cloud-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1176, height: 742 },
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
  await p.goto(process.env.URL || 'http://127.0.0.1:4206/')
  await p.waitForSelector('#load', { state: 'hidden' })

  const place = async (name) => {
    await click('#map')
    await p.getByRole('button', { name }).click()
  }
  const light = async (i, time) => {
    await click('#weather')
    await p.locator('dialog .option').nth(i).click()
    await p.locator('#slider-hour').fill(time)
    await p.locator('#slider-baseShift').fill('300')
    await p.locator('#slider-cloudDepth').fill('1.15')
    assert.equal(await p.locator('#slider-baseShift').inputValue(), '300')
    await p.locator('#slider-baseShift').fill('0')
    await p.locator('#slider-cloudDepth').fill('1')
    await p.keyboard.press('Escape')
  }
  const snap = async (n) => {
    await p.waitForTimeout(1520)
    await shot('cloud-' + n)
  }
  await p.waitForTimeout(2100)
  await snap('home')
  await light(4, '17.5')
  await snap('tower')
  await place(/Wolkenflug/)
  await snap('jungfrau')
  await click('#fly')
  await mode('In der Luft')
  await key('c')
  await key('c')
  await key('h')
  await p.waitForTimeout(3100)
  await snap('summit')
  await back()
  await place(/Seeüberflug/)
  await light(4, '18.75')
  await click('#fly')
  await mode('In der Luft')
  await key('c')
  await key('c')
  await key('h')
  await p.waitForTimeout(2900)
  await snap('lake')
  await back()
  await light(5, '16')
  await snap('storm')
  await click('#weather')
  await p.getByRole('button', { name: 'Nacht', exact: true }).click()
  assert.equal(await p.locator('#slider-hour').inputValue(), '22.5')
  await p.keyboard.press('Escape')
  await click('#settings')
  const flashes = p.getByRole('checkbox', { name: /Blitze/ })
  const before = await flashes.isChecked()
  await flashes.click()
  assert.equal(await flashes.isChecked(), !before)
  await flashes.click()
  assert.deepEqual(errors, [])
} catch (e) {
  await shot('cloud-error')
  console.log(await p.locator('body').innerText())
  throw e
} finally {
  await browser.close()
  await server?.close()
}
