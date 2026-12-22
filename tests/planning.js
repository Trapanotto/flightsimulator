import { offline, cached } from './offline.js'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const profile = process.argv.includes('--profile')
if (profile) assert.ok(cached && offline.proxy)
const server = await createServer({
  server: { host: '127.0.0.1', port: 4651, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'planner',
      enforce: 'pre',
      transform(src, id) {
        if (profile && id.endsWith('/src/world/world.js')) {
          assert.ok(src.includes('await fetch(url,'))
          // Keep the normal request budget to expose competition between
          // foreground profile queries and background imagery.
          return (
            "import {replayFetch} from '/tests/route-fixture.js'\n" +
            src.replace('await fetch(url,', 'await replayFetch(url,')
          )
        }
        if (id.endsWith('/src/main.js'))
          return (
            src +
            '\nwindow.report=()=>({plan:app.plan,state:app.state,runway:world.runway.code,load:app.flight.payload,fuel:app.flight.systems.tank,gl:gl.getError(),index:app.circuit?.index,phase:app.circuit?.phase,progress:app.flight.distance})'
          )
      },
    },
  ],
})
await server.listen()
if (profile) console.log('Lokale Testkacheln mit regulärem Abruflimit.')
else if (cached) console.log('Nur lokaler Browsercache, externe Verbindungen gesperrt.')
const browser = await chromium.launchPersistentContext(profile ? '' : '.playwright/itinerary-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1460, height: 920 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  ...offline,
})
if (profile)
  await browser.route('**/*', (r) =>
    new URL(r.request().url()).origin === 'http://127.0.0.1:4651' ? r.continue() : r.abort(),
  )
const p = browser.pages()[0],
  errors = []
p.on('pageerror', (e) => {
  console.log(e.message)
  errors.push(e.message)
})
p.on('console', (m) => {
  if (/WebGL:|GL_INVALID|INVALID_OPERATION/.test(m.text())) errors.push(m.text())
})
const wait = (n) => p.waitForTimeout(n),
  shot = (n) =>
    p.screenshot({
      path: (profile ? '.playwright/plan-profile-' : '.playwright/route-') + n + '.jpg',
      quality: 94,
    })
