/**
 * Real characters in the world: NPCs from `m_npcs` (DioramaActor ids) and
 * monsters from `m_monsters` (MonsterAsset ids).
 *
 * Models are decoded per instance (three r187 ships no SkeletonUtils clone, and
 * a shared parsed skinned scene cannot be placed at several positions). Raw
 * GLB bytes are cached per asset id, so the network fetches once.
 *
 * MonsterMotion owns terrain probes and detours. Incoming and outgoing
 * attacks have separate volumes. Human heads reuse the live body's bones.
 */
import { AnimationMixer, Box3, BoxGeometry, Group, Mesh, MeshBasicMaterial, LoopOnce, LoopRepeat, Sprite, SpriteMaterial } from 'three/webgpu';
import type { AnimationClip, Object3D, Scene } from 'three/webgpu';
import type { AssetRegistry } from '../assets/registry';
import type { ModelAsset } from '../assets/types';
import type { Wardrobe } from '../render/wardrobe';
import { fetchBytes } from '../assets/loaders/fetch';
import { decodeModel } from '../assets/loaders/model';
import { createTaskQueue, type TaskQueue } from '../core/concurrency';
import type { BlockTable } from '../world/blocks';
import type { ChunkStore } from '../world/chunk-store';
import { chunkCoord } from '../world/chunk-store';
import type { SpawnMarker } from '../world/sources';
import {onTerrain} from '../render/field-visibility';
import { MonsterImpacts, POPUP_RANGE } from '../render/monster-impact';
import { deathPlan, type DeathPlan } from '../render/monster-death';
import { MonsterKnockback, monsterLift, monsterStagger } from './monster-knockback';
import {characterColors,tintCharacter,type HeadColors} from '../render/npc-colors';
import type { ActorTable } from './actors';
import { dialogueText } from './actors';
import type { DialogueTable } from './dialogue';
import type { NpcBodyTable } from './npc-bodies';
import { resolveNpcModelChoice } from './npc-bodies';
import { MonsterMotion, type Point } from './monster-motion';
import { BODIES } from './melee-data';
import { intersectsBody, monsterBody, type Volume } from './melee';
import { MONSTER_ATTACK_RANGE, MONSTER_IFRAMES, monsterActive } from './combat';
import { ZOMBIE } from './battle-data';
import { battleStats } from './boss';
import { BANNER_BASE, PIPPA_OWNER, pippaArrival } from './chapter-one';
import type { MonsterDefinition, MonsterTable } from './monsters';
import type { DayPhase } from './combat';

/** Idle clip every exported human body carries (actors.json + pack trim). */
const DEFAULT_NPC_IDLE_CLIP = 'cbbm_id0';

interface HeadTable {
  tints?: HeadColors;
  actors: Record<number, readonly string[]>;
  owners: Record<number, readonly string[]>;
  heroes: Record<string, readonly string[]>;
}

interface PartSkeleton {
  bones: Object3D[];
  clone(): PartSkeleton;
  dispose(): void;
}

type SkinnedPart = Object3D & { isSkinnedMesh: true; skeleton: PartSkeleton };

/**
 * Each face and hair prefab contains its own bind pose. Reuse immutable
 * geometry/textures, but give each instance its own skeleton and remap its
 * joints to the body. A face uses a subset of the joints, in a different
 * order. Cloning a whole tree would leave duplicate bones outside the mixer.
 */
export function bindHeadPart(body: Object3D, prefab: Object3D): Object3D[] {
  const result: Object3D[] = [];
  prefab.traverse((node) => {
    if (!(node as Partial<SkinnedPart>).isSkinnedMesh) return;
    const source = node as SkinnedPart;
    const joints = source.skeleton.bones.map((bone) => {
      const joint = body.getObjectByName(bone.name);
      if (!joint) throw new Error('Missing body joint ' + bone.name);
      return joint;
    });
    const mesh = source.clone(false) as SkinnedPart;
    mesh.skeleton = source.skeleton.clone();
    mesh.skeleton.bones = joints;
    mesh.userData.headPart = true;
    result.push(mesh);
  });
  return result;
}

