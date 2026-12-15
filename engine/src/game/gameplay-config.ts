/**
 * Gameplay constants read from the synced real config file (`realGop` block),
 * with the documented fixture fallbacks used only when the table is absent.
 */
import type { BreakRules } from './edit-rules';

interface RealGopShape {
  blockDamage?: {
    fistAttackLevel?: { raw?: unknown };
    weakPercent?: unknown;
    fistAttackPower?: { raw?: unknown };
    indestructibleHp?: { value?: unknown };
  };
  dayLength?: {
    daySeconds?: unknown;
    eveningSeconds?: unknown;
    nightSeconds?: unknown;
  };
}

export interface DaySegments {
  day: number;
  evening: number;
  night: number;
}

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function readBreakRules(configRaw: unknown): BreakRules {
  const root = typeof configRaw === 'object' && configRaw !== null ? configRaw as Record<string, unknown> : {};
  const realGop = (root.realGop ?? {}) as RealGopShape;
  const fist = positiveNumber(realGop.blockDamage?.fistAttackPower?.raw) ?? 2;
  const indestructible = positiveNumber(realGop.blockDamage?.indestructibleHp?.value) ?? 255;
  return { fistDamage: fist, indestructibleHp: indestructible,
    fistLevel: positiveNumber(realGop.blockDamage?.fistAttackLevel?.raw) ?? 20,
    weakPercent: positiveNumber(realGop.blockDamage?.weakPercent) ?? 200 };
}

/** Day/evening/night lengths from GameConfig rows 26-28 (360/60/180 s). */
export function readDaySegments(configRaw: unknown): DaySegments {
  const root = typeof configRaw === 'object' && configRaw !== null ? configRaw as Record<string, unknown> : {};
  const realGop = (root.realGop ?? {}) as RealGopShape;
  return {
    day: positiveNumber(realGop.dayLength?.daySeconds) ?? 360,
    evening: positiveNumber(realGop.dayLength?.eveningSeconds) ?? 60,
    night: positiveNumber(realGop.dayLength?.nightSeconds) ?? 180,
  };
}
