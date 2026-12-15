/**
 * W16 low-cost cinematic set pieces (three/webgpu).
 *
 * The portal and light effects use inexpensive Web geometry. A real
 * BGPart 205 is attached when shipped. Only older packs need the flag
 * fallback. The beacon is centred on the footprint, with two independently
 * pulsing gradients that can be discarded after the reveal.
 *  - whirlpool: a rotating additive disc (SCREEN_EFFECT_WHIRLPOOL_OPEN/CLOSE).
 *  - VFX 150 (StageClear warp) / 2: an expanding additive sphere + ring.
 *  - player copy: a translucent capsule-like box (CUT_CREATE_PLAYER_COPY).
 *
 * Every mesh is added under a private group so `dispose()` can remove it
 * without touching world content. All geometry/material counts are fixed at
 * construction (no per-frame allocation).
 */

import {
  BoxGeometry, BufferGeometry, Float32BufferAttribute, SphereGeometry,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  PlaneGeometry,
} from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { v2fxShadingEnabled } from './v2fx';
import type { Object3D, Scene } from 'three/webgpu';

/** THREE.AdditiveBlending (three r187 constant; the shim exports no enum). */
const ADDITIVE_BLENDING = 2;
/** THREE.DoubleSide. */
const DOUBLE_SIDE = 2;

export interface FxPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface Pulsing {
  mesh: Mesh;
  phase: number;
  baseScale: number;
}

interface Burst {
  id:number;
  mesh: Mesh;
  material: MeshBasicMaterial;
  age: number;
  life: number;
  from: number;
  to: number;
}

interface PrecipitationDrop {
  mesh: Mesh;
  x: number;
  z: number;
  y: number;
  speed: number;
}

export interface BgAttachmentState {
  id: number;
  kind: 'flag' | 'model' | 'placeholder';
  label: string;
  approximated: boolean;
}

/** Overlapping tapered light shafts. Vertex intensity falls to zero at
 * both sides, so the stone and the approach remain legible from below. */
function beaconLayer(radius:number, height:number, core:boolean) {
  const positions:number[]=[],colors:number[]=[],indices:number[]=[];
  const bands=core ? [0,.14,.44,1] : [0,.26,.62,1];
  const levels=[0,0.6,2,height*.48,height];
  for(let i=0;i<4;i++){
    const angle=i*Math.PI/4+(core ? .37:0);
    for(const sign of [-1,1]){
      const start=positions.length/3;
      for(let j=0;j<levels.length;j++)for(let k=0;k<bands.length;k++){
        const y=levels[j],r=sign*radius*bands[k]*(1+.32*y/height);
        const intensity=[.12,1,.93,.55,0][j]*[1,.65,.24,0][k];
        positions.push(r*Math.cos(angle),y,r*Math.sin(angle));
        colors.push(intensity,(core ? .94:.62)*intensity,(core ? .55:.14)*intensity);
        if(j && k){
          const b=start+j*bands.length+k,a=b-bands.length;
          indices.push(a-1,a,b,b,b-1,a-1);
        }
      }
    }
  }
  const shape=new BufferGeometry();
  shape.setAttribute('position',new Float32BufferAttribute(positions,3));
  shape.setAttribute('color',new Float32BufferAttribute(colors,3));
  shape.setIndex(indices);
  return new Mesh(shape,new MeshBasicMaterial({vertexColors:true,depthWrite:false,
    side:DOUBLE_SIDE,transparent:true,opacity:.2,fog:false,blending:ADDITIVE_BLENDING}));
}

export class CutsceneFx {
  private readonly scene: Scene;
  private readonly root = new Group();
  private flag: Group | null = null;
  private attachment: Group | null = null;
  private attachmentState: BgAttachmentState | null = null;
  private precipitation: Group | null = null;
  private weatherKind: 'rain' | 'snow' | null = null;
  private precipGeometry: BoxGeometry | null = null;
  private precipMaterial: MeshBasicMaterial | null = null;
  private readonly drops: PrecipitationDrop[] = [];
  private pillar: Group | null = null;
  private whirlpoolMesh: Mesh | null = null;
  private playerCopy: Mesh | null = null;
  private readonly pulses: Pulsing[] = [];
  private readonly bursts: Burst[] = [];
  private time = 0;

  constructor(scene: Scene) {
    this.scene = scene;
    this.root.name = 'cutscene-fx';
    scene.add(this.root);
  }

  get flagAttached(): boolean {
    return this.flag !== null;
  }

  get pillarActive(): boolean {
    return this.pillar !== null;
  }

