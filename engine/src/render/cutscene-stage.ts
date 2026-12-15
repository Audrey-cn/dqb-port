/**
 * An isolated, read-only CUT_START diorama. Camera markers, cast and set all
 * use header-local coordinates. Nothing here populates the live ChunkStore,
 * overwrites its NPCs, or participates in saves or collision.
 */
import {
  AmbientLight, BufferGeometry, DirectionalLight, Float32BufferAttribute, Mesh,
  Scene, Uint32BufferAttribute,
} from 'three/webgpu';
import type { RealDiorama } from '../assets/world-format';
import { createTaskQueue } from '../core/concurrency';
import { bgPartModelCentre } from '../game/bgpart-geometry';
import { BgPartRenderer } from '../game/bgparts';
import { Cast, type NpcEntity } from '../game/cast';
import type { CameraDiorama } from '../game/cutscene';
import type { PlaySessionOptions } from '../game/play';
import { ChunkStore } from '../world/chunk-store';
import { meshChunk } from '../world/mesher';
import { buildRealPalette } from '../world/real-palette';
import type { BlockMaterials } from './block-material';
import type { CameraPose, Vec3Like } from './cutscene-camera';
import { CutsceneFx } from './cutscene-fx';
import { Wardrobe } from './wardrobe';
import type { EquipmentLook } from '../game/equipment';

type StageOptions = Pick<PlaySessionOptions, 'registry' | 'config' | 'scene' |
  'blockTable' | 'actors' | 'monsters' | 'bodies' | 'bgParts' | 'cinematicAtlas' | 'heroModel'>;

/** StageClearEvent.GetNpcStartEndPosition (0x45BE30) offsets marker 1 by
 * GameConfig 575 (8 blocks) along the actual travel door (BGParts 216).
 * Only part of that approach exists in each standalone diorama. Keep the
 * original duration at 4.5 blocks/s and crop the path to the available floor. */
export function farewellRoute(level: Pick<RealDiorama, 'npcs' | 'bgParts' | 'sizeX' | 'sizeZ' | 'sizeY' | 'cells'>) {
  const mark = level.npcs.find((a) => a.id === 1);
  const gate = level.bgParts.find((a) => a.id === 216);
  if (!mark || !gate) return null;
  const dx = [0, 1, 0, -1][gate.dir];
  const dz = [1, 0, -1, 0][gate.dir];
  if (dx === undefined) return null;
  const x = Math.max(0, Math.min(level.sizeX - 1, mark.x + dx * 8));
  const z = Math.max(0, Math.min(level.sizeZ - 1, mark.z + dz * 8));
  let y = level.sizeY;
  while (y > 0 && !level.cells[x + level.sizeX * (z + level.sizeZ * (y - 1))]) y--;
  return {
    start: { x: x + 0.5, y, z: z + 0.5 },
    end: { x: mark.x + 0.5, y: mark.y, z: mark.z + 0.5 },
    dx, dz, seconds: 8 / 4.5,
  };
}

export function cameraCell(diorama: CameraDiorama, id: number): Vec3Like | null {
  const cell = diorama.actors.find((a) => a.id === id);
  return cell ? { x: cell.x + 0.5, y: cell.y + 0.5, z: cell.z + 0.5 } : null;
}

/** CAMERA_AT_TO supplies only a target. On a detached island section, put
 * the eye outside the marker's nearest edge looking back across the set.
 * A local framing choice, not an exported player/camera position. */
export function markerView(level: Pick<RealDiorama, 'npcs' | 'sizeX' | 'sizeZ'>, id: number): CameraPose | null {
  const marker = level.npcs.find((m) => m.id === id);
  if (!marker) return null;
  const x = marker.x + 0.5;
  const z = marker.z + 0.5;
  const yaw = Math.atan2(x - level.sizeX / 2, z - level.sizeZ / 2);
  const narrow = Math.min(level.sizeX, level.sizeZ) < 10;
  const distance = narrow ? 5 : 5.5;
  const slope = narrow ? 0.95 : 0.48;
  return {
    x: x + Math.sin(yaw) * distance,
    y: marker.y + 0.5 + distance * slope,
    z: z + Math.cos(yaw) * distance,
    // Lift the sign/book above the dialogue panel on short landscape screens.
    yaw, pitch: -Math.atan(slope) - (narrow ? 0.07 : 0.2),
  };
}