const read = () => p.evaluate(() => window.report())
p.setDefaultTimeout(18000)
try {
  await p.goto(server.resolvedUrls.local[0])
  await p.waitForFunction(() => !!window.report)
  await p.evaluate(() => localStorage.removeItem('alpine-route-v1'))
  await p.click('#planner')
  await p.waitForFunction(() =>
    document.querySelector('#terrainStatus')?.innerText.includes('Messpunkt'),
  )
  await wait(1200)
  await shot('overview')
  console.log(await p.innerText('#terrainStatus'))
  if (cached) {
    const data = await p.evaluate(async () => {
      const { track, tour } = await import('/src/flight/voyage.js')
      const { samplePath } = await import('/src/ui/route-profile.js')
      const samples = await samplePath(track(tour()), new AbortController().signal)
      return samples.map((p) => (p.h === null ? null : Math.round(p.h * 10) / 10))
    })
    console.log('Profil', data.length, 'Fehlend', data.filter((h) => h == null).length)
    if (profile) {
      assert.equal(data.length, 601)
      assert.ok(data.every(Number.isFinite))
    } else if (!data.includes(null))
      writeFileSync('.playwright/route-elevations.json', JSON.stringify(data))
  }
  const map = await p.locator('.route-map canvas').boundingBox()
  const n = await p.locator('#fixList>div').count()
  await p.mouse.click(map.x + map.width * 0.24, map.y + map.height * 0.47)
  assert.equal(await p.locator('#fixList>div').count(), n + 1)
  await p.mouse.move(map.x + map.width * 0.24, map.y + map.height * 0.47)
  await p.mouse.down()
  await p.mouse.move(map.x + map.width * 0.21, map.y + map.height * 0.51, { steps: 6 })
  await p.mouse.up()
  await p.locator('#fixList button').first().click()
  assert.equal(await p.locator('#fixList>div').count(), n)
  await p.click('#reverse')
  assert.equal(await p.inputValue('#portA'), 'LSZS')
  await p.selectOption('#itinerary', '1')
  await p.click('#baseLayer')
  await p.setViewportSize({ width: 1190, height: 724 })
  await wait(1800)
  await shot('small')
  await p.selectOption('#itinerary', '0')
  await p.click('#baseLayer')
  await p.locator('input[aria-label="Zuladung"]').press('ArrowRight')
  await p.locator('input[aria-label="Tank"]').press('ArrowLeft')
  await p.click('#usePlan')
  const original = (await read()).plan
  for (const mode of [1, 3, 0]) {
    await p.click('#start')
    await p.click('[data-mode="' + mode + '"]')
    assert.deepEqual((await read()).plan, { ...original, start: mode, apron: false })
  }
  await wait(800)
  await shot('home')
  await p.click('#fly')
  await p.waitForSelector('#flightbar')
  await p.keyboard.press('m')
  await wait(3200)
  await shot('flight')
  const r = await read()
  console.log(r)
  assert.equal(r.state, 'flight')
  assert.equal(r.gl, 0)
  assert.equal(r.plan.via.length, n)
  assert.equal(r.load, 21.5)
  assert.ok(r.fuel < 1051 && r.fuel > 1040)
  await p.keyboard.press('y')
  await p.waitForSelector('#usePlan')
  await wait(1250)
  await shot('live')
  const active = await read()
  assert.equal(active.state, 'paused')
  await p.locator('#fixList button:enabled').first().click()
  assert.equal((await read()).index, 1)
  await p.getByLabel('Ausweichplatz').selectOption('LSZB')
  await p.getByRole('button', { name: 'Umleiten' }).click()
  assert.match(await p.locator('dialog h2').innerText(), /LSZB/)
  await wait(400)
  await shot('rerouted')
  await p.click('#usePlan')
  await wait(900)
  assert.ok((await read()).progress > active.progress)
  await p.keyboard.press('Escape')
  assert.match(await p.innerText('dialog'), /Zürich → Bern-Belp/)
  await p.getByText('Zur Flugauswahl').click()
  await p.click('#planner')
  await p.getByText('Plan entfernen').click()
  assert.equal((await read()).plan, null)
  const replay = profile ? 'docs/Streckenflug-010.json' : '.playwright/journey-replay.json'
  if (cached && existsSync(replay)) {
    const previous = await p.evaluate(async () => {
      const { bookKey } = await import('/src/flight/voyage.js')
      return localStorage.getItem(bookKey)
    })
    try {
      assert.ok(
        await p.evaluate(
          async (record) => {
            const { bookKey, saveFlight } = await import('/src/flight/voyage.js')
            localStorage.removeItem(bookKey)
            return saveFlight(record)
          },
          profile
            ? JSON.parse(readFileSync(replay, 'utf8').replace(/^\uFEFF/, '')).record
            : JSON.parse(readFileSync(replay, 'utf8')),
        ),
      )
      await p.click('#planner')
      await p.getByRole('button', { name: 'Flugbuch' }).click()
      assert.match(await p.innerText('.trip-record'), /LSZH → LSZS/)
      await shot('book')
      await p.getByRole('button', { name: 'Erneut planen' }).click()
      assert.equal(await p.inputValue('#launchAt'), '4')
      assert.equal(await p.inputValue('#portB'), 'LSZS')
      assert.equal(await p.locator('#fixList>div').count(), n)
      console.log('Flugbuch und Neuplanung mit Offline-Reise geprüft')
    } finally {
      await p.evaluate(async (prev) => {
        const { bookKey } = await import('/src/flight/voyage.js')
        if (prev === null) localStorage.removeItem(bookKey)
        else localStorage.setItem(bookKey, prev)
      }, previous)
    }
  }
  assert.deepEqual(errors, [])
  console.log('Planer geprüft')
} catch (e) {
  console.log(
    await p.evaluate(async () => {
      const { stream } = await import('/src/world/world.js')
      return {
        status: document.querySelector('#terrainStatus')?.innerText,
        stream: stream.stats(),
        waiting: stream.queues.map((q) => q.length),
      }
    }),
  )
  await shot('error')
  throw e
} finally {
  await browser.close()
  await server.close()
}
