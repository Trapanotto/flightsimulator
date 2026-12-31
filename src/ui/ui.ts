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
import { headingText, stickVector, terrainAhead, timeText } from './format.ts'
import css from './ui.css?inline'

export type { Selection, Settings } from './settings.ts'
export type Screen = 'menu' | 'flight' | 'pause' | 'result'

export interface Handlers {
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
export interface HudExtra {
  ring?: { index: number; count: number; time: number }
  warning?: string
}

const NAMES: Record<AircraftId | Selection['time'] | Selection['mode'], string> = {
  trainer: 'Hochdecker',
  aero: 'Kunstflug',
  jet: 'Jet',
  morning: 'Morgen',
  day: 'Tag',
  evening: 'Abend',
  free: 'Frei',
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

export class UI {
  readonly selection: Selection = toSelection(read('selection'))
  readonly settings: Settings = toSettings(read('settings'))
  private readonly on: Handlers
  private readonly root = document.documentElement
  private screen: Screen = 'menu'
  private waiting = false
  private progress = -1

  private readonly speed = new Text()
  private readonly altitude = new Text()
  private readonly heading = new Text()
  private readonly ringCount = new Text()
  private readonly ringTime = new Text()
  private readonly warningText = new Text()
  private readonly power = new Text()
  private readonly vario = h('i', { id: 'vario' })
  private readonly ring = h('p', { id: 'ring', hidden: '' })
  private readonly warning = h('p', { id: 'warning', role: 'alert' })
  private readonly hint = h('p', { id: 'hint' })
  private readonly toastLine = h('p', { id: 'toast', role: 'status' })
  private readonly touch = h('div', { id: 'touch' })
  private readonly stick = h('div', { id: 'stick' }, h('i'))
  private readonly thrust = h('i')
  private readonly brake = h('button', { id: 'brake' }, 'Bremse')
  private readonly panel = h('section', { id: 'panel' })
  private readonly dialog = h('dialog', { 'aria-label': 'Einstellungen' })

  private lastHud = 0
  private lastWake = 0
  private calm = false
  private hinting = false
  private throttle = 0
  private throttleId = -1
  /** Until then the lever shows the thumb's last setting while the engine spools up. */
  private throttleHold = 0
  private toastTimer = 0
  private lock: WakeLockSentinel | null = null

  constructor(handlers: Handlers) {
    this.on = handlers
    document.head.append(h('style', {}, css))
    this.root.dataset.screen = 'menu'
    this.root.classList.toggle('touch', isTouch())
    this.root.classList.toggle('swap', this.settings.swap)
    // Escape closes the dialog and must not reach the flight controls behind it.
    this.dialog.onkeydown = (e) => e.stopPropagation()
    this.dialog.onclose = () => this.root.classList.remove('modal')
    this.buildMenu()
    this.buildFlight()
    this.buildTouch()
    document.body.append(this.panel, this.dialog, this.toastLine)

    addEventListener('keydown', (e) => this.key(e))
    addEventListener('pointerdown', (e) => {
      // Hybrid devices get the touch controls with the first touch.
      if (e.pointerType === 'touch') this.root.classList.add('touch')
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
    // Settings and credits stay reachable in both places.
    const host = screen === 'menu' ? $('menu') : this.panel
    if (screen !== 'result') host.append($('gear'), $('credit'))
    if (screen === 'menu' && before !== 'menu') $('fly').focus({ preventScroll: true })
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
    this.heading.set(headingText(s.heading))
    const climb = Math.abs(s.verticalSpeed) < 0.3 ? 0 : clamp(s.verticalSpeed / 10, -1, 1)
    this.vario.style.transform = `scaleY(${climb.toFixed(2)})`

    const ring = extra.ring
    if (this.ring.hidden !== !ring) this.ring.hidden = !ring
    if (ring) {
      this.ringCount.set(`${ring.index}/${ring.count}`)
      this.ringTime.set(timeText(ring.time))
    }
    const warning =
      extra.warning ||
      (s.onGround ? '' : s.stall > 0.55 ? 'Strömungsabriss' : terrainAhead(s) ? 'Gelände' : '')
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
        this.saveSelection()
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

  private step(by: number) {
    const i = places.findIndex((p) => p.id === this.selection.place)
    this.selection.place = places[(i + by + places.length) % places.length].id
    this.saveSelection()
    const where = $('where')
    where.style.setProperty('--dir', String(by))
    where.classList.add('out')
    setTimeout(() => {
      this.paintPlace()
      where.classList.remove('out')
    }, 200)
  }

  private paintPlace() {
    const p = places.find((q) => q.id === this.selection.place)!
    $('name').textContent = p.name
    $('region').textContent = p.region
    write('label', `${p.name}|${p.region}`)
  }

  private saveSelection() {
    this.root.dataset.time = this.selection.time
    write('selection', this.selection)
    this.on.select(this.selection)
  }

  private fly() {
    if (this.waiting) return
    this.setWaiting(true)
    this.on.start(this.selection)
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

  private openSettings() {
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
      line('graphics', 'Grafik', [
        ['auto', 'Auto'],
        ...(['Leicht', 'Mittel', 'Hoch', 'Ultra'].map((n, i) => [i, n]) as [Tier, string][]),
      ]),
      line('sound', 'Ton', onOff),
      line('invert', 'Höhe umkehren', onOff),
      ...(touch
        ? [
            line('tilt', 'Neigung steuert', onOff),
            line('swap', 'Steuerhand', [
              [false, 'Rechts'],
              [true, 'Links'],
            ]),
          ]
        : []),
      close,
      h('p', { class: 'fine' }, touch ? TOUCH_HELP : unbroken(KEY_HELP)),
      h(
        'p',
        { class: 'fine' },
        'Luftbild © swisstopo. Höhen: produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.',
      ),
    )
    this.root.classList.add('modal')
    this.dialog.showModal()
  }

  private saveSettings() {
    write('settings', this.settings)
    this.root.classList.toggle('swap', this.settings.swap)
    this.on.settings({ ...this.settings })
  }

  // Flight -------------------------------------------------------------------

  private buildFlight() {
    const camera = glyph(
      'camera',
      'Kamera wechseln',
      '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/>',
    )
    const pause = glyph('pause', 'Pause', '<path d="M9 5v14M15 5v14"/>')
    camera.onclick = () => this.on.camera()
    pause.onclick = () => this.on.pause()
    const value = (text: Text, unit: string, ...more: Child[]) =>
      h('p', {}, ...more, text.node, ...(unit ? [h('small', {}, unit)] : []))
    this.ring.append(h('small', {}, 'Ring'), this.ringCount.node, h('small'), this.ringTime.node)
    this.warning.append(this.warningText.node)
    this.brake.hidden = true
    document.body.append(
      h(
        'div',
        { id: 'flight' },
        this.touch,
        h(
          'div',
          { id: 'hud' },
          h(
            'div',
            { id: 'numbers' },
            value(this.speed, 'km/h'),
            value(this.altitude, 'm', this.vario),
            value(this.heading, ''),
          ),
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
    this.hint.textContent = this.root.classList.contains('touch')
      ? this.settings.swap
        ? 'Links lenken, rechts Schub'
        : 'Rechts lenken, links Schub'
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
    try {
      const lock = await navigator.wakeLock?.request('screen')
      if (this.screen === 'flight') this.lock = lock ?? null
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
    if (again || this.screen === 'pause') actions.append(button('Menü', () => this.on.menu()))
    const heading = h('h2', { id: 'title' }, title)
    const children: Child[] = [
      h('div', { role: 'status' }, heading, h('p', { id: 'detail' }, unbroken(detail))),
      actions,
    ]
    // Gear and credits may live in the panel while paused: move them back first.
    if (this.panel.contains($('gear'))) $('menu').append($('gear'), $('credit'))
    this.panel.replaceChildren(...children)
    main.focus({ preventScroll: true })
  }

  // Touch --------------------------------------------------------------------

  private buildTouch() {
    const knob = this.stick.firstElementChild as HTMLElement
    const track = h('div', { id: 'thrust' }, this.thrust)
    this.touch.append(track, h('span', { id: 'thrust-label' }, this.power.node), this.stick)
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
    this.throttle = v
    const percent = Math.round(v * 100)
    this.power.set(percent + ' %')
    this.thrust.style.transform = `scaleY(${percent / 100})`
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
