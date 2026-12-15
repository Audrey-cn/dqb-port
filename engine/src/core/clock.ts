/**
 * In-game clock driven by simulation ticks. Day length comes from the config
 * table; nothing here invents a day length or a tick rate.
 */
export class GameClock {
  private readonly dayLengthTicks: number;

  /** Completed ticks since boot. */
  ticks = 0;

  constructor(dayLengthTicks: number) {
    if (!Number.isInteger(dayLengthTicks) || dayLengthTicks <= 0) {
      throw new Error(`dayLengthTicks must be a positive integer, got ${dayLengthTicks}`);
    }
    this.dayLengthTicks = dayLengthTicks;
  }

  advance(count = 1): void {
    this.ticks += count;
  }

  /** Restores a saved time (wave-7 save v4 `time: {day, fraction}`). */
  restore(day: number, fraction: number): void {
    const safeDay = Number.isFinite(day) && day >= 0 ? Math.floor(day) : 0;
    const safeFraction = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
    this.ticks = Math.floor(safeDay * this.dayLengthTicks + safeFraction * this.dayLengthTicks);
  }

  /** Zero-based day index. */
  get day(): number {
    return Math.floor(this.ticks / this.dayLengthTicks);
  }

  /** Fraction of the current day in [0, 1). */
  get dayFraction(): number {
    return (this.ticks % this.dayLengthTicks) / this.dayLengthTicks;
  }

  /** 24h wall-clock style hours for display only. */
  get hours(): number {
    return this.dayFraction * 24;
  }

  format(): string {
    const totalMinutes = Math.floor(this.dayFraction * 24 * 60);
    const hh = Math.floor(totalMinutes / 60);
    const mm = totalMinutes % 60;
    const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
    return `day ${this.day + 1} ${pad(hh)}:${pad(mm)}`;
  }
}
