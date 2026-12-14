/**
 * v2.0 Stage 1 — 纯 Shader / WebGPU+TSL 画质跃迁（零资产增重）。
 *
 * 四件套（全部高档位专用；low/medium 零开销，见 v2fxShadingEnabled）：
 *   A. 方块微法线 + 边缘倒角高光  → block-material.ts（graph 变体编译期门控）
 *   B. 角隅 AO 加深（mesher 逐顶点 AO 的对比度曲线）
 *   C. 选择性自发光 Bloom（MRT emissive 通道：火把/蜡烛火焰、熔炉火焰）
 *   D. 微缩模型移轴景深 Tilt-Shift（垂直渐变模糊，独立 ?v2fxdof 开关）
 *
 * A/B 对比：`?v2fx=0` 关 / `?v2fx=1` 开（覆盖存储档），两档均为高档位下的
 * 同机位对照；`?v2fxdof=0` 单独关闭移轴。存储键 `dqb.graphics.v2fx.v1`。
 *
 * 渲染路径：启用时走 r187 `RenderPipeline`（pass/MRT → bloom → tilt-shift
 * → outputColorTransform 自动 ACES+sRGB）；关闭时与 v1.5 完全一致
 * （renderer.render 直出，材质为原 graph 变体）。
 *
 * 证据等级：B 网页适配（渲染审美；原版无 shader 证据）。微法线/倒角/移轴
 * 参数为观感近似，非原版数据。
 */
import {
  RenderPipeline,
  type Scene,
  type PerspectiveCamera,
  type WebGPURenderer,
} from 'three/webgpu';
import { pass, mrt, output, emissive, vec2, uv, abs, smoothstep, mix } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js';
import { getGraphicsQuality, type GraphicsQuality } from './quality';

export const V2FX_STORAGE_KEY = 'dqb.graphics.v2fx.v1';
export const V2FX_DOF_STORAGE_KEY = 'dqb.graphics.v2fx.dof.v1';

export type V2FxParam = 'on' | 'off' | 'unspecified';

/** URL 参数解析（纯函数，单测覆盖）。 */
export function parseV2FxParam(param: string | null): V2FxParam {
  if (param === null) return 'unspecified';
  const v = param.trim().toLowerCase();
  if (v === '1' || v === 'on' || v === 'true') return 'on';
  if (v === '0' || v === 'off' || v === 'false') return 'off';
  return 'unspecified';
}

/**
 * 有效启用判定（纯函数）：仅 high 档启用（low/medium 恒为关 → 零开销）；
 * URL 参数优先于存储键。URL 不能在 low/medium 强开（保 low 档零开销铁律）。
 */
export function v2fxActive(
  tier: GraphicsQuality,
  param: V2FxParam,
  stored: string | null,
): boolean {
  if (tier !== 'high') return false;
  if (param !== 'unspecified') return param === 'on';
  return stored !== 'off';
}

/** DoF 子开关（纯函数）：v2fx 生效时默认开；参数 > 存储 > 默认。 */
export function v2fxDofActive(param: V2FxParam, stored: string | null): boolean {
  if (param !== 'unspecified') return param === 'on';
  return stored !== 'off';
}

