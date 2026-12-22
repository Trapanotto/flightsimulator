// Whole-fleet cockpit verification on deterministic local test terrain.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { fleet } from '../src/flight/data.js'
assert.ok(offline.proxy, 'Pass --profile to run without external services')
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4898, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'instrument-inspection',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/world/world.js'))
          return (
            "import {replayFetch} from '/tests/route-fixture.js'\n" +
            src.replace('await fetch(url, options)', 'await replayFetch(url, options)')
          )
        if (!id.endsWith('/src/main.js')) return
        return (
          src +
          `
   import {fleetPanel, fleetControls, at as panelAt, powerGrip} from './aircraft/fleet-panel.js'
   import {dot as product} from './engine/math.js'
   const profileFrames=[]
   const refresh=cockpit.refresh
   cockpit.refresh=function(...args){
      const start=performance.now(), changed=args[1]>=this.next
      const result=refresh.apply(this,args)
      if(changed)profileFrames.push(performance.now()-start)
      return result
   }
   window.inspect={
     get ready(){return app.state==='flight'},
     get profile(){return cockpit.profile},
     get hasFocus(){return cockpit.focus>.995},
     select(id,cold=false){
       app.spec=fleet.find(s=>s.id===id);app.start=cold?3:0
       app.reset();app.view=1; app.hud=cold; app.checklist=cold
       app.settings.hour=13;app.settings.weather=0;app.settings.quality=1
       app.settings.assist=true;app.settings.sound=false
       ui.refresh();profileFrames.length=0
     },
     night(){
       app.settings.hour=23;app.flight.systems.panel=true
     },
     read(){
       const f=app.flight,p=fleetPanel(f.spec.id)
       const points=[]
       if(p){
         const cam=cockpit.cam
         function point(v,id,rotary){
           const rel=sub(v,cockpit.head),z=product(cam.f,rel)*cam.tan
           const x=product(cam.r,rel)/z/cam.aspect,y=product(cam.u,rel)/z
           points.push({id,hit:cockpit.pick(x,y),x:(x+1)*innerWidth/2,y:(1-y)*innerHeight/2,rotary,visible:Math.abs(x)<1&&Math.abs(y)<1})
         }
         for(const b of fleetControls(f))point(panelAt(p,b.x,b.y,.008),b.id,b.rotary)
         if(f.systems.capacity)point(powerGrip(p,f.throttle),'powerLever',false)
       }
       const sorted=profileFrames.slice(1).sort((a,b)=>a-b)
       return {points,throttle:f.throttle,err:gl.getError(),panel:f.systems.panel,master:f.systems.master,controls:fleetInstruments(f).controls,frames:sorted.length,median:sorted[Math.floor(sorted.length/2)]}
     }
   }
   `
        )
      },
    },
  ],
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true, ...offline })
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.stack?.slice(0, 450))
  })
  page.on('console', (m) => {
    if (/INVALID_|WebGL:|GL_INVALID/.test(m.text())) errors.push(m.text())
  })
  const url = server.resolvedUrls.local[0]
  await page.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()))
  const shot = (name) => page.screenshot({ path: '.playwright/deck-' + name + '.jpg', quality: 95 })
  const read = () => page.evaluate(() => window.inspect.read())
  await page.goto(url)
  await page.waitForSelector('#hangar:not([inert])')
  await page.click('#fly')
  await page.waitForFunction(() => window.inspect?.ready)
  for (const { id } of fleet) {
    if (process.env.DECKS && !process.env.DECKS.split(',').includes(id)) continue
    await page.evaluate((id) => window.inspect.select(id), id)
    await page.waitForTimeout(120)
    await page.waitForFunction((id) => window.inspect.profile === id, id)
    await page.waitForTimeout(400)
    await shot(id + '-normal')
    await page.keyboard.press('v')
    await page.waitForFunction(() => window.inspect.hasFocus)
    await shot(id)
    const { err, points, panel, median, frames } = await read()
    console.log(
      id,
      points.length || 'dedicated',
      'controls,',
      frames,
      'samples, median instrument update (ms)',
      median?.toFixed(2),
    )
    assert.equal(err, 0)
    if (points.length) {
      assert.equal(points.filter((p) => p.id.startsWith('fleet-')).length, 12)
      const miss = points.filter((p) => p.id !== p.hit || (!p.visible && p.id !== 'powerLever'))
      assert.deepEqual(miss, [])
      const btn = points.find((p) => p.id === 'panel')
      await page.mouse.click(btn.x, btn.y)
      assert.notEqual((await read()).panel, panel)
      const dial = points.find((p) => p.rotary && p.id !== 'range')
      if (dial) {
        await page.mouse.move(dial.x, dial.y)
        assert.ok((await page.textContent('#controlHint')).includes('Mausrad'))
        const before = (await read()).controls.find((b) => b.id === dial.id).value
        for (const dir of [-1, 1]) {
          await page.mouse.wheel(0, 120 * dir)
          await page.waitForTimeout(110)
          if ((await read()).controls.find((b) => b.id === dial.id).value !== before) break
        }
        assert.notEqual((await read()).controls.find((b) => b.id === dial.id).value, before)
      }
      const lever = points.find((p) => p.id === 'powerLever')
      if (lever?.visible) {
        const y = lever.y
        const current = await page.evaluate(() => window.inspect.read().throttle)
        await page.mouse.move(lever.x, y)
        await page.mouse.down()
        await page.mouse.move(lever.x, y + 46, { steps: 4 })
        await page.mouse.up()
        assert.ok((await read()).throttle < current - 0.1)
      }
      await page.mouse.move(10, 10)
      await page.evaluate(() => window.inspect.night())
      await page.waitForTimeout(1650)
      await shot(id + '-night')
    }
  }
  // Start the airliner on the apron using only the same checklist buttons
  // players see. Wait rows must never act as stop/start toggles.
  await page.evaluate(() => window.inspect.select('liner', true))
  await page.waitForSelector('#checklist .check-switch')
  const steps = []
  const startTime = Date.now()
  while (Date.now() - startTime < 70000) {
    const button = page.locator('#checklist .check-switch')
    if (await page.locator('#checklist .done').count()) break
    if (await button.count()) {
      const label = await button.getAttribute('aria-label')
      steps.push(label)
      await button.click()
      await page.waitForFunction(
        (prev) =>
          document.querySelector('#checklist .check-switch')?.getAttribute('aria-label') !== prev,
        label,
        { timeout: 5000 },
      )
    } else await page.waitForTimeout(170)
  }
  console.log('Start', steps.join(' → '))
  assert.equal(await page.locator('#checklist .done').count(), 1)
  assert.equal(
    (await read()).controls.filter((b) => b.id.startsWith('fleet-eng') && b.value === 'RUN').length,
    2,
  )
  await shot('checklist')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
