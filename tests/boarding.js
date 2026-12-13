import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4371, strictPort: true, hmr: false },
})
await server.listen()
const context = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  viewport: { width: 1280, height: 780 },
})
const p = context.pages()[0],
  errors = []
p.on('pageerror', (e) => {
  console.error(e)
  errors.push(e.message)
})
p.on('console', (m) => {
  if (/GL_INVALID|INVALID_OPERATION|WebGL:|Shader/.test(m.text())) {
    console.error(m.text())
    errors.push(m.text())
  }
})
const shot = (n) => p.screenshot({ path: '.playwright/boarding-' + n + '.jpg', quality: 96 })
const key = (k) => p.keyboard.press(k)
const wait = (t) => p.waitForTimeout(t)
const mode = (s) => p.locator('#scene[aria-label^="' + s + '"]').waitFor({ timeout: 16000 })
try {
  await p.goto(server.resolvedUrls.local[0])
  await p.click('#map')
  await p.getByRole('button', { name: /^Zürich\b/ }).click()
  await p.click('#start')
  await p.getByRole('button', { name: /Kaltstart/ }).click()
  await p.click('#fly')
  await p.waitForSelector('#checklist')
  await wait(850)
  await key('u')
  await wait(1640)
  await shot('door')
  await wait(3050)
  await mode('Rundgang')
  await shot('open')
  await key('e')
  await wait(1270)
  await shot('shut')
  await key('e')
  await wait(1530)
  await shot('steps')
  await key('i')
  await wait(720)
  await shot('approach')
  await mode('Kabine')
  await wait(2830)
  await shot('cabin')
  await key('i')
  await mode('Am Boden')
  await p.waitForSelector('#checklist')
  await key('u')
  await wait(4420)
  await key('u')
  await mode('Am Boden')
  await p.waitForSelector('#checklist')
  assert.deepEqual(errors, [])
  console.log('TBM · Ausstieg, Tür, Treppe, Kabinenwechsel und Rückkehr per U und I geprüft.')
} finally {
  await context.close()
  await server.close()
}
