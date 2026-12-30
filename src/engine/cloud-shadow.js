import { program } from './gl.js'
import { cloudDensity } from './weather.js'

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
    this.map = gl.createTexture()
    this.size = 0
    this._castU = {}
    this._zeroPlane = [0, 0, 0, 0]
    this._columnWind = [0, 0]
  }
  update(u, q, revision) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + 24)
    gl.bindTexture(gl.TEXTURE_2D, this.map)
    const use = q > 0 && u.cover > 0.05 && u.night < 0.99
    const size = q === 2 ? 512 : 320
    const radius = q === 2 ? 20480 : 19200
    const grid = (2 * radius) / size
    const anchor = (v) => Math.round(v / grid) * grid
    const advance = u.frontMotion[3] > 0 ? u.frontMotion[2] : u.windSpeed * u.time
    const [x, , z] = u.eye
    if (!this.size || (use && size !== this.size) || (!use && this.size > 1)) {
      const n = use ? size : 1
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      this.size = n
      this.plane = null
    }
    const age = u.time - this.stamp
    if (
      use &&
      (!this.plane ||
        this.key !== revision ||
        age < 0 ||
        age > (q === 2 ? 0.42 : 0.67) ||
        Math.abs(advance - this.advance) > 31 ||
        Math.hypot(this.plane[0] - x, this.plane[1] - z) > 750)
    ) {
      this.plane = [anchor(x), anchor(z), 1400, radius]
      this.stamp = u.time
      this.key = revision
      this.advance = advance
      gl.bindVertexArray(null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.map, 0)
      gl.disable(gl.DEPTH_TEST)
      gl.viewport(0, 0, size, size)
      const cu = Object.assign(this._castU, u)
      cu.shadowPlane = this.plane
      cu.shadowSteps = q === 2 ? 6 : 4
      this.cast.use(cu)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }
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
