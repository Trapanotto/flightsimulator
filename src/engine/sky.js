import { AtmosphereCore, viewGLSL } from './sky-core.js'
import * as hq from './sky-hq.js'

export { viewGLSL }

/** Compatibility wrapper that bundles high-quality passes synchronously for tests. */
export class Atmosphere extends AtmosphereCore {
  constructor(gl, lowPower = false) {
    super(gl, lowPower, hq)
  }
}
