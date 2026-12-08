// Minimal fallback stages so the engine runs before the real lighting/post modules are plugged in.
import { drawFullscreen, FULLSCREEN_VS, Program } from '../core/gl';
import { v3set } from '../core/math';
import type { Engine } from './engine';
import type { FrameState, GBuffer, HdrTarget, LightingStage, PostStage, ShadowCascade } from './types';

export class BasicLighting implements LightingStage {
  private prog!: Program;
  init(engine: Engine) {
    this.prog = new Program(engine.gl, FULLSCREEN_VS, /* glsl */ `
#include <frame>
in vec2 v_uv; out vec4 o_color;
uniform sampler2D u_albedo, u_normal, u_material, u_depth;
void main() {
  float d = texture(u_depth, v_uv).r;
  vec3 ray = viewRay(v_uv);
  vec3 sky = mix(vec3(0.55, 0.7, 0.95), vec3(0.12, 0.3, 0.75), clamp(ray.y * 1.5, 0.0, 1.0)) * u_sunColor.w * 6.0;
  if (d >= 1.0) { o_color = vec4(sky, 1.0); return; }
  vec4 a = texture(u_albedo, v_uv); vec4 n = texture(u_normal, v_uv); vec4 m = texture(u_material, v_uv);
  vec3 albedo = a.rgb * a.rgb;
  float ndl = max(dot(n.xyz, u_sunDir.xyz), 0.0);
  vec3 amb = mix(u_ambientGround.rgb, u_ambientSky.rgb, n.y * 0.5 + 0.5) * a.a;
  vec3 c = albedo * (u_sunColor.rgb * ndl + amb) / PI + albedo * m.g * 64.0;
  float dist = length(relPosFromDepth(v_uv, d));
  float fog = 1.0 - exp(-dist * 3.0 / u_weather.y);
  o_color = vec4(mix(c, sky, fog), 1.0);
}`, { label: 'basic-lighting' });
  }
  prepare(frame: FrameState): ShadowCascade[] {
    const day = Math.max(0, Math.min(1, frame.env.sunDir[1] * 6 + 0.5));
    v3set(frame.env.sunColor, 10 * day, 9.5 * day, 8.5 * day);
    v3set(frame.env.ambientSky, 1.2 * day + 0.01, 1.6 * day + 0.012, 2.4 * day + 0.02);
    v3set(frame.env.ambientGround, 0.5 * day, 0.45 * day, 0.35 * day);
    return [];
  }
  beginCascade() {}
  render(frame: FrameState, g: GBuffer, hdr: HdrTarget) {
    const gl = frame.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, hdr.fbo);
    gl.viewport(0, 0, hdr.width, hdr.height);
    this.prog.use().setTex('u_albedo', 0, g.albedo).setTex('u_normal', 1, g.normal).setTex('u_material', 2, g.material).setTex('u_depth', 3, g.depth);
    drawFullscreen(gl);
  }
}

export class BasicPost implements PostStage {
  private prog!: Program;
  init(engine: Engine) {
    this.prog = new Program(engine.gl, FULLSCREEN_VS, /* glsl */ `
#include <frame>
in vec2 v_uv; out vec4 o_color;
uniform sampler2D u_hdr;
void main() {
  vec3 c = texture(u_hdr, v_uv).rgb * u_misc.x * 0.18;
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  o_color = vec4(pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`, { label: 'basic-post' });
  }
  render(frame: FrameState, _g: GBuffer, hdr: HdrTarget, target: WebGLFramebuffer | null, w: number, h: number) {
    const gl = frame.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, w, h);
    this.prog.use().setTex('u_hdr', 0, hdr.color);
    drawFullscreen(gl);
  }
}
