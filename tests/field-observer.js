import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

// Vite-only test fixture. During the walk the camera can observe the AI
// from beside the runway. It reads world coordinates but never writes them.
export function observer(source) {
  const mark = 'app.circuit?.update(f, settings.traffic)'
  const before = 'world.select(cam, settings.quality, ground)'
  assert.ok(source.includes(mark) && source.includes(before))
  return (
    `
 const recordAirfield=[]
 window.fieldTrace=()=>recordAirfield
 window.fieldStatus=()=>{
   const t=app.circuit?.fieldTraffic
   if(!t)return {}
   const snapshot=a=>({id:a.spec.reg,stage:a.stage,stand:a.stand,parked:a.parked,a:a.a,b:a.b,v:a.speed,h:a.agl,gear:a.gear})
   return {time:app.flight.time,arrival:snapshot(t),departure:snapshot(t.departure),err:gl.getError()}
 }
 let lastEvent=''
 ` +
    source
      .replace(
        mark,
        mark +
          `
 if(app.circuit?.fieldTraffic){
   const ai=app.circuit.fieldTraffic,d=ai.departure
   const change=ai.stage+'-'+d.stage+'-'+ai.parked
   if(change!==lastEvent){
     lastEvent=change
     recordAirfield.push(window.fieldStatus())
   }
 }
 `,
      )
      .replace(
        before,
        `
 if(window.trackFlight){
    const ai=app.circuit.fieldTraffic
    const target=window.trackFlight==='arrival'?ai:ai.departure
    const [x,z]=localPosition(ai.strip,target.a,target.b)
    const y=(world.elevation([x,0,z])?.h??ground)+target.agl+target.spec.clearance
    const rising=target.stage==='climb'
    const tow=target.stage==='pushback'
    Object.assign(cam,basis(ai.strip.heading+target.yaw+(rising?-1.15:tow?2.07:2.3),rising?-.095:tow?-.21:-.29))
    cam.tan=.31
    cam.pos=sub([x,y,z],mul(cam.f,target.spec.length*(rising?1.64:tow?2.05:1.81)))
 }
 ` + before,
      )
  )
}

export async function observePushback(p, shot) {
  await p.waitForFunction(() => window.fieldStatus().departure.stage === 'pushback')
  await p.evaluate(() => {
    window.trackFlight = 'departure'
  })
  await p.waitForTimeout(475)
  await shot('pushback')
  await p.evaluate(() => {
    window.trackFlight = null
  })
}
export async function checkDeparture(p, shot, location, night, result) {
  const wait = (fn) => p.waitForFunction(fn, null, { timeout: 80000 })
  const state = () => p.evaluate(() => window.fieldStatus())
  const trace = () => p.evaluate(() => window.fieldTrace())
  await p.evaluate(() => {
    window.trackFlight = 'departure'
  })
  await wait(() => window.fieldStatus().departure.stage === 'takeoff')
  await shot('takeoff')
  await wait(() => window.fieldStatus().departure.h > 10)
  await shot('climb')
  const climb = await state()
  assert.equal(climb.departure.stage, 'climb')
  assert.ok(climb.departure.v > 55)
  if (location === 's5') {
    await p.evaluate(() => {
      window.trackFlight = 'arrival'
    })
    await wait(() => window.fieldStatus().arrival.stage === 'docking')
    await shot('docking')
    await wait(() => window.fieldStatus().arrival.parked)
    await shot('docked')
  }
  await p.evaluate(() => {
    window.trackFlight = null
  })
  await wait(() => window.fieldStatus().departure.stage === 'departed')
  const end = await state()
  const events = await trace()
  assert.equal(end.err, 0)
  assert.ok(end.arrival.parked && end.arrival.v === 0)
  const stages = [...new Set(events.map((e) => e.departure.stage))]
  assert.deepEqual(stages, [
    'parked',
    'pushback',
    'disconnect',
    'taxi',
    'holding',
    'lineup',
    'takeoff',
    'climb',
    'departed',
  ])
  assert.ok(events.every((e) => !e.err))
  console.log(
    'Vorfeld',
    events.map((e) => [e.time.toFixed(2), e.arrival.stage, e.departure.stage]),
  )
  const log = { location, night, result, events, end }
  writeFileSync(
    '.playwright/' + location + '-traffic-' + (night ? 'night' : 'day') + '.json',
    JSON.stringify(log, (_, n) => (typeof n === 'number' ? Number(n.toFixed(3)) : n), 2),
  )
}
