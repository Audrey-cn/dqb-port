import { ACESFilmicToneMapping, SRGBColorSpace, WebGPURenderer } from 'three/webgpu';
import { dprCapFor } from './quality';

export type BackendKind = 'webgpu' | 'webgl2';

export interface RenderRuntime {
  renderer: WebGPURenderer;
  backend: BackendKind;
  /** True when ?webgl=1 forced the WebGL2 backend. */
  forcedWebGL: boolean;
}

export interface RendererHandle extends RenderRuntime {
  /** Re-apply size + DPR cap (used after a graphics-quality tier switch). */
  refreshSize(): void;
  dispose(): void;
}

/** Overlay badge text: what actually initialised, never what was requested. */
export function describeBackend(runtime: RendererHandle): string {
  if (runtime.backend === 'webgpu') return 'WebGPU';
  return runtime.forcedWebGL
    ? 'WebGL2 (forced ?webgl=1)'
    : 'WebGL2 (WebGPU unavailable — fallback)';
}

/**
 * Creates the WebGPU renderer. WebGPURenderer itself tries WebGPU first and
 * falls back to a WebGL2 backend (with a console warning) when an adapter is
 * unavailable; `?webgl=1` skips WebGPU entirely for comparison/debugging.
 *
 * Colour management is set explicitly on the renderer so both backends produce
 * the same image: sRGB output and ACES filmic tone mapping.
 *
 * Stage 4A: the DPR ceiling now follows the graphics-quality tier
 * (render/quality.ts: low 1.25 / medium 1.5 / high 2.0) instead of a fixed
 * 2.0 — high-DPI phones on the low tier render 1.25x pixels, not 3-4x.
 */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  forceWebGL: boolean,
): Promise<RendererHandle> {
  const renderer = new WebGPURenderer({
    canvas,
    antialias: true,
    forceWebGL,
    // W15: the scene always paints an opaque sky; an opaque canvas removes the
    // transparent alpha channel that made idle water views switch between two
    // compositor states (measured alongside the transparent renderOrder fix).
    alpha: false,
  });

  await renderer.init();

  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const applySize = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, dprCapFor());
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight, true);
  };
  applySize();

  let dprQuery: MediaQueryList | null = null;
  const onDprChange = (): void => {
    applySize();
    watchDpr();
  };
  const watchDpr = (): void => {
    dprQuery?.removeEventListener('change', onDprChange);
    const dpr = Math.min(window.devicePixelRatio || 1, dprCapFor());
    dprQuery = window.matchMedia(`(resolution: ${dpr}dppx)`);
    dprQuery.addEventListener('change', onDprChange);
  };
  watchDpr();

  const onResize = (): void => applySize();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  const backend: BackendKind = renderer.backend.isWebGPUBackend === true ? 'webgpu' : 'webgl2';

  return {
    renderer,
    backend,
    forcedWebGL: forceWebGL,
    refreshSize(): void {
      applySize();
      watchDpr();
    },
    dispose(): void {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      dprQuery?.removeEventListener('change', onDprChange);
      renderer.dispose();
    },
  };
}
