import type { AircraftId, Tier } from '../core/contracts.ts'
import { places } from '../core/places.ts'

export type TimeOfDay = 'morning' | 'day' | 'evening'
export type Mode = 'free' | 'rings' | 'runway'
export interface Selection {
  place: string
  aircraft: AircraftId
  time: TimeOfDay
  mode: Mode
}
export interface Settings {
  graphics: 'auto' | Tier
  sound: boolean
  tilt: boolean
  invert: boolean
  /** Stick on the left half, throttle on the right. Only the UI cares. */
  swap: boolean
}

export const AIRCRAFT: readonly AircraftId[] = ['trainer', 'aero', 'jet']
export const TIMES: readonly TimeOfDay[] = ['morning', 'day', 'evening']
export const MODES: readonly Mode[] = ['free', 'rings', 'runway']
const GRAPHICS: readonly Settings['graphics'][] = ['auto', 0, 1, 2, 3]

const pick = <T>(all: readonly T[], v: unknown, fallback: T): T =>
  all.includes(v as T) ? (v as T) : fallback
const flag = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback)
const record = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>

/** Any stored value, however damaged, becomes a valid object. */
export function toSelection(value: unknown): Selection {
  const v = record(value)
  return {
    place: pick(
      places.map((p) => p.id),
      v.place,
      places[0].id,
    ),
    aircraft: pick(AIRCRAFT, v.aircraft, 'trainer'),
    time: pick(TIMES, v.time, 'day'),
    mode: pick(MODES, v.mode, 'free'),
  }
}
export function toSettings(value: unknown): Settings {
  const v = record(value)
  return {
    graphics: pick(GRAPHICS, v.graphics, 'auto'),
    sound: flag(v.sound, true),
    tilt: flag(v.tilt, false),
    invert: flag(v.invert, false),
    swap: flag(v.swap, false),
  }
}

/** Storage can be blocked (private mode, embedded views): then nothing is remembered. */
export function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem('tfs-' + key) ?? 'null')
  } catch {
    return null
  }
}
export function write(key: string, value: unknown) {
  try {
    localStorage.setItem('tfs-' + key, typeof value === 'string' ? value : JSON.stringify(value))
  } catch {
    // Not remembered.
  }
}
