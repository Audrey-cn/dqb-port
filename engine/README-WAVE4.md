# dqb-engine — Wave 4: chapter 1 behaviour (NPCs, dialogue, quests, combat)

Wave 4 puts the real characters and the stage-1 quest chain into the playable
worlds: NPCs from the diorama headers, a dialogue box with real EventScene text,
the 44 stage-1 quests with real rewards, monsters from `m_monsters` with real
stats/drops, melee combat, player HP/respawn, and quest/HP persistence. All
numbers come from the exported GOP tables or are listed as stand-ins below.

## Quick start

```sh
cd engine
node scripts/sync-real-assets.mjs   # regenerates real/ incl. 7 new GLBs + 4 tables
npm run check                       # strict TS
npm run test                        # 14 files / 87 tests (63 wave-3 + 24 wave-4)
npm run build                       # tsc + vite build
npm run dev                         # http://localhost:5173
```

Worlds with wave-4 content:

| URL | NPCs | Monsters |
|---|---|---|
| `/?world=real&level=stage01_01_refugees01` | 1 (Pippa / ピリン, actor 28) | 0 |
| `/?world=real&level=freecraft_02_house` | 14 (generic DioramaActor templates) | 0 |
| `/?world=real&level=stage01_03_quest01` | 25 (stage-1 “pyramid” actors) | 0 |
| `/?world=real&level=pub03_1` | 0 | 18 (Knight errant ×?, Knight abhorrent) |
| `&fresh=1` | clears the save | |
| `&qa=1` | exposes `window.dqbPlay` + `qaBuildRoom()` for the QA script only | |

## Controls (wave-4 deltas)

| Input | Action |
|---|---|
| `E` | interact: talk to the nearest NPC (≤3 blocks) / advance dialogue |
| `J` | toggle the quest list panel (or click `QUESTS (Q)` in the HUD) |
| `Space` | jump (walk) / ascend (fly) — **changed**: Space now flies up |
| `Q` | fly down |
| `LMB` | attack a monster in front (≤2.5 blocks), otherwise dig |
| `RMB` | place a block |
| `C` / `R` / `Ctrl+S` | craft / room scan / save (unchanged) |
| Dialogue open | `E` / NEXT advances; ACCEPT / TURN IN buttons act; CLOSE cancels; pointer lock is released automatically |

## Data synced for wave 4

| Runtime file | Source | Rows / notes |
|---|---|---|
| `real/tables/actors.json` | `gop/DioramaActorAsset` + `CharacterModelAsset` + `TownNpcTalkAsset`/`EventScene1(+EN)` | 28 actors referenced by the 7 synced headers: id, label/name (ja+en when a TownNpc name match exists), body GLB, idle clip, idle lines, townNpcKey |
| `real/tables/monsters.json` | `joined/monster.jsonl` + model paths | 2 monsters (815/816) referenced by `pub03_1`: HP/attack/defence/radius/speeds/sense/link/cooldown/day-night flags, drop arrays, GLB id |
| `real/tables/quests.json` | `joined/quest.jsonl` + `EventScene1Asset(+EN)` + `BalloonAsset(+EN)` | 44 stage-1 quests: owner, type, prerequisites, condition items, `_CompleteArgs`, reward, begin/progress/complete ja+EN text |
| `real/tables/stages.json` | `joined/stage.jsonl` | 7 rows (incl. debug row 0): player HP/Strength/Defence + start items |
| `real/tables/items.json` (extended) | + `gop/ItemWeaponAsset` | every item now carries `weapon {attack, attackToBlock, level, durability}` or null |
| `real/characters/npc_*.glb` | `pipeline/out/art/characters` | 5 villager body GLBs (c004/e008 Pippa, c003/e008, c003/e006, c003/e001, c004/e002) |
| `real/characters/monster_m012_*.glb` | same | 2 knight GLBs (e001/e003) |

Payload under `real/`: **19 035 892 bytes = 18.15 MiB** (wave-3 was 7.07 MiB;
the 7 new GLBs are 11 469 764 bytes). Still far below the ~40 MB budget.

## NPCs: the real join

The brief suggested `npcId → town_npc`; that is **wrong for this build**. A
diorama header's `npcId` indexes **DioramaActorAsset**:

- `stage01_01_refugees01` `npcId 28` → actor row 28, label **ピリン (Pippa)**
  with hair 14 / face 45 / body 119 (`c004/e008`).
- TownNpcAsset rows are keyed **10000+** (Pippa = 10005) and are the **quest
  owners**, not the spawn actors.

Runtime choices (documented approximations):

