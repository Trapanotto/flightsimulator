import { townsGLSL } from '../world/towns.js'
import { program } from './gl.js'
import { CloudPass } from './cloud-history.js'
import { dot, sub } from './math.js'

// Select the main lake by approximate solid angle, not tile count. Smaller
// lakes at other elevations retain the screen-space path.
const lakeScore = new Map()
export function dominantLake(tiles, cam, previous = null) {
  lakeScore.clear()
  let best = 0,
    level = null
  const cx = cam.pos[0],
    cy = cam.pos[1],
    cz = cam.pos[2]
  const fx = cam.f[0],
    fy = cam.f[1],
    fz = cam.f[2]
  for (const { water, x0, z0, w, h } of tiles) {
    if (!water?.level || cy < water.level - 0.5) continue
    const rx = x0 + w * 0.5 - cx,
      ry = water.level - cy,
      rz = z0 + h * 0.5 - cz
    const r = Math.hypot(w, h) * 0.5,
      d = Math.hypot(rx, ry, rz)
    if (d - r > 19700 || rx * fx + ry * fy + rz * fz + r < d * 0.49) continue
    // Avoid alternating planes when two lakes have nearly equal screen area.
    const priority = water.level === previous ? 1.12 : 1
    const importance = (w * h * water.fraction * priority) / (d * d + r * r * 0.38 + 100)
    const area = (lakeScore.get(water.id) ?? 0) + importance
    lakeScore.set(water.id, area)
    if (area > best) {
      best = area
      level = water.level
    }
  }
  return best > 0.008 ? level : null
}
export function mirrorView(u, level) {
  return {
    view: u.view.map((v, i) => (i >= 3 && i <= 5 ? -v : v)),
    lens: u.lens.map((v) => v * 1.32),
    eye: [u.eye[0], 2 * level - u.eye[1], u.eye[2]],
  }
}
export class LakeMirror {
  constructor(gl, full, common, groundVert, primary, backdrop) {
    this.gl = gl
    this.frame = gl.createFramebuffer()
    this.color = gl.createTexture()
    this.depth = gl.createRenderbuffer()
    this.primary = primary
    this.backdrop = backdrop
    this.clouds = new CloudPass(gl, full, primary.shader, primary.history.filter)
    this.revision = 0
    this._reflectionU = {}
    this._viewport = [0, 0]
    this.terrain = program(
      gl,
      groundVert,
      common +
        townsGLSL +
        `
    in vec3 vpos,N;
    in vec2 uv;
    uniform sampler2D ortho,lakeMask,parentMap;
    uniform vec3 parentUV;
    uniform float detailMix;
    uniform float level;
    out vec4 frag;
    void main(){
      vec3 p=eye+vpos;
      if(p.y<level-.12||texture(lakeMask,uv).r>.47)discard;
      vec3 col=texture(ortho,uv).rgb;
      if(detailMix<1.)col=mix(texture(parentMap,uv*parentUV.z+parentUV.xy).rgb,col,detailMix);
      vec3 photo=col;
      // Grade the photograph like the shore above it.
      col.g+=.85*max(0.,min(col.r,col.b)-col.g);
      float grey=dot(col,vec3(.235,.664,.101));
      col=max(vec3(.0),(mix(vec3(grey),col,1.02)-.25)*1.05+.252);
      float shadow=cloudShade(p);
      vec2 weather=frontMotion.w>0.?weatherCell(p.xz,0.).ga:vec2(rain);
      float direct=max(0.,dot(normalize(N),sun)+.09)*(1.-shadow*.86)*(1.-weather.x*.72);
      if(frontMotion.w>0.)col*=1.-.29*weather.x-.094*weather.y;
      col*=light*(vec3(.564,.656,.79)+vec3(.654,.534,.411)*sunTint()*direct);
      col*=mix(vec3(1.),vec3(.711,.93,1.58),night);
      col+=cityLights(p,normalize(N),length(vpos),0.,photo);
      frag=vec4(atmosphere(col,vpos),1.);
    }`,
    )
  }
  release() {
    if (!this.w && !this.h) return
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, this.color)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      this.hdr ? gl.RGBA16F : gl.RGBA8,
      1,
      1,
      0,
      gl.RGBA,
      this.hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null,
    )
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, 1, 1)
    gl.bindRenderbuffer(gl.RENDERBUFFER, null)
    this.w = this.h = 0
    this.previous = null
  }
  render(world, cam, u, quality, buildings, revision, hdr = false) {
    const gl = this.gl
    const level = quality ? dominantLake(world.drawList, cam, this.previous?.level) : null
    u.mirrorLevel = -12000
    u.mirrorMap = 5
    if (level === null) {
      this.release()
      this.previous = null
      this.clouds.history.previous = null
      return
    }
    const size = quality === 2 ? 0.48 : 0.33
    const w = Math.max(32, Math.round(u.viewport[0] * size)),
      h = Math.max(32, Math.round(u.viewport[1] * size))
    const { view, lens, eye } = mirrorView(u, level)
    const changed = w !== this.w || h !== this.h
    const last = this.previous
    const now = performance.now()
    const moveLimit = Math.max(12, Math.abs(eye[1] - level) * 0.04)
    const dirty =
      changed ||
      this.hdr !== hdr ||
      !last ||
      last.level !== level ||
      now - this.stamp >
        (buildings?.transitioning ? (quality === 2 ? 64 : 90) : quality === 2 ? 120 : 180) ||
      last.weather !== revision ||
      Math.abs(last.pulse - u.pulse) > 0.15 ||
      Math.hypot(...sub(eye, last.eye)) > moveLimit ||
      dot(last.f, cam.f) < (quality === 2 ? 0.9999 : 0.9997) ||
      dot(last.r, cam.r) < (quality === 2 ? 0.9998 : 0.9995) ||
      Math.abs(last.lens[0] - lens[0]) > 0.01
    gl.activeTexture(gl.TEXTURE13)
    gl.bindTexture(gl.TEXTURE_2D, this.color)
    if (dirty) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
      if (changed || this.hdr !== hdr) {
        this.hdr = hdr
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          hdr ? gl.RGBA16F : gl.RGBA8,
          w,
          h,
          0,
          gl.RGBA,
          hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
          null,
        )
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
          gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.color, 0)
        gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth)
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth)
        gl.bindRenderbuffer(gl.RENDERBUFFER, null)
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null)
          gl.activeTexture(gl.TEXTURE0)
          return
        }
        this.w = w
        this.h = h
      }
      this._viewport[0] = w
      this._viewport[1] = h
      const reflection = /** @type {any} */ (Object.assign(this._reflectionU, u))
      reflection.level = level
      reflection.eye = eye
      reflection.view = view
      reflection.lens = lens
      reflection.waterLine = level
      reflection.viewport = this._viewport
      reflection.aerialObjects = 1
      reflection.frame = this.revision++ % 256
      reflection.steps = quality === 2 ? 36 : 26
      // Terrain and windows need better resolution than soft cloud edges.
      this.clouds.render(reflection, Math.ceil(w * 0.68), Math.ceil(h * 0.68), revision + '/' + level)
      gl.viewport(0, 0, w, h)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      this.backdrop.use(reflection)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.enable(gl.DEPTH_TEST)
      world.draw(this.terrain, reflection)
      if (buildings && Math.abs(eye[1] - level) < 1350) {
        const flip = (v) => [v[0], -v[1], v[2]]
        buildings.draw(
          { ...cam, r: flip(cam.r), u: flip(cam.u), f: flip(cam.f), pos: eye, tan: lens[1] },
          reflection,
          quality,
          true,
        )
      }
      gl.bindVertexArray(null)
      gl.disable(gl.DEPTH_TEST)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      this.primary.history.bind()
      this.stamp = now
      this.previous = {
        view,
        lens,
        eye,
        level,
        weather: revision,
        pulse: u.pulse,
        r: cam.r.slice(),
        f: cam.f.slice(),
      }
    }
    gl.activeTexture(gl.TEXTURE0)
    u.mirrorLevel = level
    u.mirrorMap = 13
    u.mirrorView = this.previous.view
    u.mirrorLens = this.previous.lens
  }
}
