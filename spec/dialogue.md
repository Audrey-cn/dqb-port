# spec/dialogue — NPC dialogue resolution (W9-DIALOGUE)

Status: 2026-12-12. Outputs: `pipeline/out/data/runtime/actor_dialogue.json`
(155 actors, 172 KB) + `pipeline/out/data/runtime/town_npc_bodies.json`
(25 owners, 21 KB). Builders/validators:
`.venv/bin/python -I pipeline/data/build_dialogue.py` /
`.../validate_dialogue.py` (deterministic; existing runtime tables untouched).
Receipts inline; inferences **[unverified]**.

## 1. Problem (live QA) and fix

`?chapter=1&qa=1`, tutorial level `stage01_01_tutorial01`, interact with an
NPC → `"汎用座標7 (no dialogue rows resolved for 汎用座標7; DioramaActor 8)"`.
Root cause: world-header `npcId` indexes **DioramaActorAsset** (actor 8 =
「汎用座標7」), and that actor has no `TownNpcAsset` row — the engine's
name-based dialogue lookup resolves nothing. The level's 9 placed NPCs are
**all** position markers/dummies (actors 4-10 汎用座標3-9 + 33/35 ダミー１/３);
no quest owner is statically placed there (see §4).

Fix: `actor_dialogue.json` gives **every placed actor** usable lines, keyed by
`actorId` (= header `npcId`), with the QA actor covered:
`actor 8 → kind 'baloon' → 「キメラのはねで道具を作れ！」` (deterministic
balloon rule, §3).

## 2. The resolution chain

```
world/<level>.header.json  npcs[] {npcId,...}
  └─ npcId = DioramaActorAsset._key            (_jlabel, _Name(TextAsset), _BodyModel/_HairModel/_FaceModel)
       ├─ owner match (W9-FIX1 chain): TownNpc._Name == actor._Name + hair/face fingerprint
       │    └─ TownNpcAsset._TalkScene → TownNpcTalkAsset._Sequences[12]
       │         └─ EventScene{stage}Asset(+EN) rows → talk lines   [kind: townnpctalk]
       ├─ owned quests (quests_all.json _Owner == TownNpc key)
       │    └─ scenes.begin (+complete) JA/EN                        [kind: quest_begin]
       ├─ deterministic BalloonAsset(+EN) row                        [kind: baloon]
       └─ generic greeting                                           [kind: generic]
```

Body/visuals side: `town_npc_bodies.json` = the W9-FIX1 catalog chain
(`TownNpc._Name → DioramaActorAsset._Name → _BodyModel → CharacterModelAsset
._Path → art/characters/<_Path>.glb`) plus hair/face part GLBs and the
`modelStandIns` map (e.g. `c003/e998 → c003/e008`, 624 placements).

**Why most actors have no TownNpc rows (data design)**: the game's 155 placed
DioramaActors include world markers (「汎用座標N」 spawn anchors), dummies
(「ダミーN」), and stage-labeled set pieces (「ステージN：ピラミッドM」). Only
story NPCs (25 quest owners + a few named villagers) have `TownNpcAsset` rows
(114 rows, 10000+ keys) and only 49 have `TownNpcTalkAsset` rows (42 with
sequences). Idle chatter was never authored for markers — the original shows
nothing for them; the port must still respond to interact.

## 3. Fallback rules (documented, deterministic)

1. **townnpctalk**: up to 3 distinct lines from the owner's talk sequences,
   skipping author-time placeholders (text contains `未使用` /
   `表示されない想定` — e.g. 「通常会話0表示されない想定…」) and empty rows.
2. **quest_begin**: the owned quest's `_BeginScene` text when no talk rows.
3. **baloon**: `keys = sorted(k > 0 with non-empty BalloonAsset._Text)`
   (**1 247 keys**); `line = keys[actorId % 1247]` (JA `_Text` + EN variant).
   Quest-flavour text used as idle stand-in **[unverified semantics]** — real
   balloons are quest prompts (e.g. key 2「おうちを直して！」).
4. **generic**: `ja「こんにちは！」/ en "Hello!"` — port stand-in, never
   reached in practice (balloon space is large); kept for totality.

