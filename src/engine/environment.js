import { program } from './gl.js'
import { clamp } from './math.js'
import { getQualityTier } from '../core/quality.js'

// Image-based lighting. A probe at the camera records the actual sky, the
// clouds and the surrounding terrain as an HDR cube map. Its GGX-filtered
// levels light glossy materials. A cosine integral over the same picture
// yields six directional sky colours for every diffuse surface.
const defaultProbeSize = 128
export const probeLevels = 6
// Post-processing uses these two units for flat pictures. Cube maps and
// arrays have binding points of their own and never meet them in a program.
export const environmentUnit = 28
export const surfaceUnit = 27

// `view` rows of the six faces, in the texel order that WebGL prescribes.
const axes = [
  [0, 0, -1, 0, -1, 0, 1, 0, 0],
  [0, 0, 1, 0, -1, 0, -1, 0, 0],
  [1, 0, 0, 0, 0, 1, 0, 1, 0],
  [1, 0, 0, 0, 0, -1, 0, -1, 0],
  [1, 0, 0, 0, -1, 0, 0, 0, 1],
  [-1, 0, 0, 0, -1, 0, 0, 0, -1],
]
const columns = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]
export const probeFaces = axes.map((m) => ({ view: columns(m), forward: m.slice(6) }))

// Expects the uniforms light and warmth in the surrounding program.
export const skyFillGLSL = `
uniform vec3 skyCube[6];
uniform float environmentPower;
// Diffuse skylight for a normal in world space, as a display value.
vec3 skyFill(vec3 n){
  vec3 w=n*n;
  return w.x*skyCube[n.x>0.?0:1]+w.y*skyCube[n.y>0.?2:3]+w.z*skyCube[n.z>0.?4:5];
}
// Actual skylight relative to an even sky at the same hour. Materials with
// their own tuned ambient term follow clouds, slopes and sunsets with it.
vec3 skyRatio(vec3 n){
  if(environmentPower<.5)return vec3(1.);
  vec3 even=mix(vec3(.595,.67,.765),vec3(.534,.601,.77),warmth)*(.79+.21*n.y)*light;
  return clamp(skyFill(n)/max(even,vec3(.004)),.45,1.7);
}
`
const filterGLSL = `
uniform samplerCube source,previous;
uniform mat3 view;
uniform float rough,keep;
in vec2 uv;
out vec4 frag;
const float PI=3.14159265;
vec2 hammersley(int i,float n){
  uint b=uint(i);
  b=(b<<16u)|(b>>16u);
  b=((b&0x55555555u)<<1u)|((b&0xAAAAAAAAu)>>1u);
  b=((b&0x33333333u)<<2u)|((b&0xCCCCCCCCu)>>2u);
  b=((b&0x0F0F0F0Fu)<<4u)|((b&0xF0F0F0F0u)>>4u);
  b=((b&0x00FF00FFu)<<8u)|((b&0xFF00FF00u)>>8u);
  return vec2((float(i)+.5)/n,float(b)*2.3283064365e-10);
}
void frame(vec3 n,out vec3 t,out vec3 b){
  t=normalize(cross(abs(n.y)<.99?vec3(0.,1.,0.):vec3(1.,0.,0.),n));
  b=cross(n,t);
}
`
const prefilter =
  filterGLSL +
  `
uniform float cubeSize;
void main(){
  vec3 n=normalize(vec3(uv,1.)*view),t,b;
  frame(n,t,b);
  vec3 sum=vec3(0.);
  float total=0.;
  if(rough<.01)sum=textureLod(source,n,0.).rgb,total=1.;
  else{
    float a=rough*rough;
    const int count=40;
    for(int i=0;i<count;i++){
      vec2 x=hammersley(i,float(count));
      float phi=2.*PI*x.y;
      float ct=sqrt((1.-x.x)/(1.+(a*a-1.)*x.x));
      float st=sqrt(1.-ct*ct);
      vec3 h=t*(st*cos(phi))+b*(st*sin(phi))+n*ct;
      vec3 l=2.*dot(n,h)*h-n;
      float nl=dot(n,l);
      if(nl<=0.)continue;
      // Read the level whose texels cover the solid angle of this sample.
      float k=ct*ct*(a*a-1.)+1.;
      float pdf=a*a/(PI*k*k)*.25+.0001;
      float level=.5*log2(6.*cubeSize*cubeSize/(4.*PI*float(count)*pdf))+.7;
      sum+=textureLod(source,l,max(0.,level)).rgb*nl;
      total+=nl;
    }
  }
  vec3 col=sum/max(.001,total);
  if(keep>0.)col=mix(col,textureLod(previous,n,rough*${probeLevels - 1}.).rgb,keep);
  frag=vec4(col,1.);
}`
const irradiance =
  filterGLSL +
  `
void main(){
  int i=int(gl_FragCoord.x);
  vec3 n=vec3(0.),t,b;
  n[i/2]=1.-2.*float(i%2);
  frame(n,t,b);
  vec3 sum=vec3(0.);
  const int count=128;
  for(int j=0;j<count;j++){
    vec2 x=hammersley(j,float(count));
    float r=sqrt(x.x),phi=2.*PI*x.y;
    vec3 l=t*(r*cos(phi))+b*(r*sin(phi))+n*sqrt(1.-x.x);
    sum+=textureLod(source,l,4.).rgb;
  }
  frag=vec4(sum/float(count),1.);
}`

