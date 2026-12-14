import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { SkeletonLike } from '../skinned-bind';
import { repairBindPose, needsBindRepair, restoreUnityInverses } from '../skinned-bind';
import { installModelLayout, type ModelLayoutOptions } from '../model-layout';

/**
 * Parses a self-contained GLB buffer. `basePath` is only used for external
 * buffers/images referenced by non-embedded glTF; GLBs from the pipeline are
 * expected to be self-contained.
 *
 * W10: after parsing, repair the exported bind matrices (see
 * `skinned-bind.ts`): the DQB character GLBs carry non-affine inverse bind
 * transforms, which explode skinned geometry (pub03_1 knight → red screen).
 */
export async function decodeModel(bytes: Uint8Array, basePath: string, options?: ModelLayoutOptions): Promise<GLTF> {
  if (bytes[0] === 31 && bytes[1] === 139) {
    const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const loader = new GLTFLoader();
  // v2.2 Stage 2-3：BGP 静态 GLB 走 EXT_meshopt_compression（agg，≥32KB 白名单，
  // 产物经 sync 的 webOptOverride 采择，见 pipeline/tools/v22-meshopt-bgp.mjs）。
  // 解码器全局注册：仅当 GLB 带该扩展时生效；蒙皮角色/装备未压缩、行为不变。
  loader.setMeshoptDecoder(MeshoptDecoder);
  installModelLayout(loader, options);
  const data = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer as ArrayBuffer : Uint8Array.from(bytes).buffer;
  const gltf = await loader.parseAsync(data, basePath);
  repairSceneBind(gltf.scene, gltf.asset.generator === 'dqb-port art pipeline');
  return gltf;
}

/** Repairs every SkinnedMesh under `root`; returns the number of skeletons fixed. */
export function repairSceneBind(root: {
  updateMatrixWorld(force: boolean): void;
  traverse(callback: (object: unknown) => void): void;
}, legacyUnity = false): number {
  // Bone matrixWorld must be current before deriving inverses.
  root.updateMatrixWorld(true);
  let repaired = 0;
  root.traverse((object) => {
    const mesh = object as {
      isSkinnedMesh?: boolean;
      frustumCulled?: boolean;
      skeleton?: SkeletonLike & { update(): void };
    };
    if (mesh.isSkinnedMesh !== true || mesh.skeleton === undefined) return;
    // Three caches SkinnedMesh's first-pose bounds. A subsequent pose can
    // move small eye, hand and equipment meshes outside them. Parent scene
    // visibility still hides a whole character, including attached heads.
    mesh.frustumCulled = false;
    if (!needsBindRepair(mesh.skeleton.boneInverses)) return;
    const restored = legacyUnity ? restoreUnityInverses(mesh.skeleton) : 0;
    if (restored || repairBindPose(mesh.skeleton) > 0) repaired++;
    mesh.skeleton.update();
  });
  return repaired;
}
