/** Black one-second transitions in TravelDoorAreaEvent, FreeCraftWarpEvent,
 * WarpEvent, MapRebuildEvent and StageStartEvent. Timing units in the game
 * loop are seconds; onFade and this class's start() use milliseconds. */
export const MAP_FADE_MS = 1000;
export type SceneFadeColor = 'black' | 'white';

export interface SceneFadeStep {
  kind: 'fade';
  out: boolean;
  ms: number;
  color?: SceneFadeColor;
}

/** ScreenEffectCommand.OnExecute (0x458750) / OnUpdate (0x458A90).
 * Arg0 is in centiseconds, zero selects the opcode's default. */
export function fadeCommand(command: number, arg0 = 0): SceneFadeStep | null {
  if (command !== 8 && command !== 9 && command !== 10 && command !== 11) return null;
  const ms = Number.isFinite(arg0) && arg0 > 0 ? Math.round(arg0 * 10) : command === 11 ? 3000 : 1000;
  return { kind: 'fade', out: command === 9 || command === 11, ms, color: command >= 10 ? 'white' : 'black' };
}

/** White-in resets the script clock to 1 s *after* passing the requested
 * duration to GraphicsManager. This has no effect on stock command 2016. */
export function fadeWaitMs(step: SceneFadeStep): number {
  return !step.out && step.color === 'white' ? 1000 : step.ms;
}

/** FadeManager.Update (0x47E510) interpolates linearly and holds the final
 * colour until the next request. A new FadeIn starts fully covered even
 * after a skipped scene. A sample from the render loop never advances time. */
export class SceneFade {
  private out = false;
  private duration = 0;
  private elapsed = 0;
  private tint: SceneFadeColor = 'black';

  get color(): SceneFadeColor { return this.tint; }
  get opacity(): number { return this.sample(); }
  get active(): boolean { return this.elapsed < this.duration; }

  start(out: boolean, ms: number, color: SceneFadeColor = 'black'): void {
    this.out = out;
    this.tint = color;
    this.duration = Number.isFinite(ms) && ms > 0 ? ms / 1000 : 0;
    this.elapsed = 0;
  }

  tick(dtSeconds: number): number {
    if (this.active && Number.isFinite(dtSeconds) && dtSeconds > 0) {
      this.elapsed += dtSeconds;
      // The last 1/60 s step can leave a rounding residue (e.g. 3.5 s).
      if (this.elapsed + 1e-9 >= this.duration) this.elapsed = this.duration;
    }
    return this.opacity;
  }

  sample(aheadSeconds = 0): number {
    const ahead = Number.isFinite(aheadSeconds) ? Math.max(0, aheadSeconds) : 0;
    const fraction = this.active ? Math.min(1, (this.elapsed + ahead) / this.duration) : 1;
    return this.out ? fraction : 1 - fraction;
  }
}
