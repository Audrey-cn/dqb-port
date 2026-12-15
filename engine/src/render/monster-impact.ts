import { CanvasTexture, Mesh, Sprite, SpriteMaterial, SRGBColorSpace } from 'three/webgpu';
import type { Color, Material, Object3D, Scene } from 'three/webgpu';
import { onTerrain } from './field-visibility';
import type { DeathPlan, ExitEffect } from './monster-death';

export const POPUP_RANGE = 2500 / 100; // GameConfig 140

/** Damage._HitReaction -> HitReaction._Vfx / _SE. Charging and a critical
 * hit are separate decisions in the source. Do not infer a crit from charge. */
export function hitReaction(action: number, blocked = false, critical = false): { id: number; vfx: number; se: number } {
  if (blocked) return { id: 41, vfx: 305, se: 41 };
  switch (action) {
    case 1: case 6: case 14: case 34: case 35: case 43: case 44: case 45: case 46:
      return critical ? { id: 6, vfx: 3, se: 295 } : { id: 5, vfx: 2, se: 17 };
    case 224: case 226: return { id: 5, vfx: 2, se: 17 };
    case 2: case 7: case 15: case 287:
      return critical ? { id: 11, vfx: 5, se: 295 } : { id: 10, vfx: 4, se: 18 };
    case 3: case 8: case 16: case 288: case 290:
      return critical ? { id: 20, vfx: 7, se: 295 } : { id: 19, vfx: 6, se: 19 };
    case 36: case 37: case 186: case 187: case 188:
      return critical ? { id: 101, vfx: 19, se: 295 } : { id: 46, vfx: 19, se: 175 };
    case 38: case 39:
      return critical ? { id: 100, vfx: 17, se: 295 } : { id: 44, vfx: 17, se: 173 };
    case 4: return { id: 22, vfx: 1, se: 142 };
    case 5: return { id: 46, vfx: 19, se: 175 };
    case 47: return critical ? { id: 3, vfx: 11, se: 295 } : { id: 2, vfx: 10, se: 17 };
    case 221: case 373: return { id: 44, vfx: 17, se: 173 };
    default: return { id: 1, vfx: 9, se: 17 }; // 30
  }
}

type Point = {x: number; y: number; z: number};
interface Target {
  scene: Object3D;
  definition: { height: number; radius: number };
  barHeight: number;
}

/** PlayHitReaction (0x3DF160) chooses the nearer surface along the horizontal
 * attack vector, and half-height of the shorter participant. Use live roots
 * to handle flying monsters. The field player capsule is 1.5 cells high. */
export function contactPoint(target: Target, player?: Point): Point {
  const { x, y, z } = target.scene.position;
  const height = target.definition.height * target.scene.scale.y;
  const radius = target.definition.radius * target.scene.scale.x;
  const dx = player ? player.x - x : 0, dz = player ? player.z - z : 0;
  const distance = Math.hypot(dx, dz);
  const scale = distance > radius ? radius / distance : 1;
  return { x: x + dx * scale, z: z + dz * scale, y: player && height > 1.5 ? player.y + .75 : y + height / 2 };
}

export function popupDamage(value: number): number {
  return Math.min(999, Math.max(0, Math.trunc(value))); // UIDamagePop.SetParameter
}

// Keep the original material graph and every shared texture immutable. Only
// the struck body uses these short-lived copies, including multi-slot meshes.
type Lit = Material & { clone(): Lit; emissive?: Color; color?: Color; alphaHash?: boolean };
function instanceMaterials(root: Object3D, fade = false) {
  const copies = new Map<Material, Material>();
  const swaps: Array<{ mesh: Mesh; before: Material | Material[]; after: Material | Material[] }> = [];
  const copy = (source: Material): Material => {
    const cached = copies.get(source);
    if (cached) return cached;
    const material = source as Lit;
    if (!material.emissive && !material.color) return source;
    const result = material.clone();
    if (fade) result.alphaHash = true;
    else if (result.emissive) result.emissive.setRGB(.68, .34, .14);
    else result.color?.setRGB(2, 1.6, 1.15);
    copies.set(source, result);
    return result;
  };
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    const before = node.material;
    const after = Array.isArray(before) ? before.map(copy) : copy(before);
    swaps.push({ mesh: node, before, after });
    node.material = after;
  });
  const restore = () => {
    for (const { mesh, before, after } of swaps) if (mesh.material === after) mesh.material = before;
    for (const mat of copies.values()) mat.dispose();
  };
  return {copies, restore};
}

