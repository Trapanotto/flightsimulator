import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync } from 'node:fs'
import { cached, offline } from './offline.js'
mkdirSync('.playwright', { recursive: true })
// Instrumented build only reads simulation state and projects the handles.
// Every interaction below is sent to the real canvas event handlers.
const observation = `
import { targets as skyTargets,at as skyPoint } from './aircraft/c172-layout.js'
window.skyState=()=>{
 const f=app.flight,s=f.systems,c=cockpit.cam
 const points={}
 if(c&&s.c172)for(const [x,y,z,id] of skyTargets(s,f.throttle)){
   const p=skyPoint(x,y,z).map((v,i)=>v-cockpit.head[i])
   const dp=b=>p.reduce((t,v,i)=>t+v*b[i],0)
   const k=innerHeight*.5/(c.tan*dp(c.f))
   points[id]=[Math.round(innerWidth*.5+dp(c.r)*k),Math.round(innerHeight*.5-dp(c.u)*k)]
 }
 return {mode:app.state,ready:app.view===1 && !!c,points,focus:cockpit.focus,hover:cockpit.hover,
  voltage:s.c172?.volts,rpm:s.c172?.rpm,engine:s.engine,screens:s.screens,
  landing:s.landing,nav:s.nav,park:s.parking,flaps:f.flaps,lights:s.panel,
  power:f.throttle,sky:s.c172,gl:gl.getError(),panelWidth:cockpit.texWidth}
}
`
const server = await createServer({
  server: { host: '127.0.0.1', port: 4611, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'observe-skyhawk',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js')) return src + observation
        if (cached && id.endsWith('/src/world/world.js'))
          return (
            "import { replayFetch } from '/tests/route-fixture.js'\n" +
            src.replace('await fetch(url, options)', 'await replayFetch(url, options)')
          )
      },
    },
  ],
})
await server.listen()
const context = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1800, height: 1080 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  ...offline,
})
const p = context.pages()[0],
  errors = []
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
p.on('console', (m) => {
  if (/GL_INVALID|INVALID_OPERATION|CONTEXT_LOST|WebGL:/.test(m.text())) errors.push(m.text())
})
const state = () => p.evaluate(() => window.skyState())
const wait = (d) => p.waitForTimeout(d)
const shot = (name) => p.screenshot({ path: '.playwright/c172-' + name + '.jpg', quality: 96 })
const press = (k) => p.keyboard.press(k)
const click = async (id) => {
  const [x, y] = (await state()).points[id]
  await p.mouse.move(x, y)
  const { hover } = await state()
  assert.equal(hover, id, 'Pick ' + id + ' at ' + x + ' / ' + y + ' returned ' + hover)
  await p.mouse.click(x, y)
}
try {
  await p.goto(server.resolvedUrls.local[0])
  await p.waitForSelector('#load', { state: 'hidden' })
  await p.locator('.aircraft-option').nth(1).click()
  if (cached) {
    await p.fill('#departure-query', 'LSZH')
    await press('Enter')
  }
  await p.click('#start')
  await p.getByRole('button', { name: /Kaltstart/ }).click()
  await p.click('#fly')
  await p.waitForSelector('#checklist')
  await wait(2000)
  await shot('cold')
  assert.equal((await state()).rpm, 0)
  assert.equal((await state()).engine, 'off')
  await click('master')
  await p.waitForFunction(() => window.skyState().voltage > 23)
  await click('fuel')
  await click('engine')
  await p.waitForFunction(() => window.skyState().engine === 'running')
  for (const id of ['avionics', 'nav', 'landing', 'panel', 'flaps', 'parking']) await click(id)
  await p.mouse.move(20, 30)
  await wait(1800)
  await shot('ready')
  await press('h')
  await press('v')
  await wait(1350)
  await shot('day')
  const r = await state()
  assert.equal(Object.keys(r.points).length, 50)
  assert.equal(r.panelWidth, 2200)
  assert.ok(
    r.screens &&
      r.landing &&
      r.nav &&
      r.lights &&
      r.flaps === 1 &&
      !r.park &&
      r.rpm > 650 &&
      r.voltage > 27,
  )
  for (const id of Object.keys(r.points)) {
    const [x, y] = r.points[id]
    await p.mouse.move(x, y)
    assert.equal((await state()).hover, id, 'Hit test ' + id + ' at ' + x + ' / ' + y)
  }
  for (const id of [
    'c172-baro-plus',
    'c172-hdg-minus',
    'c172-obs-plus',
    'c172-com-swap',
    'c172-nav-plus',
    'c172-pitot',
    'c172-xpdr',
    'c172-trim-minus',
  ])
    await click(id)
  for (const [feed, key] of [
    [-1, 'left'],
    [1, 'right'],
    [0, 'both'],
  ]) {
    await click('c172-feed-' + key)
    assert.equal((await state()).sky.feed, feed)
  }
  const g = (await state()).sky
  assert.equal(g.baro, 1014)
  assert.equal(g.hdg, 355)
  assert.equal(g.obs, 5)
  assert.equal(g.com[0], 121500)
  assert.equal(g.nav[1], 112400)
  assert.ok(g.pitot && g.xpdr)
  await click('c172-timer')
  for (const n of '5261') await click('c172-code-' + n)
  await click('c172-timer')
  await click('c172-test')
  const [bx, by] = (await state()).points['c172-baro-minus']
  await p.mouse.move(bx, by)
  await p.mouse.wheel(0, -100)
  await p.waitForFunction(() => window.skyState().sky.baro === 1015)
  const r2 = (await state()).sky
  assert.ok(r2.lampTest && r2.timer > 0 && !r2.timing && r2.code === '5261')
  await click('parking')
  const [x, y] = (await state()).points.powerLever
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x, y - 155, { steps: 12 })
  await p.mouse.up()
  await wait(1000)
  const t = await state()
  assert.ok(t.rpm > 1400 && t.power > 0.5 && t.park)
  await p.mouse.move(20, 30)
  await press('Escape')
  await p.getByRole('button', { name: 'Wetter & Zeit' }).click()
  await p.getByRole('button', { name: /Nacht/ }).first().click()
  await p.getByRole('button', { name: 'Fertig' }).click()
  if (await p.getByText('Weiterfliegen').isVisible()) await p.getByText('Weiterfliegen').click()
  await wait(2200)
  await shot('night')
  await press('v')
  await wait(1200)
  await shot('night-pilot')
  await press('Escape')
  await p.getByRole('button', { name: 'Zur Flugauswahl' }).click()
  await p.getByRole('button', { name: 'Mittag' }).click()
  await p.keyboard.press('Escape')
  if (cached) {
    await p.fill('#departure-query', 'Interlaken')
    await press('Enter')
  }
  await p.click('#start')
  await p.locator('dialog [data-mode="0"]').click()
  await p.click('#fly')
  await p.waitForFunction(() => window.skyState().mode === 'flight')
  await press('c')
  await press('h')
  await wait(2700)
  await press('v')
  await wait(1250)
  for (const id of ['sync', 'ap', 'track', 'level-plus', 'level-plus', 'arm']) await click('c172-' + id)
  const a = (await state()).sky.pilot
  assert.ok(a.enabled && a.armed && a.mode === 'VS' && a.heading)
  await p.mouse.move(20, 30)
  await wait(900)
  await shot('automatic')
  await p.keyboard.down('ArrowRight')
  await p.waitForFunction(() => window.skyState().sky.gyroRoll > 0.24)
  assert.equal((await state()).sky.pilot.enabled, false)
  await shot('bank')
  await p.keyboard.up('ArrowRight')
  await wait(1800)
  await shot('alps')
  await press('Escape')
  await p.getByRole('button', { name: 'Zur Flugauswahl' }).click()
  await p.locator('.aircraft-option').first().click()
  await p.click('#fly')
  await p.waitForFunction(() => window.skyState().mode === 'flight')
  await press('c')
  await p.waitForFunction(() => window.skyState().ready && window.skyState().panelWidth === 1440)
  assert.equal((await state()).gl, 0)
  assert.deepEqual(errors, [])
  console.log('OK', t.rpm, t.power, errors)
} finally {
  await context.close()
  await server.close()
}
