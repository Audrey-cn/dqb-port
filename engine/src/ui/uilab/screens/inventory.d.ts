/**
 * Hand-written declarations for the vendored ui-lab inventory screen (plain JS,
 * copied verbatim from ui-lab/src/screens/inventory.js). Only the surface the
 * engine calls is typed; the rendering logic lives in the .js module.
 */
import type { UguiNode, SpriteRecord } from '../layout';
import type { DetailView, SlotView } from './data';

export interface InventoryActionSpec {
  label: string;
  enabled?: boolean;
  /** Button title: the reason when disabled, a hint when enabled. */
  hint?: string;
  onClick?: () => void;
}

export interface InventoryActionsOptions {
  use?: InventoryActionSpec;
  place?: InventoryActionSpec;
  close?: InventoryActionSpec;
}

export interface InventoryScreenOptions {
  /** Cell data (9 entries for the engine hotbar). */
  slots: SlotView[];
  detail?: Partial<DetailView>;
  selected?: number;
  view?: 'grid' | 'wheel';
  /** `ui.json screens.inventory.root`; null renders the plain detail block. */
  layout: UguiNode | null;
  sprites: Record<string, SpriteRecord>;
  spriteBase: string;
  storePanels?: boolean;
  /** W10b USE / PLACE / CLOSE row (grid view). */
  actions?: InventoryActionsOptions;
}

export interface ScreenHandle {
  el: HTMLElement;
  sheet: { width: number; height: number };
  stats: { rendered: number; inactiveSkipped: number };
  view?: 'grid' | 'wheel';
  update(next?: Partial<InventoryScreenOptions>): void;
  destroy(): void;
}

export function createInventoryScreen(host: HTMLElement, options?: Partial<InventoryScreenOptions>): ScreenHandle;