function readStorage(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** 当前进程的 v2fx 配置（URL + storage + 档位）。世界构建/材质编译期调用。 */
export function v2fxConfig(tier = getGraphicsQuality()): { enabled: boolean; dof: boolean; dofPreference: boolean } {
  const params = new URLSearchParams(globalThis.location?.search ?? '');
  const param = parseV2FxParam(params.get('v2fx'));
  const dofParam = parseV2FxParam(params.get('v2fxdof'));
  const enabled = v2fxActive(tier, param, readStorage(V2FX_STORAGE_KEY));
  const dofPreference = v2fxDofActive(dofParam, readStorage(V2FX_DOF_STORAGE_KEY));
  return { enabled, dof: enabled && dofPreference, dofPreference };
}

/** 材质 graph 变体门控：true 时方块材质编译微法线/倒角/深 AO 分支。 */
export function v2fxShadingEnabled(): boolean {
  return v2fxConfig().enabled;
}

export interface V2FxHandle {
  readonly active: boolean;
  readonly dof: boolean;
  /** 通过管线渲染一帧；scene/camera 变化时自动重建链。 */
  render(scene: Scene, camera: PerspectiveCamera): void;
  /** 运行时 post-FX 总开关（关=renderer.render 直出；材质 graph 变体不受影响）。 */
  setLive(on: boolean): void;
  /** 独立移轴开关（重建链）。 */
  setDof(on: boolean): void;
  dispose(): void;
}

interface Chain {
  scene: Scene;
  camera: PerspectiveCamera;
  pipeline: RenderPipeline;
  /** Every node owning its own render targets, in creation order. */
  passes: { dispose(): void }[];
}

function disposeChain(chain: Chain): void {
  chain.pipeline.dispose();
  for (let i = chain.passes.length - 1; i >= 0; i--) chain.passes[i]!.dispose();
}

/**
 * 构建 post 链：scenePass(MRT output+emissive) → selective bloom(emissive 通道)
 * → tilt-shift(垂直渐变高斯混合) → RenderPipeline 自带 output 变换。
 */
function buildChain(
  renderer: WebGPURenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  dof: boolean,
): Chain {
  const passes: Chain['passes'] = [];
  let pipeline: RenderPipeline | null = null;
  try {
    const scenePass = pass(scene, camera);
    passes.push(scenePass);
    scenePass.setMRT(mrt({ output, emissive }));
    const color = scenePass.getTextureNode('output');
    // Brighten only pixels marked emissive by the base scene.
    const glow = bloom(scenePass.getTextureNode('emissive'), 0.9, 0.6, 0);
    passes.push(glow);
    let base = color;
    if (dof) {
      const blurX = gaussianBlur(color, vec2(1, 0), 2.0);
      passes.push(blurX);
      const blurred = gaussianBlur(blurX, vec2(0, 1), 2.0);
      passes.push(blurred);
      const band = smoothstep(0.1, 0.5, abs(uv().y.sub(0.42)));
      base = mix(color, blurred, band.mul(0.55));
    }
    pipeline = new RenderPipeline(renderer);
    pipeline.outputNode = base.add(glow);
    return { scene, camera, pipeline, passes };
  } catch (error) {
    pipeline?.dispose();
    for (let i = passes.length - 1; i >= 0; i--) passes[i]!.dispose();
    throw error;
  }
}

export function createV2Fx(
  renderer: WebGPURenderer,
  opts: { dof: boolean },
): V2FxHandle {
  let chain: Chain | null = null;
  let dof = opts.dof;
  let live = true;
  const release = (): void => {
    const previous = chain;
    chain = null;
    if (previous) disposeChain(previous);
  };
  const handle: V2FxHandle = {
    get active() { return live; },
    get dof() {
      return dof;
    },
    render(scene, camera) {
      if (!live) {
        renderer.render(scene, camera);
        return;
      }
      if (chain === null || chain.scene !== scene || chain.camera !== camera) {
        release();
        chain = buildChain(renderer, scene, camera, dof);
      }
      chain.pipeline.render();
    },
    setLive(on) {
      live = on;
      if (!on) release();
    },
    setDof(on) {
      if (dof === on) return;
      dof = on;
      // Build the changed graph on the next frame, not inside a settings event.
      release();
    },
    dispose: release,
  };
  return handle;
}

/**
 * The live post graph follows the selected quality, independently from the
 * material variant selected at boot. An explicit runtime switch updates
 * the live graph; URL flags still outrank stored preferences on reload.
 */
export function createQualityV2Fx(
  create: (opts: { dof: boolean }) => V2FxHandle,
  setup: { enabled: boolean; dof: boolean; dofPreference?: boolean },
) {
  let enabled = setup.enabled;
  let dof = setup.dofPreference ?? setup.dof;
  let handle: V2FxHandle | null = null;
  const dispose = (): void => {
    handle?.dispose();
    handle = null;
  };
  return {
    sync(tier: GraphicsQuality): V2FxHandle | null {
      if (tier !== 'high' || !enabled) {
        dispose();
        return null;
      }
      if (handle === null) handle = create({ dof });
      return handle;
    },
    get active() { return handle !== null; },
    get dof() { return handle?.dof ?? false; },
    setEnabled(on: boolean) {
      enabled = on;
      if (!on) dispose();
    },
    setDof(on: boolean) {
      dof = on;
      handle?.setDof(on);
    },
    dispose,
  };
}

/** 运行时持久化开关（设置面板 / dqbGraphics 桥）。 */
export function setV2FxPreference(on: boolean): void {
  try {
    globalThis.localStorage?.setItem(V2FX_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    /* storage disabled: URL 参数仍是可靠 A/B 途径 */
  }
}

export function setV2FxDofPreference(on: boolean): void {
  try {
    globalThis.localStorage?.setItem(V2FX_DOF_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    /* ignore */
  }
}
