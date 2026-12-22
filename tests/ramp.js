import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { apronStart } from '../src/world/apron.js'
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  cacheDir: 'node_modules/.vite-ramp',
  server: { host: '127.0.0.1', port: 4296, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'ramp',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/main.js')) return
        if (process.env.TAXI) {
          const signature = 'f.step(h, control, unattended, ground.h)'
          const clock = /accumulator \+= dt(?=\r?\n\s*const h = 1 \/ 120)/
          assert.ok(source.includes(signature) && clock.test(source))
          source =
            "import {taxiPilot} from '/tests/taxi-pilot.js'\n" +
            source
              .replace(clock, 'accumulator += window.taxiInputDriver ? Math.min(dt*22,.32) : dt')
              .replace(
                signature,
                `
             if(window.taxiInputDriver){
              const taxi=window.taxiInputDriver(f,control)
              f.step(h,taxi.control,unattended,ground.h)
              if(taxi.done){
                window.taxiInputDriver=null
                window.deviation=taxi.worst
              }
             }else ` + signature,
              ) +
            `
             window.startTaxi=()=>{window.taxiInputDriver=taxiPilot(world.runway)}`
        }
        return (
          source +
          `
    window.atStand=()=>{
     const f=app.flight,r=world.runway
     return {...r.relative(f.pos[0],f.pos[2]),ground:f.onGround,brake:f.systems.parking,
       rpm:f.systems.tbm.rpm,engine:f.systems.engine,code:r.code,v:f.speed,
       view:app.view,distance:f.distance,heading:f.heading-r.heading,gl:gl.getError()}
    }`
        )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
try {
  for (const [airport, code] of [
    ['Zürich', 'LSZH'],
    ['Samedan', 'LSZS'],
  ]) {
    const p = await browser.newPage({ viewport: { width: 1520, height: 950 } })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (/GL_INVALID|WebGL:|INVALID_OPERATION/.test(m.text())) errors.push(m.text())
    })
    const shot = (n) =>
      p.screenshot({ path: '.playwright/stand-' + code + '-' + n + '.jpg', quality: 95 })
    const press = (k) => p.keyboard.press(k)
    const wait = (t) => p.waitForTimeout(t)
    const read = () => p.evaluate(() => window.atStand())
    await p.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await p.click('#start')
    await p.getByRole('button', { name: new RegExp('^Vorfeld ' + airport) }).click()
    assert.equal(await p.locator('#position').innerText(), 'Vorfeld')
    assert.equal(await p.locator('.departure-list .chosen strong').innerText(), airport)
    await p.click('#fly')
    await p.waitForSelector('#checklist')
    await wait(1200)
    const a = await read(),
      stand = apronStart(code)
    assert.equal(a.code, code)
    assert.ok(a.brake && a.ground && !a.rpm && a.view === 1 && a.engine === 'off')
    assert.ok(!a.inside && Math.hypot(a.along - stand.along, a.side - stand.side) < 0.05)
    assert.ok(Math.cos(a.heading - stand.turn) > 0.999999)
    await press('u')
    await wait(5700)
    await shot('walk')
    await press('u')
    await p.waitForSelector('#checklist')
    for (const k of ['1', '2', '3']) await press(k)
    await p.waitForFunction(() => window.atStand().engine === 'running')
    for (const k of ['4', '5', '7', 'k', '8']) await press(k)
    await p.keyboard.down('w')
    await wait(905)
    await p.keyboard.up('w')
    await wait(2430)
    const b = await read()
    assert.ok(!b.brake && b.ground && b.rpm > 1000 && b.v > 1)
    assert.ok(b.side > a.side + 1)
    await shot('taxi')
    await p.keyboard.down('s')
    await p.keyboard.down('b')
    await wait(1600)
    await p.keyboard.up('s')
    await p.keyboard.up('b')
    if (process.env.TAXI) {
      await p.evaluate(() => window.startTaxi())
      await p.waitForFunction(() => window.deviation !== undefined, undefined, { timeout: 105000 })
      const alignment = await read(),
        deviation = await p.evaluate(() => window.deviation)
      await shot('lineup')
      assert.ok(alignment.ground && alignment.inside && Math.abs(alignment.side) < 0.3)
      assert.ok(deviation < 2 && Math.cos(alignment.heading) > 0.999)
      console.log(
        airport,
        ' · Rollweg',
        alignment.distance.toFixed(1),
        'm, maximale Abweichung vom Testpfad',
        deviation.toFixed(2),
        'm',
      )
    }
    await press('8')
    await press('3')
    await wait(1000)
    const c = await read()
    assert.ok(c.brake && c.ground && c.v < 0.1 && c.engine === 'off')
    assert.deepEqual([a.gl, b.gl, c.gl], [0, 0, 0])
    assert.deepEqual(errors, [])
    console.log(
      airport,
      ' · Vorfeld, Ausstieg, Kaltstart, Rollen und Abstellen',
      a.side.toFixed(1),
      b.side.toFixed(1),
    )
    await p.close()
  }
} finally {
  await browser.close()
  await server.close()
}
