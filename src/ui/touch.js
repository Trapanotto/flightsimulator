import { clamp } from '../engine/math.js'
import { touchText } from './touch-text.js'
export { touchText }

// Thumb controls for phones and tablets. The left hand moves the power lever,
// rudder and brake, the right hand the stick. A finger on the scenery looks
// around. Several fingers work at once, so nothing here relies on "click":
// browsers send it for the first finger only.
export const stickTravel = 52

/**
 * Offset of the finger, kept inside the round gate.
 * @returns {[number, number]}
 */
export function stickOffset(dx, dy, travel = stickTravel) {
  const reach = Math.hypot(dx, dy)
  const k = reach > travel ? travel / reach : 1
  return [dx * k, dy * k]
}
// Same units as a mouse drag: 70 is full deflection.
export const stickDrag = ([x, y], travel = stickTravel) => ({
  steer: true,
  dx: (x / travel) * 70,
  dy: (y / travel) * 70,
})
// On foot and under the canopy the stick stands in for the walking keys.
export function walkKeys([x, y], travel = stickTravel) {
  const held = []
  if (y < -0.35 * travel) held.push('KeyW')
  if (y > 0.35 * travel) held.push('KeyS')
  if (x < -0.35 * travel) held.push('KeyA')
  if (x > 0.35 * travel) held.push('KeyD')
  if (held.length && Math.hypot(x, y) > 0.94 * travel) held.push('ShiftLeft')
  return held
}
export const leverPower = (start, dy, height) => clamp(start - dy / height)

// Buttons for the current situation: [id, label, state, key or switch].
export function touchActions(app) {
  const f = app.flight,
    s = f.systems,
    p = app.walk
  if (p?.transfer) return []
  if (p?.kind === 'jump')
    return p.landed
      ? []
      : [
          ...(p.deployed ? [] : [['chute', 'Schirm', 'öffnen', 'Space']]),
          ['view', 'Kamera', '', 'KeyC'],
        ]
  if (p) {
    const list = [['cabin', p.kind === 'cabin' ? 'Zum Sitz' : 'Kabine', '', 'KeyI']]
    if (f.onGround) list.push(['walk', p.kind === 'walk' ? 'Einsteigen' : 'Aussteigen', '', 'KeyU'])
    else list.push(['jump', 'Abspringen', '', 'KeyX'])
    if (p.kind === 'walk' && ['falcon', 'sport'].includes(f.spec.id))
      list.push(['door', 'Tür', '', 'KeyE'])
    return list
  }
  const list = []
  if (s.has('gear')) list.push(['gear', 'Fahrwerk', f.gear ? 'aus' : 'ein', '#gear', f.gear])
  if (s.has('flaps')) list.push(['flaps', 'Klappen', String(f.flaps), '#flaps', f.flaps > 0])
  return list
}
export function touchMenu(app) {
  const f = app.flight,
    s = f.systems,
    c = app.circuit
  const list = [
    ['Checkliste', app.checklist, 'KeyK'],
    ['Navigationskarte', app.showMap, 'KeyM'],
    ['Instrumente nah', false, 'KeyV'],
    ['Flughelfer', app.settings.assist, 'KeyL'],
    ['Parkbremse', s.parking, '#parking'],
    ['Landelicht', s.landing, '#landing'],
    ['Funk / ATIS', false, 'F6'],
    ['Bordnavigation', !!app.navVisible, 'Digit0'],
  ]
  if (['liner', 'twin', 'heli'].includes(f.spec.id)) list.push(['Scheibenwischer', false, 'F9'])
  if (c) list.push(['Streckenhinweise', c.visible, 'KeyJ'])
  if (c?.taxi) list.push(['Rollhilfe', !!c.taxi.assist, 'KeyZ'])
  if (app.plan) list.push(['Streckenkarte', false, 'KeyY'])
  list.push(['Minimap', !!app.settings.minimap, '@minimap'])
  list.push(['Ton', !!app.settings.sound, 'KeyO'])
  return list
}

