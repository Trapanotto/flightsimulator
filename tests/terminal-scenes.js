// Local test terrain only. Run with node tests/terminal-scenes.js --profile.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

assert.ok(offline.proxy)
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4761, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'terminal-scenery',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/world/world.js'))
          return (
            "import {replayFetch} from '/tests/route-fixture.js'\n" +
            src.replace('await fetch(url, options)', 'await replayFetch(url, options)')
          )
        if (id.endsWith('/src/main.js'))
          return (
            src.replace(
              'function cameras(aspect, dt) {',
              `function cameras(aspect, dt) {
        if(window.apronCamera){
          const [x,z,height,heading,pitch,tan]=window.apronCamera
          const pos=[x,(world.elevation([x,0,z])?.h??app.flight.ground)+height,z]
          return {cam:{...basis(heading,pitch),pos,tan,aspect},dir:basis(app.flight.heading)}
        }`,
            ) +
            `
        window.terminalSetup=code=>{
          app.place=places.find(t=>t.airport===code)
          app.start=3; app.apron=true; app.reset()
          settings.weather=1; settings.wind=8; settings.sound=false; settings.quality=1
          app.view=0
          window.viewApron([0,-3,5.8,0,0,.41,13.8])
          begin()
        }
        window.viewApron=([a,b,height,yaw,pitch,tan,hour,offset=0,side=0])=>{
          const s=world.runway,gate=apronStart(s.code),f=app.flight
          const [x,z]=localPosition(s,gate.along+side,gate.side+offset)
          f.pos=[x,(world.elevation([x,0,z])?.h??f.ground)+f.spec.clearance,z]
          f.heading=s.heading-Math.PI/2
          window.apronCamera=[...localPosition(s,gate.along+a,gate.side+b),height,f.heading+yaw,pitch,tan]
          settings.hour=hour
        }
        window.terminalState=()=>({
          ready:lights.equipment.lounge.active && lights.equipment.lounge.strip===world.runway,
          code:world.runway.code,reading:lights.equipment.lounge.reading,
          guide:lights.equipment.crew.guide?.mode,state:app.state,err:gl.getError()})
        window.viewSleeve=wind=>{
          const s=world.runway, sock=lights.plan.windsocks[1],gate=apronStart(s.code)
          settings.wind=wind
          window.viewApron([sock.a-gate.along,sock.b-gate.side+14,5.72,0,.02,.31,15.3])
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
  const url = server.resolvedUrls.local[0]
  browser = await chromium.launch({ channel: 'msedge', headless: true, ...offline })
  const p = await browser.newPage({ viewport: { width: 1520, height: 900 }, serviceWorkers: 'block' })
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  p.on('console', (m) => {
    if (/GL_INVALID|INVALID_OPERATION|WebGL:|ERROR: 0:/.test(m.text())) {
      errors.push(m.text())
      console.error(m.text())
    }
  })
  await p.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()))
  await p.goto(url)
  await p.waitForFunction(() => window.terminalSetup)
  await p.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  for (const code of ['LSZS', 'LSZH']) {
    await p.evaluate((code) => window.terminalSetup(code), code)
    await p.waitForFunction(
      () => window.terminalState().state === 'flight' && window.terminalState().ready,
    )
    await p.waitForTimeout(900)
    const shot = async (name, args, guide) => {
      await p.evaluate((a) => window.viewApron(a), args)
      await p.waitForTimeout(480)
      const data = await p.evaluate(() => window.terminalState())
      console.log(name, data)
      assert.equal(data.code, code)
      assert.equal(data.err, 0)
      assert.equal(data.ready, true)
      if (guide) assert.equal(data.guide, guide)
      await p.screenshot({ path: '.playwright/' + code + '-' + name + '.jpg', quality: 95 })
    }
    await shot('hall', [0, -7, 2.1, 0, 0.109, 0.35, 14.6, 0], 'stop')
    await shot('arrival', [-4, 2, 5.2, 0.099, 0.016, 0.395, 18.8, 11, -2], 'right')
    await shot('ramp', [34, 65, 34, -0.19, -0.249, 0.34, 15, 15], 'ahead')
    await shot('night', [-15, 16, 6.7, 0.29, -0.027, 0.38, 22, 6.4, 2], 'left')
    await shot('taxi', [10, 27, 4.3, -0.174, -0.001, 0.349, 19.6, 6], 'ahead')
    await shot('stand', [0, -20, 74, 0, -Math.PI / 2, 0.466, 14])
    for (const strength of [0, 11]) {
      await p.evaluate((speed) => window.viewSleeve(speed), strength)
      await p.waitForTimeout(440)
      assert.equal((await p.evaluate(() => window.terminalState())).err, 0)
      await p.screenshot({ path: '.playwright/' + code + '-wind' + strength + '.jpg', quality: 94 })
    }
    if (code === 'LSZS') {
      await p.keyboard.press('Escape')
      await p.getByText('Zur Flugauswahl', { exact: true }).evaluate((b) => b.click())
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
