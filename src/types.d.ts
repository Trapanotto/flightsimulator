/// <reference types="vite/client" />

declare module '*?url' {
  const src: string
  export default src
}

declare global {
  class AudioWorkletProcessor {
    readonly port: MessagePort
    constructor()
  }
  function registerProcessor(name: string, ctor: typeof AudioWorkletProcessor): void
  const sampleRate: number
}

export interface AircraftSpec {
  id: string
  name: string
  type: string
  length: number
  span: number
  cruise: number
  stall: number
  limit: number
  thrust: number
  agility: number
  clearance: number
  reg: string
  retract: boolean
}

export interface CameraState {
  pos: number[]
  r: number[]
  u: number[]
  f: number[]
  tan?: number
}

export interface LiveWeatherObs {
  time?: string
  wind: number
  direction: number
  axis: [number, number]
  gust?: number
  wind80?: number
  dir80?: number
  visibility: number
  base: number
  temperature: number
  dewPoint?: number
  qnh?: number
  freezingLevelM?: number
  icingRisk?: 'none' | 'light' | 'moderate' | string
  layers?: Array<{ base: number; top: number; cover: number }>
  blending?: boolean
  metar?: string
}

export type QualityLevel = 0 | 1 | 2 | 3

export interface HardwareProfile {
  renderer: string
  mobile: boolean
  weakGpu: boolean
  lowMemory: boolean
  weakDevice: boolean
  highEndGpu: boolean
  saveData: boolean
  hdr: boolean
  parallelCompile: boolean
  maxTextureSize: number
  anisotropyCap: number
  workerBudget: number
}

export interface FlightSettings {
  weather: number
  hour: number
  quality: QualityLevel | number
  wind: number
  sound: boolean
  atc: boolean
  assist: boolean
  hudMode?: 'full' | 'compact' | 'off'
  failureMode?: 'off' | 'rare' | 'realistic' | 'intense'
  headShake?: boolean
  timeCycle?: boolean
  adaptive?: boolean
  buildings?: boolean
  traffic?: boolean
  roadTraffic?: boolean
  ships?: boolean
  trails?: boolean
  minimap?: boolean
  lightning?: boolean
  motionBlur?: boolean
  touch?: boolean
  debug?: boolean
  live?: LiveWeatherObs | null
}

export interface AtcMessage {
  time: number
  freq: string
  station: string
  text: string
  kind: string
  until?: number
}
