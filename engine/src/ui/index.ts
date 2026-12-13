/**
 * HUD factory: prefers the layout-driven presentation (real uGUI chrome from
 * real/ui/ui.json.gz) and falls back to the wave-3 plain DOM HUD when the payload
 * cannot be loaded — one console warning, never a crash.
 *
 * URL params: `?ui=layout` forces the layout presentation (still falls back on
 * load failure), `?ui=plain` forces the plain DOM HUD (also for A/B QA).
 */
import { PlainHud } from './hud';
import type { Hud, HudEvents } from './hud';
import { loadUiFile, type UiFile } from './layout';
import { LayoutHud } from './layout-hud';

export type {
  CraftEntry, CraftMaterialView, DialogueView, Hud, HudEvents, HotbarView, QuestEntryView,
} from './hud';
export { PlainHud } from './hud';
export { LayoutHud } from './layout-hud';
export { parseUiFile } from './layout';

export interface CreateHudOptions {
  /** Assets base URL (default '/assets/'). */
  baseUrl?: string;
  /** Force a presentation; default reads the `?ui=` URL param. */
  mode?: 'layout' | 'plain' | 'auto';
}

export async function createHud(events: HudEvents, options: CreateHudOptions = {}): Promise<Hud> {
  const baseUrl = options.baseUrl ?? '/assets/';
  const mode = options.mode ?? readModeParam();
  if (mode === 'plain') return new PlainHud(events);
  try {
    const ui: UiFile = await loadUiFile(baseUrl);
    return new LayoutHud(events, ui, baseUrl);
  } catch (error) {
    console.warn('[hud] real/ui/ui.json.gz unavailable — using the plain DOM HUD:', error);
    return new PlainHud(events);
  }
}

function readModeParam(): 'layout' | 'plain' | 'auto' {
  try {
    const value = new URLSearchParams(window.location.search).get('ui');
    if (value === 'layout' || value === 'plain') return value;
  } catch {
    // non-browser contexts (tests) just use auto
  }
  return 'auto';
}
