import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
// Observation only. The test flies using the same keyboard handlers as a human.
const observe = `
const readings=[]
window.recordings=readings
window.current=()=>{
 const f=app.flight, d=f.attitude??basis(f.heading,f.pitch,f.roll)
 return { id:f.spec.id,mode:app.state,assist:settings.assist,time:f.time,roll:f.rollRate,pitch:f.pitchRate,yaw:f.yawRate,
   speed:f.speed,alt:f.pos[1],load:f.load,beta:f.beta,up:d.u[1],forward:d.f[1],stalled:f.stall,manual:!!f.dynamics,crash:f.crashed}
}
`
const server = await createServer({
  server: { host: '127.0.0.1', port: 4510, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'observe-manual-flight',
      enforce: 'pre',
      transform(src, id) {
        if (!id.endsWith('/src/main.js')) return
        return (
          src.replace(
            '  simulate(dt, ts)',
            '  simulate(dt, ts)\n  if(app.state==="flight")readings.push(window.current())',
          ) + observe
        )
      },
    },
  ],
})
await server.listen()
const context = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  viewport: { width: 1512, height: 900 },
})
const p = context.pages()[0],
  errors = []
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e)
})
p.on('console', (m) => {
  if (/CONTEXT_LOST|GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) errors.push(m.text())
})
const key = (k) => p.keyboard.press(k)
const phase = (fn) => p.waitForFunction(fn, undefined, { timeout: 20000 })
const shot = (n) => p.screenshot({ path: '.playwright/extra-' + n + '.jpg', quality: 96 })
const current = () => p.evaluate(() => window.current())
try {
  await p.goto(server.resolvedUrls.local[0])
  await p.waitForSelector('#load', { state: 'hidden' })
  await p.waitForFunction(() => !!window.current)
  await p.locator('.aircraft-option').nth(8).click()
  await p.click('#fly')
  await phase(() => window.current().mode === 'flight')
  assert.equal((await current()).id, 'extra')
  if ((await current()).assist) await key('l')
  await phase(() => window.current().manual)
  await p.waitForTimeout(2200)
  await p.keyboard.down('ArrowRight')
  await phase(() => window.current().up < -0.955)
  await shot('roll-manual')
  await phase(() => window.current().up > 0.9)
  await p.keyboard.up('ArrowRight')
  console.log('Roll', await current())
  await key('Escape')
  await p.getByText('Flug neu starten', { exact: true }).click()
  await phase(() => window.current().mode === 'flight' && window.current().manual)
  await key('c')
  const altitude = (await current()).alt
  await p.keyboard.down('w')
  await p.keyboard.down('ArrowDown')
  await phase(() => window.current().forward > 0.96)
  await phase(() => window.current().up < -0.993)
  const top = await current()
  await shot('loop-manual')
  await phase(() => window.current().forward < -0.96)
  await phase(() => window.current().up > 0.965)
  await p.keyboard.up('ArrowDown')
  await p.keyboard.up('w')
  const end = await current()
  const log = await p.evaluate(() => window.recordings)
  const summary = {
    frames: log.length,
    peakRoll: Math.max(...log.map((x) => (x.roll * 180) / Math.PI)),
    height: top.alt - altitude,
    top,
    end,
    errors,
  }
  writeFileSync('.playwright/extra-manual.json', JSON.stringify(summary, null, 2))
  console.log(summary)
  assert.ok(summary.peakRoll > 165 && summary.height > 100)
  assert.ok(log.every((x) => Number.isFinite(x.load) && !x.crash))
  assert.deepEqual(errors, [])
} finally {
  await context.close()
  await server.close()
}