// Without a probe: the same six colours from the time of day alone.
export function analyticSky({ light, warmth }) {
  const day = [0.595, 0.67, 0.765],
    evening = [0.534, 0.601, 0.77]
  return [0, 0, 1, -1, 0, 0].map((y) =>
    day.map((v, i) => (v + (evening[i] - v) * warmth) * (0.79 + 0.21 * y) * light),
  )
}
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
// Direction and hue come from the picture, the level from the calibrated
// daylight curve. Exposure then stays continuous when the probe updates.
export function balanceSky(pixels, base) {
  const raw = base.map((_, i) => [0, 1, 2].map((k) => Math.sqrt(Math.max(0, pixels[i * 4 + k]))))
  const up = luma(raw[2])
  if (!(up > 1e-4) || !Number.isFinite(up)) return base
  const level = luma(base[2]) / up
  return raw.map((c, i) => {
    const grey = luma(c),
      reference = luma(base[i])
    const wanted = clamp(grey * level, reference * 0.62, reference * 1.22)
    return c.map((v) => (grey > 1e-5 ? (0.5 * (v / grey) + 0.5) * wanted : reference))
  })
}

function packSky(sky, out) {
  for (let i = 0; i < 6; i++) {
    const c = sky[i]
    out[i * 3] = c[0]
    out[i * 3 + 1] = c[1]
    out[i * 3 + 2] = c[2]
  }
  return out
}
export class Environment {
  /** @type {Float32Array | undefined} */
  pixels
  /** @param {any} terrain */
  constructor(gl, full, clouds, backdrop, terrain) {
    this.gl = gl
    this.clouds = clouds
    this.backdrop = backdrop
    this.terrain = terrain
    this.filter = program(gl, full, prefilter)
    this.diffuse = program(gl, full, irradiance)
    this.frame = gl.createFramebuffer()
    this.cloudFrame = gl.createFramebuffer()
    this.step = 0
    this.cycle = 0
    this.power = 0
    this.sky = null
    this.lastReadback = -Infinity
    this.fenceAge = 0
    this._skyFlat = new Float32Array(18)
    this._faceTiles = []
    this._sceneU = {}
    this.probeSize = defaultProbeSize
    this._eye = new Float32Array(3)
    this._lens = new Float32Array([1, 1])
    this._viewport = new Float32Array([defaultProbeSize, defaultProbeSize])
  }
  allocate(probeSize = defaultProbeSize) {
    const gl = this.gl
    const maxTex =
      (typeof gl.getParameter === 'function' && Number(gl.getParameter(gl.MAX_TEXTURE_SIZE))) || 4096
    const size = Math.min(maxTex, probeSize)
    if (this.capture && this.probeSize === size) return
    if (this.capture) {
      gl.deleteTexture(this.capture)
      for (const tex of this.cubes) gl.deleteTexture(tex)
      for (const tex of this.fog) gl.deleteTexture(tex)
      gl.deleteTexture(this.average)
      gl.deleteRenderbuffer(this.depth)
      gl.deleteBuffer(this.transfer)
      if (this.fence) {
        gl.deleteSync(this.fence)
        this.fence = null
      }
    }
    this.probeSize = size
    this._viewport[0] = size
    this._viewport[1] = size
    const cube = (mips) => {
      const tex = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex)
      gl.texStorage2D(gl.TEXTURE_CUBE_MAP, mips, gl.RGBA16F, size, size)
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, k, gl.CLAMP_TO_EDGE)
      return tex
    }
    const flat = (format, w, h) => {
      const tex = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
      return tex
    }
    gl.activeTexture(gl.TEXTURE0)
    this.capture = cube(Math.log2(size) + 1)
    this.cubes = [cube(probeLevels), cube(probeLevels)]
    this.fog = [flat(gl.RGBA16F, 64, 64), flat(gl.RGBA8, 64, 64)]
    this.average = flat(gl.RGBA32F, 6, 1)
    this.depth = gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, size, size)
    gl.bindRenderbuffer(gl.RENDERBUFFER, null)
    this.transfer = gl.createBuffer()
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.transfer)
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 96, gl.STREAM_READ)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.cloudFrame)
    this.fog.forEach((tex, i) =>
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0),
    )
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])
  }
  // One small job per frame. After a jump or a change of weather the whole
  // cycle runs at once, so that no aircraft reflects the previous valley.
  update(world, u, quality, revision, hdr) {
    const base = analyticSky(u)
    u.environmentMap = environmentUnit
    u.surfaceMaps = surfaceUnit
    if (!quality || !hdr) {
      this.power = 0
      this.key = null
      u.environmentPower = 0
      u['skyCube[0]'] = packSky(base, this._skyFlat)
      return
    }
    const gl = this.gl
    const tier = getQualityTier(quality)
    const wantedSize = tier.iblSize
    const resized =
      !this.capture ||
      this.probeSize !== Math.min(Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096, wantedSize)
    if (resized) this.allocate(wantedSize)
    const far =
      this.eye &&
      Math.hypot(u.eye[0] - this.eye[0], u.eye[1] - this.eye[1], u.eye[2] - this.eye[2]) > 2500
    const reset = resized || this.key !== revision || !this.ready
    if (reset) {
      this.key = revision
      this.step = 0
      this.fresh = true
      for (let i = 0; i <= probeLevels + 1; i++) this.advance(world, u, quality)
    } else if (far) {
      this.wait = 0
      this.advance(world, u, quality)
    } else if (this.wait > 0) this.wait--
    else this.advance(world, u, quality)
    this.receive()
    gl.activeTexture(gl.TEXTURE0 + environmentUnit)
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.cubes[this.cycle])
    gl.activeTexture(gl.TEXTURE0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindVertexArray(null)
    const target = this.pixels ? balanceSky(this.pixels, base) : base
    if (this.sky && !reset) {
      for (let i = 0; i < 6; i++) {
        const cur = this.sky[i]
        const tgt = target[i]
        cur[0] += (tgt[0] - cur[0]) * 0.06
        cur[1] += (tgt[1] - cur[1]) * 0.06
        cur[2] += (tgt[2] - cur[2]) * 0.06
      }
    } else this.sky = target
    u.environmentPower = 1
    u['skyCube[0]'] = packSky(this.sky, this._skyFlat)
  }
  advance(world, u, quality = 1) {
    if (this.step < 6) this.face(world, u, this.step)
    else this.convolve(this.step - 6)
    this.step++
    if (this.step > 7) {
      this.step = 0
      this.wait = getQualityTier(quality).iblWait
      this.ready = true
      this.fresh = false
    }
  }
  face(world, u, i) {
    const gl = this.gl,
      { view, forward } = probeFaces[i]
    if (!i) {
      this._eye[0] = u.eye[0]
      this._eye[1] = u.eye[1]
      this._eye[2] = u.eye[2]
      this.eye = this._eye
    }
    const scene = Object.assign(this._sceneU, u)
    scene.view = view
    scene.lens = this._lens
    scene.eye = this.eye
    scene.viewport = this._viewport
    scene.waterLine = -12000
    scene.level = -12000
    scene.aerialObjects = 1
    scene.reflectionPass = 0
    scene.steps = 30
    scene.frame = 0
    scene.hdrSky = true
    gl.bindVertexArray(null)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.cloudFrame)
    gl.viewport(0, 0, 64, 64)
    this.clouds.shader.use(scene)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.activeTexture(gl.TEXTURE5)
    gl.bindTexture(gl.TEXTURE_2D, this.fog[0])
    gl.activeTexture(gl.TEXTURE10)
    gl.bindTexture(gl.TEXTURE_2D, this.fog[1])
    gl.activeTexture(gl.TEXTURE0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    this.attach(this.capture, i, 0)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth)
    gl.viewport(0, 0, this.probeSize, this.probeSize)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    this.backdrop.use(scene)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.enable(gl.DEPTH_TEST)
    const [x, y, z] = this.eye
    const source = world.casters ?? world.drawList
    const tiles = this._faceTiles
    tiles.length = 0
    for (let i = 0; i < source.length; i++) {
      const t = source[i]
      const r = Math.hypot(t.w, t.h) * 0.6 + 300
      const dx = t.x0 + t.w / 2 - x,
        dz = t.z0 + t.h / 2 - z,
        dy = (t.terrain?.high ?? 500) - y
      if (dx * forward[0] + dy * forward[1] + dz * forward[2] > Math.hypot(dx, dy, dz) * 0.5 - r)
        tiles.push(t)
    }
    world.draw(this.terrain, scene, tiles)
    gl.disable(gl.DEPTH_TEST)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null)
    this.clouds.history.bind()
  }
  attach(tex, face, level) {
    const gl = this.gl
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_CUBE_MAP_POSITIVE_X + face,
      tex,
      level,
    )
  }
  convolve(stage) {
    const gl = this.gl
    gl.bindVertexArray(null)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.activeTexture(gl.TEXTURE4)
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.cubes[this.cycle])
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.capture)
    if (!stage) gl.generateMipmap(gl.TEXTURE_CUBE_MAP)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    const next = 1 - this.cycle
    const levels = stage ? [2, 3, 4, 5] : [0, 1]
    for (const level of levels) {
      gl.viewport(0, 0, this.probeSize >> level, this.probeSize >> level)
      for (let i = 0; i < 6; i++) {
        this.attach(this.cubes[next], i, level)
        this.filter.use({
          source: 0,
          previous: 4,
          cubeSize: this.probeSize,
          view: probeFaces[i].view,
          rough: level / (probeLevels - 1),
          keep: this.fresh ? 0 : 0.5,
        })
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
    }
    if (!stage) return
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.average, 0)
    gl.viewport(0, 0, 6, 1)
    this.diffuse.use({ source: 0 })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    const now = performance.now()
    const needReadback = !this.pixels || this.fresh || now - this.lastReadback > 8000
    if (!this.fence && needReadback) {
      this.lastReadback = now
      this.fenceAge = 4
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.transfer)
      gl.readPixels(0, 0, 6, 1, gl.RGBA, gl.FLOAT, 0)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
      this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    }
    this.cycle = next
  }
  // Collect the six averages once the GPU has finished them, never waiting.
  receive() {
    const gl = this.gl
    if (!this.fence) return
    if (this.fenceAge > 0) {
      this.fenceAge--
      return
    }
    if (gl.getSyncParameter(this.fence, gl.SYNC_STATUS) !== gl.SIGNALED) return
    gl.deleteSync(this.fence)
    this.fence = null
    this.pixels ??= new Float32Array(24)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.transfer)
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.pixels)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
  }
}
