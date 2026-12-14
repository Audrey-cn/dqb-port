import { lampSources, type Lamp } from './lamps';
import { DoubleSide, Vector3, type Scene, MeshBasicNodeMaterial } from 'three/webgpu';
import type { Texture } from 'three/webgpu';
import { positionWorld, uniform, attribute, dFdx, dFdy, length, varying, vec2, dot, float, max, min, mix, normalWorld, texture, uv, vec3, sin, pow, clamp } from 'three/tsl';
import { registerRenderUpdatable, setRenderEye, type DayNightState, type QualityParams } from './quality';
import { v2fxShadingEnabled } from './v2fx';

export interface BlockMaterials {
  opaque: MeshBasicNodeMaterial;
  transparent: MeshBasicNodeMaterial;
  updateLighting(scene:Scene,eye:Vector3,dt:number):void;
  /** Stage 4A: day-night atmosphere (see render/quality.ts). */
  setDayNight(state: DayNightState): void;
  /** Stage 4A: tier knobs (rim strength, water detail). */
  setQuality(params: QualityParams): void;
}

/**
 * Voxel block material, written once in TSL so the same graph compiles to
 * WGSL (WebGPU) and GLSL (WebGL2):
 *
 *   albedo(atlas, uv) × AO(vertex attribute) × (hemisphere + N·L sun + rim)
 *
 * It intentionally uses MeshBasicNodeMaterial with an explicit custom light
 * term: the block cube faces carry flat normals, so a full PBR model buys
 * nothing and this keeps the two backends pixel-identical.
 *
 * Stage 4A upgrades the former fixed sun (`vec3(0.45, 0.85, 0.3)`) into a
 * day-night drivable key light + sky/ground hemisphere ambient + optional rim
 * fill (render/quality.ts `computeDayNight`). STONE_EXPOSURE stays multiplicative
 * and is never overwritten by the day-night gains ("昼夜光照只叠加不覆盖原曝光").
 * Numeric weights are rendering aesthetics, not game data.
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

/** Shared uniform block for both materials (one atmosphere, one wave clock). */
function createAtmosphereUniforms() {
  return {
    time: uniform(0),
    eye: uniform(new Vector3(0, 12, 8)),
    sunDirection: uniform(new Vector3(0.38, 0.92, 0.22)),
    sunColor: uniform(new Vector3(1.05, 1.0, 0.92)),
    skyColor: uniform(new Vector3(0.62, 0.68, 0.8)),
    groundColor: uniform(new Vector3(0.46, 0.42, 0.37)),
    rimColor: uniform(new Vector3(0.28, 0.3, 0.34)),
    rimStrength: uniform(0.35),
    fresnel: uniform(0.55),
    sparkle: uniform(0.24),
    shoreMix: uniform(0.6),
  };
}

type AtmosphereUniforms = ReturnType<typeof createAtmosphereUniforms>;

function applyDayNight(u: AtmosphereUniforms, state: DayNightState): void {
  u.sunDirection.value.set(state.sunDirection[0], state.sunDirection[1], state.sunDirection[2]);
  u.sunColor.value.set(state.sunColor[0], state.sunColor[1], state.sunColor[2]);
  u.skyColor.value.set(state.skyColor[0], state.skyColor[1], state.skyColor[2]);
  u.groundColor.value.set(state.groundColor[0], state.groundColor[1], state.groundColor[2]);
  u.rimColor.value.set(state.rimColor[0], state.rimColor[1], state.rimColor[2]);
}

function applyQuality(u: AtmosphereUniforms, params: QualityParams): void {
  u.rimStrength.value = params.rimLight ? 0.35 : 0;
  // Water budget: 0 waves only / 1 +Fresnel sky reflection / 2 +shore layers.
  u.fresnel.value = params.waterDetail >= 1 ? 0.55 : 0.3;
  u.sparkle.value = 0.16 + params.waterDetail * 0.07;
  u.shoreMix.value = params.waterDetail >= 2 ? 0.85 : params.waterDetail >= 1 ? 0.6 : 0.35;
}

/**
 * Latest atmosphere uniforms. Replaced (not accumulated) on world reload so
 * the per-frame updatable registered below never keeps dead worlds alive.
 */
let activeUniforms: AtmosphereUniforms | null = null;
let unregister: (() => void) | null = null;

