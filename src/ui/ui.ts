import type { AircraftId, FlightState, LoadProgress, Tier } from '../core/contracts.ts'
import { clamp } from '../core/math.ts'
import { places } from '../core/places.ts'
import { isTouch } from '../core/quality.ts'
import {
  AIRCRAFT,
  MODES,
  TIMES,
  read,
  toSelection,
  toSettings,
  write,
  type Selection,
  type Settings,
} from './settings.ts'
import { stickVector, terrainAhead, timeText } from './format.ts'
import css from './ui.css?inline'

export type { Selection, Settings } from './settings.ts'
export type Screen = 'menu' | 'flight' | 'pause' | 'result'

interface Handlers {
  start(sel: Selection): void
  select(sel: Selection): void
  pause(): void
  resume(): void
  restart(): void
  menu(): void
  camera(): void
  settings(s: Settings): void
  /** x right, y down the screen, both -1..1 before any inversion. */
  stick(x: number, y: number, active: boolean): void
  throttle(v: number): void
  brake(b: boolean): void
}
interface HudExtra {
  ring?: { index: number; count: number; time: number }
}

const NAMES: Record<AircraftId | Selection['time'] | Selection['mode'], string> = {
  trainer: 'Hochdecker',
  aero: 'Kunstflug',
  jet: 'Jet',
  morning: 'Morgen',
  day: 'Tag',
  evening: 'Abend',
  free: 'Freiflug',
  rings: 'Ringe',
  runway: 'Piste',
}
const RADIUS = 62
const CALM_AFTER = 4000

