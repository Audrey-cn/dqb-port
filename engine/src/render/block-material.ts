import { lampSources, type Lamp } from './lamps';
import { DoubleSide, Vector3, type Scene, MeshBasicNodeMaterial } from 'three/webgpu';
import type { Texture } from 'three/webgpu';
import { positionWorld, uniform, attribute, dFdx, dFdy, length, varying, vec2, dot, float, max, mix, normalWorld, texture, uv, vec3 } from 'three/tsl';

export interface BlockMaterials {
  opaque: MeshBasicNodeMaterial;
  transparent: MeshBasicNodeMaterial;
  updateLighting(scene:Scene,eye:Vector3,dt:number):void;
}

/**
 * Voxel block material, written once in TSL so the same graph compiles to
 * WGSL (WebGPU) and GLSL (WebGL2):
 *
 *   albedo(atlas, uv) × AO(vertex attribute) × (ambient + N·L)
 *
 * It intentionally uses MeshBasicNodeMaterial with an explicit custom light
 * term: the block cube faces carry flat normals, so a full PBR model buys
 * nothing and this keeps the two backends pixel-identical. The numeric weights
 * are rendering aesthetics, not game data.
 */
type Grid = {columns:number;rows:number};

// Local BlockAsset atlas tile ranges, including every face variant. ACES
// crushes the lowest sRGB levels after hemisphere shading. Compensate only
// these three rocks, before adding lamp light, without changing hue or AO.
export const STONE_EXPOSURE = [
  {id:1, first:0, last:11, gain:1.65},
  {id:10, first:96, last:107, gain:1.22},
  {id:23, first:252, last:263, gain:2.75},
] as const;

function stoneExposure(grid?: Grid) {
  if (grid?.columns !== 16 || grid.rows !== 37) return float(1);
  // Match the mesher's bottom-up UV convention. Every corner maps to the
  // same tile, so the extra comparisons run at vertices only.
  const cell = uv().mul(vec2(grid.columns, grid.rows)).floor();
  const index = float(grid.rows - 1).sub(cell.y).mul(grid.columns).add(cell.x);
  let gain = float(1);
  for (const range of STONE_EXPOSURE) {
    const inside = index.greaterThanEqual(range.first).and(index.lessThanEqual(range.last));
    gain = inside.select(float(range.gain), gain);
  }
  return varying(gain);
}

export function createBlockMaterials(atlas: Texture, grid?:Grid): BlockMaterials {
  const opaque = new MeshBasicNodeMaterial();
  opaque.name = 'blocks-opaque';
  // Keep a fixed-size shader graph on both backends, independent of the
  // number of torches placed. All visible flames share a sprite texture.
  const lights = Array.from({length:grid ? 6 : 0},()=>({
    position:uniform(new Vector3()), colour:uniform(new Vector3()), strength:uniform(0), inverseRange:uniform(1),
  }));
  let light = vec3(0,0,0);
  for (const l of lights) {
    const delta = l.position.sub(positionWorld);
    const facing = dot(normalWorld,delta).max(0).min(1);
    const falloff = float(1).sub(length(delta).mul(l.inverseRange)).max(0);
    light = light.add(l.colour.mul(facing.mul(falloff).mul(falloff).mul(l.strength)));
  }
  opaque.colorNode = shadedAlbedo(atlas,grid).mul(light.add(stoneExposure(grid)));

  const transparent = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    // Water/glass must remain visible from the other side (underwater view).
    side: DoubleSide,
    opacity: 0.72,
    // W15: NO polygonOffset. W10b used a negative depth bias here as a second
    // guard against coplanar water/land, but WebGPU's depth bias made the
    // transparent pass alternate between two depth-test results on idle
    // frames (the W13 0.33-1.74% water-sheet flicker). The mesher's
    // FLUID_TOP_LIFT (0.01 block, sub-texel) already removes the coplanar
    // water/land overlap, so the bias is not needed.
  });
  transparent.name = 'blocks-transparent';
  transparent.colorNode = shadedAlbedo(atlas,grid);

  const activeLamps:Lamp[]=[];
  let time = 0;
  return { opaque, transparent, updateLighting(scene,eye,dt) {
    time += dt;
    const lamps = lampSources(scene,eye,time,dt,lights.length,activeLamps);
    lights.forEach((l,i)=>{
      const lamp = lamps[i];
      if (!lamp) { l.strength.value=0; return; }
      l.position.value.copy(lamp.centre);
      l.colour.value.copy(lamp.colour);
      l.inverseRange.value = 1/lamp.radius;
      const fade = Math.min(1,(26-lamp.centre.distanceTo(eye))/6);
      l.strength.value = fade*(2.25+(lamp.flames.length?0.10*Math.sin(lamp.phase+time*8):0));
    });
  }};
}

// The original atlas is a packed 16×37 sheet of 64px tiles. Half a pixel
// inset is insufficient on MSAA edge fragments, whose interpolated UV may
// land outside the triangle. Compute the tile at each *vertex*, never from
// the extrapolated sample. Limit filtering to this tile on every mip level.
function blockSample(atlas:Texture,grid?:Grid) {
  if (!grid) return texture(atlas,uv()).rgb;
  const count = vec2(grid.columns,grid.rows);
  const tile = varying(uv().mul(count).floor());
  const size = (atlas.image as {width:number}).width/grid.columns;
  const coord = uv().mul(count);
  const px = coord.mul(size);
  const footprint = max(length(dFdx(px)),length(dFdy(px)));
  const lod = footprint.max(1).log2().clamp(0,Math.log2(size)-1);
  const guard = lod.ceil().exp2().mul(0.501/size);
  const within = coord.sub(tile).clamp(guard,float(1).sub(guard));
  return texture(atlas,tile.add(within).div(count)).level(lod).rgb;
}

function shadedAlbedo(atlas: Texture,grid?:Grid) {
  const albedo = blockSample(atlas,grid);
  const aoLevel = attribute('ao', 'float');
  const ao = mix(float(0.45), float(1.0), aoLevel.mul(1 / 3));

  const sunDirection = vec3(0.45, 0.85, 0.3).normalize();
  const ndl = max(dot(normalWorld, sunDirection), float(0));
  const shade = float(0.55).add(ndl.mul(0.45));

  return albedo.mul(ao).mul(shade);
}