function ensureRegistered(u: AtmosphereUniforms): void {
  activeUniforms = u;
  if (unregister) return;
  // updateLighting owns the lamp clock; this updatable owns the water wave
  // clock + atmosphere pushes from render/quality.ts `updateRenderFrame`.
  unregister = registerRenderUpdatable({
    tick(dt, state, params) {
      const target = activeUniforms;
      if (!target) return;
      target.time.value += dt;
      applyDayNight(target, state);
      applyQuality(target, params);
    },
  });
}

export function createBlockMaterials(atlas: Texture, grid?:Grid): BlockMaterials {
  const u = createAtmosphereUniforms();
  // v2.0：高档位 + v2fx 开关 → 编译增强 graph（微法线/倒角/深 AO）；
  // 其余档位编译与 v1.5 逐 op 相同的原 graph（零开销）。
  const fx = v2fxShadingEnabled();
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
  opaque.colorNode = shadedAlbedo(atlas,grid,u,fx).mul(light.add(stoneExposure(grid)));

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
  // Stage 4A: transparent water/glass gains gentle animated ripple glints +
  // Fresnel sky reflection on top of the same day-night shading.
  transparent.colorNode = waterAlbedo(atlas,grid,u,fx);

  ensureRegistered(u);

  const activeLamps:Lamp[]=[];
  let time = 0;
  return { opaque, transparent,
    updateLighting(scene,eye,dt) {
      time += dt;
      u.eye.value.copy(eye);
      setRenderEye(eye.x, eye.y, eye.z);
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
    },
    setDayNight(state) { applyDayNight(u, state); },
    setQuality(params) { applyQuality(u, params); },
  };
}

// The original atlas is a packed 16×37 sheet of 64px tiles. Half a pixel
// inset is insufficient on MSAA edge fragments, whose interpolated UV may
// land outside the triangle. Compute the tile at each *vertex*, never from
// the extrapolated sample. Limit filtering to this tile on every mip level.
// v2.0: additionally returns the *unclamped* in-tile UV (`withinRaw`) that the
// edge-bevel term needs; the clamped variant stays for sampling only.
function blockSample(atlas:Texture,grid?:Grid):{color:any;withinRaw:any} {
  if (!grid) return { color: texture(atlas,uv()).rgb, withinRaw: uv() };
  const count = vec2(grid.columns,grid.rows);
  const tile = varying(uv().mul(count).floor());
  const size = (atlas.image as {width:number}).width/grid.columns;
  const coord = uv().mul(count);
  const px = coord.mul(size);
  const footprint = max(length(dFdx(px)),length(dFdy(px)));
  const lod = footprint.max(1).log2().clamp(0,Math.log2(size)-1);
  const guard = lod.ceil().exp2().mul(0.501/size);
  const withinRaw = coord.sub(tile);
  const within = withinRaw.clamp(guard,float(1).sub(guard));
  return { color: texture(atlas,tile.add(within).div(count)).level(lod).rgb, withinRaw };
}

/**
 * albedo × AO × (hemisphere ambient + day-night sun + optional rim fill).
 * The old fixed sun `vec3(0.45, 0.85, 0.3)` is now `u.sunDirection`, driven per
 * frame from render/quality.ts; the default uniform values match a bright
 * pastel noon so an unwired world still renders sensibly.
 *
 * v2.0 fx 变体（高档位编译期门控，见 v2fx.ts）：
 *   A. 微法线：位置正弦三波对 N·L 做 ±0.075 微扰（地表微凹凸，消塑料感）；
 *      边缘倒角：面内 UV 距边 <0.06 处出细亮边（随日向）+ 轻微描边压暗；
 *   B. 角隅 AO 对比度加深：mix(0.32,1.0,(ao/3)^1.25)（mesher 逐顶点 AO 复用）。
 * 低/中档编译原 graph（fx=false 分支与 v1.5 逐 op 相同）。
 *
 * v2.2 修偏（2026-12-14）：v2.0 倒角高光为恒加项（0.16·ndl⁺+0.05）不乘
 * 光照衰减——草地出亮白网格线、暗处洞顶浮亮灰线框。现强度下调约 71%–75%
 * 且乘真实光照量（环境+太阳+补光 luma）× 太阳朝向 × 逐顶点 AO：暗处/洞顶
 * luma·AO→0 时倒角自然隐入黑暗，绝不泛白线。
 */
