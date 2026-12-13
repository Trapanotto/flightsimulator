// Retain common switch IDs so keyboard shortcuts and the interactive checklist
// act on the same switches. A pending starter becomes a read-only wait row.
function engines(items, s) {
  const m = s.fleet
  const index = items.findIndex(([, id]) => id === 'engine')
  const pair = []
  if (m.jet && !s.running && s.engine === 'off') {
    pair.push(
      m.apu && m.apuSpeed < 0.95
        ? ['APU läuft an', '…', false]
        : ['APU für Startluft', 'fleet-apu', m.apu && m.apuSpeed >= 0.95],
    )
  }
  for (const i of [1, 0]) {
    const e = m.engines[i]
    const side = i ? 'R' : 'L'
    if (e.feather) pair.push(['Segelstellung ' + side + ' lösen', 'fleet-feather' + side, false])
    pair.push(
      e.state === 'START'
        ? ['Hochlauf ' + side + ' abwarten', '…', false]
        : ['Triebwerk ' + side + ' starten', 'fleet-eng' + side, e.state === 'RUN'],
    )
  }
  if (m.jet && m.apu) pair.push(['APU abstellen', 'fleet-apu', false])
  items.splice(index, 1, ...pair)
}

export function fleetChecklist(s, f, approach, title, items) {
  const m = s.fleet
  const departure = f.onGround && !s.wentFlying
  const parked = f.onGround && s.wentFlying
  const landing = !f.onGround && approach
  const before = (target, ...checks) => {
    const i = items.findIndex(([, key]) => key === target)
    items.splice(i < 0 ? items.length : i, 0, ...checks)
  }
  if (m.engines) {
    if (departure) {
      engines(items, s)
      before(
        'parking',
        ['Generator L ein', 'fleet-genL', m.engines[0].generator],
        ['Generator R ein', 'fleet-genR', m.engines[1].generator],
      )
    }
    if (parked) {
      if (m.apu) before('fuel', ['APU abstellen', 'fleet-apu', false])
      if (m.spoilers) before('avionics', ['Störklappen entschärfen', 'fleet-spoilers', false])
    } else if (m.jet) {
      if (landing) {
        items.push(
          ['Störklappen scharf', 'fleet-spoilers', m.spoilers],
          ['Bremsstufe wählen', 'fleet-brakes', m.autobrake !== 0],
        )
      } else if (!f.onGround) {
        items.push(['Druckkabine versorgen', 'fleet-packs', m.packs])
      }
    } else if (landing || departure) {
      before('parking', ['Propeller auf 1700', 'fleet-prop', m.prop === 1700])
    } else {
      items.push(
        ['Gierdämpfer ein', 'fleet-damper', m.damper],
        ['Drehzahlabgleich ein', 'fleet-sync', m.sync],
      )
    }
    if (!parked && m.accretion > 0.1) items.unshift(['Enteisung aktivieren', 'fleet-ice', m.ice])
  } else if (s.spec.id === 'heli') {
    if (departure) {
      before('engine', ['Rotorbremse lösen', 'fleet-rotorBrake', !m.rotorBrake])
      before('parking', ['Rotordrehzahl stabil', 'NR', m.nr > 0.94])
    }
    if (parked) {
      items[0][0] = 'Kollektiv senken'
      before(
        'master',
        m.nr > 0.44
          ? ['Rotor auslaufen lassen', 'NR', false]
          : ['Rotorbremse setzen', 'fleet-rotorBrake', m.rotorBrake],
      )
    } else if (landing) {
      items.push(
        ['Seitenversatz abbauen', 'LAT', Math.abs(m.lateral) < 1.5],
        ['Sinkrate reduzieren', 'V/S', Math.abs(f.vs) < 1.8],
      )
    } else {
      before(
        'parking',
        ['Hydraulik ein', 'fleet-hyd', m.hyd],
        ['Drehzahlregler ein', 'fleet-gov', m.gov],
      )
    }
  } else if (s.spec.id === 'sail') {
    if (!f.onGround) {
      title = landing ? 'Gleitflug zum Platz' : 'Streckenflug'
      items.push(['Energiekompensation ein', 'fleet-compensate', m.compensate])
      if (landing)
        items.push(['Anflug mit Bremsklappen', 'fleet-spoiler', m.extension > 0.04 || !!m.spoiler])
      else
        items.push(
          ['Bremsklappen einfahren', 'fleet-spoiler', !m.spoiler],
          ['Höhenreserve am Ziel', 'ALT', f.pos[1] - m.field > m.safety],
        )
    }
  } else {
    if (departure || landing) {
      before(
        'engine',
        ['Gemisch reich', 'fleet-mixture', m.mixture === 100],
        ['Propeller auf 2700', 'fleet-prop', m.prop === 2700],
      )
    }
    if (!parked)
      before(
        'parking',
        ['Zündkreis L aktiv', 'fleet-magL', m.magL],
        ['Zündkreis R aktiv', 'fleet-magR', m.magR],
      )
    if (!f.onGround && !landing) items.push(['Rückenflug versorgt', 'fleet-selector', m.selector !== 1])
  }
  return { title, items }
}
