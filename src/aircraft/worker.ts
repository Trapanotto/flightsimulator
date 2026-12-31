import type { AircraftId } from '../core/contracts.ts'
import { buildNow } from './build.ts'

// Imported by the page itself when no worker could be started; exports do not survive the worker bundle.
if (typeof document !== 'undefined') Object.assign(globalThis, { buildAircraft: buildNow })
else {
  const port = self as unknown as {
    onmessage: (e: MessageEvent<{ id: AircraftId; detail: number }>) => void
    postMessage(data: unknown, transfer: Transferable[]): void
  }
  port.onmessage = ({ data }) => {
    const mesh = buildNow(data.id, data.detail)
    port.postMessage(mesh, [mesh.vertices, mesh.indices.buffer as ArrayBuffer])
  }
}
