import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = process.env.URL
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 4198, strictPort: true } })
const browser = await chromium.launchPersistentContext('.playwright/cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1320, height: 808 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const p = browser.pages()[0]
const errors = []
p.on('pageerror', (e) => {
  console.error(e)
  errors.push(e.message)
})
p.on('console', (m) => {
  // Edge stops printing after many harmless performance hints on readback.
  if (/too many errors/.test(m.text())) return
  if (/GL_INVALID|GL_ERROR|INVALID_OPERATION|WebGL:/.test(m.text())) errors.push(m.text())
})
p.setDefaultTimeout(13000)
const key = (k) => p.keyboard.press(k)
const click = (selector) => p.locator(selector).first().click()
const shot = (name) => p.screenshot({ path: '.playwright/' + name + '.jpg', quality: 91 })
try {
  await p.goto(process.env.URL || 'http://127.0.0.1:4198/')
  await p.waitForSelector('#load', { state: 'hidden' })
  for (let i = 0; i < 9; i++) {
    await p.locator('.aircraft-option').nth(i).click()
    await click('#start')
    assert.equal(await p.getByRole('button', { name: /Kaltstart/ }).count(), i === 4 ? 0 : 1)
    await p
      .locator('dialog')
      .getByRole('button', { name: /In der Luft/ })
      .click()
    await click('#fly')
    await p.waitForSelector('#flightbar')
    await key('c')
    await p.waitForTimeout(1840)
    await shot('panel-' + i)
    await key('k')
    await p.waitForSelector('#checklist')
    const text = await p.locator('#checklist').innerText()
    assert.equal(text.includes('Fahrwerk'), [0, 2, 5, 6].includes(i))
    assert.equal(text.includes('Klappen'), ![3, 4, 7, 8].includes(i))
    await key('k')
    await key('v')
    await p.waitForTimeout(650)
    await p.mouse.move(660, 593)
    await shot('switches-' + i)
    // Every panel has its own switch row. Search it like a pilot would.
    let avionics
    search: for (const y of [582, 546, 600, 680, 564, 618, 636, 654, 528, 700, 510])
      for (let x = 170; x < 760; x += 14) {
        await p.mouse.move(x, y)
        await p.waitForTimeout(20)
        const hint = p.locator('#controlHint')
        if ((await hint.isVisible()) && /^Avionik/.test(await hint.innerText())) {
          avionics = [x, y]
          break search
        }
      }
    assert.ok(avionics, 'Avionikschalter nicht gefunden, Muster ' + i)
    assert.match(await p.locator('#controlHint').innerText(), /Avionik/)
    await p.mouse.click(...avionics)
    await p.getByText('Avionik aus', { exact: true }).waitFor()
    await key('4')
    await key('Escape')
    await p.getByText('Zur Flugauswahl').click()
    console.log(await p.locator('#aircraftName').innerText())
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server?.close()
}
