import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = process.env.URL
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 4207, strictPort: true } })
const browser = await chromium.launchPersistentContext('.playwright/traffic-cache', {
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
  await p.goto(process.env.URL || 'http://127.0.0.1:4207/')
  await p.waitForSelector('#load', { state: 'hidden' })

  const place = async (name) => {
    await click('#map')
    await p.getByRole('button', { name }).click()
  }
  await place(/Gotthard/)
  await click('#fleet')
  await p.getByRole('button', { name: /A320/ }).click()
  await p.waitForTimeout(3000)
  await shot('traffic-home')
  await click('#fly')
  await mode('In der Luft')
  await key('h')
  await p.waitForTimeout(1900)
  await shot('traffic-tail')
  await key('t')
  await p.waitForTimeout(3650)
  await shot('traffic-escort')
  await key('t')
  await key('h')
  await key('m')
  await p.waitForTimeout(1350)
  await shot('traffic-map')
  await key('m')
  await key('n')
  await p.getByText(/Tragfläche.*Nächste/).waitFor()
  await key('n')
  await p.getByText(/Triebwerk.*Nächste/).waitFor()
  await key('c')
  await back()
  await click('#settings')
  for (const name of [/Simulierte Flüge/, /kalter Höhenluft/]) {
    const toggle = p.getByRole('checkbox', { name })
    const initial = await toggle.isChecked()
    await toggle.click()
    assert.equal(await toggle.isChecked(), !initial)
    await toggle.click()
  }
  assert.deepEqual(errors, [])
} catch (e) {
  await shot('traffic-error')
  console.log(await p.locator('body').innerText())
  throw e
} finally {
  await browser.close()
  await server?.close()
}