export class TouchControls {
  constructor(app, { keys, press, bindings }) {
    this.app = app
    this.keys = keys
    this.press = press
    this.bindings = bindings
    /** @type {[number, number]} */
    this.offset = [0, 0]
    this.drag = null
    this.held = new Set()
    this.next = 0
    this.signature = ''
    const root = (this.root = document.createElement('div'))
    root.id = 'touch'
    root.hidden = true
    root.setAttribute('role', 'group')
    root.setAttribute('aria-label', 'Touch-Steuerung')
    root.innerHTML = `
      <div class="touch-lever" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100"
        aria-orientation="vertical"><i></i><b></b><small></small></div>
      <div class="touch-pad">
        <div class="touch-actions"></div>
        <button class="touch-more" aria-label="Weitere Bedienung" aria-expanded="false">Mehr</button>
        <button data-hold="yawLeft" aria-label="Seitenruder links">◀</button>
        <button data-hold="brake">Bremse</button>
        <button data-hold="yawRight" aria-label="Seitenruder rechts">▶</button>
      </div>
      <dl class="touch-data"></dl>
      <div class="touch-stick" role="img" aria-label="Steuerknüppel"><i></i></div>
      <div class="touch-menu" hidden></div>
      <button class="touch-fold" aria-expanded="true">Bedienung</button>`
    document.getElementById('flightbar').after(root)
    const $ = (name) => /** @type {HTMLElement} */ (root.querySelector('.touch-' + name))
    this.lever = $('lever')
    this.actions = $('actions')
    this.menu = $('menu')
    this.stick = $('stick')
    this.data = $('data')
    this.more = $('more')
    this.fold = $('fold')
    this.cells = ['kt', 'ft', '°'].map((unit) => {
      const cell = document.createElement('div')
      cell.innerHTML = '<dd></dd><dt></dt>'
      cell.lastElementChild.textContent = unit
      this.data.append(cell)
      return cell.firstElementChild
    })
    // Pause, camera and checklist are ordinary buttons. Pass on the click
    // that the browser leaves out while another finger holds the stick.
    const presses = new Map()
    const button = (e) => /** @type {Element} */ (e.target).closest?.('button')
    document.addEventListener('pointerdown', (e) => {
      const b = button(e)
      if (e.pointerType === 'touch' && !e.isPrimary && b && !root.contains(b))
        presses.set(e.pointerId, b)
    })
    document.addEventListener('pointerup', (e) => {
      const b = presses.get(e.pointerId)
      presses.delete(e.pointerId)
      if (b?.contains(document.elementFromPoint(e.clientX, e.clientY))) b.click()
    })
    document.addEventListener('pointercancel', (e) => presses.delete(e.pointerId))
    root.addEventListener('contextmenu', (e) => e.preventDefault())
    this.bindStick()
    this.bindLever()
    for (const b of /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('[data-hold]')))
      this.hold(b, () => this.bindings()[b.dataset.hold])
    this.tap(this.more, () => this.showMenu(this.menu.hidden))
    this.tap(this.fold, () => {
      const folded = root.classList.toggle('folded')
      this.fold.setAttribute('aria-expanded', String(!folded))
      this.release()
    })
  }
  // Follow one finger from the first contact until it leaves the screen.
  follow(node, start, move, end) {
    let id = null
    const stop = (e) => {
      if (e.pointerId !== id) return
      id = null
      node.classList.remove('held')
      end(e)
    }
    node.addEventListener('pointerdown', (e) => {
      if (id !== null || e.button) return
      e.preventDefault()
      id = e.pointerId
      node.setPointerCapture(id)
      node.classList.add('held')
      start(e)
    })
    node.addEventListener('pointermove', (e) => {
      if (e.pointerId === id) move(e)
    })
    node.addEventListener('pointerup', stop)
    node.addEventListener('pointercancel', stop)
    node.addEventListener('lostpointercapture', stop)
  }
  tap(node, run) {
    this.follow(
      node,
      () => {},
      () => {},
      (e) => {
        const r = node.getBoundingClientRect()
        const inside =
          e.clientX > r.left - 12 &&
          e.clientX < r.right + 12 &&
          e.clientY > r.top - 12 &&
          e.clientY < r.bottom + 12
        if (e.type === 'pointerup' && inside) run()
      },
    )
    // Keyboard and assistive technology.
    node.addEventListener('click', (e) => {
      if (!e.detail) run()
    })
  }
  hold(node, code) {
    let active
    this.follow(
      node,
      () => this.down((active = code())),
      () => {},
      () => this.up(active),
    )
  }
  down(code) {
    this.held.add(code)
    if (!this.keys.has(code)) this.keys.set(code, this.app.flight.time)
  }
  up(code) {
    if (this.held.delete(code)) this.keys.delete(code)
  }
  bindStick() {
    let origin
    const move = (e) => {
      this.offset = stickOffset(e.clientX - origin[0], e.clientY - origin[1])
      this.steer()
    }
    this.follow(
      this.stick,
      (e) => {
        const r = this.stick.getBoundingClientRect()
        origin = [r.left + r.width / 2, r.top + r.height / 2]
        // Resting the thumb off centre must not jerk the aircraft.
        if (Math.hypot(e.clientX - origin[0], e.clientY - origin[1]) < 24)
          origin = [e.clientX, e.clientY]
        move(e)
      },
      move,
      () => {
        this.offset = [0, 0]
        this.steer()
      },
    )
  }
  steer() {
    const [x, y] = this.offset
    const moved = !!(x || y)
    const walking = !!this.app.walk
    this.drag = moved && !walking ? stickDrag(this.offset) : null
    const wanted = walking ? walkKeys(this.offset) : []
    for (const code of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft']) {
      if (wanted.includes(code)) this.down(code)
      else if (walking) this.up(code)
    }
    ;/** @type {HTMLElement} */ (this.stick.firstElementChild).style.transform =
      `translate(${x}px,${y}px)`
  }
  bindLever() {
    let power, y
    const { app, lever } = this
    const set = (value) => {
      app.circuit?.taxi?.disengage(true)
      app.flight.throttle = clamp(value)
      this.next = 0
    }
    this.follow(
      lever,
      (e) => {
        power = app.flight.throttle
        y = e.clientY
      },
      (e) => set(leverPower(power, e.clientY - y, Math.max(64, lever.clientHeight - 48))),
      () => {},
    )
    lever.addEventListener('keydown', (e) => {
      const step = { ArrowUp: 0.05, ArrowDown: -0.05 }[e.key]
      if (!step) return
      e.preventDefault()
      e.stopPropagation()
      set(app.flight.throttle + step)
    })
  }
  showMenu(open) {
    this.menu.hidden = !open
    this.more.setAttribute('aria-expanded', String(open))
    if (!open) return
    this.menu.replaceChildren(
      ...touchMenu(this.app).map(([label, on, code]) => {
        const b = document.createElement('button')
        b.textContent = label
        b.classList.toggle('on', !!on)
        this.tap(b, () => {
          this.showMenu(false)
          if (code === '@minimap') {
            this.app.settings.minimap = !this.app.settings.minimap
            this.app.showMap = false
            this.app.save()
          } else this.press(code)
        })
        return b
      }),
    )
    // Trim is held like the keys, so the menu stays open meanwhile.
    for (const [label, key] of [
      ['Trimmung −', 'trimDown'],
      ['Trimmung +', 'trimUp'],
    ]) {
      const b = document.createElement('button')
      b.textContent = label
      this.hold(b, () => this.bindings()[key])
      this.menu.append(b)
    }
  }
  release() {
    for (const code of [...this.held]) this.up(code)
    this.offset = [0, 0]
    this.steer()
    this.drag = null
    this.showMenu(false)
  }
  update(now) {
    const { app, root } = this
    const visible = !!app.settings.touch && app.state === 'flight' && app.hud && !app.flight.wreck
    if (root.hidden === visible) {
      root.hidden = !visible
      if (!visible) this.release()
      this.next = 0
    }
    document.body.classList.toggle('touching', visible)
    if (!visible || now < this.next) return
    this.next = now + 120
    const f = app.flight,
      walking = !!app.walk
    if (this.walking !== walking) {
      this.walking = walking
      this.release()
    }
    const kind = walking ? app.walk.kind : app.view === 1 ? 'cockpit' : 'outside'
    if (root.dataset.kind !== kind) root.dataset.kind = kind
    const groundControls = Boolean(f.onGround || f.spec.id === 'heli')
    if (root.dataset.ground !== String(groundControls)) {
      root.dataset.ground = String(groundControls)
      if (!groundControls) for (const code of [...this.held]) this.up(code)
    }
    const percent = Math.round(f.throttle * 100)
    const name = f.spec.id === 'heli' ? 'Kollektiv' : 'Schub'
    root.classList.toggle('glider', f.spec.id === 'sail')
    this.lever.style.setProperty('--power', String(f.throttle))
    this.lever.setAttribute('aria-valuenow', String(percent))
    this.lever.setAttribute('aria-label', name)
    this.lever.querySelector('b').textContent = percent + ' %'
    this.lever.querySelector('small').textContent = name
    const actions = touchActions(app)
    const signature = JSON.stringify(actions)
    if (signature !== this.signature) {
      this.signature = signature
      this.showActions(actions)
    }
    const hdgDeg = ((Math.round((f.heading * 180) / Math.PI) % 360) + 360) % 360
    const values = [
      Math.round(f.indicated * 1.94384) || 0,
      Math.round((f.pos[1] * 3.28084) / 10) * 10 || 0,
      hdgDeg,
    ]
    this.cells.forEach((cell, i) => {
      const text = i === 2 ? String(values[2]).padStart(3, '0') : values[i].toLocaleString('de-CH')
      if (cell.textContent !== text) cell.textContent = text
    })
  }
  // Keep the buttons themselves, so that a finger on one stays in contact.
  showActions(actions) {
    const old = new Map(
      [.../** @type {HTMLCollectionOf<HTMLElement>} */ (this.actions.children)].map((b) => [
        b.dataset.id,
        b,
      ]),
    )
    this.actions.replaceChildren(
      ...actions.map(([id, label, state, code, on]) => {
        let b = old.get(id)
        if (!b) {
          b = document.createElement('button')
          b.dataset.id = id
          b.append(document.createElement('span'), document.createElement('small'))
          this.tap(b, () => this.press(b.dataset.code))
        }
        b.dataset.code = code
        b.classList.toggle('on', !!on)
        b.children[0].textContent = label
        b.children[1].textContent = state
        return b
      }),
    )
  }
}
