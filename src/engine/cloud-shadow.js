import { program } from './gl.js'
import { cloudDensity } from './weather.js'
import { getQualityTier } from '../core/quality.js'

// Optical thickness in four height bands along the sunlight direction.
// A texel is a column of the actual advected 3D cloud field, not a second
// weather pattern. Sampling above a summit ignores clouds below the rock.
const columns = `
in vec2 uv;
out vec4 frag;
uniform vec4 shadowPlane;
uniform float shadowSteps;
void main(){
  float span=cloudLayer.y-cloudLayer.x;
  float dz=span/(4.*shadowSteps);
  vec3 ray=sun/max(.105,sun.y);
  vec2 centre=shadowPlane.xy+uv*shadowPlane.w;
  vec3 o=vec3(centre.x,shadowPlane.z,centre.y);
  vec3 base=o+ray*(cloudLayer.x-shadowPlane.z);
  base.y=cloudLayer.x;
  ray.y=1.;
  vec4 optical=vec4(0.);
  // Equal vertical intervals, slightly off-centre quadrature in alternate
  // layers. Keep the sampling pattern attached to the atmosphere.
  for(int k=0;k<4;k++){
    float sum=0.;
    for(int j=0;j<6;j++){
      if(float(j)>=shadowSteps)break;
      float h=dz*(float(k)*shadowSteps+float(j)+(j%2==0?.42:.58));
      sum+=densityAt(base+ray*h,.48);
    }
    optical[k]=1.-exp(-sum*dz*.00234/max(.22,sun.y));
  }
  frag=optical;
}`

export class CloudShadow {
  constructor(gl, full, common) {
    this.gl = gl
    this.cast = program(gl, full, common + cloudDensity + columns)
    this.fbo = gl.createFramebuffer()
    this.maps = [gl.createTexture(), gl.createTexture()]
    this.front = 0
    this.size = 0
    this.job = null
    this.plane = null
    this.stamp = -Infinity
    this.key = ''
    this.advance = 0
    this._castU = {}
    this._zeroPlane = new Float32Array(4)
    this._plane = new Float32Array(4)
    this._jobPlane = new Float32Array(4)
    this._columnWind = new Float32Array(2)
  }
  get map() {
    return this.maps[this.front]
  }
  update(u, q, revision) {
    const gl = this.gl
    const tier = getQualityTier(q)
    const maxTex =
      (typeof gl.getParameter === 'function' && Number(gl.getParameter(gl.MAX_TEXTURE_SIZE))) || 4096
    const use = q > 0 && u.cover > 0.05 && u.night < 0.99
    const size = Math.min(maxTex, tier.cloudShadowSize)
    const radius = tier.cloudShadowRadius
    const steps = tier.cloudShadowSteps
    const grid = (2 * radius) / size
    const anchor = (v) => Math.round(v / grid) * grid
    const advance = u.frontMotion[3] > 0 ? u.frontMotion[2] : u.windSpeed * u.time
    const x = u.eye[0],
      z = u.eye[2]
    if (!this.size || (use && size !== this.size) || (!use && this.size > 1)) {
      const n = use ? size : 1
      gl.activeTexture(gl.TEXTURE0 + 24)
      for (const tex of this.maps) {
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      }
      gl.bindTexture(gl.TEXTURE_2D, null)
      this.size = n
      this.plane = null
      this.job = null
    }
    const age = u.time - this.stamp
    if (use) {
      const immediate =
        !this.plane ||
        this.key !== revision ||
        age < 0 ||
        Math.hypot(this.plane[0] - x, this.plane[1] - z) > 4000
      if (immediate) {
        this.job = null
        this._plane[0] = anchor(x)
        this._plane[1] = anchor(z)
        this._plane[2] = 1400
        this._plane[3] = radius
        this.plane = this._plane
        this.stamp = u.time
        this.key = revision
        this.advance = advance
        gl.activeTexture(gl.TEXTURE0 + 24)
        gl.bindTexture(gl.TEXTURE_2D, null)
        gl.bindVertexArray(null)
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_2D,
          this.maps[this.front],
          0,
        )
        gl.disable(gl.DEPTH_TEST)
        gl.disable(gl.SCISSOR_TEST)
        gl.viewport(0, 0, size, size)
        const cu = Object.assign(this._castU, u)
        cu.shadowPlane = this._plane
        cu.shadowSteps = steps
        this.cast.use(cu)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      } else {
        if (
          !this.job &&
          (age > tier.cloudShadowAge ||
            Math.abs(advance - this.advance) > 45 ||
            Math.hypot(this.plane[0] - x, this.plane[1] - z) > 750)
        ) {
          this._jobPlane[0] = anchor(x)
          this._jobPlane[1] = anchor(z)
          this._jobPlane[2] = 1400
          this._jobPlane[3] = radius
          this.job = { step: 0, stamp: u.time, key: revision, advance, steps }
        }
        if (this.job) {
          const back = this.front ^ 1
          const tex = this.maps[back]
          const step = this.job.step
          const y0 = (step * size) >> 2
          const y1 = ((step + 1) * size) >> 2
          gl.bindVertexArray(null)
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
          gl.disable(gl.DEPTH_TEST)
          gl.viewport(0, 0, size, size)
          gl.enable(gl.SCISSOR_TEST)
          gl.scissor(0, y0, size, y1 - y0)
          const cu = Object.assign(this._castU, u)
          cu.shadowPlane = this._jobPlane
          cu.shadowSteps = this.job.steps
          this.cast.use(cu)
          gl.drawArrays(gl.TRIANGLES, 0, 3)
          gl.disable(gl.SCISSOR_TEST)
          gl.bindFramebuffer(gl.FRAMEBUFFER, null)
          this.job.step++
          if (this.job.step >= 4) {
            this.front = back
            this._plane[0] = this._jobPlane[0]
            this._plane[1] = this._jobPlane[1]
            this._plane[2] = this._jobPlane[2]
            this._plane[3] = this._jobPlane[3]
            this.plane = this._plane
            this.stamp = this.job.stamp
            this.key = this.job.key
            this.advance = this.job.advance
            this.job = null
          }
        }
      }
    }
    gl.activeTexture(gl.TEXTURE0 + 24)
    gl.bindTexture(gl.TEXTURE_2D, this.maps[this.front])
    gl.activeTexture(gl.TEXTURE0)
    u.shadowColumns = 24
    u.columnPlane = use ? this.plane : this._zeroPlane
    const cw = this._columnWind
    if (use) {
      const shift = advance - this.advance
      cw[0] = u.windAxis[0] * shift
      cw[1] = u.windAxis[1] * shift
    } else {
      cw[0] = 0
      cw[1] = 0
    }
    u.columnWind = cw
  }
}