export function paddedStage({ sizeX, sizeY, sizeZ, cells }: Pick<RealDiorama, 'sizeX' | 'sizeY' | 'sizeZ' | 'cells'>) {
  const size = Math.max(sizeX, sizeY, sizeZ);
  // Only for the small CUT_START dioramas. Reject a mismatched large world
  // before allocating a cubic buffer on mobile.
  if (size > 96 || cells.length !== sizeX * sizeY * sizeZ) throw new Error('Invalid cutscene set dimensions');
  const p = size + 2;
  const padded = new Uint16Array(p ** 3);
  for (let y = 0; y < sizeY; y++) {
    for (let z = 0; z < sizeZ; z++) {
      const offset = (y * sizeZ + z) * sizeX;
      padded.set(cells.subarray(offset, offset + sizeX), 1 + p * (z + 1 + p * (y + 1)));
    }
  }
  return { size, padded };
}

export class CutsceneStage {
  readonly scene = new Scene();
  readonly cast: Cast;
  ready = false;
  route: ReturnType<typeof farewellRoute> = null;
  private level: RealDiorama | null = null;
  private effects: CutsceneFx | null = null;
  private readonly parts: BgPartRenderer;
  private readonly buffers: BufferGeometry[] = [];
  private readonly actors = new Map<number, { model: string; scale: number }>();
  private pending: (() => void)[] = [];
  private cancelled = false;
  private loading = false;
  private readonly outfits:Wardrobe[]=[];

  constructor(
    readonly descriptor: CameraDiorama,
    private readonly options: StageOptions,
    private readonly materials: BlockMaterials,
    readonly copyId?: number,
    readonly guestId?: number,
    readonly look?: EquipmentLook,
  ) {
    this.scene.background = options.scene.background;
    this.scene.fog = options.scene.fog;
    const light = new DirectionalLight(0xfff3df, 1.6);
    light.position.set(30, 50, 20);
    this.scene.add(new AmbientLight(0xffffff, 0.7), light);
    const shipped = new Set(options.registry.entries.map((record) => record.id));
    for (const actor of descriptor.actors) {
      const model = actor.id === copyId || actor.model === 'character:npc_c001_e001'
        ? (options.heroModel ?? 'character:hero_c001') : actor.model;
      // Only this shot uses the seated loop exclusively. Keep the full
      // skeleton and animation library available for the later encounters.
      const seated = model + '_seated';
      const asset = descriptor.id === 40 && actor.id === 166 && shipped.has(seated) ? seated : model;
      if (asset && shipped.has(asset)) this.actors.set(actor.id, { model: asset, scale: actor.scale });
    }
    const queue = createTaskQueue(4);
    this.cast = new Cast({
      scene: this.scene, store: new ChunkStore(options.config.chunkSize),
      blocks: options.blockTable, actors: options.actors, monsters: options.monsters,
      registry: options.registry, stageModels: this.actors, queue,
      bodies: guestId ? options.bodies : null,
    });
    this.parts = new BgPartRenderer(this.scene, options.registry, options.bgParts, queue);
  }

