import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  engineModelIdForBodyPath,
  parseNpcBodyTable,
  resolveNpcModelChoice,
  type NpcBodyTable,
} from '../src/game/npc-bodies';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasReal = existsSync(join(REAL, 'town_npc_bodies.json'));
const load = (): NpcBodyTable =>
  parseNpcBodyTable(JSON.parse(readFileSync(join(REAL, 'town_npc_bodies.json'), 'utf8')));

describe('town_npc_bodies catalog (W9)', () => {
  it('parses all 25 quest owners and 4 model stand-ins', () => {
    if (!hasReal) return;
    const bodies = load();
    expect(bodies.count).toBe(25);
    expect(bodies.owners().every((owner) => owner.resolved)).toBe(true);
    expect(bodies.standInFor('gra/chara/human/c003/e998/e998')?.standIn).toBe('gra/chara/human/c003/e008/e008');
  });

  it('maps pipeline body paths to the manifest model-id convention', () => {
    expect(engineModelIdForBodyPath('gra/chara/human/c004/e303/e303')).toBe('character:npc_c004_e303');
    expect(engineModelIdForBodyPath('art/characters/gra/chara/human/c003/e005/e005.glb'))
      .toBe('character:npc_c003_e005');
    expect(engineModelIdForBodyPath('gra/chara/monster/m012/e003/e003')).toBeNull();
    expect(engineModelIdForBodyPath('nonsense')).toBeNull();
  });

  it('resolves actors to their owner body (actor 28 → c004/e008)', () => {
    const bodies = load();
    expect(bodies.ownerForActor(28)?.ownerId).toBe(10005);
    expect(bodies.bodyPathForActor(28)).toBe('gra/chara/human/c004/e008/e008');
    expect(engineModelIdForBodyPath(bodies.bodyPathForActor(28) ?? '')).toBe('character:npc_c004_e008');
  });
});

describe('W10 owner-body pack (shipped manifest)', () => {
  const MANIFEST = join(process.cwd(), 'public', 'assets', 'real', 'manifest.json');
  const hasManifest = existsSync(MANIFEST);
  const shippedModels = (): Map<string, { path: string; ownerIds?: number[] }> => {
    const rows = JSON.parse(readFileSync(MANIFEST, 'utf8')) as {
      id: string; path: string; kind: string; meta?: { ownerIds?: number[] };
    }[];
    return new Map(rows.filter((row) => row.kind === 'model' && row.id.startsWith('character:'))
      .map((row) => [row.id, { path: row.path, ownerIds: row.meta?.ownerIds }]));
  };

  it('ships the 7 W10-PACK2 bodies with their owner ids', () => {
    if (!hasManifest) return;
    const models = shippedModels();
    const expected: [string, number[]][] = [
      ['character:npc_c003_e005', [10045, 10046]],
      ['character:npc_c003_e006', [10027, 10028, 10030]],
      ['character:npc_c003_e301', [10003, 10042]],
      ['character:npc_c003_e305', [10040]],
      ['character:npc_c004_e301', [10014, 10044]],
      ['character:npc_c004_e302', [10029, 10043]],
      ['character:npc_c004_e303', [10041]],
    ];
    for (const [id, owners] of expected) {
      expect(models.get(id)?.ownerIds, id).toEqual(owners);
    }
  });

  it('drops the superseded c003/e204 body (role moved to c003/e301)', () => {
    if (!hasManifest) return;
    const models = shippedModels();
    expect(models.has('character:npc_c003_e204')).toBe(false);
    expect(models.has('character:npc_c003_e301')).toBe(true);
  });

  it('resolves actor 25 (ロロンド0) to c003/e301 for both owner rows', () => {
    if (!hasReal || !hasManifest) return;
    const bodies = load();
    const models = shippedModels();
    for (const ownerId of [10003, 10042]) {
      const owner = bodies.owner(ownerId);
      expect(owner?.actor).toBe(25);
      const choice = resolveNpcModelChoice({
        actorId: 25,
        actorsTableModelId: null,
        bodies,
        isShipped: (id) => models.has(id),
      });
      expect(choice).toEqual({ modelId: 'character:npc_c003_e301', source: 'owner-body' });
    }
  });

  it('keeps the c003/e008 fallback for owner-less tutorial markers', () => {
    if (!hasReal || !hasManifest) return;
    const models = shippedModels();
    const choice = resolveNpcModelChoice({
      actorId: 8,
      actorsTableModelId: 'character:npc_c003_e008',
      bodies: load(),
      isShipped: (id) => models.has(id),
    });
    expect(choice).toEqual({ modelId: 'character:npc_c003_e008', source: 'actors-table' });
  });

  it('ships the W11 bodies: ch2 ゲンローワ and the pub03_1 knight (815)', () => {
    if (!hasManifest) return;
    const models = shippedModels();
    expect(models.has('character:npc_c003_e303')).toBe(true); // ch2 ゲンローワ
    expect(models.has('character:monster_m012_e003')).toBe(true); // pub03_1 knight
  });

  it('resolves owner 10019 (ゲンローワ) to the shipped c003/e303 owner body', () => {
    if (!hasReal || !hasManifest) return;
    const bodies = load();
    const models = shippedModels();
    const owner = bodies.owner(10019);
    expect(owner?.bodyPath).toContain('c003/e303/e303');
    const choice = resolveNpcModelChoice({
      actorId: owner?.actor ?? 88,
      actorsTableModelId: null,
      bodies,
      isShipped: (id) => models.has(id),
    });
    expect(choice).toEqual({ modelId: 'character:npc_c003_e303', source: 'owner-body' });
  });
});

