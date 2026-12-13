// Generate the weather atlas on the GPU only when its coverage changes.
// One pixel covers 93.75 m. The centre snaps to 128-pixel increments so
// overlapping regions and mip levels match exactly after a recenter.
import { program } from './gl.js'

export const atlasSize = 1536
export const atlasSpan = 144000
export function atlasCentre(pos, motion, last) {
  const x = pos[0] - motion[0],
    z = pos[2] - motion[1]
  const a = x + 0.26 * z,
    b = z - 0.26 * x
  if (last && Math.max(Math.abs(a - last[0]), Math.abs(b - last[1])) <= 9500) return last
  return [12000 * Math.round(a / 12000), 12000 * Math.round(b / 12000)]
}

const vertex = `
void main(){
 vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
 gl_Position=vec4(p*2.-1.,0.,1.);
}`

// Matches frontField in weather-front.js. The GPU readback test checks
// CPU agreement and overlap across the atlas seams far from the start.
const field = `
uniform vec2 centre;
out vec4 weather;
void main(){
 vec2 axis=centre+(gl_FragCoord.xy-768.)*93.75;
 float a=axis.x,b=axis.y;
 float i=floor(a/44500.+.5);
 float phase=i*2.3999632;
 float local=a-i*44500.-3860.*sin(phase);
 float weight=smoothstep(6400.,19600.,abs(b));
 float turn=weight*(.42*sin(b*.000081+phase)+.37*sin(b*.000151));
 float s=b*.0001745329252+turn+.79*phase;
 float bend=610.*sin(3.*s)+625.*sin(5.*s)-188.*sin(12.*s);
 float d=local-bend-2050.*weight*sin(b*.000172+phase);
 float cells=.5+.34*cos(6.*s)+.16*cos(11.*s+.72);
 float spread=(780.+876.*cells)*(1.+.225*sin(phase*.53));
 float core=1.-smoothstep(.15,1.38,abs(d)/spread);
 float bank=1.-smoothstep(.44,2.62,abs(d+211.)/spread);
 float detached=smoothstep(.07,.92,sin(5.*s+1.73))*
     (1.-smoothstep(218.,2010.,abs(d+6750.-886.*cos(4.*s))));
 float strength=.25*bank+core*(.53+.39*cells)+.78*detached;
 float rain=smoothstep(.19,.95,strength);
 float cloud=.82*bank+.24*core+.925*detached+
   .42*smoothstep(.12,.93,sin(4.*s-1.1))*(1.-smoothstep(110.,2200.,abs(d-5520.)));
 float fog=.54*rain+.73*(1.-smoothstep(533.,2328.,abs(d+1348.)))*(.94-.38*sin(3.*s))+.46*detached;
 float wet=max(max(rain,.93*(1.-smoothstep(952.,5480.,abs(d+1353.)))*(.75+.25*cells)),detached);
 weather=vec4(cloud,rain,fog,wet);
}`

export class FrontAtlas {
  constructor(gl) {
    this.gl = gl
    this.map = gl.createTexture()
    this.origin = null
    gl.activeTexture(gl.TEXTURE0 + 21)
    gl.bindTexture(gl.TEXTURE_2D, this.map)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
    gl.activeTexture(gl.TEXTURE0)
  }
  update(pos, motion) {
    const centre = atlasCentre(pos, motion, this.origin)
    if (centre === this.origin) return centre
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + 21)
    gl.bindTexture(gl.TEXTURE_2D, this.map)
    if (!this.shader) {
      this.shader = program(gl, vertex, field)
      this.fbo = gl.createFramebuffer()
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        atlasSize,
        atlasSize,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      )
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.map, 0)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error('Wetterkarte konnte nicht aufgebaut werden')
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.bindVertexArray(null)
    gl.disable(gl.DEPTH_TEST)
    gl.viewport(0, 0, atlasSize, atlasSize)
    this.shader.use({ centre })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.activeTexture(gl.TEXTURE0)
    this.origin = centre
    return centre
  }
}