  /** ATTACH_BG 205: procedural flag held by the player. */
  attachFlag(): void {
    if (this.flag !== null) return;
    const group = new Group();
    group.name = 'cutscene-flag';
    const poleMaterial = new MeshBasicMaterial({ color: 0x7a5230 });
    const pole = new Mesh(new BoxGeometry(0.12, 3.2, 0.12), poleMaterial);
    pole.position.y = 1.6;
    const bannerMaterial = new MeshBasicMaterial({
      color: 0xf1dc9a,
      side: DOUBLE_SIDE,
      transparent: true,
      opacity: 0.95,
    });
    const banner = new Mesh(new PlaneGeometry(1.1, 0.7, 1, 1), bannerMaterial);
    banner.position.set(0.58, 2.7, 0);
    const emblem = new Mesh(
      new BoxGeometry(0.28, 0.28, 0.03),
      // v2.0 选择性 Bloom 覆盖「希望之旗」徽记（暖金 0xffe9a8）：colorNode=0 +
      // emissiveNode=徽记色 → 输出观感等价、MRT emissive 通道携带暖光供 bloom。
      v2fxShadingEnabled()
        ? (() => {
            const m = new MeshBasicNodeMaterial({ transparent: true, opacity: 0.9 });
            m.colorNode = vec3(0, 0, 0);
            m.emissiveNode = vec3(1, 0.914, 0.659);
            return m;
          })()
        : new MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.9 }),
    );
    emblem.position.set(0.58, 2.7, 0.01);
    group.add(pole, banner, emblem);
    this.root.add(group);
    this.flag = group;
  }

  detachFlag(): void {
    if (this.flag === null) return;
    this.root.remove(this.flag);
    this.disposeGroup(this.flag);
    this.flag = null;
  }

  get attachmentInfo(): BgAttachmentState | null {
    return this.attachmentState === null ? null : { ...this.attachmentState };
  }

  get weatherEffect(): 'rain' | 'snow' | null {
    return this.weatherKind;
  }

  /**
   * ATTACH_BG for an id with an exported BGParts model (`bgp:<id>` in the
   * manifest). The rigid clone follows the player like the flag.
   */
  attachObject(object: Object3D, id: number, label: string): void {
    this.detachAttachment();
    const group = new Group();
    group.name = `cutscene-bg-${id}`;
    group.add(object);
    this.root.add(group);
    this.attachment = group;
    this.attachmentState = { id, kind: 'model', label, approximated: false };
  }

  /**
   * ATTACH_BG for an id with no curated model: a labelled wireframe-ish box so
   * the attachment is visible and unmistakably a stand-in (never a silent
   * no-op). The label is a canvas-texture plate reading `BGPART <id> approx`.
   */
  attachPlaceholder(id: number, label: string, height = 1.2): void {
    this.detachAttachment();
    const group = new Group();
    group.name = `cutscene-bg-approx-${id}`;
    const box = new Mesh(
      new BoxGeometry(0.36, height, 0.36),
      new MeshBasicMaterial({
        color: 0xff9d5c,
        transparent: true,
        opacity: 0.55,
        side: DOUBLE_SIDE,
        depthWrite: false,
      }),
    );
    box.position.y = height / 2;
    group.add(box);
    const plate = makeLabelPlate(`BGPART ${id} (approx)`);
    if (plate !== null) {
      plate.position.set(0, height + 0.35, 0);
      group.add(plate);
    }
    this.root.add(group);
    this.attachment = group;
    this.attachmentState = { id, kind: 'placeholder', label, approximated: true };
  }

  detachAttachment(): void {
    if (this.attachment === null) return;
    this.root.remove(this.attachment);
    // A real BGParts model is a rigid clone of the registry-cached scene:
    // dispose only the placeholder geometry, never the shared asset.
    if (this.attachmentState?.kind !== 'model') this.disposeGroup(this.attachment);
    this.attachment = null;
    this.attachmentState = null;
  }

  /** DETACH_BG: clears the flag or any model/placeholder attachment. */
  detachBackground(): void {
    this.detachFlag();
    this.detachAttachment();
  }

  /**
   * `CUT_SET_WEATHER` stand-in: recognisable rain/snow particles around the
   * player. The cutscene WeatherAsset rows have `_WeatherEffect = 0` (no
   * prefab), so this is only used for generic rain/snow presets and is
   * documented as approximated.
   */
  setPrecipitation(kind: 'rain' | 'snow' | null): void {
    if (this.weatherKind === kind) return;
    this.clearPrecipitation();
    if (kind === null) return;
    const count = kind === 'rain' ? 110 : 80;
    const geometry = new BoxGeometry(
      kind === 'rain' ? 0.025 : 0.07,
      kind === 'rain' ? 0.5 : 0.07,
      kind === 'rain' ? 0.025 : 0.07,
    );
    const material = new MeshBasicMaterial({
      color: kind === 'rain' ? 0x9fc2ff : 0xffffff,
      transparent: true,
      opacity: kind === 'rain' ? 0.45 : 0.7,
      depthWrite: false,
    });
    const group = new Group();
    group.name = `cutscene-${kind}`;
    // Deterministic pseudo-random field (no Math.random: reproducible QA).
    let seed = kind === 'rain' ? 17 : 83;
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < count; i++) {
      const mesh = new Mesh(geometry, material);
      const x = (next() - 0.5) * 12;
      const z = (next() - 0.5) * 12;
      const y = next() * 12;
      mesh.position.set(x, y, z);
      group.add(mesh);
      this.drops.push({ mesh, x, z, y, speed: kind === 'rain' ? 7 + next() * 3 : 1.2 + next() * 0.8 });
    }
    this.root.add(group);
    this.precipitation = group;
    this.precipGeometry = geometry;
    this.precipMaterial = material;
    this.weatherKind = kind;
  }

  private clearPrecipitation(): void {
    if (this.precipitation !== null) this.root.remove(this.precipitation);
    this.precipitation = null;
    this.drops.length = 0;
    this.precipGeometry?.dispose();
    this.precipMaterial?.dispose();
    this.precipGeometry = null;
    this.precipMaterial = null;
    this.weatherKind = null;
  }

  /** TOWN_LIGHT_PILLAR at the given world position. */
  lightPillar(x: number, y: number, z: number): void {
    if (this.pillar !== null) return;
    const group = new Group();
    group.name = 'cutscene-light-pillar';
    group.position.set(x, y, z);
    const outer=beaconLayer(1.5,32,false);
    const inner=beaconLayer(.46,36,true);
    group.add(outer, inner);
    this.root.add(group);
    this.pillar = group;
    this.pulses.push({ mesh: outer, phase: 0, baseScale: 1 });
    this.pulses.push({ mesh: inner, phase: 1.3, baseScale: 1 });
  }

  hideLightPillar(): void {
    if (this.pillar === null) return;
    this.root.remove(this.pillar);
    this.pulses.length=0;
    this.disposeGroup(this.pillar);
    this.pillar = null;
  }

  /** SCREEN_EFFECT_WHIRLPOOL_OPEN (27) / CLOSE (28). */
  whirlpool(open: boolean, x: number, y: number, z: number): void {
    if (!open) {
      if (this.whirlpoolMesh !== null) {
        this.root.remove(this.whirlpoolMesh);
        this.disposeMesh(this.whirlpoolMesh);
        this.whirlpoolMesh = null;
      }
      return;
    }
    if (this.whirlpoolMesh !== null) return;
    const mesh = new Mesh(
      new PlaneGeometry(5.2, 5.2, 1, 1),
      new MeshBasicMaterial({
        color: 0x8fd0ff,
        transparent: true,
        opacity: 0.55,
        blending: ADDITIVE_BLENDING,
        depthWrite: false,
        side: DOUBLE_SIDE,
      }),
    );
    mesh.name = 'cutscene-whirlpool';
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y + 0.6, z);
    this.root.add(mesh);
    this.whirlpoolMesh = mesh;
  }

  /** CUT_CREATE_PLAYER_COPY: translucent player-sized box, slowly turning. */
  setPlayerCopy(create: boolean, x: number, y: number, z: number): void {
    if (!create) {
      if (this.playerCopy !== null) {
        this.root.remove(this.playerCopy);
        this.disposeMesh(this.playerCopy);
        this.playerCopy = null;
      }
      return;
    }
    if (this.playerCopy !== null) return;
    const mesh = new Mesh(
      new BoxGeometry(0.7, 1.75, 0.45),
      new MeshBasicMaterial({ color: 0xb7d6ff, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    mesh.name = 'cutscene-player-copy';
    mesh.position.set(x, y + 0.9, z);
    this.root.add(mesh);
    this.playerCopy = mesh;
  }

  /**
   * Generic VFX by id. 150 is the StageClear warp burst (`StageClearEvent`
   * seq9) and 2 the second screen effect; both expand and fade.
   */
  vfx(id: number, x: number, y: number, z: number): void {
    const ceremony=id===52 || id===53;
    const color = ceremony ? 0xffda7b : id === 150 ? 0xfff2b8 : id === 2 ? 0xd9e6ff : 0xffffff;
    const mesh = new Mesh(
      ceremony ? new SphereGeometry(.45,24,12) : new BoxGeometry(0.8, 0.8, 0.8),
      new MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.75,
        blending: ADDITIVE_BLENDING,
        depthWrite: false,
      }),
    );
    mesh.position.set(x, y + 1, z);
    this.root.add(mesh);
    this.bursts.push({
      id,mesh,
      material: mesh.material as MeshBasicMaterial,
      age: 0,
      life: id===53 ? 4 : id === 150 ? 1.2 : 0.8,
      from: 0.4,
      to: id===53 ? 10 : id === 150 ? 7.5 : 3.2,
    });
  }

  /** Per-tick animation (also called while a scene is up). */
  clearTownEffects():void {
    for(let i=this.bursts.length-1;i>=0;--i){
      const {id,mesh}=this.bursts[i];
      if(id!==52 && id!==53)continue;
      this.root.remove(mesh);
      this.disposeMesh(mesh);
      this.bursts.splice(i,1);
    }
  }

  update(dt: number, pose: FxPose | null): void {
    if (!Number.isFinite(dt) || dt < 0) return;
    this.time += dt;
    if (this.flag !== null && pose !== null) {
      const sin = Math.sin(pose.yaw);
      const cos = Math.cos(pose.yaw);
      // Right-hand offset in the player's yaw frame.
      this.flag.position.set(
        pose.x + cos * 0.35,
        pose.y,
        pose.z - sin * 0.35,
      );
      this.flag.rotation.y = pose.yaw + Math.PI;
    }
    if (this.attachment !== null) {
      if (pose !== null) {
        const sin = Math.sin(pose.yaw);
        const cos = Math.cos(pose.yaw);
        this.attachment.position.set(pose.x + cos * 0.45, pose.y, pose.z - sin * 0.45);
        this.attachment.rotation.y = pose.yaw + Math.PI;
      }
    }
    if (this.precipitation !== null) {
      if (pose !== null) this.precipitation.position.set(pose.x, pose.y, pose.z);
      for (const drop of this.drops) {
        drop.y -= drop.speed * dt;
        if (drop.y < -1) drop.y += 13;
        drop.mesh.position.set(drop.x, drop.y, drop.z);
      }
    }
    for (const pulse of this.pulses) {
      const scale = pulse.baseScale * (1 + 0.06 * Math.sin(this.time * 2.2 + pulse.phase));
      pulse.mesh.scale.set(scale, 1, scale);
      const material = pulse.mesh.material as MeshBasicMaterial;
      material.opacity = 0.18 + 0.1 * (0.5 + 0.5 * Math.sin(this.time * 2.2 + pulse.phase));
    }
    if (this.whirlpoolMesh !== null) this.whirlpoolMesh.rotation.z += dt * 1.8;
    if (this.playerCopy !== null) this.playerCopy.rotation.y += dt * 0.4;
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const burst = this.bursts[i];
      burst.age += dt;
      const t = Math.min(1, burst.age / burst.life);
      const scale = burst.from + (burst.to - burst.from) * t;
      burst.mesh.scale.set(scale, scale, scale);
      burst.material.opacity = Math.max(0, 0.75 * (1 - t));
      if (t >= 1) {
        this.root.remove(burst.mesh);
        this.disposeMesh(burst.mesh);
        this.bursts.splice(i, 1);
      }
    }
  }

  dispose(): void {
    this.detachFlag();
    this.detachAttachment();
    this.clearPrecipitation();
    this.hideLightPillar();
    this.whirlpool(false, 0, 0, 0);
    this.setPlayerCopy(false, 0, 0, 0);
    for (const burst of this.bursts) {
      this.root.remove(burst.mesh);
      this.disposeMesh(burst.mesh);
    }
    this.bursts.length = 0;
    this.pulses.length = 0;
    this.scene.remove(this.root);
  }

  // -- helpers -------------------------------------------------------------

  private disposeMesh(mesh: Mesh): void {
    mesh.geometry.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) {
      for (const entry of material) {
        (entry as unknown as { map?: { dispose(): void } }).map?.dispose();
        entry.dispose();
      }
    } else {
      (material as unknown as { map?: { dispose(): void } }).map?.dispose();
      material.dispose();
    }
  }

  private disposeGroup(group: Group): void {
    group.traverse((object) => {
      if (object instanceof Mesh) this.disposeMesh(object);
    });
  }
}

/**
 * Canvas-texture label plate for approximated attachments. Returns null when
 * there is no DOM (server/unit-test imports), so the box still marks the spot.
 */
function makeLabelPlate(text: string): Mesh | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return null;
  ctx.fillStyle = 'rgba(8,10,14,0.88)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#ff9d5c';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
  ctx.fillStyle = '#ffe0c0';
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2, canvas.width - 24);
  const texture = new CanvasTexture(canvas);
  const material = new MeshBasicMaterial({
    map: texture,
    transparent: true,
    side: DOUBLE_SIDE,
    depthWrite: false,
    depthTest: false,
  });
  return new Mesh(new PlaneGeometry(3.2, 0.8), material);
}
