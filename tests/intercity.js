import { offline, cached } from './offline.js'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const replay = process.argv.includes('--profile')
const career = replay && process.argv.includes('--career')
const faults = replay && process.argv.includes('--faults')
const delay = replay && (faults || process.argv.includes('--delay'))
const prefix = faults
  ? 'journey-outages'
  : delay
    ? 'journey-delay'
    : replay
      ? 'journey-profile'
      : 'journey'
if (replay) assert.ok(cached && offline.proxy)
const port = delay ? 4653 : 4652
const server = await createServer({
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'intercity',
      enforce: 'pre',
      transform(src, id) {
        if (replay && id.endsWith('/src/world/world.js')) {
          assert.ok(src.includes('await fetch(url,'))
          return (
            "import {replayFetch} from '/tests/route-fixture.js'\n" +
            src
              .replace('await fetch(url,', 'await replayFetch(url,')
              .replace('const streamOptions = {}', 'const streamOptions = { rate: 20000 }')
          )
        }
        if (!id.endsWith('/src/main.js')) return
        const tick = /accumulator \+= dt(?=\r?\n\s*const h = 1 \/ 120)/
        assert.ok(tick.test(src) && src.includes('f.step(h, control, unattended, ground.h)'))
        return (
          "import {gaps,simulateLink,verticalStep} from '/tests/interruptions.js'\nimport {journeyInput} from '/tests/voyage-pilot.js'\nconst peaks=[],minima=[]\n" +
          src
            .replace(
              '  simulate(dt, ts)',
              faults ? '  simulateLink(app)\n  simulate(dt, ts)' : '  simulate(dt, ts)',
            )
            .replace(
              'f.step(h, control, unattended, ground.h)',
              `const beforeStep=f.pos[1]
 f.step(h,journeyInput(app,control),unattended,ground.h)
 verticalStep(beforeStep,f)
 if(!f.onGround&&app.plan){
   const i=app.circuit.index
   peaks[i]=Math.max(peaks[i]??0,ground.h)
   minima[i]=Math.min(minima[i]??1e6,f.pos[1]-ground.h)
 }`,
            )
            .replace(
              tick,
              `const rest=app.circuit?.guidance(f).remaining
 const dt2=f.onGround?.34:rest<1300?.082:rest<6300?.24:rest<18000?.76:f.pos[1]-ground.h<160?.19:2.25
 accumulator += !app.walk&&f.systems.running&&!f.systems.parking?Math.min(dt*120,dt2):dt`,
            ) +
          `
 window.delayThreshold = ${delay}
window.arrivalReady=()=>!incompleteApproach(app.circuit,app.flight,world.elevation(app.flight.pos),world)
window.inspection=()=>{
  const f=app.flight,c=app.circuit
  return {state:app.state,phase:c?.phase,leg:c?.index,strip:world.runway.code,
    status:c?.trafficStatus,network:world.stream.stats(),outages:gaps,coverage:world.arrival?world.coverage(world.arrival):null,
    loaded:world.loaded,failed:world.failed,complete:c?.finished,position:world.grid.geo(f.pos),tile:app.lod,contact:f.touchdown,cachedOnly:${cached},
    distance:f.distance,time:f.time,speed:f.speed,height:f.pos[1],ground:f.ground,
    hold:c?.taxi?.holding,assist:c?.taxi?.assist,stand:c?.taxi?.distance,loc:c?.strip.relative(f.pos[0],f.pos[2]),
    result:c?.result,record:c?.record,peaks,minima,err:gl.getError()}
 }`
        )
      },
    },
  ],
})
await server.listen()
if (replay) console.log('Offline-Profil mit vereinfachten Flugplätzen und Testtexturen')
else if (cached) console.log('Nur lokaler Browsercache, externe Verbindungen gesperrt.')
const browser = await chromium.launchPersistentContext(replay ? '' : '.playwright/journey-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1360, height: 824 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  ...offline,
})
if (replay) {
  await browser.route('**/*', (r) =>
    new URL(r.request().url()).origin === 'http://127.0.0.1:' + port ? r.continue() : r.abort(),
  )
}
const p = browser.pages()[0],
  errors = []
