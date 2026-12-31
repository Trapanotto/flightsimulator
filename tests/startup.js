// Keep the first frame and all failure cases reproducible without live data.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { cached, offline } from './offline.js'

assert.ok(cached && offline.proxy)
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4672, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'startup-fixture',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js'))
          return src.replace(
            'const ui = interfaceUI(app)',
            `
            const ui = interfaceUI(app)
            window.jumpState=()=>app.walk && ({time:app.walk.time,inflation:app.walk.inflation,external:app.walk.external});
            window.warming=()=>({ready:startAreaReady,drawn:world.drawList.length,missing:world.missingImages,lod:app.lod,gl:gl.getError(),time:app.showcase?.time??0})
            window.mapState=()=>({ready:!!instruments.minimap?.chart,mini:settings.minimap,full:app.showMap})
            window.steering=()=>({assist:settings.assist,roll:app.flight.roll,rate:app.flight.rollRate,
              physics:!!app.flight.dynamics,hour:settings.hour,time:app.flight.time,autoChute:settings.autoChute})
            window.captureTurn=()=>{
              const select=world.select.bind(world)
              let previous
              world.select=(cam,...args)=>{
                const f=app.flight
                if(app.state==='flight' && app.view===0){
                  const offset=sub(cam.pos,f.pos)
                  if(previous && !previous.free && f.attitude){
                    const cosine=previous.r.reduce((sum,v,i)=>sum+v*cam.r[i],0)
                    window.turn={hour:settings.hour, roll:f.roll,
                      rotation:Math.acos(clamp(cosine,-1,1))*180/Math.PI,
                      movement:Math.hypot(...sub(offset,previous.offset))}
                  }
                  previous={r:cam.r,offset,free:!!f.attitude}
                }
                return select(cam,...args)
              }
            }
          `,
          )
        if (!id.endsWith('/src/world/world.js')) return
        assert.ok(src.includes('await fetch(url,'))
        return (
          "import { replayFetch } from '/tests/route-fixture.js'\n" +
          src.replace('await fetch(url, options)', 'await window.testTiles(replayFetch, url, options)')
        )
      },
    },
  ],
})
await server.listen()
let browser
try {
  browser = await chromium.launchPersistentContext('', {
    channel: 'msedge',
    headless: true,
    serviceWorkers: 'block',
    viewport: { width: 1600, height: 900 },
    ...offline,
  })
  const origin = new URL(server.resolvedUrls.local[0]).origin
  const external = [],
    errors = []
  await browser.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    external.push(route.request().url())
    return route.abort()
  })
  const page = await browser.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', (e) => {
    console.error(e.stack)
    errors.push(e.message)
  })
  await page.addInitScript(() => {
    const mode = location.search
    if (mode === '?no-gl') {
      const original = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : original.call(this, type, ...args)
      }
    }
    const gate = new Promise((resolve) => {
      window.release = resolve
    })
    const detailed = new Promise((resolve) => {
      window.refine = resolve
    })
    window.testTiles = async (fetch, url, options) => {
      if (mode === '?slow') await gate
      if (mode === '?hold' && /\/4326\/1[4-7]\//.test(url) && url.endsWith('.jpeg')) {
        window.refining = true
        await detailed
      }
      if (mode === '?hold' && /\/4326\/1[1-7]\//.test(url) && url.endsWith('.jpeg')) {
        window.held = url
        await gate
      }
      return fetch(url, options)
    }
  })
  const shot = (name) => page.screenshot({ path: '.playwright/startup-' + name + '.jpg', quality: 94 })
  async function menu() {
    await page.waitForSelector('#hangar:not([inert])')
    assert.ok(await page.locator('#fly').isVisible())
    assert.ok(await page.locator('#departure-query').isVisible())
    assert.equal(await page.locator('dialog[open]').count(), 0)
    assert.ok((await page.locator('.departure-list button').count()) > 0)
    assert.ok(await page.locator('#scene').isHidden())
    assert.equal(await page.locator('#motion, #selection, #place, #previous, #next').count(), 0)
    assert.equal(
      await page.locator('.backdrop').evaluate((e) => getComputedStyle(e).animationName),
      'none',
    )
    console.log('Menü bedienbar nach', await page.evaluate(() => Math.round(performance.now())), 'ms')
  }
  await page.goto(origin + '/?hold')
  await menu()
  assert.equal(await page.innerText('#hour-display'), '14:30')
  assert.equal(await page.inputValue('#menu-hour'), '14.5')
  await page.waitForFunction(() => window.held)
  assert.ok(!(await page.evaluate(() => window.warming().ready)))
  assert.match(await page.title(), /Trapanotto Flight Simulator/)
  assert.match(await page.locator('.brand').textContent(), /Trapanotto Flight Simulator/)
  const previews = page.locator('.aircraft-option img')
  assert.equal(await previews.count(), 9)
  assert.ok(
    await previews.evaluateAll(async (list) => {
      await Promise.all(list.map((img) => img.decode()))
      return list.every((img) => img.naturalWidth >= 400 && img.naturalHeight >= 80)
    }),
  )
  await page.focus('.aircraft-option.chosen')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.locator('.aircraft-option:focus strong').textContent(), 'Airbus H125')
  assert.equal(await page.locator('#aircraftName').textContent(), 'Daher TBM 960')
  const filter = page.getByRole('searchbox', { name: 'Flugzeug suchen' })
  await filter.fill('unbekannt')
  assert.equal(await page.locator('.fleet-menu [role=status]').innerText(), 'Keine Treffer')
  await filter.fill('hb mer')
  assert.equal(await page.locator('.aircraft-option:visible strong').textContent(), 'Citation CJ4')
  await filter.fill('')
  await page.mouse.click(670, 32)
  assert.equal(await page.locator('.sky-grid button').count(), 8)
  assert.equal(await page.locator('.hour-presets button').count(), 4)
  await page.locator('.hour-presets button').last().click()
  assert.equal(await page.innerText('#hour-display'), '22:30')
  await page.locator('#menu-hour').fill('18.75')
  assert.equal(await page.innerText('#hour-display'), '18:45')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.ok((await page.locator('.backdrop').getAttribute('src')).endsWith('/alpine-valley.jpg'))
  await page.locator('.backdrop').evaluate((img) => img.decode())
  await shot('desktop')
  await page.evaluate(() => window.release())
  await page.waitForFunction(() => window.refining)
  const launch = await page.evaluate(() => window.warming())
  assert.ok(launch.ready && launch.drawn > 0 && launch.lod >= 10)
  assert.equal(launch.time, 0)
  assert.equal(launch.gl, 0)
  await shot('ready')
  await page.keyboard.press('F1')
  await page.waitForSelector('dialog.key-guide[open]')
  await shot('controls')
  await page.getByRole('searchbox', { name: 'Steuerung durchsuchen' }).fill('Fallschirm')
  assert.equal(await page.locator('.key-groups section:visible h3').textContent(), 'Kabine & Absprung')
  await page.getByRole('searchbox', { name: 'Steuerung durchsuchen' }).fill('G')
  assert.match(await page.locator('.keys span:nth-child(even):visible').innerText(), /Fahrwerk/)
  await page.keyboard.press('F1')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.route('https://api.open-meteo.com/**', (r) =>
    r.fulfill({
      json: {
        elevation: 585,
        current: {
          time: '2026-12-13T12:15',
          temperature_2m: -2,
          cloud_cover: 92,
          relative_humidity_2m: 97,
          visibility: 3600,
          precipitation: 0.32,
          snowfall: 0.23,
          weather_code: 73,
          wind_speed_10m: 6,
          wind_direction_10m: 180,
          wind_gusts_10m: 13,
        },
      },
    }),
  )
  await page.click('.live-choice')
  await page.locator('.live-report').filter({ hasText: 'Schnee' }).waitFor({ timeout: 10000 })
  await shot('live')
  assert.ok(await page.locator('.live-choice.chosen').isVisible())
  await page.click('.live-choice')
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.refine())
  assert.equal(await page.evaluate(() => window.warming().time), 0)
  assert.ok(await page.locator('#scene').isHidden())
  await page.click('#weather')
  await page.locator('#slider-cloudDepth').fill('1.15')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Klar', exact: true }).click()
  assert.equal(await page.locator('#conditions').innerText(), 'Klar')
  assert.ok(await page.locator('.sky-grid .chosen:focus').count())
  await page.keyboard.press('ArrowRight')
  assert.match(await page.locator('.sky-grid .option:focus').innerText(), /Heiter/)
  assert.ok(await page.locator('#panel').evaluate((e) => !e.matches(':modal')))
  await page.click('#fly')
  console.log('Start angefordert')
  await page.waitForSelector('#flightbar')
  console.log('Flug gestartet')
  await page.keyboard.press('F1')
  await page.waitForSelector('dialog.key-guide[open]')
  assert.ok(await page.locator('#flightbar').isHidden())
  await page.getByRole('searchbox', { name: 'Steuerung durchsuchen' }).fill('Fahrwerk')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#flightbar')
  // A heading-up aircraft on the compact north-up vector map, a separate
  // chart on M, and no map by default until the pilot enables the overlay.
  const overlay = () => page.evaluate(() => window.mapState())
  assert.deepEqual(await overlay(), { ready: false, mini: false, full: false })
  await page.keyboard.press('Shift+M')
  await page.waitForFunction(() => window.mapState().ready)
  assert.deepEqual(await overlay(), { ready: true, mini: true, full: false })
  await shot('minimap')
  await page.keyboard.press('Shift+M')
  assert.equal((await overlay()).mini, false)
  await page.keyboard.press('m')
  assert.equal((await overlay()).full, true)
  await page.keyboard.press('m')
  assert.deepEqual(await overlay(), { ready: true, mini: false, full: false })
  await page.keyboard.press('F7')
  await page.locator('#toast').filter({ hasText: 'Filmkamera' }).waitFor()
  await shot('cinematic')
  await page.keyboard.press('F7')
  await page.locator('#toast').filter({ hasText: 'Verfolgerkamera' }).waitFor()
  await page.keyboard.press('x')
  await page.waitForFunction(() => window.jumpState()?.time > 1.5)
  await page.keyboard.press('h')
  await shot('jump')
  await page.keyboard.press('Space')
  await page.waitForFunction(() => window.jumpState()?.inflation > 0.36)
  await shot('opening')
  await page.waitForFunction(() => window.jumpState()?.inflation === 1)
  await shot('chute')
  await page.keyboard.press('c')
  await page.waitForFunction(() => window.jumpState()?.external === false)
  assert.equal(await page.evaluate(() => window.warming().gl), 0)
  await page.keyboard.press('h')
  await page.keyboard.press('Escape')
  await page.getByText('Zur Flugauswahl', { exact: true }).click()
  await page.waitForSelector('#hangar')
  assert.ok(await page.locator('#scene').isHidden())
  await page.goto(origin + '/?slow')
  await menu()
  const selected = () => page.innerText('.departure-list .chosen[aria-pressed="true"] strong')
  assert.equal(await selected(), 'Interlaken')
  await page.keyboard.press('/')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'departure-query')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  assert.equal(await selected(), 'Zermatt')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  assert.equal(await selected(), 'Interlaken')
  await page.keyboard.press('Control+Enter')
  await page.locator('#fly').filter({ hasText: 'Abbrechen' }).waitFor()
  assert.ok(await page.locator('#scene').isHidden())
  await page.keyboard.press('Escape')
  await page.locator('#fly').filter({ hasText: 'Flug starten' }).waitFor()
  await filter.fill('CJ4')
  await page.keyboard.press('Enter')
  assert.equal(await page.innerText('#aircraftName'), 'Cessna Citation CJ4 Gen3')
  await page.focus('.aircraft-option.chosen')
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  assert.equal(await page.innerText('#aircraftName'), 'Daher TBM 960')
  await page.keyboard.press('Escape')
  await page.click('[data-kind="port"]')
  assert.equal(await page.locator('.departure-list .option').count(), 9)
  await page.locator('.departure-list .option').nth(1).click()
  assert.equal(await selected(), 'Samedan')
  assert.equal(await page.innerText('#position'), 'Auf der Piste')
  await page.click('[data-kind="tour"]')
  await page.locator('.tour img').evaluateAll((list) => Promise.all(list.map((img) => img.decode())))
  await shot('tours')
  await page.locator('.tour').first().click()
  assert.match(await page.innerText('.tour.chosen span'), /^Brienzersee/)
  assert.equal(await page.innerText('#hour-display'), '18:00')
  await page.click('#map')
  await page.locator('.departure-list .option').nth(1).click()
  assert.equal(await selected(), 'Zermatt')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await previews.evaluateAll((list) => Promise.all(list.map((img) => img.decode())))
  await shot('fleet')
  await page.fill('#departure-query', 'Zer')
  await page.locator('.aircraft-option').nth(1).click()
  assert.equal(await page.inputValue('#departure-query'), 'Zer')
  await page.fill('#departure-query', '')
  assert.match(await page.innerText('#aircraftName'), /172/)
  assert.equal(await selected(), 'Zermatt')
  await page.locator('#menu-hour').fill('8.5')
  assert.equal(await page.innerText('#hour-display'), '08:30')
  await shot('departures')
  const search = page.getByRole('searchbox', { name: 'Startort suchen' })
  await search.fill('LSZH')
  assert.equal(await page.locator('.departure-list .option').count(), 1)
  await page.keyboard.press('Enter')
  assert.equal(await selected(), 'Zürich')
  assert.equal(await page.innerText('#position'), 'Auf der Piste')
  await page.click('#start')
  await page.click('[data-mode="2"]')
  await page.waitForTimeout(180)
  await shot('airports')
  await search.fill('LSZS')
  await page.keyboard.press('Enter')
  assert.equal(await selected(), 'Samedan')
  assert.equal(await page.innerText('#position'), 'Landeanflug')
  await page.click('#map')
  await search.fill('interlaken')
  await page.keyboard.press('Enter')
  assert.equal(await selected(), 'Interlaken')
  assert.equal(await page.innerText('#position'), 'In der Luft')
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [1024, 768],
    [820, 780],
    [390, 844],
    [2048, 864],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(120)
    await shot(width)
    const fits = await page.evaluate(() => {
      const columns = [...document.querySelectorAll('.setup-panel')].map((e) =>
        e.getBoundingClientRect(),
      )
      const launch = document.querySelector('.launchbar').getBoundingClientRect()
      const allFit = [...document.querySelectorAll('.aircraft-option,.sky-option,.setup-panel')].every(
        (e) => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1,
      )
      if (innerWidth <= 760)
        return allFit && columns.every((p, i) => !i || columns[i - 1].bottom <= p.top)
      return (
        allFit &&
        columns.every(
          (p, i) =>
            p.top === columns[0].top &&
            p.bottom <= launch.top &&
            (!i || columns[i - 1].right <= p.left),
        )
      )
    })
    assert.ok(fits, 'Drei Auswahlen bei ' + width + ' × ' + height)
    const layout = await page.evaluate(() => {
      const title = document.querySelector('.departure-list .chosen strong')
      return {
        clipped: title.scrollWidth - title.clientWidth,
        bottom: document.getElementById('fly').getBoundingClientRect().bottom,
        overflow: document.getElementById('hangar').scrollWidth - innerWidth,
      }
    })
    assert.ok(
      layout.bottom <= height && layout.overflow <= 1 && layout.clipped <= 1,
      JSON.stringify({ width, ...layout }),
    )
  }
  assert.ok(await page.locator('#fly').isVisible())
  assert.equal(await page.evaluate(() => window.warming().ready), false)
  await page.setViewportSize({ width: 1360, height: 768 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(origin + '/?no-gl')
  await page.waitForSelector('#error a')
  assert.match(await page.innerText('#error'), /WebGL 2/)
  await shot('unavailable')
  // Earlier versions also saved assist:true when only sound was adjusted.
  await page.evaluate(() => {
    localStorage.setItem('alpine-flight-v1', JSON.stringify({ quality: 1, assist: true, sound: false }))
  })
  await page.goto(origin + '/')
  await menu()
  await page.click('#fly')
  await page.waitForSelector('#flightbar')
  await page.waitForFunction(() => window.steering().physics)
  const manual = await page.evaluate(() => window.steering())
  assert.ok(!manual.assist && manual.autoChute && manual.hour === 14.5)
  await page.keyboard.down('ArrowLeft')
  await page.waitForFunction(() => window.steering().roll < -0.1)
  await page.keyboard.up('ArrowLeft')
  const release = await page.evaluate(() => window.steering().time)
  await page.waitForFunction((t) => window.steering().time > t + 2.6, release)
  const bank = await page.evaluate(() => window.steering())
  assert.ok(bank.roll < -0.25 && Math.abs(bank.rate) < 0.09)
  await shot('manual-bank')
  await page.keyboard.press('l')
  await page.waitForFunction(() => window.steering().assist && Math.abs(window.steering().roll) < 0.08)
  await page.reload()
  await menu()
  assert.ok(await page.evaluate(() => window.steering().assist))
  // First hard left from a fresh launch used to bank the camera by 47°
  // in a single frame when the aircraft switched to the aerobatic model.
  await page.evaluate(() => window.captureTurn())
  await page.click('#fly')
  await page.waitForSelector('#flightbar')
  await page.keyboard.down('ArrowLeft')
  await page.waitForFunction(() => window.turn)
  await page.keyboard.up('ArrowLeft')
  const turn = await page.evaluate(() => window.turn)
  console.log('Erste Linkskurve', turn)
  assert.equal(turn.hour, 14.5)
  assert.ok(turn.roll < -1 && turn.rotation < 6 && turn.movement < 1)
  await shot('left-turn')
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  console.log(
    'Statisches Menü, Nachladen, Rückkehr, Startabbruch, WebGL-Fehler und reduzierte Bewegung geprüft.',
  )
} finally {
  await browser?.close()
  await server.close()
}