export async function attachHead(
  registry: AssetRegistry, body: Object3D, modelId: string, actorId?: number, owner?: number | null,
): Promise<boolean> {
  if (body.userData.headIds) return true;
  if (modelId.startsWith('character:monster_') || !registry.entries.some((e) => e.id === 'npc_heads')) return false;
  try {
    const table = await registry.table<HeadTable>('npc_heads');
    const ids = table.heroes[modelId] ?? (owner ? table.owners[owner] : undefined)
      ?? (actorId ? table.actors[actorId] : undefined);
    if (!ids) return false;
    // c003/h006 is a four-vertex, UV-less dummy quad inside the torso.
    // Its corresponding f006 face already contains the entire horned mask.
    const visibleParts = ids.filter((id) => id !== 'head:8');
    const parts = await Promise.all(visibleParts.map((id) => registry.model(id)));
    if (body.userData.headIds) return true;
    // Hero bodies contain zeroed n_hair placeholders. These joints have no
    // animation channels and their authored transforms live on the hair
    // prefab. Using the placeholders wraps the c002 ponytail across the face.
    if (modelId.startsWith('character:hero_') && parts[1]) {
      parts[1].scene.traverse(source=>{
        if (!/^n_hair(?:_[a-e])?$/.test(source.name)) return;
        const bone=body.getObjectByName(source.name);
        if (!bone || bone.parent?.name!==source.parent?.name) return;
        bone.position.copy(source.position);
        bone.quaternion.copy(source.quaternion);
        bone.scale.copy(source.scale);
      });
    }
    const meshes = parts.flatMap((part) => bindHeadPart(body, part.scene));
    if (!meshes.length) return false;
    body.add(...meshes);
    body.userData.headIds = visibleParts;
    if(table.tints&&!table.heroes[modelId]){
      const colors=characterColors(table.tints,actorId,owner);
      if(colors)await tintCharacter(body,table.tints,colors)
        .catch(error=>console.warn('[cast] palette unavailable',actorId,owner,error));
    }
    return true;
  } catch (error) {
    console.warn('[cast] head unavailable', modelId, actorId, error);
    return false;
  }
}

/** A single owner for the body's mixer. A motion replaces its predecessor,
 * including when a scene is skipped between two animation frames. */
export class NpcAnimation {
  readonly clips: ReadonlyMap<string, AnimationClip>;
  readonly mixer: AnimationMixer | null;
  private readonly idle: string;
  private playing: AnimationClip | null = null;
  private oneShot = false;

  constructor(root: Object3D, clips: readonly AnimationClip[], idle: string | null = null) {
    this.clips = new Map(clips.map((clip) => [clip.name, clip]));
    this.mixer = clips.length > 0 ? new AnimationMixer(root) : null;
    this.idle = idle !== null && this.clips.has(idle) ? idle : DEFAULT_NPC_IDLE_CLIP;
    this.play('idle');
  }

  get activeClip(): string | null {
    return this.playing?.name ?? null;
  }