p.on('pageerror', (e) => {
  console.log(e.message)
  errors.push(e.message)
})
p.on('console', (m) => {
  if (/WebGL:|GL_INVALID|INVALID_OPERATION/.test(m.text())) errors.push(m.text())
})
let bytes = 0
const cdp = await browser.newCDPSession(p)
await cdp.send('Network.enable')
cdp.on('Network.loadingFinished', (e) => {
  bytes += e.encodedDataLength
})
const read = () => p.evaluate(() => window.inspection())
const shot = (n) => p.screenshot({ path: '.playwright/' + prefix + '-' + n + '.jpg', quality: 94 })
const key = (k) => p.keyboard.press(k)
p.setDefaultTimeout(90000)
async function reach(condition) {
  const until = Date.now() + 170000
  let t
  while (true) {
    t = await read()
    if (t.network.blocked) throw Error('Geodienst gesperrt, Abbruch')
    assert.notEqual(t.phase, 'outside', 'Aufsetzen ausserhalb der Zielpiste')
    if (['ended', 'impact'].includes(t.state) || condition(t)) break
    assert.ok(Date.now() < until, 'Flugabschnitt nicht erreicht: ' + JSON.stringify(t))
    await p.waitForTimeout(65)
  }
  console.log(
    t.phase,
    t.leg,
    Math.round(t.distance),
    Math.round(t.height),
    Math.round(t.ground),
    t.strip,
  )
  assert.equal(t.err, 0)
  assert.ok(!['ended', 'impact'].includes(t.state))
  return t
}
try {
  if (career)
    await p.addInitScript(() => {
      const triple = { best: 95, last: 95, flights: 1 }
      localStorage.setItem(
        'trapanotto-career-v1',
        JSON.stringify({ licence: triple, valley: triple, dusk: triple }),
      )
    })
  await p.goto(server.resolvedUrls.local[0])
  await p.waitForSelector('#load', { state: 'hidden' })
  if (replay)
    await p.evaluate(() => {
      const label = document.createElement('div')
      label.textContent = 'TESTFLUG  ·  VEREINFACHTES GELÄNDE'
      label.style.cssText =
        'position:fixed;bottom:4px;left:50%;transform:translateX(-50%);padding:4px 8px;font:11px sans-serif;background:#222;color:white;z-index:9999;pointer-events:none'
      document.body.append(label)
    })
  await p.evaluate(() => localStorage.removeItem('alpine-route-v1'))
  if (career) {
    await p.click('#career')
    await p.locator('.duty').filter({ hasText: 'Alpenkurier' }).click()
    await p.click('.briefing .primary')
  } else {
    await p.click('#planner')
    await p.selectOption('#launchAt', '4')
    await p.click('#usePlan')
    await p.click('#fly')
  }
  await p.waitForSelector('#checklist')
  await key('1')
  await key('2')
  await key('3')
  await p.waitForTimeout(4000)
  for (const k of ['4', '5', '6', 'f', '8', 'k', 'c', 'c', 'z']) await key(k)
  await reach((t) => t.hold)
  await shot('hold')
  if (faults) {
    await key('F8')
    await p.locator('.link-chart').waitFor()
    await p.getByRole('checkbox', { name: 'Daten sparen' }).check()
    assert.ok((await read()).network.paced)
    await p.getByRole('checkbox', { name: 'Daten sparen' }).uncheck()
    await shot('zurich')
    await p.keyboard.press('Escape')
  }
  await key('z')
  await reach((t) => t.leg > 0)
  await key('m')
  for (const i of [2, 4, 6, 8, 10, 11]) {
    await reach((t) => t.leg >= i)
    if (i === 4) {
      await key('y')
      await p.waitForSelector('#usePlan')
      await p.waitForTimeout(1200)
      await shot('map')
      await p.click('#usePlan')
    }
    await shot('point-' + i)
  }
  let waitPoint
  if (delay) {
    await p.getByText(/Gelände im Anflug noch zu grob/).waitFor({ timeout: 30000 })
    waitPoint = await read()
    assert.equal(waitPoint.state, 'paused')
    assert.ok(!waitPoint.contact && waitPoint.loc.along < -1500)
    await shot('wait')
    await p.getByRole('button', { name: 'Geodaten · F8' }).click()
    await p.getByText('Gelände im Anflug unvollständig', { exact: false }).waitFor({ timeout: 7000 })
    await shot('missing')
    await p.evaluate(() => {
      window.delayThreshold = false
      window.releaseThreshold()
    })
    await p.waitForFunction(() => window.arrivalReady(), null, { timeout: 10000 })
    await p.getByText('Piste und Anflug vollständig', { exact: false }).waitFor({ timeout: 9000 })
    await shot('complete')
    await p.keyboard.press('Escape')
    const after = await read()
    assert.equal(waitPoint.time, after.time)
    assert.equal(waitPoint.height, after.height)
    assert.deepEqual(waitPoint.position, after.position)
    console.log('Unterbrochener Anflug', waitPoint.loc.along, waitPoint.height, after.height)
    await p.getByRole('button', { name: 'Weiterfliegen' }).click()
  }
  await reach((t) => t.loc.along > -1100)
  await shot('final')
  await reach((t) => t.speed < 9.8 && t.contact)
  assert.equal((await read()).phase, 'inbound')
  await key('z')
  await reach((t) => t.hold)
  await shot('crossing')
  if (faults) {
    await key('F8')
    await p.locator('.link-chart').waitFor()
    await shot('samedan')
    await p.getByRole('button', { name: 'Zurück', exact: true }).last().click()
  }
  await key('z')
  await reach((t) => t.stand < 2 && t.speed < 0.4 && !t.assist)
  for (const k of ['8', '4', '3', '2', '1']) await key(k)
  await p.getByText('Ankunft in Samedan').waitFor()
  if (career) {
    assert.match(await p.innerText('.award-line'), /Punkte/)
    assert.ok(
      await p.evaluate(() => JSON.parse(localStorage.getItem('trapanotto-career-v1')).summit?.best > 0),
    )
  }
  await shot('result')
  const data = await read()
  assert.equal(data.strip, 'LSZS')
  assert.ok(data.record?.parking < 2 && data.record.total > 200000)
  assert.equal(data.record.visited, data.record.fixes)
  assert.deepEqual(
    data.record.traffic.map((p) => p.code),
    ['LSZH', 'LSZS'],
  )
  for (const r of data.record.traffic) assert.ok(r.movements >= 2 && r.holds >= 1 && r.wait > 0)
  if (faults) {
    console.log('Unterbrechungen', data.outages)
    for (const q of data.outages) assert.ok(q.end && q.dt > 0 && q.requests > 0 && q.maxJump < 0.25)
    assert.ok(data.coverage.ready && waitPoint && !waitPoint.coverage.ready)
  }
  assert.deepEqual(errors, [])
  if (replay) assert.ok(data.loaded > 0 && !data.failed)
  writeFileSync(
    '.playwright/' + prefix + '.json',
    JSON.stringify(
      {
        mode: replay ? 'profile-mesh-flat-airports' : cached ? 'cache' : 'network',
        ...data,
        bytes,
        waitPoint,
      },
      null,
      2,
    ),
  )
  console.log('Ankunft', data.record, bytes)
  await p.getByText('Zur Flugauswahl').click()
  await p.click('#planner')
  await p.getByRole('button', { name: 'Flugbuch' }).click()
  assert.match(await p.locator('.trip-record').first().innerText(), /LSZH → LSZS/)
  await shot('log')
} catch (e) {
  await shot('error')
  console.log(await read())
  throw e
} finally {
  await browser.close()
  await server.close()
}
