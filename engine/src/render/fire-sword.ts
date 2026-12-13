import {AdditiveBlending,LinearFilter,Sprite,SpriteMaterial} from 'three/webgpu';
import type {Scene,Texture} from 'three/webgpu';
import type {AssetRegistry} from '../assets/registry';
import type {FireShot} from '../game/fire-sword';
import {onTerrain} from './field-visibility';

/** Render the two local 4x4 fire sheets on world-space sprites. Cloned UV
 * transforms let successive casts coexist without modifying the asset cache. */
export const FIRE_CLIP_SECONDS=.52;
export class FireSprites {
  private readonly sprites=new Set<Sprite>();
  private readonly sheets:Texture[]=[];
  private requested=false;
  private disposed=false;
  constructor(private readonly scene:Scene,private readonly registry:AssetRegistry){}
  prepare(){
    if(this.requested)return;
    this.requested=true;
    for(const [i,id] of ['vfx:fire_orb','vfx:fire_hit'].entries()){
      if(this.sheets[i])continue;
      void this.registry.texture(id).then(source=>{
        if(this.disposed)return;
        const sheet=source.clone();
        sheet.minFilter=sheet.magFilter=LinearFilter;
        sheet.repeat.set(.25,.25);
        sheet.needsUpdate=true;
        this.sheets[i]=sheet;
      }).catch(e=>{this.requested=false;console.warn('[fire]',id,e);});
    }
  }
  draw(shot:FireShot,sprite?:Sprite){
    const hit=shot.exploded;
    const sheet=this.sheets[Number(hit)];
    if(!sheet){if(sprite)sprite.visible=false;return sprite;}
    if(!sprite){
      sprite=new Sprite(new SpriteMaterial({transparent:true,blending:AdditiveBlending,depthWrite:false,toneMapped:false}));
      onTerrain(sprite);
      this.scene.add(sprite);
      this.sprites.add(sprite);
    }
    sprite.visible=true;
    if(sprite.material.map!==sheet){
      sprite.material.map=sheet;
      const tint=hit?1:2;
      sprite.material.color.setRGB(tint,tint,tint);
      sprite.material.needsUpdate=true;
      sprite.name=hit?'fire-513':'fire-512';
    }
    const frame=Math.floor(shot.time*16/FIRE_CLIP_SECONDS);
    const index=hit?Math.min(15,frame):frame%16;
    sheet.offset.set(index%4/4,(3-Math.floor(index/4))/4);
    const size=hit?1.25:1.05;
    sprite.scale.set(size,size,1);
    sprite.position.set(shot.point.x,shot.point.y,shot.point.z);
    return sprite;
  }
  remove(sprite?:Sprite){
    if(!sprite)return;
    this.scene.remove(sprite);
    this.sprites.delete(sprite);
    sprite.material.dispose();
  }
  clear(){for(const sprite of this.sprites)this.remove(sprite);}
  dispose(){
    this.disposed=true;
    this.clear();
    for(const sheet of this.sheets)sheet?.dispose();
  }
}
