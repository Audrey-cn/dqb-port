/**
 * Diorama and wave monsters from tables/monsters.json. Base stats and
 * drops are unchanged. Scripted pursuit is handled by the event controller.
 */
import type { ActorClips } from './actors';
import { localized, type LocalizedText } from './actors';

export interface MonsterDrop {
  item: number;
  /** 0..255; the data uses 255 for the guaranteed drops seen here. */
  rate: number;
  min: number;
  max: number;
}

export interface MonsterDefinition {
  id: number;
  name: LocalizedText;
  hp: number;
  attack: number;
  defence: number;
  radius: number;
  height: number;
  walkSpeed: number;
  runSpeed: number;
  senseRange: number;
  linkRange: number;
  cooldown: number;
  isDaytimeOnly: boolean;
  isNightOnly: boolean;
  glb: string | null;
  clips: ActorClips;
  drops: readonly MonsterDrop[];
  missing?: boolean;
}

export interface WaveSpawn {
  id: number;
  count: number;
  group: number;
}

export interface WavePhase {
  id: number;
  /** 1 starts a group, 0 continues it, 2 checks the group's objective. */
  type: number;
  condition: number;
  args: readonly [number, number];
  limitTime: number;
  popPosition: number;
  minDistance: number;
  maxDistance: number;
  monsters: readonly WaveSpawn[];
}

export interface WaveDefinition {
  id: number;
  quest: number;
  chapter: number;
  phase: number;
  bgm: number;
  rewardItem: number;
  rewardCount: number;
  diorama: number;
  cutscene: number;
  startDirection: number;
  endDirection: number;
  levelUp: number;
  phases: readonly WavePhase[];
}

export class MonsterTable {
  private readonly byId = new Map<number, MonsterDefinition>();

  private readonly byWave = new Map<number, WaveDefinition>();
  private readonly byQuest = new Map<number, WaveDefinition>();
  private readonly waveMonsters = new Set<number>();

  constructor(monsters: readonly MonsterDefinition[], waves: readonly WaveDefinition[] = []) {
    for (const monster of monsters) this.byId.set(monster.id, monster);
    for (const wave of waves) {
      if (this.byWave.has(wave.id) || this.byQuest.has(wave.quest)) {
        throw new Error(`Monster table: duplicate wave ${wave.id} or quest ${wave.quest}`);
      }
      this.byWave.set(wave.id, wave);
      this.byQuest.set(wave.quest, wave);
      for (const phase of wave.phases) {
        for (const { id } of phase.monsters) {
          if (!this.byId.has(id)) throw new Error(`Monster table: phase ${phase.id} needs missing monster ${id}`);
          this.waveMonsters.add(id);
        }
      }
    }
  }

  get waveCount(): number { return this.byWave.size; }

  wave(id: number): WaveDefinition | undefined { return this.byWave.get(id); }

  waveForQuest(id: number): WaveDefinition | undefined { return this.byQuest.get(id); }

  /** The event grants aggro, not altered stats. */
  waveStats(monsterId: number): MonsterDefinition | undefined {
    return this.waveMonsters.has(monsterId) ? this.byId.get(monsterId) : undefined;
  }

  get(id: number): MonsterDefinition | undefined {
    return this.byId.get(id);
  }

  get count(): number {
    return this.byId.size;
  }

  name(id: number): string {
    const monster = this.byId.get(id);
    if (monster === undefined) return `monster ${id}`;
    return monster.name.en ?? monster.name.ja ?? `monster ${id}`;
  }
}

