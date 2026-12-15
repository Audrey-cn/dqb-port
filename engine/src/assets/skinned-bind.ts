/**
 * Skinning-bind repair for the exported DQB character GLBs (W10).
 *
 * Every shipped cast GLB writes its `inverseBindMatrices` with a non-affine
 * homogeneous row: the translation ends up in elements [3]/[7]/[11] instead of
 * the usual column 3 ([12]/[13]/[14]). `Matrix4.applyMatrix4` divides by the
 * resulting w component, which is ~1 at the origin but crosses zero for larger
 * skeletons. The knight (`monster_m012_e001`, |t| up to 2.67) therefore renders
 * 200-unit-long triangles — the `pub03_1` "red screen" — while smaller bodies
 * are only subtly deformed.
 *
 * W18: the 25 bodies used for the W10 rest-pose workaround did not include
 * swappable head parts. 33 of 4632 shipped bind transforms differ from their
 * prefab rest poses by > 1e-3. Recover the actual authored inverse transforms
 * for the legacy exporter and reserve rest-pose repair for unknown formats.
 * Correct GLBs (affine bind matrices) are left untouched.
 *
 * The helpers are structural (no three imports) so they unit-test with plain
 * matrix-like objects.
 */

export interface MatrixLike {
  elements: ArrayLike<number>;
}

export interface BoneLike {
  matrixWorld: MatrixLike;
}

export interface SkeletonLike {
  bones: readonly BoneLike[];
  boneInverses: MatrixLike[];
}

const AFFINE_EPS = 1e-4;

/** True when the matrix has an affine last row (0, 0, 0, 1). */
export function isAffineMatrix(matrix: MatrixLike): boolean {
  const e = matrix.elements;
  if (e.length < 16) return false;
  return (
    Math.abs(e[3]) <= AFFINE_EPS &&
    Math.abs(e[7]) <= AFFINE_EPS &&
    Math.abs(e[11]) <= AFFINE_EPS &&
    Math.abs(e[15] - 1) <= AFFINE_EPS
  );
}

/** True when at least one inverse bind matrix is not affine. */
export function needsBindRepair(inverses: readonly MatrixLike[]): boolean {
  return inverses.some((matrix) => !isAffineMatrix(matrix));
}

/**
 * Legacy exporter wrote Unity row-major matrices without S*M*S (mirror Z).
 * A skeleton can have a mixture of translated and untranslated bones. Once
 * the storage format is confirmed, convert the complete set exactly once.
 */
export function restoreUnityInverses(skeleton: SkeletonLike): number {
  const list = skeleton.boneInverses;
  if (skeleton.bones.length !== list.length || !needsBindRepair(list)) return 0;
  if (!list.every(({ elements: e }) => e.length === 16 &&
    Math.abs(e[12]) <= AFFINE_EPS && Math.abs(e[13]) <= AFFINE_EPS &&
    Math.abs(e[14]) <= AFFINE_EPS && Math.abs(e[15] - 1) <= AFFINE_EPS)) return 0;
  for (const matrix of list) {
    const values = matrix.elements as number[];
    const input = Array.from(values);
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        const sign = (row === 2) !== (col === 2) ? -1 : 1;
        values[4 * col + row] = sign * input[4 * row + col];
      }
    }
  }
  return list.length;
}

/**
 * Recomputes `boneInverses[i]` from `bones[i].matrixWorld` (which must be
 * up to date). Returns the number of matrices replaced. Only acts when the
 * incoming set is non-affine.
 */
export function repairBindPose(skeleton: SkeletonLike): number {
  if (!needsBindRepair(skeleton.boneInverses)) return 0;
  if (skeleton.bones.length !== skeleton.boneInverses.length) return 0;
  let repaired = 0;
  for (let i = 0; i < skeleton.bones.length; i++) {
    const inverse = skeleton.boneInverses[i];
    const world = skeleton.bones[i].matrixWorld;
    // Copy world into the existing matrix object, then invert in place. The
    // Matrix4 type is structural here; callers pass three.js Matrix4 instances.
    const target = inverse as unknown as { elements: number[] };
    const source = world.elements;
    for (let k = 0; k < 16; k++) target.elements[k] = source[k];
    (inverse as unknown as { invert(): MatrixLike }).invert();
    repaired++;
  }
  return repaired;
}
