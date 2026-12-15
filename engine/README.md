# DQB 桌面 Web 测试版

当前进度见[项目交接](../HANDOFF.md)、[W27 同档主线](README-WAVE27-WEB.md)、[W26 近战操作和验收](README-WAVE26-WEB.md)和[W25 连续地图与剧情](README-WAVE25-WEB.md)。同一冒险槽已从首项修墙委托续到火把、空房间、卧室、桃柿果实、收纳箱 #9 和工作室 #10。

打开[本地预览](http://127.0.0.1:4188/)，在标题页选择「开始冒险」或「新的冒险」。旧存档继续原来进度。电脑横屏优先，安卓横屏第二。

普通移动用 **WASD**，按住 **Z** 慢走，**Shift** 冲刺。首次播放受限时，在标题画面按回车或点击进入主菜单。详见 [W21 对照与实测](README-WAVE21-WEB.md) 和 [全局差异](README-WAVE21-PARITY.md)。

按 **G** 打开装备，先选部位再选物品，**X** 切换武器与工具，退格卸下。历史记录见 [W20 移动、装备和采集](README-WAVE20-WEB.md)、[W19 音效和画面](README-WAVE19-WEB.md)、[操作说明](README-WAVE18-WEB.md#试玩) 与 [当前验收范围](ACCEPTANCE.md)。四章完整游玩仍待验证。

---

## 历史记录 · Wave 1–2

Data-driven three.js skeleton for the Dragon Quest Builders web port. This
wave contains **no game rules**: it proves the runtime spine — WebGPU/WebGL2
rendering, TSL materials, chunk storage, worker meshing, streaming, input and
a debug island — driven entirely from fixture tables.

**Wave 2** adds real-data playback (`?world=real&level=...`), the real block
table/atlas, a biomap-derived island and a character animation demo. See
[README-WAVE2.md](README-WAVE2.md) for what is real vs approximate, the URL
parameters and the browser QA checklist.

## Quick start

```sh
npm run dev       # http://localhost:5173
npm run check     # tsc --noEmit (strict)
npm run test      # vitest run
npm run build     # tsc + vite build
npm run fixtures  # regenerate public/assets fixtures + manifest byte sizes
```

Controls: click to lock the mouse, **WASD** move, **Q/E** up-down in fly mode,
**Shift** boost, **Space** jump, **F** toggles fly/walk, **Esc** releases the
pointer. On touch devices a virtual stick, a jump button and a walk/fly button
appear; dragging anywhere else on the canvas looks around.

## Layout

```
src/
  core/       fixed-step loop, game clock, config parsing, input
  core/input/ keyboard, pointer-lock/drag look, gamepad, touch stick UI
  assets/     manifest registry + typed loaders + DQBW fixture parser
  render/     WebGPURenderer bootstrap, stats overlay, TSL block material
  world/      block table, chunk store, padded snapshot, mesher + Worker pool,
              streaming chunk manager, fixture island generator
  player/     fly/walk controller with voxel AABB collision
  game/ ui/   placeholders for later waves (empty by design)
public/assets/  manifest.json + fixtures (see public/assets/README.md)
scripts/        make-fixtures.mjs (deterministic fixture generator)
tests/          mesher AO/face tests, chunk index math, DQBW parser
```

## Data-driven rule

Gameplay numbers live in `fixtures/tables/config.json`; block properties and
atlas tiles live in `fixtures/tables/blocks.json`. Runtime code reads those
through `AssetRegistry`; no balance constants are compiled in. The only hard
numbers in code are rendering/engine aesthetics (AO weight, sun direction,
DPR cap, fog distances, input deadzones) and they are commented as such.

`blocks.json` uses id 0 = air implicitly. Occlusion is `solid && !transparent`,
so water/glass go to the transparent pass. Transparent faces are emitted only
against air; opaque faces are emitted unless the neighbour is opaque.

## Rendering

`WebGPURenderer` tries WebGPU first and falls back to WebGL2 automatically
(`?webgl=1` forces WebGL2). The HUD badge reports what actually initialised
(WebGPU / WebGL2 forced / WebGL2 fallback), never the request. Output is sRGB
with ACES filmic tone mapping, set explicitly on the renderer. DPR is capped at
2. The block material is a single TSL graph (`albedo × vertex AO × (ambient +
N·L)`), so it compiles to both WGSL and GLSL.

## Chunk pipeline

`ChunkStore` holds cubic sizes from config (u16 ids). `snapshot.ts` copies a
(size+2)³ padded neighbourhood (missing neighbours = air). The mesher is pure
and unit-tested; `mesher.worker.ts` runs it in a module Worker pool with
transferable typed arrays. `ChunkManager` loads a circular radius around the
player (capped by `maxLoadedChunks`), queues nearest chunks first
(`meshJobsPerFrame` per frame), swaps geometry in, and unloads chunks that
leave the radius. Bench fixture: 14 chunks meshed in ~1 ms each, 11 draw calls.

## Assets / fixtures

See `public/assets/README.md`. Important: the repository's root `.gitignore`
currently ignores `engine/public/assets/` because that directory was reserved
for pipeline-synced real assets. The fixtures and manifest therefore exist
locally but are **not tracked by git** until that ignore rule is adjusted
(owned by the orchestrator). `scripts/make-fixtures.mjs` regenerates them
deterministically if they are lost.

## Known gaps

- WebGPU/WGSL execution was not verifiable in this environment: the available
  headless browser exposes no WebGPU adapter, so only the WebGL2 (GLSL) path
  has been visually verified. The fallback badge works; check the WebGPU badge
  on a GPU-capable desktop browser at `http://localhost:5173`.
- No chunk hysteresis; crossing a boundary unloads/reloads a row (regeneration
  is deterministic and cheap, so this is a budget decision, not a bug).
- Chunk borders can show a one-frame seam while the worker answers; faces
  between loaded chunks are culled from data, not from meshes.
- Transparent pass has no per-block depth sorting; water/glass share one
  material and DoubleSide.
- Worker errors retire the worker; if every worker dies, meshing stalls
  (surfaced in the HUD as `mesh error`).
- No interaction, crafting, NPCs, menus, audio playback or save yet — scope
  fence for this wave.
- `@types/three` is not installed and three ships no declarations; the engine
  type-checks against `src/types/three-r187.d.ts`, a hand-written subset read
  from the installed sources. Extend it when adopting new three APIs.