// The Unity particle systems aren't part of the GLB pack. Draw a small
// view-facing contact mark for each VFX family, with depth testing intact.
function drawContact(ctx: CanvasRenderingContext2D, vfx: number): void {
  const color = vfx === 305 ? '#9cfffc' : vfx === 17 ? '#ff5e23' : vfx === 19 ? '#fffda2' :
    vfx >= 4 && vfx <= 7 ? '#ff9c28' : '#ffdc45';
  ctx.translate(96, 96);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 82);
  glow.addColorStop(0, '#ffffff');
  glow.addColorStop(.27, color + '73');
  glow.addColorStop(1, color + '00');
  ctx.fillStyle = glow;
  ctx.fillRect(-90, -90, 180, 180);
  if (vfx === 305 || vfx === 6 || vfx === 7 || vfx === 19) {
    ctx.beginPath();
    ctx.arc(0, 0, 51, 0, 2 * Math.PI);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = color + 'd8';
    ctx.stroke();
  }
  const count = vfx === 305 ? 4 : vfx === 6 || vfx === 7 ? 10 : 8;
  if (vfx <= 5) ctx.rotate(vfx >= 4 ? .86 : -.68);
  const ray = (start: number, end: number, width: number, fill: string) => {
    ctx.beginPath();
    ctx.moveTo(start, 0);
    ctx.lineTo(start + 9, -width);
    ctx.lineTo(end, 0);
    ctx.lineTo(start + 9, width);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  for (let i = 0; i < count; i++) {
    const main = i % (count / 2) === 0;
    const length = main ? 93 : (i & 1 ? 34 + i * 1.5 : 64);
    ray(-7, length, main ? 12 : 8, color);
    ray(-6, length * .85, main ? 8 : 4, '#fffdf2');
    if (!main) ray(length + 4, length + 25, 3, color);
    ctx.rotate(2 * Math.PI / count);
  }
  ctx.beginPath();
  ctx.arc(0, 0, 11, 0, 2 * Math.PI);
  ctx.fillStyle = '#fffdf2';
  ctx.fill();
}

function drawExit(ctx: CanvasRenderingContext2D, vfx: number): void {
  const smoke = vfx === 175 || vfx === 664;
  const color = smoke ? '#d7c6aa' : vfx === 501 || vfx === 678 ? '#85c8ff' : '#b28bef';
  for (let i = 0; i < 14; i++) {
    const angle = i * 2.4, distance = 55 * Math.sqrt(i/14);
    const x = 96 + distance * Math.cos(angle), y = 96 + distance * Math.sin(angle);
    const r = 38 - i;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, smoke ? '#f9ecccaa' : '#faf3ffea');
    glow.addColorStop(.54, color + '95');
    glow.addColorStop(1, color + '00');
    ctx.fillStyle = glow;
    ctx.fillRect(x-r,y-r,r*2,r*2);
    if (!smoke) {
      ctx.fillStyle = '#fffaff';
      ctx.fillRect(x-1,y-6,2,12);
      ctx.fillRect(x-4,y-1,8,2);
    }
  }
}