  /** Repeated impacts restart at frame zero. Hold the final authored pose
   * while waiting for the caller to resume locomotion or remove the actor. */
  once(requested?: string | null): number {
    const clip = requested ? this.clips.get(requested) : undefined;
    if (!this.mixer || !clip || !(clip.duration > 0)) return 0;
    this.mixer.stopAllAction();
    this.playing = clip;
    this.oneShot = true;
    const action = this.mixer.clipAction(clip).reset().setLoop(LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    this.mixer.update(0);
    return clip.duration;
  }

  play(motion: 'idle' | 'walk' | 'run', requested?: string | null): boolean {
    // Actor-table run hints sometimes select cbbm_pick1_run1_fix (carrying).
    // Use the ordinary locomotion loop unless an exact timeline clip exists.
    const name = motion === 'idle' ? this.idle : 'cbbm_' + motion;
    const clip = (requested ? this.clips.get(requested) : undefined) ?? this.clips.get(name);
    if (!this.mixer) return false;
    const next = clip ?? this.clips.get(this.idle) ?? null;
    if (this.playing !== next || this.oneShot) {
      this.mixer.stopAllAction();
      this.playing = next;
      this.oneShot = false;
      if (next) {
        const action = this.mixer.clipAction(next).reset().setLoop(LoopRepeat, Infinity);
        action.clampWhenFinished = false;
        action.play();
      }
      this.mixer.update(0);
    }
    return clip !== undefined;
  }
}

export interface NpcEntity {
  kind: 'npc';
  actorId: number;
  name: string;
  /** Actor table label (markers show 汎用座標7 here even with no name). */
  label: string;
  townNpcKey: number | null;
  idleLines: readonly { ja: string | null; en: string | null }[];
  /** Wave 9: which model id body precedence picked (QA + README receipts). */
  bodyModelId: string;
  bodySource: string;
  scene: Object3D;
  animation: NpcAnimation;
  wardrobe?: Wardrobe;
  mixer: AnimationMixer | null;
  x: number;
  y: number;
  z: number;
}

export interface MonsterEntity {
  kind: 'monster';
  key: string;
  monsterId: number;
  event?: 'wave'|'boss';
  definition: MonsterDefinition;
  name: string;
  scene: Object3D;
  mixer: AnimationMixer | null;
  hp: number;
  maxHp: number;
  x: number;
  y: number;
  z: number;
  alive: boolean;
  attackCooldown: number;
  hitRecovery:number;
  stagger?:number;
  swinging:number;
  animation?:NpcAnimation;
  frozen?:boolean;
  flying?:boolean;
  barBackground: Sprite;
  barFill: Sprite;
  barHeight: number;
}

export type CastEntity = NpcEntity | MonsterEntity;

export interface CastOptions {
  scene: Scene;
  store: ChunkStore;
  blocks: BlockTable;
  actors: ActorTable;
  monsters: MonsterTable;
  registry: AssetRegistry;
  /** Wave 9: actor_dialogue table (owner keys + usable lines per actor). */
  dialogue?: DialogueTable | null;
  /** Wave 9: quest-owner body catalog + model stand-ins. */
  bodies?: NpcBodyTable | null;
  /** Shared boot queue (bounded in flight); a private 6-slot queue is used when absent. */
  queue?: TaskQueue;
  /** Cutscene-only bodies from the exact DioramaActor model join. */
  stageModels?: ReadonlyMap<number, { model: string; scale: number }>;
  /** Set false for story areas where the generic coordinates are only cues. */
  interactWithCoordinates?: boolean;
}

export class Cast {
  private readonly options: CastOptions;
  private readonly byteCache = new Map<string, Uint8Array>();
  readonly npcs: NpcEntity[] = [];
  readonly monsters: MonsterEntity[] = [];
  private readonly deadKeys = new Set<string>();
  private readonly impacts: MonsterImpacts;
  // An encounter may end in the very tick the killing blow lands. The
  // animation outlives its gameplay membership but never a region unload.
  private readonly dying = new Map<MonsterEntity, DeathPlan>();
  // Bind actors to their authored spawn, not to their current moving position.
  // Removing a pending load invalidates its ticket, even on rapid re-entry.
  private readonly regions = new Map<string,{ready?:Promise<void>; entity?:CastEntity}>();
  private disposed = false;

  private readonly motion:MonsterMotion;
  private readonly knockback:MonsterKnockback;
  constructor(options: CastOptions) {
    this.options = options;
    this.impacts = new MonsterImpacts(options.scene);
    this.motion=new MonsterMotion(options.store,options.blocks);
    this.knockback=new MonsterKnockback(this.motion,options.store,options.blocks);
  }

  /** Spawns every NPC/monster record the level header carries. */
  async spawn(markers: readonly SpawnMarker[], deadKeys: readonly string[], onProgress?: (done: number, total: number) => void): Promise<void> {
    await this.spawnRegion(markers,deadKeys,onProgress);
  }

  async spawnRegion(markers: readonly SpawnMarker[], deadKeys: readonly string[] = [],
    onProgress?: (done: number, total: number) => void): Promise<void> {
    if (this.disposed) return;
    for (const key of deadKeys) this.deadKeys.add(key);
    const relevant = markers.filter(marker=>marker.kind!=='bgpart');
    const queue = this.options.queue ?? createTaskQueue(6);
    let done = 0;
    await Promise.all(relevant.map(async marker => {
      try {
        await this.registerSpawn(marker, () => queue.run(async () => marker.kind === 'npc'
          ? this.spawnNpc(marker) : this.spawnMonster(marker)));
      } catch (error) {
        console.warn(`[cast] ${marker.kind} ${marker.id} skipped:`,error);
      } finally {
        onProgress?.(++done,relevant.length);
      }
    }));
  }

  private async registerSpawn(marker:SpawnMarker, load:()=>Promise<CastEntity|undefined>):Promise<void> {
    const key=spawnKey(marker);
    const existing=this.regions.get(key);
    if (existing) return existing.ready;
    const ticket:{ready?:Promise<void>;entity?:CastEntity}={};
    this.regions.set(key,ticket);
    ticket.ready=load().then(entity=>{
      if (this.regions.get(key)===ticket) ticket.entity=entity;
      else if (entity) this.release(entity);
    }).finally(()=>{
      if (!ticket.entity && this.regions.get(key)===ticket) this.regions.delete(key);
    });
    return ticket.ready;
  }