  /** The VM can be skipped even before the first network response arrives. */
  async load(): Promise<void> {
    if (this.cancelled || this.ready || this.loading) return;
    this.loading = true;
    try {
      const file = await this.options.registry.world('world:' + this.descriptor.level);
      if (this.cancelled) return;
      if (file.format !== 'real') throw new Error('Expected a diorama');
      const level = file.diorama;
      this.level = level;
      this.buildTerrain(level);
      const guest = this.guestId;
      if (guest) this.route = farewellRoute(level);
      const cast = guest
        ? level.npcs.filter((a) => a.id === 1).map((a) => ({ ...a, id: guest, kind: 'npc' as const }))
        : level.npcs.filter((npc) => this.actors.has(npc.id)).map((npc) => ({ ...npc, kind: 'npc' as const }));
      const results = await Promise.allSettled([
        this.cast.spawn(cast, []),
        this.parts.renderMarkers(level.bgParts),
      ]);
      if (this.cancelled) return;
      for (const outcome of results) {
        if (outcome.status === 'rejected') console.warn('[scenes] partial stage', outcome.reason);
      }
      // The original actor marker lines up with the seat once BGPart depth
      // is measured back from its front corner. No per-shot offset needed.
      if (this.descriptor.id === 40) this.actor(166)?.animation.play('idle','cbbm_th_id0');
      const copy = this.actor(this.copyId);
      if (copy) copy.scene.visible = false;
      if (this.look) {
        for (const actor of this.cast.npcs) {
          if (!actor.bodyModelId.startsWith('character:hero_')) continue;
          const wardrobe=new Wardrobe(actor.scene,this.options.registry,actor.bodyModelId);
          actor.wardrobe=wardrobe;
          this.outfits.push(wardrobe);
          void wardrobe.wear(this.look);
        }
      }
      this.ready = true;
      for (const action of this.pending.splice(0)) action();
    } finally {
      this.loading = false;
      if (this.cancelled) this.free();
    }
  }

  actor(id?: number): NpcEntity | null {
    return this.cast.npcs.find((actor) => actor.actorId === id) ?? null;
  }

  markerView(id: number): CameraPose | null {
    return this.level ? markerView(this.level, id) : null;
  }

  /** BGParts 189 is the Chapter 1 town's flag pedestal. */
  setFlagRaised(raised:boolean):void { this.parts.setFlagRaised(raised); }

  get flagPedestal(): Vec3Like | null {
    const part = this.level?.bgParts.find(p => p.id === 189);
    const cell = part && this.options.bgParts.get(part.id)?.cell;
    return part && cell ? bgPartModelCentre(part,cell,part.dir) : null;
  }

  showBeacon(): void {
    const p = this.flagPedestal;
    if (!p) return;
    this.effects ??= new CutsceneFx(this.scene);
    this.effects.lightPillar(p.x, p.y, p.z);
  }

  updateEffects(dt: number): void {
    this.effects?.update(dt, null);
  }

  whenReady(action: () => void): void {
    if (this.cancelled) return;
    if (this.ready) action();
    else this.pending.push(action);
  }

  dispose(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.pending = [];
    if (!this.loading) this.free();
  }

  private free(): void {
    this.ready = false;
    this.level = null;
    this.effects?.dispose();
    this.effects = null;
    for (const outfit of this.outfits) outfit.dispose();
    this.cast.dispose();
    this.parts.dispose();
    for (const geometry of this.buffers) geometry.dispose();
    this.buffers.length = 0;
  }

  private buildTerrain(level: RealDiorama): void {
    const { columns, rows } = this.options.config.atlas;
    const atlas = this.options.cinematicAtlas;
    const mesh = meshChunk({
      ...paddedStage(level), palette: buildRealPalette(this.options.blockTable),
      atlasColumns: columns, atlasRows: rows,
      atlasInsetU: 0.5 / (atlas?.width ?? columns * 16),
      atlasInsetV: 0.5 / (atlas?.height ?? rows * 16),
    });
    for (const pass of ['opaque', 'transparent'] as const) {
      const buffers = mesh[pass];
      if (!buffers) continue;
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute(buffers.positions, 3));
      geometry.setAttribute('normal', new Float32BufferAttribute(buffers.normals, 3));
      geometry.setAttribute('uv', new Float32BufferAttribute(buffers.uvs, 2));
      geometry.setAttribute('ao', new Float32BufferAttribute(buffers.ao, 1));
      geometry.setIndex(new Uint32BufferAttribute(buffers.indices, 1));
      geometry.computeBoundingSphere();
      this.buffers.push(geometry);
      this.scene.add(new Mesh(geometry, this.materials[pass]));
    }
  }
}
