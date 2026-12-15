/**
 * Hand-written declarations for the vendored ui-lab map/time screen (plain JS,
 * copied verbatim from ui-lab/src/screens/map-time.js).
 */
import type { UguiNode, SpriteRecord } from '../layout';
import type { MapTimeView } from './data';

export interface MapTimeScreenOptions {
  mapTime: MapTimeView;
  /** `ui.json screens.map_time.root` (the compass); required for the ring. */
  layout: UguiNode | null;
  sprites: Record<string, SpriteRecord>;
  spriteBase: string;
}

export interface MapTimeScreenHandle {
  el: HTMLElement;
  sheet: { width: number; height: number };
  stats: { rendered: number; inactiveSkipped: number };
  update(next?: Partial<MapTimeScreenOptions>): void;
  destroy(): void;
}

export function createMapTimeScreen(host: HTMLElement, options?: Partial<MapTimeScreenOptions>): MapTimeScreenHandle;
