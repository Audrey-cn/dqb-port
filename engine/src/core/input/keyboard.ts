/** Keyboard state + one-shot edge queue (no DOM beyond window listeners). */
export class KeyboardInput {
  private readonly down = new Set<string>();
  private readonly edges = new Map<string, number>();
  /** Non-repeat keydowns since the last poll (input-mode detection). */
  private activity = 0;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLElement && (event.target.matches('input,textarea,select') || event.target.isContentEditable)) {
      if (event.code !== 'Escape') return;
    }
    // A focused button already translates Enter to a native click. Do not
    // queue another advance for the following simulation tick.
    if (event.code === 'Enter' && event.target instanceof HTMLElement &&
        event.target.closest('.dialogue-box button')) {
      if (event.repeat) event.preventDefault();
      return;
    }
    if (GAME_KEYS.has(event.code)) event.preventDefault();
    if (!event.repeat) {
      this.activity = Math.min(this.activity + 1, 8);
      this.edges.set(event.code, (this.edges.get(event.code) ?? 0) + 1);
    }
    this.down.add(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.down.delete(event.code);
  };

  private readonly onBlur = (): void => {
    // Losing focus while holding keys would otherwise keep moving forever.
    this.down.clear();
    this.edges.clear();
    this.activity = 0;
  };

  attach(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  detach(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.down.clear();
    this.edges.clear();
  }

  clear(): void { this.onBlur(); }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /** Consumes accumulated keydown activity (input-mode switching). */
  takeActivity(): boolean {
    if (this.activity === 0) return false;
    this.activity = 0;
    return true;
  }

  endFrame(): void { this.edges.clear(); }

  /** Consumes one queued keydown for `code`, if any. */
  takeEdge(code: string): boolean {
    const count = this.edges.get(code);
    if (count === undefined || count <= 0) return false;
    if (count === 1) this.edges.delete(code);
    else this.edges.set(code, count - 1);
    return true;
  }
}

const GAME_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'KeyF',
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);