describe('owner → body precedence (pure resolver)', () => {
  // Synthetic catalog: owner 10005/actor 28 body c004/e998 is NOT shipped;
  // the documented stand-in is c003/e008 (which is shipped in the real payload).
  function fixture(): NpcBodyTable {
    return parseNpcBodyTable({
      owners: [{
        ownerId: 10005, actorName: 'ピリン', name: 'ピリン', actor: 28, actorLabel: 'ピリン',
        bodyGlb: null, bodyPath: 'gra/chara/human/c004/e998/e998', hair: null, face: null,
        standIn: 'gra/chara/human/c003/e008/e008', resolved: true,
      }],
      modelStandIns: {
        'gra/chara/human/c004/e998/e998': {
          standIn: 'gra/chara/human/c003/e008/e008', exportedGlb: true, label: 'dummy',
        },
      },
    });
  }

  it('prefers the owner body when its model is shipped', () => {
    const bodies = fixture();
    const choice = resolveNpcModelChoice({
      actorId: 28,
      actorsTableModelId: 'character:npc_c003_e008',
      bodies,
      isShipped: (id) => id === 'character:npc_c004_e998' || id === 'character:npc_c003_e008',
    });
    expect(choice).toEqual({ modelId: 'character:npc_c004_e998', source: 'owner-body' });
  });

  it('falls back to the documented stand-in when the owner body is not shipped', () => {
    const bodies = fixture();
    const choice = resolveNpcModelChoice({
      actorId: 28,
      actorsTableModelId: 'character:npc_c003_e008',
      bodies,
      isShipped: (id) => id === 'character:npc_c003_e008',
    });
    expect(choice).toEqual({ modelId: 'character:npc_c003_e008', source: 'model-standin' });
  });

  it('falls back to actors.json, then the documented c003/e008 body', () => {
    const bodies = fixture();
    expect(resolveNpcModelChoice({
      actorId: 999, actorsTableModelId: 'character:npc_c004_e008', bodies,
      isShipped: (id) => id === 'character:npc_c004_e008',
    })).toEqual({ modelId: 'character:npc_c004_e008', source: 'actors-table' });
    expect(resolveNpcModelChoice({
      actorId: 8, actorsTableModelId: null, bodies,
      isShipped: (id) => id === 'character:npc_c003_e008',
    })).toEqual({ modelId: 'character:npc_c003_e008', source: 'fallback-c003-e008' });
  });

  it('returns null when nothing is shipped (marker is skipped, never fatal)', () => {
    expect(resolveNpcModelChoice({
      actorId: 8, actorsTableModelId: null, bodies: null, isShipped: () => false,
    })).toBeNull();
  });

  it('resolves through the actor_dialogue owner key when actors.json lacks the actor', () => {
    const bodies = fixture();
    const choice = resolveNpcModelChoice({
      actorId: 127,
      actorsTableModelId: null,
      bodies,
      ownerKey: 10005,
      isShipped: (id) => id === 'character:npc_c004_e998',
    });
    expect(choice?.modelId).toBe('character:npc_c004_e998');
    expect(choice?.source).toBe('owner-body');
  });

  it('real catalog: actor 28 (Pippa) resolves to the shipped c004/e008 body', () => {
    if (!hasReal) return;
    const bodies = load();
    const choice = resolveNpcModelChoice({
      actorId: 28,
      actorsTableModelId: 'character:npc_c004_e008',
      bodies,
      isShipped: (id) => id === 'character:npc_c004_e008',
    });
    expect(choice).toEqual({ modelId: 'character:npc_c004_e008', source: 'owner-body' });
  });
});