export function parseMonsterTable(data: unknown): MonsterTable {
  const root = asObject(data, 'monsters');
  const rows = root.monsters;
  if (!Array.isArray(rows)) throw new Error('Monster table: "monsters" must be an array');
  const monsters: MonsterDefinition[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'monster');
    if (record.missing === true) continue;
    const clipsRaw = typeof record.clips === 'object' && record.clips !== null
      ? (record.clips as Record<string, unknown>)
      : {};
    const dropsRaw = Array.isArray(record.drops) ? record.drops : [];
    const drops: MonsterDrop[] = [];
    for (const drop of dropsRaw) {
      if (typeof drop !== 'object' || drop === null) continue;
      const entry = drop as Record<string, unknown>;
      const item = entry.item;
      const max = entry.max;
      if (typeof item !== 'number' || item <= 0) continue;
      if (typeof max !== 'number' || max <= 0) continue;
      drops.push({
        item,
        rate: typeof entry.rate === 'number' ? entry.rate : 0,
        min: typeof entry.min === 'number' ? entry.min : 1,
        max,
      });
    }
    monsters.push({
      id: numberField(record, 'id'),
      name: localized(record.name),
      hp: numberField(record, 'hp'),
      attack: numberField(record, 'attack'),
      defence: numberField(record, 'defence'),
      radius: numberField(record, 'radius'),
      height: numberField(record, 'height'),
      walkSpeed: numberField(record, 'walkSpeed'),
      runSpeed: numberField(record, 'runSpeed'),
      senseRange: numberField(record, 'senseRange'),
      linkRange: numberField(record, 'linkRange'),
      cooldown: numberField(record, 'cooldown'),
      isDaytimeOnly: record.isDaytimeOnly === 1,
      isNightOnly: record.isNightOnly === 1,
      glb: typeof record.glb === 'string' ? record.glb : null,
      clips: {
        idle: clipName(clipsRaw, 'idle'),
        walk: clipName(clipsRaw, 'walk'),
        run: clipName(clipsRaw, 'run'),
        attack: clipName(clipsRaw, 'attack'),
        damage: clipName(clipsRaw, 'damage'),
        death: clipName(clipsRaw, 'death'),
      },
      drops,
    });
  }
  if (root.waves !== undefined && !Array.isArray(root.waves)) {
    throw new Error('Monster table: "waves" must be an array');
  }
  return new MonsterTable(monsters, root.waves?.map(parseWave));
}

function parseWave(raw: unknown): WaveDefinition {
  const wave = asObject(raw, 'wave');
  const num = (key: string) => numberField(wave, key);
  if (!Array.isArray(wave.phases) || !wave.phases.length) throw new Error('Monster table: missing wave phases');
  const phases = wave.phases.map(parseWavePhase);
  if (phases.some((p, i) => p.id !== num('phase') + i) || phases[0].type !== 1 || phases.at(-1)?.type !== 2) {
    throw new Error(`Monster table: incomplete or unordered phases in wave ${num('id')}`);
  }
  return {
    id: num('id'), quest: num('quest'), chapter: num('chapter'), phase: num('phase'), phases,
    bgm: num('bgm'), rewardItem: num('rewardItem'), rewardCount: num('rewardCount'), diorama: num('diorama'),
    cutscene: num('cutscene'), levelUp: num('levelUp'), startDirection: num('startDirection'), endDirection: num('endDirection'),
  };
}

function parseWavePhase(raw: unknown): WavePhase {
  const phase = asObject(raw, 'wave phase');
  const num = (key: string) => numberField(phase, key);
  if (!Array.isArray(phase.args) || phase.args.length !== 2 || !phase.args.every(Number.isInteger) ||
      !Array.isArray(phase.monsters)) throw new Error('Monster table: malformed wave phase');
  const monsters = phase.monsters.map(raw => {
    const row = asObject(raw, 'wave monster');
    const count = numberField(row, 'count');
    if (!Number.isInteger(count) || count <= 0) throw new Error('Monster table: invalid spawn count');
    return { id: numberField(row, 'id'), count, group: numberField(row, 'group') };
  });
  return {
    id: num('id'), type: num('type'), condition: num('condition'), args: [phase.args[0], phase.args[1]],
    limitTime: num('limitTime'), popPosition: num('popPosition'), minDistance: num('minDistance'),
    maxDistance: num('maxDistance'), monsters,
  };
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Monster table: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Monster table: "${key}" must be a number`);
  return value;
}

function clipName(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}