  unloadRegion(markers:readonly SpawnMarker[]):void {
    for (const marker of markers) {
      if (marker.kind==='bgpart' && marker.id!==BANNER_BASE) continue;
      const key=spawnKey(marker);
      const ticket=this.regions.get(key);
      this.regions.delete(key);
      if (ticket?.entity) this.release(ticket.entity);
    }
  }

  private async spawnNpc(marker: SpawnMarker): Promise<NpcEntity|undefined> {
    const actor = this.options.actors.get(marker.id);
    const dialogueActor = this.options.dialogue?.get(marker.id) ?? null;
    const stageBody = this.options.stageModels?.get(marker.id);
    const choice = stageBody ? { modelId: stageBody.model, source: 'cutscene-actor' } : resolveNpcModelChoice({
      actorId: marker.id,
      actorsTableModelId: actor !== undefined && actor.glb.length > 0 ? actor.glb : null,
      bodies: this.options.bodies ?? null,
      ownerKey: dialogueActor?.ownerKey ?? null,
      isShipped: (modelId) => this.isShipped(modelId),
    });
    if (choice === null) {
      // A body whose GLB is not shipped (later chapters) is not fatal: the
      // marker is skipped and the level still boots (documented W8 behaviour).
      console.warn(`[cast] npc actor ${marker.id} has no shipped body; skipped`);
      return;
    }
    // DioramaActor 1..20 are 汎用座標 markers and 33..49 are ダミー.
    // Preserve the interaction point without drawing a person.
    const markerOnly = !stageBody && ((marker.id >= 1 && marker.id <= 20) || (marker.id >= 33 && marker.id <= 49));
    const model = markerOnly ? { scene: new Group(), animations: [] } : await this.decode(choice.modelId);

    const scene = model.scene;
    const owner = actor?.townNpcKey ?? dialogueActor?.ownerKey ?? this.options.bodies?.ownerForActor(marker.id)?.ownerId ?? null;
    if (!markerOnly) await attachHead(this.options.registry, scene, choice.modelId, marker.id, owner);
    if (this.disposed) { disposeBody(scene); return; }
    const feet = this.snapFeet(marker.x, marker.y, marker.z);
    scene.position.set(marker.x + 0.5, feet, marker.z + 0.5);
    // Unity-exported characters face -Z; four-way header dir is an assumed
    // mapping (dir 0..3 -> 90° quadrants starting from the +Z face).
    scene.position.y = feet;
    scene.rotation.y = Math.PI + marker.dir * Math.PI * 0.5;
    const scale = stageBody?.scale ?? (actor !== undefined && actor.modelScale > 0 ? actor.modelScale : 1);
    scene.scale.set(scale, scale, scale);
    const displayName = dialogueActor?.name?.en ?? actor?.name.en ?? actor?.name.ja
      ?? dialogueActor?.name?.ja
      ?? dialogueActor?.label ?? `actor ${marker.id}`;
    scene.name = `npc ${marker.id} ${displayName}`;
    onTerrain(scene);
    this.options.scene.add(scene);

    const animation = new NpcAnimation(scene, model.animations as AnimationClip[], actor?.clips.idle);

    this.npcs.push({
      kind: 'npc',
      actorId: marker.id,
      name: displayName,
      label: dialogueActor?.label ?? actor?.name.ja ?? `actor ${marker.id}`,
      townNpcKey: owner,
      idleLines: actor?.idleLines ?? [],
      bodyModelId: markerOnly ? '' : choice.modelId,
      bodySource: markerOnly ? 'coordinate-marker' : choice.source,
      scene,
      animation,
      mixer: animation.mixer,
      x: marker.x + 0.5,
      y: feet,
      z: marker.z + 0.5,
    });
    return this.npcs.at(-1);
  }

  /** A town resident is generated by the flag event. The generic coordinate
   * at the pedestal is neither her model nor a person to talk to. */
  async showPippa(base: SpawnMarker, zh: boolean, player: {x:number; z:number}): Promise<NpcEntity | null> {
    const find = () => this.npcs.find(n => n.townNpcKey === PIPPA_OWNER);
    if (this.disposed) return null;
    if (!find()) {
      const {store, blocks} = this.options;
      const marker = pippaArrival(base, player, ({x,y,z}) => !store.collisionHeightAt(x,y,z,blocks) &&
        !store.collisionHeightAt(x,y+1,z,blocks) && store.collisionHeightAt(x,y-1,z,blocks) > 0);
      if (!marker) return null;
      await this.registerSpawn(base,()=>this.spawnNpc(marker));
    }
    const npc = find();
    if (npc && zh) npc.name = '匹玲';
    return npc ?? null;
  }