type Child = Node | string
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  for (const k in attributes) e.setAttribute(k, attributes[k])
  e.append(...children)
  return e
}
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const glyph = (id: string, label: string, path: string) => {
  const b = h('button', { id, class: 'glyph', 'aria-label': label })
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`
  return b
}
/** Lines break only between the facts of a list, never inside one. */
const unbroken = (list: string) =>
  list
    .split(' · ')
    .map((part) => part.replaceAll(' ', '\u00a0'))
    .join(' · ')
/** Text node that touches the DOM only when the text changes. */
class Text {
  readonly node = document.createTextNode('')
  private last = ''
  set(text: string) {
    if (text !== this.last) this.node.data = this.last = text
  }
}

/** Shrinks the picture to a few pixels and enlarges it in steps: a cheap, smooth blur. */
function paintVeil(veil: HTMLCanvasElement, scene: HTMLCanvasElement) {
  const c = veil.getContext('2d', { alpha: false })
  if (!c || !scene.width) return
  const ratio = scene.height / scene.width
  let w = Math.round(28 * Math.sqrt(1 / ratio))
  veil.width = w * 16
  veil.height = Math.round(veil.width * ratio)
  c.imageSmoothingQuality = 'high'
  c.drawImage(scene, 0, 0, w, Math.round(w * ratio))
  // Half a pixel inside, or the empty canvas around the small copy would darken the edges.
  for (; w < veil.width; w *= 2)
    c.drawImage(veil, 0.5, 0.5, w - 1, Math.floor(w * ratio) - 1, 0, 0, w * 2, Math.ceil(w * 2 * ratio))
}

export class UI {
  readonly selection: Selection = toSelection(read('selection'))
  readonly settings: Settings = toSettings(read('settings'))
  private readonly on: Handlers
  private readonly graphics: Settings['graphics']
  private readonly root = document.documentElement
  private screen: Screen = 'menu'
  private waiting = false
  private progress = -1

  private readonly speed = new Text()
  private readonly altitude = new Text()
  private readonly ringCount = new Text()
  private readonly ringTime = new Text()
  private readonly warningText = new Text()
  private readonly ring = h('p', { id: 'ring', hidden: '' })
  private readonly warning = h('p', { id: 'warning', role: 'alert' })
  private readonly hint = h('p', { id: 'hint' })
  private readonly toastLine = h('p', { id: 'toast', role: 'status' })
  private readonly touch = h('div', { id: 'touch' })
  private readonly lever = h('div', { id: 'thrust' })
  private readonly stick = h('div', { id: 'stick' }, h('i'))
  private readonly thrust = h('i')
  private readonly brake = h('button', { id: 'brake' }, 'Bremse')
  private readonly panel = h('section', { id: 'panel' })
  private readonly dialog = h('dialog', { 'aria-label': 'Einstellungen' })
  private readonly veil = $<HTMLCanvasElement>('veil')
  /** Work that waits until the veil hides the scene. */
  private covered: (() => void)[] = []

  private lastHud = 0
  private lastWake = 0
  private calm = false
  private hinting = false
  private throttle = 0
  private leverTimer = 0
  private throttleId = -1
  /** Until then the lever shows the thumb's last setting while the engine spools up. */
  private throttleHold = 0
  private toastTimer = 0
  private lock: WakeLockSentinel | null = null

  constructor(handlers: Handlers) {
    this.on = handlers
    this.graphics = this.settings.graphics
    document.head.append(h('style', {}, css))
    this.root.dataset.screen = 'menu'
    this.root.classList.toggle('touch', isTouch())
    this.root.classList.toggle('swap', this.settings.swap)
    // Escape closes the dialog and must not reach the flight controls behind it.
    this.dialog.onkeydown = (e) => e.stopPropagation()
    this.dialog.onclose = () => {
      this.root.classList.remove('modal')
      // Another graphics level needs a new start; it happens when the panel closes.
      if (this.settings.graphics === this.graphics) return
      if (toSettings(read('settings')).graphics === this.settings.graphics)
        this.on.settings({ ...this.settings })
      else this.toast('Der Browser speichert keine Einstellungen')
    }
    this.buildMenu()
    this.buildFlight()
    this.buildTouch()
    document.body.append(this.panel, this.dialog, this.toastLine)

    addEventListener('keydown', (e) => this.key(e))
    addEventListener('pointerdown', (e) => {
      // Hybrid devices get the touch controls with the first touch.
      if (e.pointerType === 'touch') this.root.classList.add('touch')
      // The touch layer would keep a mouse from looking around.
      else if (e.pointerType === 'mouse' && !isTouch()) this.root.classList.remove('touch')
      this.wake()
    })
    addEventListener('pointermove', (e) => e.pointerType === 'mouse' && this.wake())
    for (const type of ['gesturestart', 'contextmenu', 'dblclick'])
      addEventListener(type, (e) => e.preventDefault(), { passive: false })
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.screen === 'flight') void this.keepAwake()
    })
  }

  show(screen: Screen) {
    const before = this.screen
    this.screen = screen
    this.root.dataset.screen = screen
    this.setWaiting(false)
    if (this.dialog.open) this.dialog.close()
    if (screen === 'flight') {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      this.wake()
      if (before === 'menu') this.showHint()
      void this.keepAwake()
      return
    }
    this.throttleHold = 0
    this.releaseTouches()
    void this.lock?.release().catch(() => {})
    this.lock = null
    if (screen === 'pause') this.fillPanel('Pause', '', 'Weiter')
    // The settings stay reachable in both places.
    const host = screen === 'menu' ? $('menu') : this.panel
    if (screen !== 'result') host.append($('gear'))
    if (screen === 'menu' && before !== 'menu') $('fly').focus({ preventScroll: true })
  }

  /** Hides the scene behind a soft copy of itself, then runs the action that changes it. */
  cover(action: () => void) {
    this.covered.push(action)
    if (this.covered.length > 1) return
    const run = () => {
      const all = this.covered
      this.covered = []
      for (const f of all) f()
    }
    if (this.veil.classList.contains('on')) return run()
    // Runs after the render loop in the same frame, while the drawing buffer is still valid.
    requestAnimationFrame(() => {
      paintVeil(this.veil, $<HTMLCanvasElement>('scene'))
      this.veil.classList.add('on')
      setTimeout(run, 230)
    })
  }
  /** Call as soon as the scene is presentable again. */
  reveal() {
    if (!this.covered.length) this.veil.classList.remove('on')
  }

  /** Call every frame while the scene is loading; writes only on visible change. */
  loading(p: LoadProgress) {
    const value = p.ready ? 1 : Math.round(clamp(p.value, 0, 0.97) * 50) / 50
    if (value === this.progress) return
    this.progress = value
    const bar = $('bar')
    ;(bar.firstElementChild as HTMLElement).style.transform = `scaleX(${value})`
    bar.classList.toggle('done', p.ready)
    bar.setAttribute('aria-valuenow', String(Math.round(value * 100)))
  }

  hud(s: FlightState, extra: HudExtra = {}) {
    const now = performance.now()
    if (now - this.lastHud < 100) return
    this.lastHud = now
    this.speed.set(String(Math.round(Math.max(0, s.airspeed) * 3.6)))
    const step = s.agl < 150 ? 1 : 10
    this.altitude.set(String(Math.round(s.pos[1] / step) * step))

    const ring = extra.ring
    if (this.ring.hidden !== !ring) this.ring.hidden = !ring
    if (ring) {
      this.ringCount.set(`${ring.index}/${ring.count}`)
      this.ringTime.set(timeText(ring.time))
    }
    const warning = s.onGround
      ? ''
      : s.stall > 0.55
        ? 'Strömungsabriss'
        : terrainAhead(s)
          ? 'Gelände'
          : ''
    this.warning.classList.toggle('on', !!warning)
    if (warning) this.warningText.set(warning)
    else if (!this.warning.classList.contains('on')) this.warningText.set('')

    if (this.throttleId < 0 && now > this.throttleHold) this.showThrottle(s.throttle)
    if (this.brake.hidden === s.onGround) {
      this.brake.hidden = !s.onGround
      if (!s.onGround) this.setBrake(false)
    }
    const calm =
      !warning && !this.hinting && (s.agl > 60 || s.onGround) && now - this.lastWake > CALM_AFTER
    if (calm !== this.calm) this.root.classList.toggle('calm', (this.calm = calm))
  }

  result(r: { title: string; detail: string; primary: string }) {
    this.show('result')
    this.fillPanel(r.title, r.detail, r.primary)
  }

  toast(text: string) {
    clearTimeout(this.toastTimer)
    this.toastLine.textContent = text
    this.toastLine.classList.add('on')
    this.toastTimer = window.setTimeout(() => this.toastLine.classList.remove('on'), 3000)
  }

  fatal(text: string) {
    this.releaseTouches()
    document.getElementById('fatal')?.remove()
    if (this.dialog.open) this.dialog.close()
    this.root.classList.add('modal')
    const reload = h('button', { class: 'main' }, 'Neu laden')
    reload.onclick = () => location.reload()
    document.body.append(
      h('div', { id: 'fatal', role: 'alertdialog', 'aria-label': 'Fehler' }, h('p', {}, text), reload),
    )
    reload.focus()
  }

  /** Hides everything except warnings, for undisturbed views and screenshots. */
  toggleHud() {
    this.root.classList.toggle('bare')
  }

  /** The browser or the pilot refused the motion sensors. */
  tiltDenied() {
    this.settings.tilt = false
    write('settings', this.settings)
    if (this.dialog.open) this.openSettings('Dieses Gerät gibt die Neigung nicht frei.')
    else this.toast('Neigung nicht verfügbar')
  }

  toggleSound() {
    this.settings.sound = !this.settings.sound
    this.saveSettings()
    this.toast(this.settings.sound ? 'Ton an' : 'Ton aus')
  }

  // Menu ---------------------------------------------------------------------

  private buildMenu() {
    const s = this.selection
    const choices = $('choices')
    const add = <K extends 'aircraft' | 'time' | 'mode'>(
      key: K,
      label: string,
      all: readonly Selection[K][],
    ) => {
      const text = new Text()
      const marks = all.map(() => h('b'))
      const button = h('button', {}, text.node, h('i', { 'aria-hidden': 'true' }, ...marks))
      const paint = () => {
        const index = all.indexOf(s[key])
        text.set(NAMES[s[key]])
        button.setAttribute('aria-label', `${label}: ${NAMES[s[key]]}`)
        marks.forEach((m, i) => m.classList.toggle('on', i === index))
      }
      button.onclick = () => {
        s[key] = all[(all.indexOf(s[key]) + 1) % all.length]
        paint()
        this.saveSelection(key === 'time')
      }
      paint()
      choices.append(button)
    }
    add('aircraft', 'Flugzeug', AIRCRAFT)
    add('time', 'Tageszeit', TIMES)
    add('mode', 'Flugart', MODES)
    this.paintPlace()

    $('fly').onclick = () => this.fly()
    $('prev').onclick = () => this.step(-1)
    $('next').onclick = () => this.step(1)
    $('gear').onclick = () => this.openSettings()

    const menu = $('menu')
    let id = -1
    let x = 0
    let y = 0
    menu.addEventListener('pointerdown', (e) => {
      if (id >= 0) return
      id = e.pointerId
      x = e.clientX
      y = e.clientY
    })
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      id = -1
      const dx = e.clientX - x
      if (e.type === 'pointerup' && Math.abs(dx) > 48 && Math.abs(dx) > 1.5 * Math.abs(e.clientY - y))
        this.step(dx < 0 ? 1 : -1)
    }
    addEventListener('pointerup', end)
    addEventListener('pointercancel', end)
  }

  /** The main button of whatever is on screen, for gamepads. */
  confirm() {
    if (this.dialog.open) this.dialog.close()
    else if (this.screen === 'menu') this.fly()
    else this.panel.querySelector<HTMLElement>('.main')?.click()
  }

  step(by: number) {
    if (this.screen !== 'menu' || this.dialog.open) return
    const i = places.findIndex((p) => p.id === this.selection.place)
    this.selection.place = places[(i + by + places.length) % places.length].id
    this.paintPlace()
    const where = $('where')
    where.style.setProperty('--dir', String(by))
    where.classList.remove('enter')
    void where.offsetWidth // Restarts the animation.
    where.classList.add('enter')
    this.saveSelection(true)
  }

  private paintPlace() {
    const p = places.find((q) => q.id === this.selection.place)!
    $('name').textContent = p.name
    $('region').textContent = p.region
    write('label', `${p.name}|${p.region}`)
  }

  private saveSelection(jump: boolean) {
    this.root.dataset.time = this.selection.time
    write('selection', this.selection)
    const select = () => this.on.select(this.selection)
    if (jump) this.cover(select)
    else select()
  }

  private fly() {
    if (this.waiting) return
    this.setWaiting(true)
    this.on.start(this.selection)
  }

  /** A restart from a panel shows on its main button that the start is loading. */
  wait() {
    if (this.screen !== 'pause' && this.screen !== 'result') return
    const [main, ...others] = this.panel.querySelectorAll<HTMLButtonElement>('#actions button')
    main.textContent = 'Gleich …'
    main.setAttribute('aria-busy', '')
    main.onclick = null
    for (const b of others) b.hidden = b.textContent !== 'Menü'
  }

  private setWaiting(waiting: boolean) {
    if (this.waiting === waiting) return
    this.waiting = waiting
    const fly = $('fly')
    fly.textContent = waiting ? 'Gleich …' : 'Fliegen'
    fly.toggleAttribute('aria-busy', waiting)
    $('bar').classList.toggle('wait', waiting)
  }

  private key(e: KeyboardEvent) {
    if (this.screen === 'flight') {
      if (this.hinting && !e.metaKey) this.hideHint()
      return
    }
    if (this.dialog.open || this.screen !== 'menu' || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'ArrowLeft') this.step(-1)
    else if (e.key === 'ArrowRight') this.step(1)
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) this.fly()
    else if (e.key === 'Escape' && this.waiting) this.on.menu()
    else return
    e.preventDefault()
  }

  // Settings -----------------------------------------------------------------

  private openSettings(note = '') {
    const s = this.settings
    const line = <K extends keyof Settings>(
      key: K,
      label: string,
      options: [Settings[K], string][],
    ) => {
      const group = h('div', { role: 'radiogroup', 'aria-label': label })
      const buttons = options.map(([value, text]) => {
        const b = h('button', { role: 'radio' }, text)
        b.onclick = () => {
          if (s[key] === value) return
          s[key] = value
          paint()
          this.saveSettings()
        }
        return b
      })
      const paint = () =>
        buttons.forEach((b, i) => {
          const on = options[i][0] === s[key]
          b.setAttribute('aria-checked', String(on))
          b.tabIndex = on ? 0 : -1
        })
      group.onkeydown = (e) => {
        const by = /Right|Down/.test(e.key) ? 1 : /Left|Up/.test(e.key) ? -1 : 0
        if (!by) return
        e.preventDefault()
        const b =
          buttons[
            (buttons.indexOf(e.target as HTMLButtonElement) + by + buttons.length) % buttons.length
          ]
        b.focus()
        b.click()
      }
      paint()
      group.append(...buttons)
      return h('div', { class: 'line' }, h('span', { 'aria-hidden': 'true' }, label), group)
    }
    const onOff: [boolean, string][] = [
      [true, 'An'],
      [false, 'Aus'],
    ]
    const touch = this.root.classList.contains('touch')
    const close = h('button', { class: 'main' }, 'Fertig')
    close.onclick = () => this.dialog.close()
    this.dialog.replaceChildren(
      ...(this.screen === 'menu'
        ? [
            line('graphics', 'Grafik', [
              ['auto', 'Auto'],
              ...(['Leicht', 'Mittel', 'Hoch', 'Ultra'].map((n, i) => [i, n]) as [Tier, string][]),
            ]),
          ]
        : []),
      line('sound', 'Ton', onOff),
      line('invert', 'Steigen mit', [
        [false, touch ? 'Ziehen' : 'Pfeil ab'],
        [true, touch ? 'Drücken' : 'Pfeil auf'],
      ]),
      ...(touch
        ? [
            line('tilt', 'Neigen lenkt', onOff),
            line('swap', 'Steuerhand', [
              [false, 'Rechts'],
              [true, 'Links'],
            ]),
          ]
        : []),
      h('p', { id: 'note', role: 'alert' }, note),
      close,
      h('p', { class: 'fine' }, touch ? TOUCH_HELP : unbroken(KEY_HELP)),
      h(
        'p',
        { class: 'fine' },
        'Luftbild, Gebäude und Landesgrenze © swisstopo. Seen: BAFU. Pisten: OurAirports. Höhen: produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.',
      ),
    )
    this.root.classList.add('modal')
    if (!this.dialog.open) this.dialog.showModal()
  }

  private saveSettings() {
    write('settings', this.settings)
    this.root.classList.toggle('swap', this.settings.swap)
    this.on.settings({ ...this.settings, graphics: this.graphics })
  }

  // Flight -------------------------------------------------------------------

  private buildFlight() {
    const camera = glyph(
      'camera',
      'Kamera wechseln',
      '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/>',
    )
    const pause = glyph('pause', 'Pause', '<path d="M9 5v14M15 5v14"/>')
    camera.onclick = (e) => {
      this.on.camera()
      // The space bar is the brake and must not press the button again.
      if (e.detail) camera.blur()
    }
    pause.onclick = () => this.on.pause()
    const value = (text: Text, unit: string) => h('p', {}, text.node, h('small', {}, unit))
    this.lever.append(this.thrust)
    this.ring.append(h('small', {}, 'Ring'), this.ringCount.node, h('small'), this.ringTime.node)
    this.warning.append(this.warningText.node)
    this.brake.hidden = true
    document.body.append(
      h(
        'div',
        { id: 'flight' },
        this.touch,
        this.lever,
        h(
          'div',
          { id: 'hud' },
          h('div', { id: 'numbers' }, value(this.speed, 'km/h'), value(this.altitude, 'm')),
          this.ring,
        ),
        this.warning,
        this.hint,
        this.brake,
        camera,
        pause,
      ),
    )
  }

  private showHint() {
    if (read('hint') === 1) return
    const { swap, tilt } = this.settings
    this.hint.textContent = this.root.classList.contains('touch')
      ? tilt
        ? `Neigen lenkt, ${swap ? 'rechter' : 'linker'} Daumen gibt Schub`
        : `${swap ? 'Linker' : 'Rechter'} Daumen lenkt, ${swap ? 'rechter' : 'linker'} gibt Schub`
      : 'Pfeiltasten lenken, + und − für Schub'
    this.hint.classList.add('on')
    this.hinting = true
  }
  private hideHint() {
    if (!this.hinting) return
    this.hinting = false
    this.hint.classList.remove('on')
    write('hint', 1)
    this.wake()
  }
  private wake() {
    this.lastWake = performance.now()
    if (this.calm) this.root.classList.toggle('calm', (this.calm = false))
  }
  private async keepAwake() {
    if (this.lock && !this.lock.released) return
    try {
      const lock = await navigator.wakeLock?.request('screen')
      if (this.screen === 'flight' && (!this.lock || this.lock.released)) this.lock = lock ?? null
      else void lock?.release()
    } catch {
      // Battery saver or unsupported: the screen may dim.
    }
  }

  private fillPanel(title: string, detail: string, primary: string) {
    const again = primary === 'Nochmal'
    this.panel.classList.toggle('crash', again)
    const button = (text: string, action: () => void) => {
      const b = h('button', {}, text)
      b.onclick = action
      return b
    }
    const main = button(primary, () => (again ? this.on.restart() : this.on.resume()))
    main.className = 'main'
    const actions = h('div', { id: 'actions' }, main)
    if (this.screen === 'pause') actions.append(button('Neustart', () => this.on.restart()))
    actions.append(button('Menü', () => this.on.menu()))
    const heading = h('h2', { id: 'title' }, title)
    const children: Child[] = [
      h('div', { role: 'status' }, heading, h('p', { id: 'detail' }, unbroken(detail))),
      actions,
    ]
    // The settings button may live in the panel while paused: move it back first.
    if (this.panel.contains($('gear'))) $('menu').append($('gear'))
    this.panel.replaceChildren(...children)
    main.focus({ preventScroll: true })
  }

  // Touch --------------------------------------------------------------------

  private buildTouch() {
    const knob = this.stick.firstElementChild as HTMLElement
    this.touch.append(this.stick)
    let stickId = -1
    let ox = 0
    let oy = 0
    let startY = 0
    let startValue = 0

    this.touch.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return
      const left = e.clientX < innerWidth / 2
      if (left === this.settings.swap && stickId < 0) {
        stickId = e.pointerId
        ox = e.clientX
        oy = e.clientY
        this.stick.style.transform = `translate(${ox}px,${oy}px)`
        knob.style.transform = ''
        this.stick.classList.add('on')
        this.on.stick(0, 0, true)
      } else if (left !== this.settings.swap && this.throttleId < 0) {
        this.throttleId = e.pointerId
        startY = e.clientY
        startValue = this.throttle
      } else return
      this.touch.setPointerCapture(e.pointerId)
    })
    this.touch.addEventListener('pointermove', (e) => {
      if (e.pointerId === stickId) {
        const v = stickVector(e.clientX - ox, e.clientY - oy, RADIUS)
        // The base follows a thumb that wanders off, so the way back is always short.
        if (v.pullX || v.pullY) {
          ox += v.pullX
          oy += v.pullY
          this.stick.style.transform = `translate(${ox}px,${oy}px)`
        }
        knob.style.transform = `translate(${v.x * RADIUS}px,${v.y * RADIUS}px)`
        this.on.stick(v.x, v.y, true)
        if (Math.abs(v.x) + Math.abs(v.y) > 0.2) this.hideHint()
      } else if (e.pointerId === this.throttleId) {
        const value = clamp(startValue + (startY - e.clientY) / Math.min(190, innerHeight * 0.45), 0, 1)
        this.showThrottle(value)
        this.on.throttle(value)
        this.throttleHold = performance.now() + 2500
        this.wake()
      }
    })
    const end = (e: PointerEvent) => {
      if (e.pointerId === stickId) {
        stickId = -1
        this.stick.classList.remove('on')
        this.on.stick(0, 0, false)
      } else if (e.pointerId === this.throttleId) this.throttleId = -1
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.touch.addEventListener(type, end)
    // Keeps iOS from starting its edge swipe and the magnifier.
    this.touch.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false })
    this.releaseTouches = () => {
      if (stickId >= 0) this.on.stick(0, 0, false)
      stickId = this.throttleId = -1
      this.stick.classList.remove('on')
      this.setBrake(false)
    }

    this.brake.addEventListener('pointerdown', (e) => {
      this.brake.setPointerCapture(e.pointerId)
      this.setBrake(true)
    })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.brake.addEventListener(type, () => this.setBrake(false))
    this.brake.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false })
  }
  private releaseTouches = () => {}

  private showThrottle(v: number) {
    if (Math.abs(v - this.throttle) < 0.004) return
    this.throttle = v
    this.thrust.style.transform = `scaleY(${v.toFixed(2)})`
    this.lever.classList.add('on')
    clearTimeout(this.leverTimer)
    this.leverTimer = window.setTimeout(() => this.lever.classList.remove('on'), 1500)
  }
  private braking = false
  private setBrake(on: boolean) {
    if (on === this.braking) return
    this.braking = on
    this.brake.classList.toggle('on', on)
    this.on.brake(on)
  }
}

const KEY_HELP =
  'Pfeiltasten lenken · Q E Seitenruder · + − Schub · Leertaste Bremse · F Klappen · C Kamera · P Pause · R Neustart · H Anzeige · M Ton'
const TOUCH_HELP =
  'Eine Hand lenkt, die andere wischt für den Schub auf und ab. Das Fahrwerk fährt von selbst.'
