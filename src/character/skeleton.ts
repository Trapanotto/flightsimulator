// Skeleton of the player character (15 joints, rest pose = standing, arms down, facing -Z, origin at the pelvis).
// Pure maths, no GL. Joint matrices map REST-POSE model space points to POSED model space and are uploaded as
// bone matrices for the skinned character renderer (render/characterRenderer.ts).
//
// Rest pose: soles at y = -0.92, head top at y = +0.86 (1.78 m), eyes at y ≈ +0.76.

export type JointName =
  | 'pelvis' | 'torso' | 'head'
  | 'upperArmL' | 'lowerArmL' | 'upperArmR' | 'lowerArmR'
  | 'upperLegL' | 'lowerLegL' | 'upperLegR' | 'lowerLegR'
  | 'handL' | 'handR' | 'footL' | 'footR';

export interface Joint { name: JointName; parent: number; pivot: [number, number, number] }

/** Joint table (index = bone index; parents precede children). */
export const JOINTS: Joint[] = [
  { name: 'pelvis', parent: -1, pivot: [0, 0, 0] },
  { name: 'torso', parent: 0, pivot: [0, 0.08, 0] },
  { name: 'head', parent: 1, pivot: [0, 0.6, 0.01] },
  { name: 'upperArmL', parent: 1, pivot: [-0.205, 0.5, 0.01] },
  { name: 'lowerArmL', parent: 3, pivot: [-0.235, 0.22, 0.01] },
  { name: 'upperArmR', parent: 1, pivot: [0.205, 0.5, 0.01] },
  { name: 'lowerArmR', parent: 5, pivot: [0.235, 0.22, 0.01] },
  { name: 'upperLegL', parent: 0, pivot: [-0.1, -0.02, 0] },
  { name: 'lowerLegL', parent: 7, pivot: [-0.1, -0.46, 0] },
  { name: 'upperLegR', parent: 0, pivot: [0.1, -0.02, 0] },
  { name: 'lowerLegR', parent: 9, pivot: [0.1, -0.46, 0] },
  { name: 'handL', parent: 4, pivot: [-0.245, -0.03, 0.0] },
  { name: 'handR', parent: 6, pivot: [0.245, -0.03, 0.0] },
  { name: 'footL', parent: 8, pivot: [-0.1, -0.84, 0.01] },
  { name: 'footR', parent: 10, pivot: [0.1, -0.84, 0.01] },
];
export const JOINT_COUNT = JOINTS.length;
export const JOINT_INDEX: Record<JointName, number> = Object.fromEntries(JOINTS.map((j, i) => [j.name, i])) as Record<JointName, number>;

type E3 = [number, number, number];
/** Per joint Euler angles (rad) about the pivot, order Z·Y·X (X first). +X swings a hanging limb forward (-Z). */
export interface FullPose { joints: Record<JointName, E3>; rootPos: E3; rootRot: E3 }

export function createPose(): FullPose {
  const joints = {} as Record<JointName, E3>;
  for (const j of JOINTS) joints[j.name] = [0, 0, 0];
  return { joints, rootPos: [0, 0, 0], rootRot: [0, 0, 0] };
}

const D = Math.PI / 180;
/** Seated in a cockpit seat, hands on stick/throttle (used by the seated / opening / closing activities). */
export const SEATED: Partial<Record<JointName, E3>> = {
  torso: [-8 * D, 0, 0],
  upperLegL: [84 * D, 0, 4 * D], upperLegR: [84 * D, 0, -4 * D],
  lowerLegL: [-78 * D, 0, 0], lowerLegR: [-78 * D, 0, 0],
  upperArmR: [28 * D, 0, 6 * D], lowerArmR: [62 * D, 0, 0],
  upperArmL: [22 * D, 0, -16 * D], lowerArmL: [70 * D, -10 * D, 0],
  footL: [14 * D, 0, 0], footR: [14 * D, 0, 0],
};

// ---------------------------------------------------------------- matrices (column-major 4x4, Float64)
function rotZYX(o: Float64Array, o16: number, ex: number, ey: number, ez: number) {
  const cx = Math.cos(ex), sx = Math.sin(ex), cy = Math.cos(ey), sy = Math.sin(ey), cz = Math.cos(ez), sz = Math.sin(ez);
  // R = Rz * Ry * Rx
  o[o16 + 0] = cz * cy; o[o16 + 1] = sz * cy; o[o16 + 2] = -sy; o[o16 + 3] = 0;
  o[o16 + 4] = cz * sy * sx - sz * cx; o[o16 + 5] = sz * sy * sx + cz * cx; o[o16 + 6] = cy * sx; o[o16 + 7] = 0;
  o[o16 + 8] = cz * sy * cx + sz * sx; o[o16 + 9] = sz * sy * cx - cz * sx; o[o16 + 10] = cy * cx; o[o16 + 11] = 0;
  o[o16 + 12] = 0; o[o16 + 13] = 0; o[o16 + 14] = 0; o[o16 + 15] = 1;
}
function mul16(out: Float64Array, oo: number, a: Float64Array, ao: number, b: Float64Array, bo: number) {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[oo + c * 4 + r] =
        a[ao + r] * b[bo + c * 4] + a[ao + 4 + r] * b[bo + c * 4 + 1] + a[ao + 8 + r] * b[bo + c * 4 + 2] + a[ao + 12 + r] * b[bo + c * 4 + 3];
    }
  }
}
const _local = new Float64Array(16);
const _tmp = new Float64Array(16);
const _root = new Float64Array(16);

/**
 * Per-joint model-space matrices of a pose (Float64, 16 floats per joint, JOINTS order).
 * out must have JOINT_COUNT*16 elements.
 */
export function poseMatrices(pose: FullPose, out: Float64Array): Float64Array {
  rotZYX(_root, 0, pose.rootRot[0], pose.rootRot[1], pose.rootRot[2]);
  _root[12] = pose.rootPos[0]; _root[13] = pose.rootPos[1]; _root[14] = pose.rootPos[2];
  for (let i = 0; i < JOINT_COUNT; i++) {
    const j = JOINTS[i], e = pose.joints[j.name];
    // local = T(p) R T(-p)
    rotZYX(_local, 0, e[0], e[1], e[2]);
    const px = j.pivot[0], py = j.pivot[1], pz = j.pivot[2];
    _local[12] = px - (_local[0] * px + _local[4] * py + _local[8] * pz);
    _local[13] = py - (_local[1] * px + _local[5] * py + _local[9] * pz);
    _local[14] = pz - (_local[2] * px + _local[6] * py + _local[10] * pz);
    if (j.parent < 0) mul16(out, i * 16, _root, 0, _local, 0);
    else { mul16(_tmp, 0, out, j.parent * 16, _local, 0); for (let k = 0; k < 16; k++) out[i * 16 + k] = _tmp[k]; }
  }
  return out;
}

/** Transform a rest-pose point by joint matrix i. */
export function transformPoint(m: Float64Array, joint: number, x: number, y: number, z: number, out: ArrayLike<number> & { [i: number]: number }) {
  const o = joint * 16;
  out[0] = m[o] * x + m[o + 4] * y + m[o + 8] * z + m[o + 12];
  out[1] = m[o + 1] * x + m[o + 5] * y + m[o + 9] * z + m[o + 13];
  out[2] = m[o + 2] * x + m[o + 6] * y + m[o + 10] * z + m[o + 14];
  return out;
}

/** Eye point in the head's rest frame (between the eyes, just behind the brow). */
export const EYE_REST: E3 = [0, 0.765, -0.085];
