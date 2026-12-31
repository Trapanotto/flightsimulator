import { program } from '../engine/gl.js'

// Top-down colour map of the loaded aerial photographs around the observer.
// Roofs, distant houses and tree crowns read their real colour from here
// instead of drawing it from a palette. Alpha stays zero without imagery.
export const photoUnit = 30
export const photoGLSL = `
uniform highp sampler2D photoTex;
uniform vec4 photoArea;
vec4 photoColor(vec2 pos,float metres){
 vec2 tc=.5+.5*(pos-photoArea.xy)*photoArea.z;
 vec2 edge=abs(tc-.5);
 if(photoArea.z<=0.||max(edge.x,edge.y)>.499)return vec4(0.);
 vec4 c=textureLod(photoTex,tc,max(0.,log2(metres*photoArea.w)));
 c.a*=1.-smoothstep(.44,.495,max(edge.x,edge.y));
 return c;
}
// Remove the light that was baked in when the photograph was taken. Tree
// cover above a roof must not paint the roof green.
vec4 photoRoof(vec2 centre,vec2 pos,float width){
 vec4 whole=photoColor(centre,max(3.,width*.42));
 vec4 local=photoColor(pos,2.6);
 vec3 c=mix(whole.rgb,local.rgb,.42);
 // Skylight in photographed shade leaves a violet cast.
 c.g+=.8*max(0.,min(c.r,c.b)-c.g);
 float y=dot(c,vec3(.2126,.7152,.0722));
 float level=clamp(y*.92,.24,.66);
 c=mix(vec3(level),c*(level/max(y,.04)),.8);
 float leaves=smoothstep(.012,.06,whole.g-max(whole.r,whole.b));
 return vec4(c,whole.a*(1.-.9*leaves));
}
`
const vertex = `
uniform vec4 rect;
uniform vec3 area,crop;
out vec2 uv;
void main(){
 vec2 corner=vec2(gl_VertexID&1,(gl_VertexID>>1)&1);
 uv=crop.xy+corner*crop.z;
 gl_Position=vec4((rect.xy+corner*rect.zw-area.xy)*area.z,0.,1.);
}`
const fragment = `
in vec2 uv;
uniform highp sampler2D photo;
out vec4 frag;
void main(){frag=vec4(texture(photo,uv).rgb,1.);}`

export class PhotoAtlas {
  constructor(gl) {
    this.gl = gl
    this.copy = program(gl, vertex, fragment)
    this.frame = gl.createFramebuffer()
    this.vao = gl.createVertexArray()
    this.tex = gl.createTexture()
    this.size = 0
    this.area = [0, 0, 0, 1]
    this.time = -Infinity
    this._uniforms = { photoTex: photoUnit, photoArea: this.area }
    this._clear = new Float32Array(4)
    this._area3 = new Float32Array(3)
    this._rect = new Float32Array(4)
    this._crop = new Float32Array(3)
  }
  get uniforms() {
    this._uniforms.photoArea = this.area
    return this._uniforms
  }
  clear() {
    this.area = [0, 0, 0, 1]
    this.key = null
  }
  release() {
    if (!this.size) return
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + photoUnit)
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.activeTexture(gl.TEXTURE0)
    this.size = 0
    this.key = null
    this.area = [0, 0, 0, 1]
    this.time = -Infinity
  }
  prepare(world, cam, quality, lowPower = false) {
    if (!quality) {
      this.release()
      return
    }
    if (!world.drawList?.length) return
    const now = performance.now()
    const cooldown =
      quality === 1 && lowPower ? (cam.pos[1] > 1100 ? 1250 : 900) : cam.pos[1] > 1100 ? 750 : 420
    if (now - this.time < cooldown) return
    const maxTex =
      (typeof this.gl.getParameter === 'function' &&
        Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE))) ||
      4096
    const size = Math.min(maxTex, quality >= 3 ? 3072 : quality === 2 ? 2048 : lowPower ? 1024 : 1536),
      radius = quality >= 3 ? 6800 : quality === 2 ? 5000 : lowPower ? 2800 : 3400
    const unit = 128
    const x = Math.round(cam.pos[0] / unit) * unit,
      z = Math.round(cam.pos[2] / unit) * unit
    // Textures arrive one by one. Redraw only when the visible set changed
    // or after a move that is large compared with the margin of the map.
    let photos = 0
    for (const t of world.drawList) if (t.tex) photos += t.z * 7919 + t.x * 31 + t.y
    const moved = Math.hypot(x - this.area[0], z - this.area[1])
    if (this.key === photos && this.size === size && moved < 380) return
    this.key = photos
    this.time = now
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + photoUnit)
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    if (size !== this.size) {
      this.size = size
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0)
    }
    gl.bindTexture(gl.TEXTURE_2D, null)
    this.area = [x, z, 1 / radius, size / (2 * radius)]
    gl.viewport(0, 0, size, size)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.clearBufferfv(gl.COLOR, 0, this._clear)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindVertexArray(this.vao)
    const area3 = this._area3
    area3[0] = this.area[0]
    area3[1] = this.area[1]
    area3[2] = this.area[2]
    this.copy.use({ area: area3, photo: 0 })
    const rect = this._rect
    const crop = this._crop
    for (const t of world.casters) {
      if (t.x0 > x + radius || t.x0 + t.w < x - radius || t.z0 > z + radius || t.z0 + t.h < z - radius)
        continue
      let source = t
      while (source && !source.tex) source = source.parent
      if (!source) continue
      const scale = 2 ** (source.z - t.z)
      rect[0] = t.x0
      rect[1] = t.z0
      rect[2] = t.w
      rect[3] = t.h
      crop[0] = t.x * scale - source.x
      crop[1] = t.y * scale - source.y
      crop[2] = scale
      this.copy.set('rect', rect)
      this.copy.set('crop', crop)
      gl.bindTexture(gl.TEXTURE_2D, source.tex)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    gl.bindVertexArray(null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.activeTexture(gl.TEXTURE0 + photoUnit)
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.activeTexture(gl.TEXTURE0)
    gl.enable(gl.DEPTH_TEST)
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
  }
}