  /** True when the shipped manifest carries a model entry for this id. */
  private isShipped(modelId: string): boolean {
    try {
      this.options.registry.entry(modelId);
      return true;
    } catch {
      return false;
    }
  }

  /** Fight actors are ephemeral and never share static-level death keys. */
  eventRoute(id:number,wave:boolean,point:Point,player:Point):Point[]|undefined {
    const definition=wave?(id===88?ZOMBIE:this.options.monsters.waveStats(id)):battleStats(id);
    return definition && this.motion.approach({...point,definition,event:wave?'wave':'boss'},player);
  }

  async spawnEvent(marker: SpawnMarker, wave = false, route?:Point[]): Promise<MonsterEntity | null> {
    const m=await this.spawnMonster(marker,wave ? 'wave' : 'boss');
    if (m && route) this.motion.follow(m,route);
    return m ?? null;
  }

  dismissEvent(m: MonsterEntity): void {
    if (!m.event) return;
    if (!this.dying.has(m)) { this.release(m); return; }
    const i = this.monsters.indexOf(m);
    if (i >= 0) this.monsters.splice(i, 1);
  }

  private release(entity:CastEntity, keepExit=false):void {
    if (entity.kind==='npc') {
      const i=this.npcs.indexOf(entity);
      if (i<0) return;
      this.npcs.splice(i,1);
    } else {
      const i=this.monsters.indexOf(entity);
      const dying=this.dying.delete(entity);
      if (i<0 && !dying) return;
      if (i>=0) this.monsters.splice(i,1);
      this.impacts.remove(entity.scene,keepExit);
      entity.alive=false;
      this.options.scene.remove(entity.barBackground,entity.barFill);
      entity.barBackground.material.dispose();
      entity.barFill.material.dispose();
    }
    entity.mixer?.stopAllAction();
    entity.mixer?.uncacheRoot(entity.scene);
    this.options.scene.remove(entity.scene);
    disposeBody(entity.scene);
  }

  private async spawnMonster(marker: SpawnMarker, event?: 'wave'|'boss'): Promise<MonsterEntity | undefined> {
    const definition = event === 'wave' ? (marker.id===88?ZOMBIE:this.options.monsters.waveStats(marker.id))
      : event === 'boss' ? battleStats(marker.id) : this.options.monsters.get(marker.id);
    if (definition === undefined) return;
    const key = monsterKey(marker.x, marker.y, marker.z, marker.id);
    if (this.disposed || (!event && this.deadKeys.has(key))) return;
    const feet = this.snapFeet(marker.x, marker.y, marker.z);
    let scene: Object3D | null = null;
    let animation:NpcAnimation|undefined;
    if (definition.glb !== null) {
      const model = await this.decode(definition.glb);
      scene = model.scene;
      if (this.disposed) { disposeBody(scene); return; }
      scene.position.set(marker.x + 0.5, feet, marker.z + 0.5);
      scene.rotation.y = Math.PI + marker.dir * Math.PI * 0.5;
      scene.name = `monster ${definition.id}`;
      this.options.scene.add(scene);
      animation=new NpcAnimation(scene,model.animations as AnimationClip[],definition.clips.idle);
    }
    if (scene === null) {
      scene = new Mesh(new BoxGeometry(0.6, 0.8, 0.6), new MeshBasicMaterial({ color: 0xcc3333 }));
      scene.position.set(marker.x + 0.5, feet, marker.z + 0.5);
      this.options.scene.add(scene);
    }

    const shape = BODIES[definition.id];
    const scale = shape?.[0] ?? 1;
    scene.scale.set(scale,scale,scale);
    scene.position.y = feet + monsterLift(definition.id);
    // The collision height alone misses helmets and raised equipment. Sample
    // once at spawn, before animation can make the bar bob every frame.
    scene.updateMatrixWorld(true);
    const top = new Box3().setFromObject(scene).max.y - scene.position.y;
    const barHeight = Math.max(definition.height * scale, Number.isFinite(top) ? top : 0) + 0.24;
    const style = { transparent: true, depthTest: true, depthWrite: false, toneMapped: false };
    const barBackground = new Sprite(new SpriteMaterial({ ...style, color: 0x241510, opacity: 0.9 }));
    const barFill = new Sprite(new SpriteMaterial({ ...style, color: 0xff554a }));
    barBackground.name = 'monster-bar-bg';
    barFill.name = 'monster-bar-fill';
    barBackground.scale.set(0.94, 0.095, 1);
    barBackground.renderOrder = 3;
    barFill.renderOrder = 4;
    barBackground.visible = barFill.visible = false;
    onTerrain(scene);
    onTerrain(barBackground);
    onTerrain(barFill);
    this.options.scene.add(barBackground, barFill);

    this.monsters.push({
      kind: 'monster',
      key,
      monsterId: definition.id,
      event,
      definition,
      name: definition.name.en ?? definition.name.ja ?? `monster ${definition.id}`,
      scene: scene ?? new Mesh(new BoxGeometry(0.6, 0.6, 0.6), new MeshBasicMaterial({ color: 0xcc3333 })),
      animation,
      mixer:animation?.mixer??null,
      hitRecovery:0,swinging:0,
      hp: definition.hp,
      maxHp: definition.hp,
      x: marker.x + 0.5,
      y: feet,
      z: marker.z + 0.5,
      alive: true,
      attackCooldown: 0,
      barBackground,
      barFill,
      barHeight,
    });
    return this.monsters.at(-1);
  }

