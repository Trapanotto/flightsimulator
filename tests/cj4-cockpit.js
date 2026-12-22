import assert from 'node:assert/strict'
import { offline, cached } from './offline.js'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync } from 'node:fs'
assert.ok(
  process.argv.includes('--profile') && cached && offline.proxy,
  'Offline test only. Run node tests/cj4-cockpit.js --profile',
)
mkdirSync('.playwright', { recursive: true })
const observe = `
import {targets as jetTargets} from './aircraft/cj4-layout.js'
import {tbmKeys} from './aircraft/tbm.js'
window.jetState=()=>{
 const f=app.flight,s=f.systems,c=cockpit.cam,j=s.cj4
 const points={}
 const airKeys = [...tbmKeys,[164,249,82,36,'tbm-air']].map(([x,y,w,h,id])=>[
  [(x+w/2-205)*0.00086,-0.214-(y+h/2+60)*0.00086,-0.812], id
 ])
 if(c && (j||s.tbm))for(const [center,id] of j ? jetTargets(s,f.throttle,f.gear) : airKeys){
  const p=center.map((v,i)=>v-cockpit.head[i])
  const dp=b=>p.reduce((t,v,i)=>t+v*b[i],0)
  const k=innerHeight*.5/(c.tan*dp(c.f))
  points[id]=[Math.round(innerWidth*.5+dp(c.r)*k),Math.round(innerHeight*.5-dp(c.u)*k)]
 }
 return {mode:app.state,ready:app.view===1&&!!c,points,focus:cockpit.focus,down:cockpit.down,hover:cockpit.hover,
 engine:s.engine,screens:s.screens,landing:s.landing,nav:s.nav,park:s.parking,flaps:f.flaps,gear:f.gear,lights:s.panel,power:f.throttle,j,
 roll:f.roll,gl:gl.getError(),panelWidth:cockpit.texWidth,tbm:s.tbm}
}
`
const port = 4661
const server = await createServer({
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'observe-citation',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/world/world.js')) {
          assert.ok(src.includes('await fetch(url,'))
          return (
            "import {replayFetch} from '/tests/route-fixture.js'\n" +
            src
              .replace('await fetch(url,', 'await replayFetch(url,')
              .replace('const streamOptions = {}', 'const streamOptions = {rate:20000}')
          )
        }
        if (id.endsWith('/src/main.js')) return src + observe
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1800, height: 1080 },
  serviceWorkers: 'block',
  ...offline,
})
const outside = []
await browser.route('**/*', (r) => {
  const url = new URL(r.request().url())
  if (url.origin === 'http://127.0.0.1:' + port) return r.continue()
  outside.push(url.host)
  return r.abort()
})
const p = browser.pages()[0],
  errors = []
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
p.on('console', (m) => {
  if (/GL_INVALID|INVALID_OPERATION|CONTEXT_LOST|WebGL:/.test(m.text())) errors.push(m.text())
})
const state = () => p.evaluate(() => window.jetState())
const wait = (ms) => p.waitForTimeout(ms)
const shot = async (name) => {
  await p.mouse.move(20, 40)
  await wait(350)
  await p.screenshot({ path: '.playwright/cj4-' + name + '.jpg', quality: 96 })
  console.log(name)
}
const key = (k) => p.keyboard.press(k)
const hover = async (id) => {
  const [x, y] = (await state()).points[id]
  await p.mouse.move(x, y)
  const r = await state()
  assert.equal(r.hover, id, 'Pick ' + id + ' at ' + x + ' / ' + y + ' returned ' + r.hover)
  return [x, y]
}
const click = async (id) => {
  const xy = await hover(id)
  await p.mouse.click(...xy)
}
try {
  await p.goto(server.resolvedUrls.local[0])
  await p.waitForSelector('#load', { state: 'hidden', timeout: 90000 })
  await p.evaluate(() => {
    const label = document.createElement('div')
    label.textContent = 'OFFLINE  ·  VEREINFACHTES TESTGELÄNDE'
    label.style.cssText =
      'position:fixed;bottom:4px;left:50%;transform:translateX(-50%);padding:4px 8px;font:11px sans-serif;background:#222;color:white;z-index:9999;pointer-events:none'
    document.body.append(label)
  })
  await p.getByRole('button', { name: /^Zürich\b/ }).click()
  await p.locator('.aircraft-option').filter({ hasText: 'Citation' }).click()
  await p.click('#start')
  await p.getByRole('button', { name: /Kaltstart/ }).click()
  await p.click('#fly')
  await p.waitForSelector('#checklist', { timeout: 60000 })
  await wait(1500)
  await shot('cold')
  assert.equal((await state()).engine, 'off')
  await click('master')
  await p.waitForFunction(() => window.jetState().j.volts > 23)
  await click('cj4-l-fuel')
  await click('cj4-l-start')
  await p.waitForFunction(() => window.jetState().j.engines[0].state === 'run')
  assert.equal((await state()).j.engines[1].state, 'off')
  await click('cj4-r-fuel')
  await click('cj4-r-start')
  await key('h')
  await key('v')
  await p.waitForFunction(() => window.jetState().focus > 0.996)
  await shot('ignition')
  await p.waitForFunction(() => window.jetState().j.engines[1].state === 'run')
  for (const id of ['avionics', 'nav', 'landing', 'panel', 'flaps', 'parking']) await click(id)
  await wait(1500)
  await shot('ready')
  const r = await state()
  assert.equal(Object.keys(r.points).length, 38)
  assert.equal(r.panelWidth, 2960)
  assert.ok(r.screens && r.landing && r.nav && r.lights && r.flaps === 1 && !r.park && r.j.volts > 27)
  console.log('targets', Object.keys(r.points).length)
  for (const id of Object.keys(r.points)) if (id !== 'powerLever') await hover(id)
  for (const id of [
    'parking',
    'cj4-baro-plus',
    'cj4-hdg-minus',
    'cj4-alt-plus',
    'cj4-com-plus',
    'cj4-com-swap',
    'cj4-timer',
    'cj4-check',
  ])
    await click(id)
  const j = (await state()).j
  assert.equal(j.baro, 1014)
  assert.equal(j.alt, 10500)
  assert.equal(j.hdg, 355)
  assert.equal(j.com[0], 121525)
  assert.equal(j.timer, 'running')
  assert.equal(j.page, 'check')
  await wait(1400)
  await shot('check')
  for (const id of ['cj4-bus', 'cj4-r-gen', 'cj4-l-gen']) await click(id)
  await wait(1550)
  assert.ok((await state()).j.amps < 0)
  await shot('electric')
  for (const id of ['cj4-r-gen', 'cj4-l-gen', 'cj4-nav', 'range']) await click(id)
  await key('Shift+v')
  await p.waitForFunction(() => window.jetState().down > 0.997)
  await shot('console')
  const [x, y] = await hover('powerLever')
  await p.mouse.down()
  await p.mouse.move(x, y - 172, { steps: 14 })
  await p.mouse.up()
  await wait(1600)
  assert.ok((await state()).j.engines.every((e) => e.n1 > 70))
  await shot('thrust')
  await key('v')
  await p.waitForFunction(() => window.jetState().down < 0.002)
  await key('Escape')
  await p.getByRole('button', { name: 'Wetter & Zeit' }).click()
  await p.getByRole('button', { name: /Nacht/ }).first().click()
  await p.getByRole('button', { name: 'Fertig' }).click()
  if (await p.getByText('Weiterfliegen').isVisible()) await p.getByText('Weiterfliegen').click()
  await wait(1800)
  await shot('night')
  await p.keyboard.down('s')
  await p.waitForFunction(() => window.jetState().power < 0.005)
  await p.keyboard.up('s')
  await click('cj4-r-start')
  assert.deepEqual(
    (await state()).j.engines.map((e) => e.state),
    ['run', 'off'],
  )
  await click('cj4-l-start')
  assert.equal((await state()).engine, 'off')
  await key('v')
  await wait(1400)
  await shot('pilot')
  await key('Escape')
  await p.getByRole('button', { name: 'Zur Flugauswahl' }).click()
  await p.getByRole('button', { name: 'Mittag' }).click()
  await p.keyboard.press('Escape')
  await p.click('#start')
  await p.getByRole('button', { name: /In der Luft/ }).click()
  await p.click('#fly')
  await p.waitForFunction(() => window.jetState().mode === 'flight')
  await key('c')
  await key('h')
  await wait(1600)
  await shot('flight')
  await key('v')
  await wait(1400)
  for (const id of [
    'cj4-sync',
    'cj4-fd',
    'cj4-ap',
    'cj4-track',
    'cj4-hdg-plus',
    'cj4-alt-plus',
    'cj4-arm',
    'cj4-rate-plus',
  ])
    await click(id)
  const pilot = (await state()).j.pilot
  assert.ok(pilot.enabled && pilot.director && pilot.heading && pilot.armed && pilot.vs === 1500)
  await shot('director')
  await p.keyboard.down('ArrowRight')
  await p.waitForFunction(() => window.jetState().roll > 0.26)
  assert.ok(!(await state()).j.pilot.enabled)
  await shot('bank')
  await p.keyboard.up('ArrowRight')
  await key('Escape')
  await p.getByRole('button', { name: 'Zur Flugauswahl' }).click()
  await p.locator('.aircraft-option').first().click()
  await p.click('#fly')
  await p.waitForFunction(() => window.jetState().mode === 'flight')
  await key('c')
  await p.waitForFunction(() => window.jetState().ready && window.jetState().panelWidth === 1440)
  await key('v')
  await wait(1400)
  for (const id of ['tbm-air', 'tbm-field-plus', 'tbm-temp-plus', 'tbm-bleed']) await click(id)
  const air = (await state()).tbm
  assert.ok(!air.bleed && air.field === 1600 && air.setTemp === 22)
  for (const id of ['tbm-field-minus', 'tbm-temp-minus', 'tbm-bleed']) await click(id)
  await shot('tbm-air')
  assert.equal((await state()).gl, 0)
  assert.deepEqual(errors, [])
  assert.deepEqual(outside, [])
  console.log('OK · offline · external requests', outside.length)
} catch (e) {
  await shot('error')
  console.log(errors, outside, await state().catch(() => null))
  throw e
} finally {
  await browser.close()
  await server.close()
}
