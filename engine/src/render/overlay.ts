/**
 * DOM stats overlay. Updated at ~5 Hz (text layout is costly); FPS/frame times
 * are computed in the main loop. The backend badge reflects what actually
 * initialised, never the requested backend.
 */
export interface OverlayStats {
  backend: string;
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  loadedChunks: number;
  meshedChunks: number;
  queuedJobs: number;
  activeJobs: number;
  lastMeshMs: number;
  mode: string;
  position: string;
  clock: string;
  assets: string;
  meshError: string | null;
  /** Incremental chunk loading readout (wave 5). */
  streaming?: string;
  /** Real-data label when the runtime is showing extracted content. */
  world?: string;
  /** Character-demo clip readout (name + time/duration + loops). */
  demo?: string;
}

const UPDATE_INTERVAL_MS = 200;
/** Below this viewport width the stats panel collapses to a one-line strip. */
const COMPACT_MAX_WIDTH_PX = 640;

export class StatsOverlay {
  private readonly statsEl: HTMLElement;
  private readonly loadingEl: HTMLElement;
  private readonly loadingTextEl: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly compactQuery: MediaQueryList;

  private lastUpdate = 0;
  private lastStats: OverlayStats | null = null;
  private expanded = false;

  constructor() {
    this.statsEl = requireElement('stats');
    this.loadingEl = requireElement('loading');
    this.loadingTextEl = requireElement('loading-text');
    this.errorEl = requireElement('error');
    this.hintEl = requireElement('hint');

    // W10b: narrow viewports get a single line (backend · fps · position).
    // Tapping it expands the full block; tapping again collapses it.
    this.compactQuery = window.matchMedia(`(max-width: ${COMPACT_MAX_WIDTH_PX}px)`);
    this.applyCompact();
    this.compactQuery.addEventListener('change', () => this.applyCompact());
    this.statsEl.addEventListener('click', () => {
      if (!this.compactQuery.matches) return;
      this.expanded = !this.expanded;
      this.applyCompact();
    });
  }

  private applyCompact(): void {
    const compact = this.compactQuery.matches;
    this.statsEl.classList.toggle('compact', compact);
    this.statsEl.classList.toggle('expanded', compact && this.expanded);
    this.statsEl.setAttribute('aria-expanded', compact && this.expanded ? 'true' : 'false');
    if (!compact) this.expanded = false;
    if (this.lastStats !== null) this.render(this.lastStats);
  }

  setLoading(fraction: number, counts: string): void {
    this.loadingTextEl.textContent = `Loading assets… ${Math.round(fraction * 100)}% (${counts})`;
  }

  /** True when the throttled HUD refresh interval has elapsed. */
  isDue(): boolean {
    return performance.now() - this.lastUpdate >= UPDATE_INTERVAL_MS;
  }

  hideLoading(): void {
    this.loadingEl.classList.add('hidden');
  }

  showError(message: string): void {
    this.loadingEl.classList.add('hidden');
    this.errorEl.hidden = false;
    this.errorEl.textContent = message;
  }

  update(stats: OverlayStats): void {
    this.lastStats = stats;
    const now = performance.now();
    if (now - this.lastUpdate < UPDATE_INTERVAL_MS) return;
    this.lastUpdate = now;
    this.render(stats);
  }

  private render(stats: OverlayStats): void {
    const errorLine = stats.meshError ? `\nmesh error: ${stats.meshError}` : '';
    const chunkLine =
      stats.demo !== undefined
        ? stats.demo
        : `chunks ${stats.loadedChunks} loaded / ${stats.meshedChunks} meshed  q${stats.queuedJobs} a${stats.activeJobs}  mesh ${stats.lastMeshMs.toFixed(1)} ms` +
          (stats.streaming !== undefined ? `  · ${stats.streaming}` : '');
    const worldLine = stats.world !== undefined ? `\n${stats.world}` : '';
    const full =
      `${stats.backend}  |  ${stats.fps.toFixed(0)} fps  ${stats.frameMs.toFixed(2)} ms\n` +
      `draws ${stats.drawCalls}  tris ${stats.triangles}\n` +
      `${chunkLine}\n` +
      `${stats.mode}  ${stats.position}  ${stats.clock}\n` +
      `${stats.assets}${worldLine}${errorLine}`;

    if (this.statsEl.classList.contains('compact') && !this.expanded) {
      // One line: backend · fps · mode/position. The full text stays available
      // after a tap; this keeps the top strip clear of the toolbar/hotbar.
      this.statsEl.textContent =
        `${stats.backend} · ${stats.fps.toFixed(0)} fps · ${stats.mode} ${stats.position}`;
      this.statsEl.title = 'tap to expand the debug stats';
      return;
    }
    this.statsEl.textContent = full;
    this.statsEl.title = this.statsEl.classList.contains('compact')
      ? 'tap to collapse the debug stats'
      : '';
  }

  setHint(text: string): void {
    this.hintEl.textContent = text;
  }
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`Missing required DOM element #${id}`);
  return element;
}