  /** Highest solid block at (x,z) below the record cell; feet = top + 1. */
  private snapFeet(x: number, y: number, z: number): number {
    return snapFeetToTopSolid(this.options.store, this.options.blocks, x, y, z);
  }

  private async decode(glbId: string): Promise<ModelAsset> {
    let bytes = this.byteCache.get(glbId);
    if (bytes === undefined) {
      const entry = this.options.registry.entry(glbId);
      const url = this.options.registry.baseUrl + entry.path;
      bytes = await fetchBytes(url, new AbortController().signal, () => undefined);
      this.byteCache.set(glbId, bytes);
    }
    const gltf = await decodeModel(bytes, this.options.registry.baseUrl);
    return { scene: gltf.scene as Object3D, animations: gltf.animations as unknown[] };
  }

  /** Keep poses advancing while the scene owns input and combat is frozen. */
  updateAnimations(dt: number): void {
    this.impacts.update(dt);
    for (const [m, plan] of this.dying) {
      if (this.knockback.advance(m,dt)) this.placeMonster(m);
      m.mixer?.update(dt);
      if (this.impacts.advanceDeath(m,plan,dt)) {
        m.scene.visible = false;
        if (m.event) this.release(m,true);
        else {
          this.dying.delete(m);
          m.mixer?.stopAllAction();
        }
      }
    }
    for (const npc of this.npcs) {
      npc.mixer?.update(dt);
      npc.wardrobe?.pose(npc.animation.activeClip==='cbbm_put');
    }
  }

  update(dt: number, player: { x: number; y: number; z: number }, phase: DayPhase, onPlayerHit: (damage: number, monster: MonsterEntity) => void): void {
    this.impacts.player = player;
    this.updateAnimations(dt);

    for (const monster of this.monsters) {
      if (!monster.alive) continue;
      monster.mixer?.update(dt);
      if (monster.event || monsterActive(monster.definition, phase)) {
        monster.scene.visible = true;
      } else {
        monster.scene.visible = false;
        monster.barBackground.visible = false;
        monster.barFill.visible = false;
        continue;
      }
      monster.scene.visible = true;

      monster.attackCooldown = Math.max(0, monster.attackCooldown - dt);
      monster.hitRecovery = Math.max(0,monster.hitRecovery-dt);
      monster.stagger = Math.max(0,(monster.stagger ?? 0)-dt);
      monster.swinging = Math.max(0,monster.swinging-dt);
      let moving=false;
      // Scripted attackers have an assigned target even if native sense is
      // zero (e.g. boss 80). Ordinary actors retain their actual field range.
      const grounded=this.motion.settle(monster,dt);
      if (!grounded) {
        this.placeMonster(monster);
        monster.barBackground.visible=monster.barFill.visible=false;
        continue;
      }
      const pushed=this.knockback.advance(monster,dt);
      const distanceXZ = Math.hypot(player.x - monster.x, player.z - monster.z);
      if (!pushed && !monster.frozen && !monster.stagger && (monster.event || distanceXZ <= monster.definition.senseRange)) {
        const inReach=distanceXZ<=Math.max(MONSTER_ATTACK_RANGE,monster.definition.radius * monster.scene.scale.x + .5)
          && this.reachable(monster,player,monster.flying);
        if (!inReach) {
          moving=this.motion.move(monster,player,dt);
        } else if (monster.attackCooldown <= 0) {
          monster.attackCooldown = monster.definition.cooldown;
          monster.swinging=.35;
          onPlayerHit(monster.definition.attack, monster);
          if (!monster.alive) continue; // a failed encounter removes the entire pack
        }

        monster.scene.rotation.y = Math.atan2(-(player.x - monster.x), -(player.z - monster.z));
      }
      this.placeMonster(monster);
      const clips=monster.definition.clips;
      if (!monster.stagger) {
        if (monster.frozen) monster.animation?.play('idle',clips.damage);
        else if (monster.swinging>0) monster.animation?.play('idle',clips.attack);
        else monster.animation?.play(moving?'run':'idle',moving?clips.run:clips.idle);
      }
      this.updateBar(monster, distanceXZ);
    }
  }