function shadedAlbedo(atlas: Texture, grid: Grid | undefined, u: AtmosphereUniforms, fx: boolean, bevelOn = fx) {
  const { color: albedo, withinRaw } = blockSample(atlas,grid);
  const aoLevel = attribute('ao', 'float');
  const ao = fx
    ? mix(float(0.32), float(1.0), pow(aoLevel.mul(1 / 3), float(1.25)))
    : mix(float(0.45), float(1.0), aoLevel.mul(1 / 3));

  const n = normalWorld;
  // Hemisphere ambient: bright sky above, warm ground bounce below.
  const hemi = n.y.mul(0.5).add(0.5);
  const ambient = mix(u.groundColor, u.skyColor, hemi);
  // Drivable key light (day sun / night moon).
  let ndl = dot(n, u.sunDirection);
  if (fx) {
    // 微法线：三个方向的平滑正弦波（非白噪声，避免电视雪花感）。
    const micro = sin(positionWorld.x.mul(37.1))
      .mul(sin(positionWorld.y.mul(29.3)))
      .mul(sin(positionWorld.z.mul(31.7)))
      .mul(0.075);
    ndl = ndl.add(micro);
  }
  const sun = u.sunColor.mul(max(ndl, float(0)));
  // Gentle edge/rim fill: view-dependent, strength gated per quality tier.
  const view = u.eye.sub(positionWorld).normalize();
  const fresnel = float(1).sub(dot(n, view).clamp(0, 1)).pow(3);
  const rim = u.rimColor.mul(fresnel.mul(u.rimStrength));

  let shaded = albedo.mul(ao).mul(ambient.add(sun).add(rim));
  if (bevelOn) {
    // 边缘倒角：in-tile UV 距边 0..0.06 的窄带（每块面四边；水面 tile 拼缝
    // 会显网格纹，故水/玻璃由 waterAlbedo 以 bevelOn=false 调用）。
    const one = float(1);
    const edge = min(min(withinRaw.x, one.sub(withinRaw.x)), min(withinRaw.y, one.sub(withinRaw.y)));
    const bevel = one.sub(clamp(edge.div(0.06), 0, 1));
    // v2.2 修偏：v2.0 恒加高光（0.16·ndl⁺+0.05）不乘光照衰减 → 亮白网格线。
    // 现强度约 -71%~75%，并乘真实光照衰减项：
    //   glint = sunColor × bevel × AO × (太阳朝向 max(N·L,0)×0.04 + 入射光量 luma×0.0125)
    // 暗处/洞顶 luma·AO→0 → 倒角隐入黑暗（绝不泛白线）；亮处保留细棱线。
    const lit = ambient.add(sun).add(rim);
    const luma = lit.x.mul(0.2126).add(lit.y.mul(0.7152)).add(lit.z.mul(0.0722));
    const glint = u.sunColor.mul(bevel.mul(ao).mul(max(ndl, float(0)).mul(0.04).add(luma.mul(0.0125))));
    // 细亮边（随日向掠射×光照量）+ 整体描边压暗，让积木棱线立体但不过描。
    shaded = shaded.mul(one.sub(bevel.mul(0.12))).add(glint);
  }
  return shaded;
}

/** Transparent water/glass: day-night shading + ripples + Fresnel sky. */
function waterAlbedo(atlas: Texture, grid: Grid | undefined, u: AtmosphereUniforms, fx: boolean) {
  const base = shadedAlbedo(atlas, grid, u, fx, false);
  const t = u.time;
  const w1 = positionWorld.x.mul(0.55).add(positionWorld.z.mul(0.42)).add(t.mul(1.1)).sin();
  const w2 = positionWorld.x.mul(0.31).sub(positionWorld.z.mul(0.47)).add(t.mul(0.75)).sin();
  const ripple = w1.add(w2).mul(0.5);
  const crest = ripple.max(0).pow(5).mul(u.sparkle);
  const view = u.eye.sub(positionWorld).normalize();
  const fresnel = float(1).sub(dot(normalWorld, view).clamp(0, 1)).pow(3);
  const sky = u.skyColor.mul(fresnel.mul(u.fresnel));
  return base.add(sky).add(u.sunColor.mul(crest));
}