1. **Body only**: the model is the actor's `_BodyModel` full-body GLB; hair and
   face are separate part models and are not assembled. The freecraft generic
   body `c003/e998` is **absent from the art catalog** (0 bytes), so those 17
   actors fall back to `c003/e008` (`actors.json` marks
   `modelAssembled:false`).
2. **Snapping**: a record's feet are placed on top of the highest solid block in
   its column (scan starts at the record y and goes down; fluids are not solid);
   unloaded/empty columns keep the record y. `tests/cast-snap.test.ts` covers it.
3. **Idle**: the `cbbm_id0` catalog clip loops via `AnimationMixer`; no walk/
   attack animation switching for NPCs. One parsed model instance per NPC
   (three r187 ships no SkeletonUtils clone; raw GLB bytes are cached per id).
4. **Facing**: header `dir 0..3` → 90° quadrants from the Unity-exported -Z
   facing (`π + dir·π/2`), an assumption.
5. **Name/quest link**: TownNpc rows are joined by exact Japanese name
   (`actor._jlabel === town_npc.name.ja`). Only **1 of 28** actors matches
   (Pippa); the rest have generic labels and no talk/quest rows.

## Dialogue

- `E` within 3 blocks opens a DOM dialogue box (pointer lock is released).
- Speaker is the actor label; text is the real `EventScene1Asset` line (EN when
  available, ja fallback), with `<key>`, `<speaker(...)>`, `<pname>`, `<br>`
  markup stripped (`cleanDialogueText`).
- Selection order for an NPC whose TownNpc match exists:
  ready quest → TURN IN text; available quest → begin text; active quest →
  progress text; otherwise the TownNpcTalk sequence lines (Pippa: 17850/17860).
- Actors without a TownNpc match show a single **“no dialogue rows resolved for
  <actor>; DioramaActor N”** line — honest rather than invented text.
- Dialogue pauses movement and monster AI; `E`/NEXT advances, buttons act.

## Quests (stage 1)

44 rows, all owned by Pippa or Rollo. State machine (`src/game/quests.ts`):

- **available** once all `_ConditionQuests` are completed; **active** after
  accepting; **ready** when the condition resolves; **completed** after turn-in.
- `_ConditionTownLv` is carried but ignored (no town-level system this wave).
- Conditions are resolved from the **real `_CompleteArgs`** by quest type:
  - type 4 (gather): `[itemId, count]` checked against the inventory.
  - type 13 (craft): `[recipeId, count]` checked against per-recipe craft
    counters (verified: torch quest `[4,1]` = CraftRecipeAsset 4 = torch).
  - type 7/9 (room): `[RoomAsset id]` checked against the last room detection.
    **Lenient stand-in**: any recognised enclosed room counts, because the
    required furniture is BGParts and cannot be placed yet.
  - item-list conditions (`_ConditionItems`, non-zero only on late stage-4 rows)
    check inventory ≥1 each — the table has **no count column**.
  - every other type (1,5,6,8,10,11,12…) is opaque in the export → documented
    **“talk to complete”** stand-in.
- Turn-in grants the real `_RewardItem × _RewardItemCount` (e.g. quest 1:
  white petals ×3); a second-talk progress line is shown before that.
- HUD shows the active/ready quest line, `J` opens the 44-row quest panel with
  owner/type/phase/condition/reward (condition names are translated from the
  item/recipe/room tables).
- Phases and craft counters persist in the v2 save.

**Playable chain limit**: quest 1 needs an enclosed room → completable with the
44-block starter shell. Quest 2 needs torch recipe 4 (broken branch + blue goo)
and most early materials are not in the starter kit/levels, so the chain can
stall at q2. That is a data/availability limit, not a missing mechanic.

## Combat

- Monsters spawn at every `m_monsters` record (`pub03_1`: 18 knights, models
  m012/e001/e003). Feet are snapped to the solid top; HP bars are world-space
  meshes above the monster.
- Player stats come from StageAsset: HP/Strength/Defence. **Stage mapping is a
  level-name stand-in** (`stage01_*→1 … stage04_*→4`, `freecraft_*→5`,
  `pub03_*→debug row 0`, `boss*→1`) because the exported level names are not
  joined to DioramaAsset ids.