  private placeMonster(m: MonsterEntity): void {
    m.scene.position.set(m.x,m.y + monsterLift(m.monsterId,m.flying),m.z);
  }

  private updateBar(monster: MonsterEntity, distance: number): void {
    const ratio = monster.maxHp > 0 ? monster.hp / monster.maxHp : 0;
    const visible = monster.alive && ratio > 0 && ratio < 1 && distance < POPUP_RANGE;
    monster.barBackground.visible = visible;
    monster.barFill.visible = visible;
    if (!visible) return;
    monster.barBackground.position.set(monster.x, monster.scene.position.y + monster.barHeight, monster.z);
    monster.barFill.position.copy(monster.barBackground.position);
    monster.barFill.scale.set(0.9 * ratio, 0.055, 1);
    // Both sprites face the actual camera. A local centre offset keeps the
    // fill's left edge fixed even while orbiting a target or looking upward.
    (monster.barFill as Sprite & { center: { x: number } }).center.x = 0.5 / ratio;
  }

  nearestNpc(position: { x: number; y: number; z: number }, range = 3): NpcEntity | null {
    let best: NpcEntity | null = null;
    let bestDistance = range;
    for (const npc of this.npcs) {
      if (this.options.interactWithCoordinates === false && npc.bodySource === 'coordinate-marker') continue;
      const distance = Math.hypot(npc.x - position.x, npc.y - position.y, npc.z - position.z);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = npc;
      }
    }
    return best;
  }

  reachable(monster:MonsterEntity,player:Point,ranged=false):boolean {
    return this.motion.visible(monster,player,ranged);
  }

  /** CollisionShape 25 assists a close attack before applying the actual
   * action. Rank by feet in 3D. Occlusion belongs to the later contact. */
  assist(position:Point,face:Pick<Point,'x'|'z'>):MonsterEntity|undefined {
    let nearest:MonsterEntity|undefined,best=Infinity;
    for(const m of this.monsters){
      if(!m.alive||!m.scene.visible)continue;
      const dx=m.x-position.x,dz=m.z-position.z;
      const d=dx*dx+dz*dz;
      const distance=d+(m.y-position.y)**2;
      if(d<1e-8||distance>=best)continue;
      const body=monsterBody(m),dy=body.y-position.y;
      if(dy>1||dy+body.height<0)continue;
      if(d>(1+body.radius)**2||dx*face.x+dz*face.z<Math.sqrt(d)*Math.cos(80*Math.PI/180))continue;
      nearest=m;best=distance;
    }
    return nearest;
  }

  /** DamageCollisionEntity.OnCollisionResult. Resolve the pillar first, then
   * reject contacts occluded by the terrain. A swing can hit several bodies. */
  meleeTargets(position:Point,volume:Volume,height:number):MonsterEntity[]{
    const start={x:position.x+volume.face.x*.5,y:position.y+height*.5,z:position.z+volume.face.z*.5};
    const targets:MonsterEntity[]=[];
    for(const m of this.monsters){
      if(!m.alive||!m.scene.visible)continue;
      const body=monsterBody(m);
      if(!intersectsBody(volume,body))continue;
      if(m.monsterId!==115&&!this.motion.unobstructed(start,{x:m.x,y:body.y+body.height*.5,z:m.z}))continue;
      targets.push(m);
    }
    const distance=(m:MonsterEntity)=>(m.x-position.x)**2+(m.z-position.z)**2;
    return targets.sort((a,b)=>distance(a)-distance(b));
  }

