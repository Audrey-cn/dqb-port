import type { ChapterDefinition } from './chapters';
import type { SaveData, SavedPlayer } from './save';

/** Standalone dioramas use level-local block coordinates. Never apply the
 * source level's terrain, actors, position or harvested anchors at the
 * destination. Inventory, quest state, clock and town progress travel. */
export function enterArea(
  world: string, chapter: number, local: SaveData | null, latest: SaveData | null, spawn: SavedPlayer,
): SaveData | null {
  if (local !== null && local.chapter !== chapter) local = null;
  if (!latest || latest.chapter !== chapter || latest.world === world) return local;
  if (local && local.savedAt > latest.savedAt) return local;
  return {
    ...latest, world, player: local?.player ?? spawn, pages: local?.pages ?? {},
    edits: local?.edits ?? [], parts: local?.parts ?? [], deadMonsters: local?.deadMonsters ?? [],
    journey: {
      seenItems: latest.journey?.seenItems ?? [], gates: latest.journey?.gates ?? [],
      claimed: latest.journey?.claimed ?? [], townScore: latest.journey?.townScore ?? 0,
      harvested: local?.journey?.harvested ?? [],
      ...(latest.journey?.survival ? {survival:latest.journey.survival} : {}),
      ...(local?.journey?.storage ? {storage:local.journey.storage} : {}),
      ...(local?.journey?.field ? {field:local.journey.field} : {}),
      ...(local?.journey?.offLights ? {offLights:local.journey.offLights} : {}),
    },
  };
}

export function areaKey(chapter: ChapterDefinition, level: string): string {
  // Preserve W7–17 manual slots for start levels. A few diorama files are
  // used by two chapters. Their edits must be namespaced independently.
  return level === chapter.startLevel ? 'real:' + level : 'real:' + chapter.id + ':' + level;
}

export function levelInChapter(chapter: ChapterDefinition, level: string | null): level is string {
  return !!level && (level === chapter.startLevel || chapter.levels.some(l => l.present && l.name === level));
}

export function fieldKey(chapter:number):string {return 'real:field:v1:'+chapter;}

export function resumeLevel(chapter: ChapterDefinition, slot: SaveData | null): string {
  if(slot?.world===fieldKey(chapter.id)){
    const region=slot.journey?.field?.level??null;
    return levelInChapter(chapter,region)?region:chapter.startLevel;
  }
  const level = slot?.world.split(':').at(-1) ?? null;
  return levelInChapter(chapter, level) && slot?.world === areaKey(chapter, level) ? level : chapter.startLevel;
}

export function islandKey(stage: number, scale: number): string {
  // The old "island" key did not record stage or scale. Its coordinates
  // are ambiguous, so it remains untouched rather than corrupting a world.
  return 'island:' + stage + ':' + scale;
}