function spriteTexture(vfx: number, damage?: number, critical = false, exit = false): CanvasTexture | undefined {
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = damage === undefined ? 192 : 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (exit) drawExit(ctx,vfx);
  else if (damage === undefined) drawContact(ctx, vfx);
  else {
    const text = String(popupDamage(damage));
    ctx.font = '900 74px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 11;
    ctx.strokeStyle = '#291923';
    ctx.strokeText(text, 96, 51);
    ctx.fillStyle = damage === 0 ? '#bde8ff' : critical ? '#ffd426' : '#fff6cc';
    ctx.fillText(text, 96, 51);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

interface Mark {
  root: Object3D;
  sprite: Sprite;
  kind: 'hit' | 'digits' | 'exit';
  age: number;
  y: number;
  size: number;
  aspect: number;
}

export class MonsterImpacts {
  player?: Point;
  private readonly marks = new Set<Mark>();
  private readonly flashes = new Map<Object3D, { remaining: number; restore: () => void }>();
  private readonly fading = new Map<Object3D, ReturnType<typeof instanceMaterials>>();
  private readonly textures = new Map<number, CanvasTexture>();

  constructor(private readonly scene: Scene) {}

  play(target: Target, action: number, damage: number, critical = false, from?: Point): void {
    const root = target.scene;
    if (!root.visible) return;
    const p = this.player;
    const {x,y,z} = root.position;
    if (p && Math.hypot(x - p.x, z - p.z) >= POPUP_RANGE) return;
    if (damage > 0) {
      const flash = this.flashes.get(root);
      if (flash) flash.remaining = .095;
      else this.flashes.set(root, { remaining: .095, restore: instanceMaterials(root).restore });
    }
    const { vfx } = hitReaction(action, damage === 0, critical);
    const mark = this.textures.get(vfx) ?? spriteTexture(vfx);
    if (!mark) return;
    this.textures.set(vfx, mark);
    const pos = contactPoint(target, from ?? p);
    const base = vfx === 1 || vfx === 9 || vfx === 305 ? .96 : critical ? 1.92 : vfx === 6 || vfx === 4 ? 1.65 : 1.32;
    const size = base * Math.min(1, .48 + target.definition.height * root.scale.y * .38);
    // Lift only the paint on a short target; avoid a hard cut at the ground.
    const hitY = pos.y < y ? pos.y : Math.max(pos.y, y + size * .48);
    this.add(root, 'monster-hit-' + vfx, mark, {...pos, y:hitY}, size, 'hit');
    const label = spriteTexture(vfx, damage, critical);
    if (label) {
      const doubleHit = action === 44 || action === 46;
      const top = Math.min(y + target.barHeight + .3, pos.y + 1.7) + (doubleHit ? .5 : 0);
      const sprite = this.add(root, 'monster-damage-' + popupDamage(damage), label, {x: pos.x, y: top, z: pos.z}, critical ? .68 : .53, 'digits', 2);
      // A delayed second Falcon hit can catch the first rising number.
      if (doubleHit || action === 43 || action === 45) {
        (sprite as Sprite & {center:{x:number}}).center.x = doubleHit ? .25 : .75;
      }
    }
  }

  /** Emit VFX at the actor's current root, once, even when dt skips a frame. */
  private lost(target: Target, event: ExitEffect): void {
    const root = target.scene;
    const [,id,u,v,w,sx,sy] = event;
    const map = this.textures.get(id) ?? spriteTexture(id,undefined,false,true);
    if (!map) return;
    this.textures.set(id,map);
    const large = id === 503 || id >= 600 || id === 156 || id === 175;
    const unit = root.scale.y / 100;
    const size = sy * unit * (large ? 2.5 : 1.4);
    const c = Math.cos(root.rotation.y), s = Math.sin(root.rotation.y);
    const point = {
      x: root.position.x + (c*u - s*w)*unit,
      y: root.position.y + v*unit + size*.36,
      z: root.position.z - (s*u + c*w)*unit,
    };
    this.add(root, 'monster-lost-' + id, map, point, size, 'exit', sx/sy);
  }

  advanceDeath(target: Target, plan: DeathPlan, dt: number): boolean {
    const root = target.scene;
    plan.frame += dt * 30;
    while (plan.next < plan.effects.length && plan.frame + 1e-6 >= plan.effects[plan.next][0]) {
      this.lost(target,plan.effects[plan.next++]);
    }
    if (plan.frame + 1e-6 >= plan.end) {
      this.fading.get(root)?.restore();
      this.fading.delete(root);
      return true;
    }
    if (plan.from && plan.frame + 1e-6 >= plan.from) {
      let fade = this.fading.get(root);
      if (!fade) {
        fade = instanceMaterials(root,true);
        this.fading.set(root,fade);
      }
      const factor = Math.min(1,(plan.end-plan.frame)/(plan.end-plan.from));
      for (const [original,mat] of fade.copies) mat.opacity = original.opacity * factor;
    }
    return false;
  }

  private add(root: Object3D, name: string, map: CanvasTexture, point: Point, size: number,
    kind: Mark['kind'], aspect = 1): Sprite {
    const sprite = new Sprite(new SpriteMaterial({ map, transparent: true, depthWrite: false, depthTest: true, toneMapped: false }));
    sprite.name = name;
    sprite.position.set(point.x, point.y, point.z);
    sprite.renderOrder = kind === 'digits' ? 6 : 5;
    const mark = {root, sprite, kind, y: point.y, size, aspect, age: 0};
    this.pose(mark, 0);
    this.marks.add(mark);
    onTerrain(sprite, root.position);
    this.scene.add(sprite);
    return sprite;
  }

  private pose(mark: Mark, t: number): void {
    const { kind, sprite, size, y } = mark;
    const digits = kind === 'digits';
    const scale = size * (digits ? 1 + .18 * Math.sin(Math.min(t * 4, 1) * Math.PI) : .64 + .6 * Math.sqrt(t));
    sprite.scale.set(mark.aspect * scale, scale, 1);
    sprite.material.opacity = Math.min(1, (1 - t) * (digits ? 4 : 1.7));
    if (digits) sprite.position.y = y + .62 * (1 - (1 - t) ** 3);
    if (kind === 'exit') sprite.position.y = y + t * size * .45;
  }

  update(dt: number): void {
    for (const [root, flash] of this.flashes) {
      flash.remaining -= dt;
      if (flash.remaining <= 0) {
        flash.restore();
        this.flashes.delete(root);
      }
    }
    for (const mark of this.marks) {
      mark.age += dt;
      const t = mark.age / (mark.kind === 'digits' ? .66 : mark.kind === 'exit' ? .48 : .2);
      if (t >= 1) this.drop(mark);
      else this.pose(mark, t);
    }
  }

  private drop(mark: Mark): void {
    this.marks.delete(mark);
    this.scene.remove(mark.sprite);
    if (mark.kind === 'digits') mark.sprite.material.map?.dispose();
    mark.sprite.material.dispose();
  }

  remove(root: Object3D, keepExit = false): void {
    this.flashes.get(root)?.restore();
    this.flashes.delete(root);
    this.fading.get(root)?.restore();
    this.fading.delete(root);
    for (const mark of this.marks) if (mark.root === root && (!keepExit || mark.kind !== 'exit')) this.drop(mark);
  }

  dispose(): void {
    for (const flash of this.flashes.values()) flash.restore();
    this.flashes.clear();
    for (const fade of this.fading.values()) fade.restore();
    this.fading.clear();
    for (const mark of this.marks) this.drop(mark);
    for (const texture of this.textures.values()) texture.dispose();
    this.textures.clear();
  }
}
