import { Mesh, Sprite, SpriteMaterial, SpriteNodeMaterial, SRGBColorSpace, TextureLoader, Vector3,
  type Object3D, type Scene, type Texture, type Vector2 } from 'three/webgpu';
import { texture as textureNode, uv, vec3 } from 'three/tsl';
import { v2fxShadingEnabled } from './v2fx';
import { bgPartFootprint, type BgPartCellCoord } from '../game/bgpart-geometry';
import type { BgPartDefinition } from '../game/bgparts';

// RenderPartsUnit.GetFlameLocalPosition / GetCandolLocalPosition,
// GameConfigAsset 202–204, 233–289, 534–542 (mm). Width/height percentages
// from BGPartsAsset.FlameScale. Keep the source signs until createFlame.
type Fire = [number,number,...[number,number,number][]];
const mounts:Record<number,Fire> = {
  78:[100,50,[-14,600,-142]], 79:[100,50,[-50,750,-80]],
  80:[120,55,[0,50,0]], 81:[120,55,[0,0,0]],
  83:[20,30,[-320,805,0],[0,965,0],[330,805,0]],
  84:[20,30,[-330,740,-230],[0,885,-230],[330,740,-230]],
  85:[160,120,[0,100,0]], 107:[70,40,[0,-140,0]],
  151:[100,50,[-250,200,0]], 153:[100,40,[0,0,0]], 235:[130,65,[0,0,100]],
};

// BGPartsAsset._IsLightSwitch, except 81 which dispatches to the
// CraftStationGimmick handler before the ordinary light-toggle branch.
const switchable=new Set([78,79,80,82,83,84,85,230,235,306,307]);
const additive=2; // THREE.AdditiveBlending
type Atlas = Texture & {repeat:Vector2;offset:Vector2;updateMatrix():void};
type Button = {cap:Mesh; elapsed:number; floor:boolean};

export interface Lamp {
  centre: Vector3;
  radius: number;
  colour: Vector3;
  phase: number;
  flames: Sprite[];
  enabled: boolean;
  targets: BgPartCellCoord[];
}

const byScene=new WeakMap<Scene,Lamps>();
type FlameMaterial=SpriteMaterial|SpriteNodeMaterial;
export class Lamps {
  private fire?:FlameMaterial;
  private candle?:FlameMaterial;
  private readonly sources=new Map<string,Lamp>();
  private readonly buttons=new Map<Object3D,Button>();

  constructor(scene:Scene,private readonly baseUrl:string) {
    byScene.set(scene,this);
  }

  private material(candle:boolean):FlameMaterial {
    const old=candle?this.candle:this.fire;
    if (old) return old;
    // One atlas per scene. Headless geometry tests have no image loader.
    // v2.2（Stage2-2）：fire 图集走 web-opt WebP（27 张之一）；candle 保持 png。
    const file=candle?'candle.png':'fire.webp';
    const map=typeof document==='undefined'?null:
      new TextureLoader().load(this.baseUrl+'real/bgp/'+file) as Atlas;
    if (map) {
      map.colorSpace=SRGBColorSpace;
      if (!candle) {
        map.repeat.set(1/8,1/4);
        map.offset.set(0,.75);
      }
    }
    let material:FlameMaterial;
    if (map!==null && v2fxShadingEnabled()) {
      // v2.0 选择性 Bloom（1-C）：colorNode=0 + emissiveNode=火焰贴图 →
      // 输出与 SpriteMaterial 观感一致（outgoing 0 + emissive = 贴图），
      // 同时把火焰形状写入 MRT emissive 通道供 bloom 采样。
      // texture(matrix) 跟随 map.repeat/offset（火焰 8×4 逐帧动画在 nearby()）。
      const tex=textureNode(map,uv());
      tex.updateMatrix=true;
      const nodeMaterial=new SpriteNodeMaterial({transparent:true,depthWrite:false,
        blending:additive});
      nodeMaterial.map=map;
      nodeMaterial.colorNode=vec3(0,0,0);
      nodeMaterial.opacityNode=tex.a;
      nodeMaterial.emissiveNode=tex.rgb;
      material=nodeMaterial;
    } else {
      material=new SpriteMaterial({map,transparent:true,depthWrite:false,
        blending:additive,toneMapped:false});
    }
    if (candle) this.candle=material;
    else this.fire=material;
    return material;
  }

