import { describe, expect, it } from 'vitest';
import { Camera } from '../../engine/camera';
import { createEnvironment } from '../../engine/environment';
import type { FrameState } from '../../engine/types';
import { buildPC21, pc21RestState } from '../models/pc21';
import { AircraftInstance, type GpuModel } from '../render/aircraftRenderer';
import { Emitter, ParticleSystem, RibbonTrail, RIBBON_STYLES } from '../render/particles';
import * as SH from '../render/shaders';
import { MAX_OCCLUDERS, MAX_STAINS, occlusionAt, packOccluders, packStains, OIL } from '../lib/livery';

const model = buildPC21();
const fakeGpu = { model, lods: model.lods.map((l) => ({ minPixels: l.minPixels, triangles: l.mesh.triangleCount })) } as unknown as GpuModel;

function frame(i: number, cam = new Camera()): FrameState {
  return { gl: null as never, engine: null as never, time: i / 60, dt: 1 / 60, frameIndex: i, width: 1920, height: 1080, camera: cam, env: createEnvironment() };
}

describe('aircraft shaders (static checks)', () => {
  const vs = Object.entries(SH).filter(([k, v]) => k.endsWith('_VS') && typeof v === 'string') as [string, string][];
  const fs = Object.entries(SH).filter(([k, v]) => k.endsWith('_FS') && typeof v === 'string') as [string, string][];
  it('vertex shaders apply curvature + log depth (except shadow)', () => {
    for (const [k, src] of vs) {
      if (k === 'SHADOW_VS') { expect(src).not.toMatch(/applyCurvature|logDepth/); continue; }
      expect(src, k).toMatch(/applyCurvature\(/);
      expect(src, k).toMatch(/logDepthVarying\(/);
    }
  });
  it('fragment shaders write log depth; G-buffer shaders use writeGBuffer', () => {
    for (const [k, src] of fs) {
      if (k === 'SHADOW_FS') continue;
      expect(src, k).toMatch(/gl_FragDepth = logDepth\(v_logz\)/);
      if (src.includes('<gbuffer>')) expect(src, k).toMatch(/writeGBuffer\(/);
      else expect(src, k).toMatch(/out vec4 o_color/);
    }
  });
  it('no int literals in float initialisers / no sampling of scene depth', () => {
    for (const [k, src] of [...vs, ...fs]) {
      expect(src, k).not.toMatch(/\bfloat\s+\w+\s*=\s*-?\d+\s*;/);
      expect(src, k).not.toMatch(/u_depth|u_sceneDepth/);
    }
  });
  it('uniform budget fits WebGL2 minimums', () => {
    expect(SH.DEFINES.MAX_BONES * 3 + SH.DEFINES.MAX_BONES / 2).toBeLessThanOrEqual(240);
    // paint/decal 4 vec4 each, stains 3, occluders 2, + panel/misc uniforms and ints
    expect((SH.DEFINES.MAX_PAINT + SH.DEFINES.MAX_DECALS) * 4 + SH.DEFINES.MAX_STAINS * 3 + SH.DEFINES.MAX_OCCLUDERS * 2 + 12).toBeLessThanOrEqual(220);
  });
  it('no GLSL ES 3.00 reserved words used as identifiers', () => {
    const reserved = ['patch', 'sample', 'filter', 'input', 'output', 'active', 'common', 'partition', 'superp', 'namespace', 'using', 'cast', 'half', 'fixed', 'unsigned', 'external', 'interface', 'long', 'short', 'double', 'goto', 'inline', 'noinline', 'public', 'static', 'extern', 'class', 'union', 'enum', 'typedef', 'template', 'this', 'resource', 'sizeof', 'buffer', 'shared', 'texture2D'];
    const decl = new RegExp(String.raw`\b(?:float|int|bool|vec[234]|ivec[234]|mat[234]|sampler2D|in|out|uniform)\s+(?:${reserved.join('|')})\b`);
    for (const [k, src] of [...vs, ...fs]) expect(src, k).not.toMatch(decl);
  });
  it('declared uniform arrays match the packed livery sizes', () => {
    expect(SH.AIRCRAFT_FS).toMatch(/u_stain\[MAX_STAINS \* 3\]/);
    expect(SH.AIRCRAFT_FS).toMatch(/u_occ\[MAX_OCCLUDERS \* 2\]/);
    expect(SH.AIRCRAFT_FS).toMatch(/writeGBuffer\(albedo, n, rough, metal, ao,/);
  });
});

describe('livery packing (stains / occluders)', () => {
  it('stains pack 12 floats each with colour + roughness', () => {
    const p = packStains([{ start: [1, 2, 3], dir: [0, 0, 2], length: 4, radius: 0.5, strength: 0.6, mirrorX: true, color: OIL, roughness: 0.2 }]);
    expect(p.data.length).toBe(MAX_STAINS * 12);
    expect(Array.from(p.data.slice(0, 12)).map((x) => +x.toFixed(4))).toEqual([1, 2, 3, -0.5, 0, 0, 4, 0.6, +OIL[0].toFixed(4), +OIL[1].toFixed(4), +OIL[2].toFixed(4), 0.2]);
  });
  it('occluders pack inverse radii and mirror sign; CPU reference darkens the centre only', () => {
    const occ = [{ center: [1, 0, 0] as [number, number, number], radii: [0.5, 0.25, 2] as [number, number, number], strength: 0.6, mirrorX: true }];
    const p = packOccluders(occ);
    expect(p.data.length).toBe(MAX_OCCLUDERS * 8);
    expect(Array.from(p.data.slice(0, 8))).toEqual([1, 0, 0, -0.6000000238418579, 2, 4, 0.5, 0]);
    expect(occlusionAt(occ, [1, 0, 0])).toBeCloseTo(0.4);
    expect(occlusionAt(occ, [-1, 0, 0])).toBeCloseTo(0.4);
    expect(occlusionAt(occ, [2, 0, 0])).toBe(1);
    expect(packOccluders(undefined).count).toBe(0);
  });
});

describe('AircraftInstance', () => {
  const mk = () => {
    const st = pc21RestState();
    st.position.set([100, 50, -20]);
    const inst = new AircraftInstance(model, fakeGpu, () => st, new ParticleSystem(256));
    return { st, inst };
  };
  it('bones place the rest pose camera-relative', () => {
    const { inst } = mk();
    const cam = new Camera();
    cam.position.set([90, 50, -20]);
    const f = frame(1, cam);
    inst.update(f);
    inst.prepare(f);
    // root bone: identity rotation, translation = aircraft - camera
    expect(Array.from(inst.bones.slice(0, 12))).toEqual([1, 0, 0, 10, 0, 1, 0, 0, 0, 0, 1, 0]);
    expect(inst.lod).toBe(0);
  });
  it('overrides move a part and its children; clearOverrides restores', () => {
    const { inst } = mk();
    const f = frame(1);
    const wing = inst.partIndex('wingOuterR'), ail = inst.partIndex('aileronR');
    inst.setPartOverride('wingOuterR', [100, 40, -20], null);
    inst.update(f);
    expect(inst.world[wing][13]).toBeCloseTo(40);
    expect(inst.world[ail][13]).toBeCloseTo(40);
    expect(inst.world[inst.partIndex('fin')][13]).toBeCloseTo(50);
    const parts = inst.getParts();
    expect(parts[wing].overridden).toBe(true);
    expect(parts.reduce((a, p) => a + p.massFraction, 0)).toBeCloseTo(1, 5);
    inst.clearOverrides();
    inst.update(frame(2));
    expect(inst.world[ail][13]).toBeCloseTo(50);
  });
  it('pilot hiding / part visibility / damage are packed per bone', () => {
    const { st, inst } = mk();
    inst.setPilotVisible(false);
    inst.setPartDamage('fin', 0.7);
    inst.setPartVisible('rudder', false);
    let f = frame(1);
    inst.update(f); inst.prepare(f);
    const head = inst.partIndex('pilotHeadFront'), fin = inst.partIndex('fin'), rud = inst.partIndex('rudder');
    expect(Array.from(inst.bones.slice(head * 12, head * 12 + 12)).every((x) => x === 0)).toBe(true);
    expect(Array.from(inst.bones.slice(rud * 12, rud * 12 + 12)).every((x) => x === 0)).toBe(true);
    expect(inst.partFx[fin * 2 + 1]).toBeCloseTo(0.7);
    inst.setPilotVisible(true);
    st.occupied = false;
    f = frame(2);
    inst.update(f); inst.prepare(f);
    expect(inst.bones[head * 12]).toBe(0);
  });
  it('propeller spins and blades fade into the disc', () => {
    const { st, inst } = mk();
    st.propRpm = 2000;
    for (let i = 1; i < 10; i++) inst.update(frame(i));
    expect(inst.ctx.propBlur[0]).toBe(1);
    const f = frame(10);
    inst.update(f); inst.prepare(f);
    const blade = model.anchors.props[0].bladeParts[0];
    expect(inst.partFx[blade * 2]).toBe(1); // fully faded; bone zeroed so nothing is rasterised
    expect(inst.bones[blade * 12]).toBe(0);
  });
  it('canopy channel opens the canopy to the right', () => {
    const { inst } = mk();
    inst.canopyOpen = 1;
    inst.update(frame(1));
    const c = inst.partIndex('canopy');
    const top = model.parts[c].aabb!.max;
    const p = inst.partPoint(c, [0, top[1], -0.5]);
    expect(p[0] - 100).toBeGreaterThan(0.3);
  });
  it('interior detection from the camera position', () => {
    const { inst } = mk();
    const cam = new Camera();
    const eye = model.walk.seats[0].eye;
    cam.position.set([100 + eye[0], 50 + eye[1], -20 + eye[2]]);
    inst.update(frame(1, cam));
    expect(inst.interior).toBe(true);
    const head = inst.partIndex('pilotHeadFront');
    expect(inst.effectiveVisibility[head]).toBe(0);
    expect(inst.effectiveVisibility[inst.partIndex('pilotHeadRear')]).toBeGreaterThan(0);
  });
  it('touchdown emits tyre smoke', () => {
    const st = pc21RestState();
    const ps = new ParticleSystem(512);
    const inst = new AircraftInstance(model, fakeGpu, () => st, ps);
    st.gearCompression = [0, 0, 0];
    st.groundSpeed = 40;
    inst.update(frame(1));
    st.gearCompression = [0, 0.3, 0.3];
    inst.update(frame(2));
    expect(ps.count).toBeGreaterThan(10);
  });
});

describe('particles', () => {
  it('pool emits, ages and retires', () => {
    const ps = new ParticleSystem(64);
    for (let i = 0; i < 100; i++) ps.emit('sparks', [0, 10, 0], [5, 0, 0]);
    expect(ps.count).toBe(64);
    for (let i = 0; i < 120; i++) ps.update(1 / 60);
    expect(ps.count).toBe(0);
  });
  it('emitter rate × intensity', () => {
    const ps = new ParticleSystem(4096);
    const em = new Emitter(ps, { style: 'blackSmoke', rate: 100 });
    let n = 0;
    for (let i = 0; i < 60; i++) n += em.update(1 / 60, [i, 0, 0], [60, 0, 0], 0.5);
    expect(n).toBeGreaterThanOrEqual(49);
    expect(n).toBeLessThanOrEqual(51);
  });
  it('ribbon keeps points for its lifetime', () => {
    const r = new RibbonTrail({ ...RIBBON_STYLES.wingtipVortex, minSpacing: 0 }, 64);
    for (let i = 0; i < 30; i++) r.update(1 / 60, [i, 0, 0], 1);
    expect(r.length).toBe(30);
    for (let i = 0; i < 120; i++) r.update(1 / 60, [0, 0, 0], 0);
    expect(r.length).toBe(0);
  });
});
