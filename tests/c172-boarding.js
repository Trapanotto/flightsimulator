import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync } from 'node:fs'

mkdirSync('.playwright', { recursive: true })
const observer = `
window.boardingView=()=>{
 const f=app.flight,p=app.walk
 return {mode:app.state,kind:p?.kind??'seat',moving:!!p?.transfer,
  inside:!!f.cabinView,hatch:f.hatch??0,
  position:p?.pos,eye:p?.eye,pan:yaw,tilt,
  id:f.spec.id,engine:f.systems.engine,tx:cockpit.texWidth,gl:gl.getError()}
}`
const server = await createServer({
  server: { host: '127.0.0.1', port: 4611, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'observe-boarding',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/main.js')) return src + observer
      },
    },
  ],
})
await server.listen()
const context = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1560, height: 960 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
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
const state = () => p.evaluate(() => window.boardingView())
const wait = (d) => p.waitForTimeout(d),
  key = (k) => p.keyboard.press(k)
const here = async (kind) =>
  p.waitForFunction(
    (k) => {
      const v = window.boardingView()
      return v.mode === 'flight' && v.kind === k && !v.moving
    },
    kind,
    { timeout: 18000 },
  )
const hold = async (k, t) => {
  await p.keyboard.down(k)
  await wait(t)
  await p.keyboard.up(k)
}
async function check(i) {
  const sport = i === 1,
    tag = sport ? 'c172' : 'tbm'
  const photo = async (name) => {
    const v = await state()
    assert.equal(v.gl, 0)
    if (v.mode !== 'flight') throw Error(JSON.stringify(v))
    await p.screenshot({ path: '.playwright/' + tag + '-boarding-' + name + '.jpg', quality: 96 })
  }
  if (sport) {
    await p.click('#fleet')
    await p.locator('dialog .aircraft-option').nth(i).click()
    await p.click('#start')
    await p.getByRole('button', { name: /Kaltstart/ }).click()
  } else {
    await key('Escape')
    await p.getByRole('button', { name: 'Zur Flugauswahl' }).click()
    await p.click('#fleet')
    await p.locator('dialog .aircraft-option').first().click()
  }
  await p.click('#fly')
  await here('seat')
  await p.waitForSelector('#checklist')
  await key('h')
  await wait(700)
  await photo('seat')
  await key('v')
  await wait(660)
  await key('u')
  await wait(sport ? 910 : 1490)
  await photo('exit')
  await here('walk')
  assert.ok((await state()).hatch > 0.99)
  await key('h')
  await wait(3100)
  await photo('open')
  if (sport) {
    await hold('s', 540)
    await hold('d', 900)
    await hold('ArrowLeft', 203)
    await photo('quarter')
    await hold('ArrowRight', 203)
    await hold('a', 900)
    await hold('w', 540)
  }
  await key('e')
  await wait(1650)
  assert.ok((await state()).hatch === 0)
  await photo('shut')
  await key('e')
  await wait(1650)
  await hold('w', 370)
  await photo('close')
  await key('i')
  await wait(1250)
  await photo('threshold')
  await here('cabin')
  await key('h')
  await wait(3100)
  assert.equal((await state()).hatch, 0)
  assert.equal((await state()).tx, sport ? 2200 : 1440)
  await photo('aisle')
  console.log(tag, 'Aisle', await state())
  await hold('w', sport ? 670 : 1170)
  await photo('front')
  await hold('ArrowRight', 1650)
  await hold('ArrowDown', 190)
  await photo('rear')
  await key('i')
  await here('seat')
  await key('1')
  await key('2')
  await key('3')
  await p.waitForFunction(() => window.boardingView().engine === 'running')
  await key('4')
  await key('7')
  await key('i')
  await here('cabin')
  await key('h')
  await wait(2950)
  await photo('powered')
  await hold('w', sport ? 885 : 1740)
  await photo('powered-front')
  await key('i')
  await here('seat')
  await key('Shift+u')
  await here('walk')
  await key('u')
  await here('seat')
  assert.equal((await state()).hatch, 0)
  assert.equal((await state()).engine, 'off')
  console.log(tag, 'OK')
}
try {
  await p.goto(server.resolvedUrls.local[0])
  await p.waitForSelector('#load', { state: 'hidden' })
  await check(1)
  await check(0)
  assert.deepEqual(errors, [])
} finally {
  await context.close()
  await server.close()
}
