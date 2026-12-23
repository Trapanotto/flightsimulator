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
