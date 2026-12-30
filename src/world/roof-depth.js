import { program } from '../engine/gl.js'

// Buildings from vector outlines and the surveyed 3D meshes rarely have
// identical slopes. Even a translucent roof writes depth and would obscure
// its replacement until the very last frame. Start both layers at the same
// terrain depth, blend their colours, then restore the nearest occluder for
// traffic, screen-space reflections and navigation lights.
export class RoofDepth {
  constructor(gl) {
    this.gl = gl
    this.frame = gl.createFramebuffer()
    this.depth = gl.createTexture()
    this.w = 0
    this.h = 0
    this.source = null
    this.valid = false
    this._combineU = { shadowDepth: 18 }
    this.combine = program(
      gl,
      `
   void main(){
     gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
   }`,
      `
   uniform highp sampler2D shadowDepth;
   out vec4 frag;
   void main(){
     gl_FragDepth=texelFetch(shadowDepth,ivec2(gl_FragCoord.xy),0).x;
     frag=vec4(0.);
   }`,
    )
  }
  begin(target) {
    if (!target?.enabled) {
      if (this.w || this.h) {
        const gl = this.gl
        gl.activeTexture(gl.TEXTURE0 + 18)
        gl.bindTexture(gl.TEXTURE_2D, this.depth)
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.DEPTH_COMPONENT24,
          1,
          1,
          0,
          gl.DEPTH_COMPONENT,
          gl.UNSIGNED_INT,
          null,
        )
        gl.bindTexture(gl.TEXTURE_2D, null)
        gl.activeTexture(gl.TEXTURE0)
        this.w = this.h = 0
        this.source = null
        this.valid = false
      }
      return false
    }
    const gl = this.gl,
      { w, h } = target
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.frame)
    if (this.w !== w || this.h !== h || target.color !== this.source) {
      gl.activeTexture(gl.TEXTURE0 + 18)
      gl.bindTexture(gl.TEXTURE_2D, this.depth)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.DEPTH_COMPONENT24,
        w,
        h,
        0,
        gl.DEPTH_COMPONENT,
        gl.UNSIGNED_INT,
        null,
      )
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      gl.activeTexture(gl.TEXTURE0)
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.color, 0)
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depth, 0)
      this.valid = gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
      this.source = target.color
      this.w = w
      this.h = h
    }
    if (!this.valid) {
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.frame)
      return false
    }
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST)
    return true
  }
  restore(target) {
    this.gl.bindFramebuffer(this.gl.DRAW_FRAMEBUFFER, target.frame)
  }
  merge() {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + 18)
    gl.bindTexture(gl.TEXTURE_2D, this.depth)
    gl.activeTexture(gl.TEXTURE0)
    gl.colorMask(false, false, false, false)
    this.combine.use(this._combineU)
    gl.bindVertexArray(null)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.colorMask(true, true, true, true)
  }
}
