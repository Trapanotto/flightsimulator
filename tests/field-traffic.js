import { observer, observePushback, checkDeparture } from './field-observer.js'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const night = process.env.NIGHT === '1'
const server = await createServer({
  server: { host: '127.0.0.1', port: 4612, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'field-traffic-check',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/main.js')) return
        // Accelerate the fixed-step clock, slowing down for the pass.
        // No writes to aircraft, runway reservations or pilot controls.
        const tick = /accumulator \+= dt(?=\r?\n\s*const h = 1 \/ 120)/
        assert.ok(tick.test(source))
        return observer(
          "import {fullPilot} from '/tests/full-pilot.js'\nconst device=fullPilot(true)\n" +
            source
              .replace(
                'f.step(h, control, unattended, ground.h)',
                'f.step(h, device.input(app,control), unattended, ground.h)',
              )
              .replace(
                tick,
                `
        const arrival=app.circuit?.fieldTraffic
        accumulator+=arrival&&Math.abs(arrival.a-arrival.entry)<105&&arrival.reserved?
          Math.min(dt*.7,.04):app.circuit?.finished&&app.walk&&!app.walk.transfer?Math.min(dt*20,.37):app.flight.systems.running&&!app.flight.systems.parking?Math.min(app.flight.onGround?.45:app.flight.pos[1]-ground.h<55?.125:.34,dt*25):dt
        `,
              )
              .replace(
                /reset\(\)\s*requestAnimationFrame\(render\)\s*$/,
                `
          settings.traffic=true
          settings.hour=${night ? 21.75 : 13.75}
          settings.weather=1
          settings.wind=0
          reset()
          window.airport=()=>{
            const c=app.circuit,t=c?.taxi,f=app.flight,ai=c?.fieldTraffic
            return {phase:c?.phase,time:f.time,stand:t?.distance,throttle:f.throttle,walk:app.walk?.kind,transfer:!!app.walk?.transfer,result:c?.result,record:c?.record,contact:f.contact,running:f.systems.running,assist:t?.assist,holding:t?.holding,pending:t?.pending,v:f.speed,
              stage:ai?.stage,a:ai?.a,b:ai?.b,occupied:ai?.reserved,own:c?.strip.relative(f.pos[0],f.pos[2]),audioTarget:sound.traffic?.id,
              err:gl.getError(),crashed:f.crashed}
          }
          requestAnimationFrame(render)`,
              ),
        )
      },
    },
  ],
})
await server.listen()
let browser, p
const errors = []
try {
  browser = await chromium.launchPersistentContext('.playwright/field-traffic-edge', {
    channel: 'msedge',
    headless: true,
    viewport: { width: 1520, height: 950 },
    args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  })
  p = browser.pages()[0]
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.on('console', (m) => {
    if (/GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) errors.push(m.text())
  })
  const shot = (name) =>
    p.screenshot({
      path: '.playwright/e1-' + (night ? 'night' : 'day') + '-' + name + '.jpg',
      quality: 95,
    })
  const key = (k) => p.keyboard.press(k)
  const state = () => p.evaluate(() => window.airport())
  p.setDefaultTimeout(95000)
  await p.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await p.click('#start')
  await p.getByRole('button', { name: /Platzrunde ab Stand E5/ }).click()
  await p.click('#fly')
  await p.waitForSelector('#checklist')
  for (const k of ['1', '2', '3']) await key(k)
  await p.waitForFunction(() => window.airport().running)
  for (const k of ['4', '5', '6', 'f', 'k', '8', 'z']) await key(k)
  await p.waitForFunction(() => window.airport().assist)
  await p.waitForFunction(() => window.airport().holding)
  const hold = await state()
  console.log('E1', hold)
  assert.ok(hold.v < 0.02 && hold.occupied && hold.stage === 'approach')
  await shot('hold')
  await key('z')
  await p.waitForFunction(() => window.airport().pending)
  await p.waitForFunction(() => window.airport().a > 22)
  const overhead = await state()
  assert.ok(overhead.holding && overhead.pending && overhead.occupied && overhead.v < 0.02)
  assert.equal(overhead.audioTarget, 'arrival-LSZH')
  await shot('arrival')
  await key('c')
  await key('c')
  await p.waitForFunction(() => window.airport().a > 42)
  await shot('arrival-exterior')
  await key('c')
  await p.waitForFunction(() => window.airport().stage === 'rollout')
  await key('m')
  await p.waitForTimeout(290)
  await shot('map')
  await p.waitForFunction(() => window.airport().stage === 'exit')
  const exiting = await state()
  assert.ok(exiting.holding && exiting.occupied && exiting.v < 0.02)
  await p.waitForFunction(() => !window.airport().occupied)
  const clear = await state()
  console.log('E3', clear)
  assert.ok(clear.b < -70 && clear.own.side < -48)
  await shot('clear')
  await p.waitForFunction(() => window.airport().phase === 'departure')
  const start = await state()
  assert.ok(!start.crashed && start.own.inside && Math.abs(start.own.side) < 1)
  assert.equal(start.err, 0)
  assert.deepEqual(errors, [])
  console.log('16', start)
  await key('m')
  await p.waitForFunction(() => window.airport().phase === 'inbound', null, { timeout: 170000 })
  await p.waitForFunction(() => window.airport().v < 10.1)
  await key('z')
  await p.waitForFunction(() => window.airport().assist)
  await key('c')
  await key('c')
  await observePushback(p, shot)
  await key('m')
  await shot('return-chart')
  await key('m')
  await p.waitForFunction(
    () =>
      window.airport().phase === 'parking' &&
      window.airport().v < 0.04 &&
      window.airport().throttle < 0.01,
  )
  await shot('park')
  await key('c')
  for (const k of ['8', '4', '3', '2', '1']) await key(k)
  await p.getByText('Zurück am Stand E5', { exact: true }).waitFor()
  await shot('result')
  const end = await state()
  assert.ok(
    end.result.success &&
      end.record.parking < 3 &&
      end.record.airborne > 200 &&
      end.phase === 'complete',
  )
  await p.getByRole('button', { name: 'Zum Rundgang' }).click()
  await p.waitForFunction(() => window.airport().walk === 'walk' && !window.airport().transfer)
  await p.evaluate(() => {
    window.trackFlight = 'arrival'
  })
  await p.waitForTimeout(390)
  await shot('docked')
  await checkDeparture(p, shot, 'e1', night, end.record)
  assert.deepEqual(errors, [])
} catch (e) {
  console.log(errors, await p?.evaluate(() => [window.airport?.(), window.fieldStatus?.()]))
  await p?.screenshot({ path: '.playwright/e1-failed.jpg' })
  throw e
} finally {
  await browser?.close()
  await server.close()
}
