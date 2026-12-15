import { describe, expect, it } from 'vitest';
import { Matrix4 } from 'three/webgpu';
import { isAffineMatrix, needsBindRepair, repairBindPose } from '../src/assets/skinned-bind';

/** A malformed bind matrix: translation in the homogeneous row (elements 3/7). */
function malformed(translation: [number, number, number]): Matrix4 {
  const m = new Matrix4();
  m.elements[3] = translation[0];
  m.elements[7] = translation[1];
  m.elements[11] = translation[2];
  return m;
}

function devFromIdentity(m: Matrix4): number {
  const e = m.elements;
  const I = new Matrix4().elements;
  let sum = 0;
  for (let i = 0; i < 16; i++) sum += Math.abs(e[i] - I[i]);
  return sum;
}

describe('skinned bind repair (W10)', () => {
  it('detects non-affine exported bind matrices', () => {
    expect(isAffineMatrix(new Matrix4())).toBe(true);
    expect(isAffineMatrix(new Matrix4().setPosition(1, 2, 3))).toBe(true);
    expect(isAffineMatrix(malformed([2.67, 0.19, 0]))).toBe(false);
  });

  it('repairs a translated bone so boneWorld × inverse is identity', () => {
    const boneWorld = new Matrix4().setPosition(2.67, 5.1, -1.2);
    const inverses = [malformed([2.67, 5.1, -1.2])];
    expect(needsBindRepair(inverses)).toBe(true);

    const repaired = repairBindPose({
      bones: [{ matrixWorld: boneWorld }],
      boneInverses: inverses,
    });
    expect(repaired).toBe(1);
    expect(needsBindRepair(inverses)).toBe(false);

    const product = boneWorld.clone().multiply(inverses[0]);
    expect(devFromIdentity(product)).toBeLessThan(1e-6);
  });

  it('leaves correct affine bind matrices untouched', () => {
    const boneWorld = new Matrix4().setPosition(0, 1.44, 0);
    const correct = boneWorld.clone().invert();
    const inverses = [correct.clone()];
    expect(repairBindPose({ bones: [{ matrixWorld: boneWorld }], boneInverses: inverses })).toBe(0);
    expect(inverses[0].elements).toEqual(correct.elements);
  });

  it('ignores mismatched bone/matrix counts instead of throwing', () => {
    expect(repairBindPose({ bones: [], boneInverses: [malformed([1, 0, 0])] })).toBe(0);
  });
});