## 4. Coverage (validate_dialogue.py receipts)

| ch | placed actors | real lines (talk/quest) | fallback (baloon/generic) | missing |
|---|---|---|---|---|
| 1 | 70 | 5 | 65 | 0 |
| 2 | 54 | 5 | 49 | 0 |
| 3 | 51 | 3 | 48 | 0 |
| 4 | 54 | 4 | 50 | 0 |
| 5 | 28 | 0 | 28 | 0 |
| **all** | **155** | **16** | **139** | **0** |

Owners: **25/25 resolve to exported body GLBs** (`town_npc_bodies.json`,
built from catalog `townNpcBodies` + `modelStandIns`). Owner *placement*
reality (headers only — story spawn not covered **[unverified]**):

| ch | owners | placed in headers | unplaced |
|---|---|---|---|
| 1 | 6 | 3 (ピリン 28→`stage01_01_refugees01`, ゆきのへ 27→`stage01_03_refugees02`, ケッパー 29→`stage01_02_refugees01`) | 10003 ロロンド, 10007 ロッシ, 10008 ショーター |
| 2 | 6 | 5 | 10014 |
| 3 | 6 | 4 | 10028, 10030 |
| 4 | 7 | 2 (ムツヘタ 128, 姫 127 → `stage04_01_town`; wave duplicates 211/217) | 10042-10046 |

Note: ピリン also appears in ch2/ch3 `*_event01` levels (cross-chapter story
scenes). The ch1 tutorial level contains **no quest owner** — the quest chain
starts at `stage01_01_refugees01` (Pippa, one of the 7 wave-4 synced levels) or
wherever the story event places the owner.

## 5. Engine change (exact)

1. **Sync** (`engine/scripts/sync-real-assets.mjs`, read-only here): copy
   `pipeline/out/data/runtime/actor_dialogue.json` + `town_npc_bodies.json`
   into `real/tables/` as table ids `actor_dialogue` / `town_npc_bodies`
   (same shape as the other runtime tables; `town_npc_bodies.owners[]` carries
   exactly `{ownerId, actorName, bodyGlb, hair, face, standIn}` as consumed for
   body picking; entries also carry `actor`, `actorLabel`, `via` provenance).
   Optionally fold `lines` into `actors.json` `idleLines` (it already has the
   field; today it is populated only for name-matched actors — the QA gap).
2. **interact()** (NPC interaction): resolve `actor_dialogue.actors[npcId]`:
   - show `lines[i % lines.length]` in the existing DOM dialogue/balloon
     (strip markup with the existing `cleanDialogueText`); `kind` selects the
     voice/UI treatment (talk = portrait dialogue, baloon = speech bubble,
     generic = bubble).
   - if the entry has `quests[]`, offer the first non-completed quest through
     the existing quest flow (`ACCEPT` button / quest panel); the begin text is
     `quests[i].begin` (already JA+EN).
   - never print "no dialogue rows resolved" — the table is total for placed
     actors; if an id is genuinely absent, fall back to `genericGreeting`.
3. **Owner bodies**: use `town_npc_bodies.owners[].bodyGlb` when spawning quest
   owners (ch4 姫 = `c004/e303/e303`, ラスタン = `c003/e005/e005`) and
   `modelStandIns` for dummy placements (e998 → e008).
4. **Owner-not-placed quests**: when a quest's owner has no placed actor, the
   story must place them (original: EventScene/contents spawn). Until that is
   implemented, the quest panel (`J`) remains the start path — do **not**
   invent an NPC position. The dialogue table still owns the owner's lines so
   the spawn target renders correctly.

## 6. Open points

- Balloon-as-idle semantics **[unverified]**; a per-actor flavor match (job →
  balloon family) is a possible refinement.
- Story spawn placement (owners in `*_event01` levels etc.) is table-external;
  the headers-only placement map is what this table can prove.
- `TownNpcTalkAsset._TownInScene/_BuddyScene` (town-join/buddy scenes) not
  folded into `lines` yet — they are EventScene ids playable by the quest
  scene VM when it exists **[unverified runtime use]**.
