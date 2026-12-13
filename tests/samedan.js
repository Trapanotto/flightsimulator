import { observer, observePushback, checkDeparture } from './field-observer.js'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const weather = Number(process.env.WET ?? 0) ? 3 : 1
const night = process.env.NIGHT === '1'
const name = night ? 'night' : weather === 3 ? 'rain' : 'day'
const server = await createServer({
  server: { host: '127.0.0.1', port: 4530, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'samedan-flight',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/main.js')) return
        const input = 'f.step(h, control, unattended, ground.h)'
        const tick = /accumulator \+= dt(?=\r?\n\s*const h = 1 \/ 120)/
        assert.ok(tick.test(source) && source.includes(input))
        return observer(
          "import { samedanPilot } from '/tests/samedan-pilot.js'\nconst clearance=Array(6).fill(Infinity), peaks=Array(6).fill(0), device=samedanPilot()\n" +
            source
              .replace(
                input,
                'f.step(h,device.input(app,control),unattended,ground.h); if(!f.onGround && app.circuit){const i=app.circuit.index;clearance[i]=Math.min(clearance[i],f.pos[1]-ground.h);peaks[i]=Math.max(peaks[i],ground.h)}',
              )
              .replace(
                tick,
                'accumulator += app.circuit?.finished&&app.walk&&!app.walk.transfer ? Math.min(dt*20,.37) : app.circuit?.full && app.flight.systems.running && !app.flight.systems.parking && !app.walk ? (app.circuit?.fieldTraffic?.reserved && Math.abs(app.circuit.fieldTraffic.a-app.circuit.fieldTraffic.entry)<64 ? Math.min(dt*.7,.044) : Math.min(dt * (app.flight.onGround?20:10),app.flight.onGround?.36:app.flight.pos[1]-ground.h<55?.125:.34)) : dt',
              )
              .replace(
                /reset\(\)\s*requestAnimationFrame\(render\)\s*$/,
                `
     settings.traffic=true
     settings.weather=${weather}
     settings.hour=${night ? 21.75 : weather === 3 ? 17.4 : 13.75}
     settings.wind=0
     reset()
     window.training=()=>{
       const f=app.flight,c=app.circuit
       return {state:app.state,phase:c?.phase,index:c?.index,
         t:f.time,d:f.distance,v:f.speed,throttle:f.throttle,contact:f.contact,pos:f.pos,
         record:c?.record,result:c?.result,stand:c?.taxi?.distance,
         audioTarget:sound.traffic?.id,traffic:c?.fieldTraffic&&{stage:c.fieldTraffic.stage, a:c.fieldTraffic.a,b:c.fieldTraffic.b,v:c.fieldTraffic.speed,reserved:c.fieldTraffic.reserved,pending:c.taxi?.pending},
         clearance,peaks,loc:c?.strip.relative(f.pos[0],f.pos[2]),ground:f.ground,height:f.pos[1],halt:c?.taxi?.halt,holding:c?.taxi?.holding,assist:c?.taxi?.assist,yaw:f.systems.yaw,
         walk:app.walk?.kind,transfer:!!app.walk?.transfer,
         err:gl.getError(),...device.metrics()}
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
const shot = (s) => p.screenshot({ path: '.playwright/s5-' + name + '-' + s + '.jpg', quality: 95 })
try {
  browser = await chromium.launchPersistentContext('.playwright/samedan-s5-profile', {
    channel: 'msedge',
    headless: true,
    viewport: { width: 1520, height: 950 },
    args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  })
  p = browser.pages()[0]
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e)
  })
  p.on('console', (m) => {
    if (/GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) errors.push(m.text())
  })
  p.setDefaultTimeout(60000)
  const key = (k) => p.keyboard.press(k),
    wait = (n) => p.waitForTimeout(n)
  const state = () => p.evaluate(() => window.training())
  const phase = async (value) => {
    await p.waitForFunction(
      (s) => ['impact', 'ended'].includes(window.training().state) || window.training().phase === s,
      value,
      { timeout: 115000 },
    )
    const q = await state()
    console.log(value, q.t.toFixed(1), q.d.toFixed(1), q.stages)
    assert.equal(q.phase, value, JSON.stringify(q))
  }

  await p.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await p.click('#start')
  await shot('options')
  await p.getByRole('button', { name: /Platzrunde ab Stand S5/ }).click()
  assert.equal(await p.locator('#position').innerText(), 'Platzrunde S5')
  await p.click('#fly')
  await p.waitForSelector('#checklist')
  await phase('outbound')
  await key('u')
  await p.waitForFunction(() => {
    const q = window.training()
    return q.walk === 'walk' && !q.transfer
  })
  await shot('walk')
  await key('u')
  await p.waitForSelector('#checklist')
  for (const k of ['1', '2', '3']) await key(k)
  await p
    .getByText('Avionik einschalten', { exact: true })
    .locator('..')
    .and(p.locator('.current'))
    .waitFor()
  for (const k of ['4', '5', '6', 'f', '7', 'k', 'v']) await key(k)
  await wait(1100)
  await shot('chart')
  await key('j')
  await p.locator('#course').waitFor({ state: 'hidden' })
  await key('j')
  await key('m')
  await key('v')
  await key('8')
  await key('z')
  await p.waitForFunction(() => window.training().assist)
  await wait(1050)
  await shot('turn')
  await key('c')
  await key('c')
  await p.waitForFunction(() => window.training().d > 35)
  await shot('taxi')
  await key('m')
  await key('c')
  await p.waitForFunction(() => window.training().holding, undefined, { timeout: 100000 })
  assert.ok((await state()).v < 0.02)
  await wait(320)
  await key('k')
  await p.getByText('Zur Piste 03', { exact: true }).waitFor()
  await shot('hold')
  await key('k')
  assert.equal((await state()).halt, 'P')
  await key('z')
  await phase('flying')
  await p.waitForFunction(() => window.training().index === 2, undefined, { timeout: 100000 })
  await shot('downwind')
  await key('c')
  await key('c')
  await p.waitForFunction(() => window.training().loc?.along < 920)
  await shot('valley')
  await key('c')
  await p.waitForFunction(() => window.training().index === 5, undefined, { timeout: 100000 })
  await shot('final')
  await p.waitForFunction(() => window.training().loc?.along > -1170)
  await shot('short-final')
  await phase('inbound')
  await p.waitForFunction(() => window.training().v < 10.1)
  await key('z')
  await p.waitForFunction(() => window.training().assist)
  await key('k')
  await p.getByText('Zurück zum Stand', { exact: true }).waitFor()
  await shot('landed')
  await key('k')
  await key('c')
  await key('c')
  await p.waitForFunction(() => window.training().holding, undefined, { timeout: 130000 })
  const crossing = await state()
  assert.ok(crossing.v < 0.02 && crossing.halt === 'S2')
  assert.ok(
    crossing.traffic.reserved && crossing.traffic.stage === 'approach',
    JSON.stringify(crossing),
  )
  await shot('crossing')
  await key('k')
  await p.getByText('Piste 03 nach P queren', { exact: true }).waitFor()
  await key('m')
  await wait(250)
  await shot('crossing-map')
  await key('m')
  await key('k')
  await key('z')
  await p.waitForFunction(() => window.training().traffic?.pending)
  await p.waitForFunction(() => window.training().traffic?.a >= 328)
  const pass = await state()
  assert.ok(pass.traffic.stage === 'rollout' && pass.traffic.pending && pass.holding && pass.v < 0.02)
  assert.equal(pass.audioTarget, 'arrival-LSZS')
  await shot('arrival')
  await p.waitForFunction(() => window.training().traffic?.stage === 'exit')
  const exit = await state()
  assert.ok(exit.traffic.reserved && exit.holding && exit.v < 0.02)
  await p.waitForFunction(() => !window.training().traffic?.reserved)
  const clear = await state()
  assert.ok(clear.traffic.b > 44 && Math.abs(clear.loc.side) > 38)
  await shot('free')
  await observePushback(p, shot)
  console.log(
    'S2',
    JSON.stringify({
      pass: pass.traffic,
      exit: exit.traffic,
      clear: clear.traffic,
      wait: clear.t - crossing.t,
    }),
  )
  await p.waitForFunction(() => window.training().stand < 70)
  await shot('return')
  await key('m')
  await wait(270)
  await shot('return-chart')
  await key('m')
  await phase('parking')
  await p.waitForFunction(() => {
    const q = window.training()
    return q.v < 0.04 && q.throttle < 0.01
  })
  await wait(250)
  await shot('park')
  await key('c')
  for (const k of ['8', '4', '3', '2', '1']) await key(k)
  await p.getByText('Zurück am Stand S5', { exact: true }).waitFor()
  await shot('result')
  const end = await state()
  console.log(JSON.stringify(end))
  assert.ok(
    end.result.success &&
      end.record.total > 18000 &&
      end.record.parking < 1 &&
      end.record.airborne > 280 &&
      end.phase === 'complete',
  )
  assert.ok(end.maxOut < 2 && end.maxIn < 6)
  assert.deepEqual(
    end.stages.filter((s) => s.startsWith('flying')),
    Array.from({ length: 6 }, (_, i) => 'flying' + i),
  )
  assert.equal(end.err, 0)
  assert.ok(Math.min(...end.clearance.slice(1, 5)) > 70)
  assert.ok(end.peaks[2] > 1900)
  await p.getByRole('button', { name: 'Zum Rundgang' }).click()
  await p.waitForFunction(() => {
    const q = window.training()
    return q.walk === 'walk' && !q.transfer
  })
  await shot('complete')
  await checkDeparture(p, shot, 's5', night, end.record)
  assert.deepEqual(errors, [])
  writeFileSync('.playwright/samedan-' + name + '.json', JSON.stringify(end, null, 2))
} catch (e) {
  console.log(
    errors,
    await p?.evaluate(() => [window.training?.(), window.fieldStatus?.(), window.fieldTrace?.()]),
  )
  if (p) await shot('failed')
  throw e
} finally {
  await browser?.close()
  await server.close()
}
