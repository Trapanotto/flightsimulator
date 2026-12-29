import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
assert.ok(offline.proxy)
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4893, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'career-test',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js'))
          return (
            "import {flyFinal} from '/tests/final-pilot.js'\n" +
            src
              .replace(
                'const ui = interfaceUI(app)',
                'const ui = interfaceUI(app)\nwindow.state=()=>({mode:app.state,assignment:app.assignment?.id,time:app.flight.time,pos:app.flight.pos,onGround:app.flight.onGround,master:app.flight.systems.master,apron:app.apron,err:gl.getError()})',
              )
              .replace(
                'function input() {',
                'function input() { if(window.assistLanding)return flyFinal(app.flight,world.runway,settings)',
              )
              .replace(
                'simulate(dt, ts)\n  const replay',
                'if (window.assistLanding&&app.state==="flight") {for(let i=0;i<18;i++)simulate(.04,ts)}else simulate(dt,ts)\n  const replay',
              )
          )
        if (id.endsWith('/src/world/world.js'))
          return (
            "import {replayFetch} from '/tests/route-fixture.js'\n" +
            src.replace('await fetch(url, options)', 'await replayFetch(url, options)')
          )
      },
    },
  ],
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true, ...offline })
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const url = server.resolvedUrls.local[0]
  const errors = []
  p.on('pageerror', (err) => {
    errors.push(err.message)
    console.log(err.message)
  })
  await p.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()))
  const shot = (name) => p.screenshot({ path: '.playwright/career-' + name + '.jpg', quality: 94 })
  const state = () => p.evaluate(() => window.state())
  const button = (name) => p.locator('dialog').getByRole('button', { name, exact: true })
  await p.goto(url)
  await p.waitForSelector('#hangar:not([inert])')
  await p.waitForFunction(() => document.fonts.status === 'loaded')
  await p.click('#career')
  await p.waitForSelector('.duty')
  assert.equal(await p.locator('.duty').count(), 10)
  await p.locator('.duty').last().click()
  assert.ok(await p.locator('.briefing .primary').isDisabled())
  await p.locator('.duty').first().click()
  await p.locator('.duty-photo img').evaluate((img) => img.decode())
  for (const [width, height] of [
    [390, 844],
    [820, 768],
    [1280, 720],
    [1440, 900],
  ]) {
    await p.setViewportSize({ width, height })
    const layout = await p.evaluate(() => {
      const board = document.querySelector('.career-board')
      const list = document.querySelector('.duty-list')
      return [board.scrollWidth - board.clientWidth, list.scrollHeight - list.clientHeight]
    })
    assert.ok(layout[0] < 2, 'Missionsauswahl ohne horizontales Scrollen')
    if (width >= 1280) assert.ok(layout[1] < 2, 'Alle zehn Aufträge sichtbar')
    await shot('menu-' + width)
  }
  await shot('board')
  await button('Mission starten').click()
  await p.waitForSelector('#approach-aid')
  assert.equal((await state()).assignment, 'licence')
  await shot('approach')
  await p.evaluate(() => (window.assistLanding = true))
  try {
    await p.waitForSelector('.debrief[open]', { timeout: 35000 })
  } catch (e) {
    console.log(await state(), await p.locator('dialog').textContent())
    await shot('failed')
    throw e
  }
  await p.evaluate(() => (window.assistLanding = false))
  console.log(await p.innerText('dialog'))
  assert.match(await p.innerText('.award-line'), /Bestwert/)
  await shot('result')
  await p.click('.play')
  await p.waitForTimeout(400)
  assert.equal(await p.innerText('.play'), 'Pause')
  await p.fill('.scrubber input', '12')
  assert.equal(await p.innerText('.play'), 'Abspielen')
  const parked = await state()
  await button('3D-Wiederholung').click()
  await p.waitForSelector('.flight-replay')
  await p.fill('.flight-replay input', '0')
  for (const option of ['Seitenansicht', 'Am Pistenrand', 'Verfolger', 'Von oben']) {
    await p.selectOption('.flight-replay select:first-of-type', { label: option })
    await p.waitForTimeout(380)
    await shot('3D-' + option.replaceAll(' ', ''))
    assert.equal((await state()).err, 0)
  }
  await p.keyboard.press('Escape')
  await p.waitForSelector('.debrief')
  assert.deepEqual((await state()).pos, parked.pos)
  assert.equal((await state()).time, parked.time)
  await button('Anflug wiederholen').click()
  await p.waitForSelector('#approach-aid')
  assert.ok((await state()).time < 3)
  await p.keyboard.press('Escape')
  await button('Zur Karriere').click()
  assert.ok((await state()).mode === 'home')
  await shot('progress')
  await p.reload()
  await p.click('#career')
  assert.match(await p.innerText('.rank-label'), /[1-3] \/ 30/)
  await p.keyboard.press('Escape')
  await p.locator('.aircraft-option').nth(1).click()
  await p.click('#start')
  await p.getByRole('button', { name: /Platzrunde ab Stand E5/ }).click()
  await p.click('#fly')
  await p.waitForSelector('#checklist .check-switch')
  assert.equal((await state()).master, false)
  await p.click('#checklist .check-switch')
  assert.equal((await state()).master, true)
  assert.ok((await state()).apron)
  await shot('cockpit')
  assert.equal((await state()).err, 0)
  assert.deepEqual(errors, [])
  console.log('Karriere, Aufsetzen, Verlauf, Neustart, lokaler Rang und Cessna E5 geprüft.')
} finally {
  await browser?.close()
  await server.close()
}