- Start weapons: StageAsset start items filtered to ItemWeaponAsset rows are
  granted once (fresh save). `pub03_1` gets the debug row's **oaken club
  (attack 5)**; `stage01_01` (chapter 1) only gives armour, so the player fights
  with **fists = 1** (the brief's fallback; no fist-vs-monster row exists).
- Damage: player→monster = selected weapon `_Attack` (fists 1); monster→player =
  `_Attack` (16/24). **No defence formula** is invented and Strength is carried
  but unused.
- AI: monsters activate inside the real `_SenseRange` (20 for the knights), chase
  at `_RunSpeed`, attack inside a **1.5-block stand-in** every real
  `_BattleCooldownTime` seconds. No navmesh/gravity: they chase horizontally
  through geometry. Melee reach is a **2.5-block stand-in**.
- Drops: `_DropItems/_DropRates/_DropMinCounts/_DropMaxCounts`; rate 255 is
  treated as guaranteed, counts are `min..max` (knights: stone ×2–3). Drops go
  to the hotbar/overflow bag.
- Player death: HP 0 → respawn at the level spawn with full HP (toast). HP is
  saved. Dead-monster keys persist, so killed monsters do not respawn.
- All 18 knights aggro together (their real sense range is 20 on a 29×28 level)
  — QA should expect a hard fight; run with the club (slot 4) and kite.

## Day/night

GameClock fractions are split with the real GameConfig day/evening/night
(360/60/180 s). Monster `_IsDaytimeOnly` / `_IsNightOnly` flags are applied
(`monsterActive`, `dayPhase`). The two synced monsters have both flags 0 →
always active. No spawn/despawn tables are consumed, so “always on” is the
current behaviour; the hook is real but unexercised by this monster set.

## Save v2

`dqb.save.v2:<worldId>` (v1 files are still read and upgraded):

```json
{
  "version": 2,
  "world": "real:stage01_01_refugees01",
  "edits": [[x,y,z,blockId]],
  "inventory": {"slots": [...], "overflow": [...], "selected": 0},
  "player": {"x":...,"y":...,"z":...,"yaw":...,"pitch":...,"mode":"fly"},
  "quests": {"1": "completed", "2": "active"},
  "crafted": [[4, 1]],
  "playerHp": 31,
  "deadMonsters": ["16,1,12:815"]
}
```

Wave 3's `dqb.save.v1:*` is loaded with empty quests/crafted, `playerHp:0`
(→ full HP) and no dead monsters; the old key is removed by `?fresh=1`.

## Receipts (2026-12-12)

### Sync

```
actors:    28 diorama actors (1 matched to TownNpc, 1 with talk lines)
monsters:  2 referenced by levels (2 with a GLB)
quests:    44 stage-1 quests (44 with begin dialogue)
stages:    7 stage rows
new models: 7 GLB copied (11 469 764 bytes)
TOTAL:     19 035 892 bytes (18.15 MiB)
```

### Gates

- `npm run check` — clean.
- `npm run test` — **14 files / 87 tests passed** (63 wave-3 + 24 new:
  quests 11, combat 8, cast snapping 3, save v2 + legacy 2 inside the save
  suite).
- `npm run build` — `index-*.js 1 020.20 kB (gzip 281.34 kB)`,
  `index-*.css 10.07 kB (gzip 2.51 kB)`, `mesher.worker 3.80 kB`.
- `npm run dev` — `http://localhost:5173/` (printed, verified, then stopped).

### Browser run (in-app browser, 1280×720, WebGPU 60 fps)

- `stage01_01_refugees01&fresh=1`: Pippa spawned at the NPC record; HUD prompt
  `! quest — E: talk to Pippa`; HP 50/50. `E` opened the dialogue box with the
  real EN line “…What's that? You're the one who planted that flag here?” and
  `ACCEPT QUEST`; accepting wrote the active quest line
  `Quest: ピリン：部屋の復元 — any enclosed room …`.
- Reloading the same URL (no `fresh`) restored the active quest from the save
  (`save: restored (0 edits, …)`), proving quest persistence.
- `&qa=1` + `qaBuildRoom()` placed 23 real shell blocks (remaining perimeter
  cells were already solid), `R` reported **“room recognised: empty room (row 1,
  score 0) · 4 cells”**, the quest line became
  `Quest ready: ピリン：部屋の復元 — return to Pippa`; `E` → `TURN IN & TAKE
  REWARD` gave **white petals ×3** (hotbar slot 4) and `quest complete` toast.
- `pub03_1&fresh=1`: 18 knight GLBs spawned, target line
  `Knight errant · HP 90/90 · LMB attack`, HP bar meshes visible. Left click with
  earth selected (fists) → 89/90 (−1); with slot 4 **oaken club** → 84/90 (−5).
  A knight hit the player for 16, death respawned at the level spawn, HP reset
  to 35/35 (debug stage row). `save: auto · 0 edits · 0 quests` chip present.
- No boot/error box on either page; WebGL2 path unchanged from wave 3.

## 6-step manual QA

1. **NPC + dialogue** — `/?world=real&level=stage01_01_refugees01&fresh=1`.
   Look slightly down at Pippa (she spawns on the record, snapped to the grass).
   Prompt `! quest — E: talk to Pippa`; press `E`. The dialogue box shows
   Pippa + the real line and three buttons.
2. **Accept + quest line** — click `ACCEPT QUEST`. The top line shows
   `Quest: ピリン：部屋の復元`; the prompt drops the `!`.
3. **Room quest** — either build a sealed 2×2×1 box with the 44 earth blocks
   and press `R`, or (QA shortcut) load with `&qa=1` and run
   `window.dqbPlay.qaBuildRoom()` then `R`. Expect
   `room recognised: empty room (row 1, score 0)` and the quest line
   `Quest ready … return to Pippa`.
4. **Turn in** — `E` again, click `TURN IN & TAKE REWARD`. Toast
   `quest complete … reward white petals ×3`; a new hotbar slot holds them.
   Wait ~20 s (or Ctrl+S) then reload without `fresh=1` — quest stays completed
   and the reward persists.
5. **Quests panel** — press `J`: 44 stage-1 rows with owner/type/phase/condition/
   reward; q1 completed, q2 locked (needs craft recipe 4 ×1).
6. **Combat** — `/?world=real&level=pub03_1&fresh=1`. Select slot 4 (oaken
   club, attack 5) with `4`; look at a knight (`Knight errant · HP 90/90`),
   left-click → HP drops by 5; knights hit back for 16 every 2 s. HP bar and
   respawn toast on death. (18 knights aggro at once — the debug chapter row
   gives HP 35, so expect several deaths.)

## What is approximate / missing (honest list)

1. `npcId` joins to **DioramaActorAsset**, not TownNpc; only 1 actor has a
   TownNpc name match (Pippa) → only her idle lines/quest offers exist.
2. Hair/face assembly missing; generic c003/e998 body not exported → fallback
   body; NPCs are single body GLBs.
3. NPC facing from 4-way `dir` assumed; idle clip only (no walk/talk gestures).
4. Dialogue text exists only for quest scenes (44 × 3) and Pippa's talk
   sequences; other actors show an unresolved marker. Quest titles are ja-only
   (`_jlabel`), no localized quest-title table exists.
5. Quest types 1/5/6/8/10/11/12 are talk-to-complete stand-ins; town-level
   gates ignored; Stage-4 item conditions lack a count column (assumed 1).
6. Room quests are lenient (any enclosed room) because furniture is BGParts.
7. Stage→player-stats mapping is by level name; `pub03_1` uses the debug
   chapter row; Strength/Defence are carried but no damage formula is invented.
8. Combat distances (2.5 / 1.5 blocks), horizontal-only chase, no collision,
   no animations beyond `cbbm_id0`, no weapon durability, no defence math.
9. Monsters are always-on (both synced monsters have no day/night flag); the
   day/night hook is implemented but unexercised.
10. `?qa=1` exposes a window debug handle and `qaBuildRoom()` **for QA only**;
    it uses the real edit path and consumes the real starter blocks.

## Architecture added (wave 4)

```
src/game/actors.ts      DioramaActor table, dialogue markup cleanup
src/game/monsters.ts    real MonsterAsset stats/drops
src/game/stages.ts      chapter player stats/start items + level-name mapping
src/game/quests.ts      stage-1 quest state machine + typed conditions
src/game/combat.ts      damage, drops, day phase, chase step
src/game/cast.ts        real NPC/monster GLB instances, HP bars, snapping
src/game/play.ts        dialogue/quests/combat/HUD wiring (v2 save)
src/ui/hud.ts           dialogue box, HP bar, prompt, quest line/panel
scripts/inspect-wave4-{data,joins,actors,combat,models}.mjs, inspect-stage1-quests.mjs
tests/{quests,combat,cast-snap}.test.ts + save v2 cases
```

## Known gaps / next steps

- BGParts export/assembly → hair/face/furniture/stations; real room-quest
  conditions and strict station crafting.
- Join the real room algorithm + town-level system; use `_ConditionTownLv` and
  wave/recruit quest types instead of talk stand-ins.
- Weapon durability/equipment slots, defence formula, attack animations
  (`cbbm_atk0` clips are exported), navmesh for monsters.
- Use MonsterPopTable/StagePopTable and day/night spawn scheduling instead of
  the diorama's fixed monster list.
- Localized quest titles; more TownNpc/actor name joins so Rollo and other
  owners can offer their chains.