  add(root:Object3D,part:BgPartDefinition,record:BgPartCellCoord & {dir:number}) {
    if (!part.lightRadius) return;
    const id=part.key;
    // RenderPartsUnit.GetPointLightLocalY 0x6905E0 uses cell height and
    // _PointLightOffsetY, independent of emitter position. ColorAsset
    // 68 / 190 / 179 stores little-endian RGBA bytes.
    const centre=root.position.clone();
    centre.y+=part.cell.y*.5+(id===307 ? .5 : 0);
    const colour=id===230?new Vector3(1,0,0):
      id===306||id===307?new Vector3(110/255,222/255,1):new Vector3(1,154/255,64/255);
    const flames:Sprite[]=[];
    if (mounts[id]) {
      const [w,h,...points]=mounts[id];
      const candle=points.length===3;
      for (const [x,y,z] of points) {
        const sprite=new Sprite(this.material(candle));
        // BGPartsModel.createFlame 0x862070 negates X in Unity. The
        // conversion to loaded glTF local space additionally negates Z.
        // VFX/singlefire and candlefire use a bottom pivot (0,.5,0).
        const width=w*.01*(candle?1:1.5),height=h*.01*(candle?1:3);
        sprite.position.set(-x*.001,y*.001+height*.5,-z*.001);
        sprite.scale.set(width,height,1);
        sprite.name='fire';
        root.add(sprite);
        flames.push(sprite);
      }
    }
    const targets=switchable.has(id)?bgPartFootprint(record,part.cell,record.dir).cells:[];
    this.sources.set([record.x,record.y,record.z].join(','),{
      centre,colour,flames,radius:part.lightRadius,targets,enabled:true,phase:centre.x*.6+centre.z,
    });
  }

  get offLights():string[] {
    return [...this.sources].filter(([,lamp])=>!lamp.enabled).map(([key])=>key);
  }

  setLight(key:string,on:boolean):boolean {
    const lamp=this.sources.get(key);
    if (!lamp?.targets.length) return false;
    lamp.enabled=on;
    for(const flame of lamp.flames) flame.visible=on;
    return true;
  }

  /** GimmickManager.OnPushSwitchGimmick 0x59A4C0 and
   * ExecuteSwicthToBlock 0x596A80. Only presses toggle. Resolve every
   * occupied cell but flip each source at most once per pulse. */
  press(anchor:BgPartCellCoord,id:number,root?:Object3D):string[] {
    if (id!==171 && id!==172) return [];
    const floor=id===171;
    if (root) {
      const draws:Mesh[]=[];
      root.traverse(n=>{if(n instanceof Mesh)draws.push(n);});
      if (draws[1]) this.buttons.set(root,{cap:draws[1],elapsed:0,floor});
    }
    const changed:string[]=[],y=anchor.y+(floor?1:0);
    for(const [key,lamp] of this.sources) {
      if (lamp.targets.some(p=>p.y===y&&Math.abs(p.x-anchor.x)<=2&&Math.abs(p.z-anchor.z)<=2)) {
        this.setLight(key,!lamp.enabled);
        changed.push(key);
      }
    }
    return changed;
  }

  private animateSwitches(dt:number) {
    // SwitchGimmick.Update 0x6B1280 quantizes both switches using the
    // same step. GetSubPartsOffset 0x6B0AF0 has separate axis scales.
    for(const [root,b] of this.buttons) {
      b.elapsed+=dt;
      const depth=b.floor ? .3 : .7;
      const release=b.elapsed-depth/10-3;
      const travel=Math.max(0,Math.min(depth,b.elapsed*10,depth-release*5));
      const step=Math.floor(travel/(.7/128));
      if (b.floor) b.cap.position.y=-step*.3/128;
      else b.cap.position.z=step*.7/128;
      if (release>=0 && !step) this.buttons.delete(root);
    }
  }

  remove(key:string,root:Object3D) {
    this.buttons.delete(root);
    this.sources.delete(key);
  }

  dispose() {
    this.sources.clear();
    this.buttons.clear();
    for (const material of [this.fire,this.candle]) {
      material?.map?.dispose();
      material?.dispose();
    }
  }

  private atlasFrame=-1;
  private readonly distances:number[]=[];

  /** The renderer reuses its own buffer, limited to available shader slots.
   * Callers without one still get an independent complete snapshot. */
  nearby(eye:Vector3,seconds:number,dt:number,limit=Infinity,nearby:Lamp[]=[]) {
    this.animateSwitches(dt);
    const atlas=this.fire?.map as Atlas|undefined;
    if (atlas) {
      // VFX/singlefire ParticleSystem UVModule 8×4, one cycle per second.
      const frame=Math.floor(seconds*32)%32;
      if(frame!==this.atlasFrame) {
        this.atlasFrame=frame;
        atlas.offset.set((frame%8)/8,(3-(frame>>3))/4);
        atlas.updateMatrix();
      }
    }
    nearby.length=0;
    if (limit<=0) return nearby;
    const distances=this.distances;
    for(const lamp of this.sources.values()) {
      if(!lamp.enabled) continue;
      const d=lamp.centre.distanceToSquared(eye);
      if (d>=26*26 || (nearby.length===limit && d>=distances[limit-1])) continue;
      let i=Math.min(nearby.length,limit-1);
      // Retain insertion order for lights at the same distance.
      while(i>0 && distances[i-1]>d) {
        nearby[i]=nearby[i-1];
        distances[i]=distances[i-1];
        i--;
      }
      distances[i]=d;
      nearby[i]=lamp;
    }
    return nearby;
  }
}

export function lampSources(scene:Scene,eye:Vector3,seconds:number,dt=0,limit=Infinity,buffer:Lamp[]=[]) {
  const lamps=byScene.get(scene);
  if (lamps) return lamps.nearby(eye,seconds,dt,limit,buffer);
  buffer.length=0;
  return buffer;
}