  /** ReceiveDamageInfo.isCancelAction is independent of the damage amount
   * and the invulnerability timer. A zero still interrupts an unarmored foe. */
  private interrupt(monster: MonsterEntity): void {
    monster.stagger = monsterStagger(monster.monsterId);
    if (!monster.stagger) return;
    monster.swinging = 0;
    if (!monster.animation?.once(monster.definition.clips.damage)) monster.animation?.play('idle');
  }

  /** PlaySession owns the failed-hit cooldown. */
  blockedMonster(monster: MonsterEntity, action: number, from?: Point): void {
    if (this.disposed || !monster.alive) return;
    this.impacts.play(monster, action, 0, false, from);
    this.interrupt(monster);
  }

  /** Returns true only on the killing blow. Drops and quest state must not
   * depend on how long a model takes to finish its death animation. */
  damageMonster(monster: MonsterEntity, damage: number, action = 30, critical = false, from?: Point): boolean {
    if (this.disposed || !monster.alive || !Number.isFinite(damage) || damage <= 0) return false;
    monster.hp = Math.max(0, monster.hp - damage);
    // Damage._Priority 128 suppresses invulnerability on the first Falcon
    // strike, leaving the ordinary stun and the second strike independent.
    if (action !== 43 && action !== 45) monster.hitRecovery=MONSTER_IFRAMES;
    this.impacts.play(monster,action,damage,critical,from);
    this.knockback.begin(monster,action,from ?? this.impacts.player);
    if (monster.hp > 0) {
      this.interrupt(monster);
      const p = this.impacts.player;
      if (p && monster.scene.visible) this.updateBar(monster,Math.hypot(monster.x-p.x,monster.z-p.z));
      return false;
    }
    monster.alive = false;
    monster.swinging = 0;
    monster.stagger = 0;
    monster.barBackground.visible = false;
    monster.barFill.visible = false;
    const duration = monster.animation?.once(monster.definition.clips.death);
    const plan = deathPlan(monster.monsterId,duration || .35);
    this.dying.set(monster, plan);
    this.impacts.advanceDeath(monster,plan,0);
    if (!monster.event) this.deadKeys.add(monster.key);
    return true;
  }

  deadMonsterKeys(): string[] {
    return [...this.deadKeys];
  }

  dispose(): void {
    this.disposed = true;
    this.regions.clear();
    for (const entity of new Set([...this.npcs,...this.monsters,...this.dying.keys()])) this.release(entity);
    this.impacts.dispose();
    this.byteCache.clear();
  }

  npcLine(npc: NpcEntity, locale: 'en' | 'ja' = 'en', index = 0): string | null {
    const line = npc.idleLines[index] ?? npc.idleLines[0];
    return dialogueText(line, locale);
  }
}

function spawnKey(marker:SpawnMarker):string {
  return marker.kind + ':' + monsterKey(marker.x,marker.y,marker.z,marker.id);
}

function disposeBody(scene:Object3D):void {
  scene.traverse(node=>{
    if ((node as Partial<SkinnedPart>).isSkinnedMesh) (node as SkinnedPart).skeleton.dispose();
    // Registry heads share geometry and the original materials. Only the
    // tinted node materials belong to the individual NPC.
    if (!(node instanceof Mesh)) return;
    if (!node.userData.headPart)node.geometry.dispose();
    for (const m of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!node.userData.headPart||'colorNode' in m)m.dispose();
    }
  });
}

function monsterKey(x: number, y: number, z: number, id: number): string {
  return `${x},${y},${z}:${id}`;
}

/**
 * Snaps a spawn record to the top solid block under its cell: scan downward
 * from y+1 and return the first solid top + 1. If the column has no solid block
 * in a loaded chunk, the record's own y is kept (documented fallback).
 */
export function snapFeetToTopSolid(
  store: ChunkStore,
  blocks: BlockTable,
  x: number,
  y: number,
  z: number,
): number {
  const size = store.size;
  const top = Math.max(0, Math.floor(y));
  for (let scan = top; scan >= 0; scan--) {
    const chunk = store.getChunk(chunkCoord(x, size), chunkCoord(scan, size), chunkCoord(z, size));
    if (chunk === undefined) continue;
    const height = store.collisionHeightAt(x, scan, z, blocks);
    if (height) return scan + height;
  }
  return y;
}
