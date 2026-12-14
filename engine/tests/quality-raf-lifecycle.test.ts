import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, RenderPipeline, Scene, type WebGPURenderer } from 'three/webgpu';
import * as three from 'three/webgpu';
import { FixedStepLoop, RafIntervals } from '../src/core/loop';
import { createQualityV2Fx, createV2Fx } from '../src/render/v2fx';

const { RenderTarget } = three as unknown as { RenderTarget: { prototype: { dispose(): void } } };
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('quality post-processing ownership', () => {
  it('disposes real Three.js target objects exactly once across 20 live tier and scene/camera cycles', () => {
    // Allocate the actual r187 node graph, but skip GPU submission. Track the
    // individual RenderTarget instances, not just calls to pipeline.dispose().
    const render = vi.spyOn(RenderPipeline.prototype, 'render').mockImplementation(() => {});
    const pipelineDispose = vi.spyOn(RenderPipeline.prototype, 'dispose');
    const targetDispose = vi.spyOn(RenderTarget.prototype, 'dispose');
    const renderer = { render: vi.fn() } as unknown as WebGPURenderer;
    const create = vi.fn(opts => createV2Fx(renderer, opts));
    const quality = createQualityV2Fx(create, { enabled: true, dof: true });
    const a = new Scene();
    const b = new Scene();
    const first = new PerspectiveCamera();
    const second = new PerspectiveCamera();

    expect(quality.sync('low')).toBeNull();
    expect(quality.sync('medium')).toBeNull();
    expect(create).not.toHaveBeenCalled();
    for (let i = 0; i < 20; i++) {
      const high = quality.sync('high')!;
      expect(high).toBeTruthy();
      expect(quality.sync('high')).toBe(high);
      high.render(a, first);
      high.render(a, first); // unchanged identities reuse graph
      high.render(b, first);
      high.render(b, second);
      expect(quality.sync('low')).toBeNull();
      expect(quality.active).toBe(false);
      expect(pipelineDispose).toHaveBeenCalledTimes((i + 1) * 3);
    }
    quality.dispose();
    quality.dispose();
    expect(create).toHaveBeenCalledTimes(20);
    expect(render).toHaveBeenCalledTimes(80);
    // Per chain: 1 MRT pass target + 11 Bloom targets + 4 blur targets.
    expect(targetDispose).toHaveBeenCalledTimes(20 * 3 * 16);
    expect(new Set(targetDispose.mock.instances).size).toBe(20 * 3 * 16);
  });

  it('drops all blur targets when changing DoF and releases on explicit disable and teardown', () => {
    vi.spyOn(RenderPipeline.prototype, 'render').mockImplementation(() => {});
    const targetDispose = vi.spyOn(RenderTarget.prototype, 'dispose');
    const renderer = { render: vi.fn() } as unknown as WebGPURenderer;
    const quality = createQualityV2Fx(opts => createV2Fx(renderer, opts), { enabled: false, dof: false, dofPreference: true });
    const scene = new Scene();
    const camera = new PerspectiveCamera();
    expect(quality.sync('high')).toBeNull();
    quality.setEnabled(true);
    const high = quality.sync('high')!;
    expect(high.dof).toBe(true);
    high.render(scene, camera);
    quality.setDof(false);
    expect(targetDispose).toHaveBeenCalledTimes(16);
    high.render(scene, camera);
    quality.setEnabled(false);
    expect(quality.sync('high')).toBeNull();
    expect(targetDispose).toHaveBeenCalledTimes(28);
    quality.setEnabled(true);
    quality.sync('high')!.render(scene, camera);
    quality.dispose();
    expect(targetDispose).toHaveBeenCalledTimes(40);
  });
});

describe('raw RAF telemetry', () => {
  it('records uncapped visible frame intervals and excludes first/resume callbacks', () => {
    const doc = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal('document', doc);
    let next = 0;
    const queue = new Map<number, FrameRequestCallback>();
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { queue.set(++next, fn); return next; });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { queue.delete(id); });
    const advance = (time: number) => {
      const entry = Array.from(queue.entries())[0]!;
      queue.delete(entry[0]);
      entry[1](time);
    };
    const intervals = new RafIntervals();
    const update = vi.fn();
    const render = vi.fn((_: number, _dt: number, raw: number | null) => intervals.record(raw));
    const loop = new FixedStepLoop({ update, render }, { simulationHz: 60, maxFrameDt: 0.25 });
    const base = Math.floor(performance.now());
    loop.start();
    advance(base + 20);
    advance(base + 36);
    const ticksBeforeStall = update.mock.calls.length;
    advance(base + 1036);
    expect(render.mock.calls.map(frame => frame[2])).toEqual([null, 16, 1000]);
    expect(render.mock.calls[2]![1]).toBe(0.25);
    expect(update.mock.calls.length - ticksBeforeStall).toBeLessThanOrEqual(8);
    expect(intervals.snapshot()).toMatchObject({ rafSamples: 2, rafMeanMs: 508, rafP95Ms: 1000, rafP99Ms: 1000 });
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(queue.size).toBe(0);
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    advance(base + 10_000);
    expect(render.mock.calls.at(-1)![2]).toBeNull();
    expect(intervals.snapshot().rafSamples).toBe(2);
    loop.dispose();
    expect(queue.size).toBe(0);
  });

  it('reports separate nearest-rank p95/p99 values in ms, with a finite rolling window', () => {
    const intervals = new RafIntervals(100);
    expect(intervals.snapshot()).toEqual({ rafSamples: 0, rafMeanMs: null, rafP95Ms: null, rafP99Ms: null });
    for (const invalid of [null, NaN, Infinity, 0, -1]) intervals.record(invalid);
    intervals.record(10000);
    for (let n = 1; n <= 100; n++) intervals.record(n);
    expect(intervals.snapshot()).toEqual({ rafSamples: 100, rafMeanMs: 50.5, rafP95Ms: 95, rafP99Ms: 99 });
  });
});
