import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = process.env.URL
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 4202, strictPort: true } })
const browser = await chromium.launchPersistentContext('.playwright/impact-cache', {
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
  await p.goto(process.env.URL || 'http://127.0.0.1:4202/')
  await p.waitForSelector('#load', { state: 'hidden' })

  await click('#map')
  await p.getByRole('button', { name: /^Zürich\b/ }).click()
  await click('#start')
  await p
    .locator('dialog')
    .getByRole('button', { name: /Landeanflug/ })
    .click()
  await click('#fly')
  await mode('In der Luft')
  await p.keyboard.down('ArrowUp')
  await mode('Aufprall')
  await p.keyboard.up('ArrowUp')
  await p.waitForTimeout(520)
  await shot('impact')
  await p.waitForTimeout(1290)
  await shot('impact-slide')
  await p.waitForTimeout(2410)
  await shot('impact-stopped')
  await p.getByText('Anflug wiederholen').waitFor()
  await shot('impact-result')
  await p.getByText('Anflug wiederholen').click()
  await mode('In der Luft')
  await key('c')
  await p.waitForTimeout(570)
  await shot('recovered')
  assert.deepEqual(errors, [])
  console.log('Aufprall, Auswertung, erneuter Anflug und Cockpit geprüft.')
} catch (e) {
  await shot('impact-error')
  console.log(await p.locator('body').innerText())
  throw e
} finally {
  await browser.close()
  await server?.close()
}
