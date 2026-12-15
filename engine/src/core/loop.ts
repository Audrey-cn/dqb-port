/**
 * Fixed-step simulation with interpolated rendering.
 *
 * WHY: simulation ticks must be deterministic (same result at 30, 60 or 144 Hz)
 * while the renderer runs as fast as the display allows. The accumulator
 * pattern decouples the two and the `alpha` value lets the camera interpolate
 * between the previous and current simulation state.
 *
 * Tab-hidden handling: requestAnimationFrame is throttled/stopped in hidden
 * tabs, so we cancel our own frame and reset the accumulator on visibility
 * change instead of trying to catch up (which would cause a "spiral of death").
 */

export interface LoopCallbacks {
  /** Called one or more times per frame with a constant dt (seconds). */
  update(dt: number): void;
  /**
   * alpha is the interpolation factor; frameDt is the bounded display delta
   * in seconds. rawRafDtMs is the unclamped interval between actual visible
   * rAF callbacks, or null on the first callback after start/resume.
   */
  render(alpha: number, frameDt: number, rawRafDtMs: number | null): void;
}

/** Bounded rolling window; one allocation at construction, none per RAF. */
export class RafIntervals {
  private readonly samples: Float64Array;
  private index = 0;
  private count = 0;

  constructor(size = 240) {
    if (!Number.isInteger(size) || size <= 0) throw new Error('RAF window must be a positive integer');
    this.samples = new Float64Array(size);
  }

  record(milliseconds: number | null): void {
    if (milliseconds === null || !Number.isFinite(milliseconds) || milliseconds <= 0) return;
    this.samples[this.index] = milliseconds;
    this.index = (this.index + 1) % this.samples.length;
    if (this.count < this.samples.length) this.count++;
  }

  /** Nearest-rank percentiles in milliseconds; sort only when sampled. */
  snapshot() {
    if (this.count === 0) return { rafSamples: 0, rafMeanMs: null, rafP95Ms: null, rafP99Ms: null };
    const values = this.samples.slice(0, this.count).sort();
    let sum = 0;
    for (const value of values) sum += value;
    return {
      rafSamples: this.count,
      rafMeanMs: sum / this.count,
      rafP95Ms: values[Math.ceil(this.count * 0.95) - 1]!,
      rafP99Ms: values[Math.ceil(this.count * 0.99) - 1]!,
    };
  }
}

export interface FixedStepLoopOptions {
  simulationHz: number;
  /** Upper bound for a single rendered frame (seconds). Keeps catch-up bounded. */
  maxFrameDt?: number;
}

export class FixedStepLoop {
  private readonly callbacks: LoopCallbacks;
  private readonly step: number;
  private readonly maxFrameDt: number;

  private running = false;
  private hidden = false;
  private rafId = 0;
  private lastTime = 0;
  private lastRafTime: number | null = null;
  private accumulator = 0;
  private frameDt = 0;

  /** Number of completed simulation ticks (read-only for HUD/clock). */
  ticks = 0;

  private readonly onVisibilityChange = (): void => {
    this.hidden = document.hidden;
    if (this.hidden) {
      this.cancel();
    } else if (this.running) {
      // Do not simulate the time spent hidden; start from "now".
      this.lastTime = performance.now();
      this.lastRafTime = null;
      this.accumulator = 0;
      this.schedule();
    }
  };

  constructor(callbacks: LoopCallbacks, options: FixedStepLoopOptions) {
    if (!(options.simulationHz > 0)) throw new Error('simulationHz must be > 0');
    this.callbacks = callbacks;
    this.step = 1 / options.simulationHz;
    this.maxFrameDt = options.maxFrameDt ?? 0.25;
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.hidden = document.hidden;
    this.lastTime = performance.now();
    this.lastRafTime = null;
    this.accumulator = 0;
    if (!this.hidden) this.schedule();
  }

  stop(): void {
    this.running = false;
    this.cancel();
  }

  dispose(): void {
    this.stop();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }

  private schedule(): void {
    if (this.rafId === 0) this.rafId = requestAnimationFrame(this.frame);
  }

  private cancel(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private readonly frame = (now: number): void => {
    this.rafId = 0;
    if (!this.running || this.hidden) return;

    // Clamp: a long stall (tab switch, GC, breakpoint) must not produce a
    // hundred catch-up ticks.
    const rawRafDtMs = this.lastRafTime === null ? null : now - this.lastRafTime;
    this.lastRafTime = now;
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    this.frameDt = rawDt > 0 ? Math.min(rawDt, this.maxFrameDt) : 0;
    this.accumulator += this.frameDt;

    let steps = 0;
    while (this.accumulator >= this.step) {
      this.callbacks.update(this.step);
      this.accumulator -= this.step;
      this.ticks++;
      if (++steps >= 8) {
        // Safety valve: drop unsimulated time rather than starve rendering.
        this.accumulator = 0;
        break;
      }
    }

    this.callbacks.render(this.accumulator / this.step, this.frameDt, rawRafDtMs);
    this.schedule();
  };
}
