// Flies the production build with real touch events: several fingers at once,
// in landscape and portrait format. Run "npm run build" first.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { mkdirSync } from 'node:fs'

mkdirSync('.playwright', { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 4207, strictPort: true } })
const context = await chromium.launchPersistentContext('.playwright/touch-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 844, height: 390 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const p = context.pages()[0],
  cdp = await context.newCDPSession(p),
  errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (m) => {
  if (/GL_INVALID|INVALID_OPERATION/.test(m.text())) errors.push(m.text())
})
p.setDefaultTimeout(15000)
const fingers = new Map()
const send = (type) =>
  cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: [...fingers].map(([id, [x, y]]) => ({ id, x, y })),
  })
const down = (id, at) => (fingers.set(id, at), send('touchStart'))
const move = (id, at) => (fingers.set(id, at), send('touchMove'))
// "touchEnd" lifts the fingers it lists. The others stay on the screen.
const up = (id) => {
  const [x, y] = fingers.get(id)
  fingers.delete(id)
  return cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ id, x, y }] })
}
const middle = async (selector) => {
  const b = await p.locator(selector).first().boundingBox()
  assert.ok(b, selector)
  return [b.x + b.width / 2, b.y + b.height / 2]
}
const tap = async (selector, id = 9) => {
  await down(id, await middle(selector))
  await p.waitForTimeout(60)
  await up(id)
  await p.waitForTimeout(250)
}
const power = async () => Number(await p.locator('.touch-lever').getAttribute('aria-valuenow'))
const label = (id) => p.locator(`.touch-actions [data-id=${id}] small`).innerText()
const shot = (name) => p.screenshot({ path: `.playwright/touch-${name}.jpg`, quality: 90 })
// Controls must neither cover each other nor leave the screen.
const layout = () =>
  p.evaluate(() => {
    const nodes = [
      ...document.querySelectorAll(
        '#touch button, .touch-lever, .touch-stick, .touch-data, #flightbar button',
      ),
    ].filter((n) => n.getClientRects().length && !n.closest('.touch-menu'))
    const boxes = nodes.map((n) => [n.className || n.id || n.textContent, n.getBoundingClientRect()])
    const wrong = []
    boxes.forEach(([name, a], i) => {
      if (a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight)
        wrong.push(name + ' outside')
      for (const [other, b] of boxes.slice(i + 1))
        if (
          a.left < b.right - 1 &&
          b.left < a.right - 1 &&
          a.top < b.bottom - 1 &&
          b.top < a.bottom - 1
        )
          wrong.push(name + ' × ' + other)
    })
    return wrong
  })
try {
  await p.goto('http://127.0.0.1:4207/')
  await p.waitForSelector('#startup[data-state=ready]', { state: 'attached', timeout: 60000 })
  await p.locator('#fly').tap()
  await p.waitForSelector('#touch:not([hidden])', { timeout: 60000 })
  await p.waitForTimeout(700)
  assert.deepEqual(await layout(), [])
  await shot('landscape')

  // Left thumb on the lever while the right thumb banks, then taps the gear.
  const before = await power()
  const lever = await middle('.touch-lever'),
    stick = await middle('.touch-stick')
  await down(1, lever)
  await move(1, [lever[0], lever[1] - 40])
  await down(2, stick)
  await move(2, [stick[0] + 40, stick[1]])
  await p.waitForTimeout(900)
  const raised = await power()
  assert.ok(raised > before + 15, `${before} → ${raised}`)
  await shot('bank')
  await up(1)
  const gear = await label('gear')
  await tap('.touch-actions [data-id=gear]', 1)
  assert.notEqual(await label('gear'), gear)
  await tap('.touch-actions [data-id=flaps]', 1)
  assert.equal(await label('flaps'), '1')
  await up(2)
  await p.waitForTimeout(300)
  assert.equal(
    await p.locator('.touch-stick i').evaluate((n) => n.style.transform),
    'translate(0px, 0px)',
  )
  assert.ok(Math.abs((await power()) - raised) < 2, 'Leistung bleibt stehen')

  await tap('.touch-more')
  await shot('menu')
  await tap('.touch-menu button:first-child')
  assert.equal(await p.locator('#checklist').isVisible(), true)
  await shot('checklist')
  await tap('.touch-more')
  await tap('.touch-menu button:first-child')
  assert.equal(await p.locator('#checklist').isVisible(), false)

  await tap('.touch-fold')
  assert.equal(await p.locator('.touch-stick').isVisible(), false)
  await tap('.touch-fold')
  assert.equal(await p.locator('.touch-stick').isVisible(), true)

  await tap('#camera')
  await p.waitForTimeout(900)
  assert.equal(await p.locator('#touch').getAttribute('data-kind'), 'cockpit')
  await shot('cockpit')
  await tap('#camera')
  await tap('#camera')

  // Pausing with a finger on the stick must not leave it deflected.
  await down(2, stick)
  await move(2, [stick[0], stick[1] + 30])
  await tap('#pause', 1)
  assert.equal(await p.locator('#touch').isVisible(), false)
  await up(2)
  await shot('pause')
  await p.locator('#panel .primary, #panel .action').first().tap()
  await p.waitForSelector('#touch:not([hidden])')

  await p.setViewportSize({ width: 390, height: 844 })
  await p.waitForTimeout(900)
  assert.deepEqual(await layout(), [])
  await shot('portrait')

  // Cabin, jump and canopy with the same stick.
  await p.setViewportSize({ width: 844, height: 390 })
  await p.locator('#pilot').tap()
  await p.getByRole('button', { name: /Kabine betreten/ }).tap()
  await p.waitForSelector('#touch[data-kind=cabin]')
  await p.waitForSelector('.touch-actions [data-id=jump]')
  assert.equal(await p.locator('.touch-lever').isVisible(), false)
  await shot('cabin')
  await tap('.touch-actions [data-id=jump]')
  await p.waitForSelector('#touch[data-kind=jump]')
  const chute = p.locator('.touch-actions [data-id=chute]')
  if (await chute.isVisible()) await tap('.touch-actions [data-id=chute]')
  await chute.waitFor({ state: 'detached' })
  await p.waitForTimeout(1500)
  await shot('canopy')
  assert.deepEqual(errors, [])
  console.log('Touch-Steuerung im Quer- und Hochformat geprüft.')
} catch (e) {
  await shot('error')
  throw e
} finally {
  await context.close()
  await server.close()
}
