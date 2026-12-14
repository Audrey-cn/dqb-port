import {
  BackSide, CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SphereGeometry,
  SRGBColorSpace, type Scene, type Vector3,
} from 'three/webgpu';
import { computeDayNight, type QualityParams } from './quality';

/** Standalone exported dioramas have no surrounding landscape. This Web
 * horizon is visual only. No generated ocean cells reach collision or saves. */
function painted(width:number,height:number,draw:(g:CanvasRenderingContext2D)=>void):CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Dome tessellation per quality tier (low saves fill on weak phones). */
function domeSegments(tier: QualityParams['tier']): { width: number; height: number } {
  if (tier === 'low') return { width: 32, height: 16 };
  if (tier === 'medium') return { width: 48, height: 24 };
  return { width: 64, height: 32 };
}

export interface HorizonHandle {
  update(position:Vector3,day:number,inWeather:boolean):void;
  /** Stage 4A: tier-driven dome detail (see render/quality.ts). */
  setQuality(params:QualityParams):void;
  dispose():void;
}

export function createHorizon(scene:Scene, coast:boolean): HorizonHandle {
  let seed = 1405;
  const random = () => (seed = Math.imul(1664525,seed) + 1013904223 >>> 0) / 4294967296;
  const sky = painted(2048,1024,g => {
    const base = g.createLinearGradient(0,40,0,528);
    base.addColorStop(0,'#145ec3');
    base.addColorStop(.62,'#469fe3');
    base.addColorStop(.91,'#86d7fb');
    base.addColorStop(1,'#dbf2ed');
    g.fillStyle = base;
    g.fillRect(0,0,2048,1024);
    for(let i=0;i<64;i++){
      const x = random()*2048, y = 200+random()*284;
      const scale = (520-y)*.19+7;
      for(let j=0;j<24;j++) {
        const dx = (random()-.5)*scale*5;
        const r = scale*(random()*.45+.1)*(1-Math.abs(dx)/scale*.3);
        g.fillStyle = 'rgba(255,255,252,.24)';
        for(const start of [0,-2048,2048]){
          g.beginPath();
          g.ellipse(x+dx+start,y-r,r*1.8,r,0,0,Math.PI*2);
          g.fill();
        }
      }
    }
    // Distant stepped shorelines end at the haze band.
    for (let i=0;i<2;i++) {
      g.fillStyle = i ? '#a1cdd2' : '#b6dce3';
      for(let x=0;x<2048;x+=4) {
        const angle = x*Math.PI/1024;
        const h = Math.max(0,Math.floor((Math.sin(angle*8+i*3)*.8+Math.cos(angle*17)*.27+Math.sin(angle*46)*.1)*9)*3);
        g.fillRect(x,514-h,4,h+2);
      }
    }
  });
  const segments = domeSegments('high');
  const dome = new Mesh(new SphereGeometry(310,segments.width,segments.height), new MeshBasicMaterial({
    map:sky, side:BackSide, depthWrite:false, fog:false, toneMapped:false,
  }));
  dome.userData.segmentKey = `${segments.width}x${segments.height}`;
  dome.renderOrder = -100;
  scene.add(dome);
  const water = coast ? painted(1024,1024,g=>{
    g.fillStyle='#429dc7';
    g.fillRect(0,0,1024,1024);
    for (let i=0;i<22000;i++) {
      g.fillStyle=random()<.5 ? 'rgba(202,255,250,.3)' : 'rgba(22,93,171,.16)';
      g.fillRect(random()*1024,random()*1024,random()*10+1,1.2);
    }
  }) : null;
  const sea = water ? new Mesh(new PlaneGeometry(420,420),new MeshBasicMaterial({map:water,toneMapped:false})) : null;
  if (sea) {
    sea.rotation.x = -Math.PI/2;
    scene.add(sea);
  }

  /**
   * Stage 4A atmosphere tint: the painted day sky × the day-night palette from
   * render/quality.ts `computeDayNight`, whose fog colour is the same tone the
   * scene fog uses — so the horizon and the distance fog blend seamlessly
   * (清晨暖金 / 正午明亮粉彩 / 黄昏橘红 / 夜晚冷月光).
   */
  function skyTint(day: number): [number, number, number] {
    const state = computeDayNight(day);
    const [r, g, b] = state.fogColor;
    const maxChannel = Math.max(r, g, b, 0.001);
    const brightness = 0.38 + 0.62 * (1 - state.night);
    const scale = brightness / maxChannel;
    return [r * scale, g * scale, b * scale];
  }

  return {
    update(position,day,inWeather) {
      dome.position.copy(position);
      dome.visible = !inWeather;
      const tint = skyTint(day);
      (dome.material as MeshBasicMaterial).color.setRGB(tint[0],tint[1],tint[2]);
      if (sea) {
        sea.position.set(Math.floor(position.x/100)*100,-.22,Math.floor(position.z/100)*100);
        // Coast plane follows the same palette, kept slightly dimmer than the dome.
        (sea.material as MeshBasicMaterial).color.setRGB(tint[0]*.92,tint[1]*.9,tint[2]*.95);
      }
    },
    setQuality(params) {
      const next = domeSegments(params.tier);
      // Rebuild only when the tier's tessellation actually changes.
      const key = `${next.width}x${next.height}`;
      if (dome.userData.segmentKey === key) return;
      dome.userData.segmentKey = key;
      const old = dome.geometry;
      dome.geometry = new SphereGeometry(310,next.width,next.height);
      old.dispose();
    },
    dispose(){
      sky.dispose();
      water?.dispose();
      for(const item of [sea,dome]) if(item) {
        item.geometry.dispose();
        (item.material as MeshBasicMaterial).dispose();
      }
    },
  };
}
