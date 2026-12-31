import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { fleet } from '../src/flight/data.js'
assert.ok(offline.proxy, 'Use --profile for local-only cockpit checks')
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4877, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'navigator-profile',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/world/world.js'))
          return (
            "import {replayFetch} from '/tests/route-fixture.js'\n" +
            src.replace('await fetch(url, options)', 'await replayFetch(url, options)')
          )
        if (id.endsWith('/src/main.js'))
          return (
            src +
            `
    import {navFrame,navMount} from './flight/fms-display.js'
    import {dot as project} from './engine/math.js'
    import {MiniMap} from './ui/minimap.js'
    const paint=MiniMap.prototype.draw
    let draws=0
    MiniMap.prototype.draw=function(...args){draws++;return paint.apply(this,args)}
    window.navigation={
      get draws(){return draws},
      get ready(){return app.state==='flight'},
      setPlane(id){
        app.spec=fleet.find(a=>a.id===id)
        app.start=0;app.reset();app.view=1;app.checklist=app.hud=false
        app.settings.hour=13;app.settings.weather=0;app.settings.assist=true;app.settings.sound=false
        ui.refresh()
      },
      inspect(){
        const f=app.flight,s=f.systems,n=s.fms
        const cam=cockpit.cam
        const points={}
        const place=(id,x,y)=>points[id]=[(x+1)*innerWidth/2,(1-y)*innerHeight/2,cockpit.pick(x,y)]
        if(cam){
          const p=sub(navMount(f.spec),cockpit.head)
          const depth=project(cam.f,p)*cam.tan
          place('fms-open',project(cam.r,p)/depth/cam.aspect,project(cam.u,p)/depth)
          const area=navFrame(cam.aspect)
          if(n.open)for (const [id,x,y,w,h] of cockpit.navigator.keys)place(id,area.x+((x+w/2)/480-1)*area.w,(1-(y+h/2)/352)*area.h)
        }
        return {points,id:cockpit.profile,focus:cockpit.focus,open:n.open,state:n.page,direct:n.direct?.label,brg:n.brg,hdg:(s.cj4??s.c172)?.hdg,range:n.range,power:s.screens,err:gl.getError()}
      }
    }`
          )
      },
    },
  ],
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true, ...offline })
  const page = await browser.newPage({
    viewport: { width: 1600, height: 900 },
    serviceWorkers: 'block',
  })
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  page.on('console', (m) => {
    if (/INVALID_|WebGL:|GL_INVALID/.test(m.text())) errors.push(m.text())
  })
  const url = server.resolvedUrls.local[0]
  await page.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()))
  const state = () => page.evaluate(() => window.navigation.inspect())
  const wait = (ms) => page.waitForTimeout(ms)
  const shot = async (id) => {
    await page.mouse.move(5, 5)
    await wait(180)
    await page.screenshot({ path: '.playwright/fms-' + id + '.jpg', quality: 94 })
  }
  const click = async (id) => {
    const key = 'fms-' + id
    const [x, y, hit] = (await state()).points[key] ?? []
    assert.equal(hit, key, 'target ' + key + ' returned ' + hit)
    assert.ok(x >= 0 && x < 1600 && y >= 0 && y < 900)
    await page.mouse.click(x, y)
    await wait(140)
  }
  await page.goto(url)
  await page.waitForSelector('#hangar:not([inert])')
  await page.click('#fly')
  await page.waitForFunction(() => window.navigation?.ready)
  // A normal launch keeps the HUD on. The inset map and checklist
  // must leave the chart area free, then return with their prior state.
  // Enable the optional minimap so the test can verify FMS hides it.
  await page.keyboard.press('Shift+M')
  await page.waitForFunction(() => window.navigation.draws > 0)
  await page.keyboard.press('k')
  await page.waitForSelector('#checklist')
  await page.keyboard.press('0')
  await page.waitForSelector('#toast.below-nav')
  await page.waitForSelector('#checklist', { state: 'hidden' })
  const count = await page.evaluate(() => window.navigation.draws)
  await shot('with-hud')
  assert.equal(await page.evaluate(() => window.navigation.draws), count)
  assert.ok(
    await page.locator('#toast').evaluate((el) => el.getBoundingClientRect().top > innerHeight * 0.9),
  )
  await page.keyboard.press('0')
  await page.waitForSelector('#checklist')
  await page.waitForFunction((n) => window.navigation.draws > n, count)
  await page.keyboard.press('k')
  for (const { id } of fleet) {
    if (process.env.DECKS && !process.env.DECKS.split(',').includes(id)) continue
    await page.evaluate((id) => window.navigation.setPlane(id), id)
    await page.waitForFunction((id) => window.navigation.inspect().id === id, id)
    await shot(id + '-normal')
    await click('open')
    await page.waitForFunction(() => window.navigation.inspect().points['fms-sites'])
    await click('sites')
    await click('row2')
    await click('direct')
    assert.ok((await state()).direct)
    await click('plus')
    assert.equal((await state()).range, 2)
    if (id === 'jet' || id === 'sport') {
      await click('hdg')
      const { hdg, brg } = await state()
      assert.ok(Math.abs(hdg - brg) < 1 || Math.abs(hdg - brg) > 359)
    }
    await shot(id + '-route')
    await click('data')
    assert.equal((await state()).state, 'data')
    await click('close')
    await page.keyboard.press('v')
    await page.waitForFunction(() => window.navigation.inspect().focus > 0.99)
    await shot(id + '-panel')
    await page.keyboard.press('0')
    await page.waitForFunction(() => window.navigation.inspect().open)
    await click('plan')
    assert.equal((await state()).direct, undefined)
    if (id === 'falcon') {
      await page.keyboard.press('4')
      await wait(260)
      assert.equal((await state()).power, false)
      assert.deepEqual(Object.keys((await state()).points).sort(), ['fms-close', 'fms-open'])
      await page.keyboard.press('4')
      await wait(260)
    }
    await click('near')
    await click('next')
    await click('prev')
    await click('close')
    assert.equal((await state()).err, 0)
    console.log(id, 'NAV OK')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
