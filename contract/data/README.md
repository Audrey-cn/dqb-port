# Design-table data contract (`contract/data`)

The runtime codes against **this** document and the machine-readable outputs it
describes. Every gameplay number, name and content row comes from the exported GOP
design tables of the original *Dragon Quest Builders* PC build — nothing is invented.
The original build is read-only, untrusted input; its bundles and metadata are never
modified or executed, and extracted content never leaves this machine (IP constraint).

All paths are relative to the repo root `/Users/audrey/项目/dqb-port`. Outputs live
under `pipeline/out/` (gitignored).

## 1. Files

| Path | What it is |
|---|---|
| `pipeline/out/data/gop/*.json` | 400 raw exported tables (188 default + 211 localized variants + `_index.json`), 67 MB |
| `pipeline/out/data/_counts.json` | row counts per table and per variant |
| `pipeline/out/data/_schema.json` | per-table fields, JSON types, observed int domains, embedded enums, label invariants, variant alignment |
| `pipeline/out/data/_fk.json` | every integer field's FK target (or candidates), 436 declared references + graph |
| `pipeline/out/data/_languages.json` | language-code evidence, samples, script profiles |
| `pipeline/out/data/joined/*.jsonl` | the 10 denormalized entity tables (see §5) |
| `pipeline/out/data/joined/_index.json` | schema of the joined tables, label coverage, FK-resolved columns |
| `pipeline/out/types/{classes.jsonl,enums.json,constants.json,gop_types.json}` | compiled-game type map (supporting evidence for FK/enum resolution) |

## 2. Re-run commands (exact)

```bash
cd /Users/audrey/项目/dqb-port
.venv/bin/python -I pipeline/data/export_gop.py    # bundles -> pipeline/out/data/gop (~2.5 s)
.venv/bin/python -I pipeline/types/classes.py      # type map -> pipeline/out/types
.venv/bin/python -I pipeline/data/counts.py        # -> _counts.json
.venv/bin/python -I pipeline/data/schema.py        # -> _schema.json
.venv/bin/python -I pipeline/data/fk.py            # -> _fk.json (prints coverage receipts)
.venv/bin/python -I pipeline/data/languages.py      # -> _languages.json (prints samples)
.venv/bin/python -I pipeline/data/joined.py         # -> joined/*.jsonl + joined/_index.json
```

Run order matters only in that `export_gop.py` must have produced `gop/` first.
`pipeline/types/classes.py` requires `pipeline/out/types/il2cppdumper/dump.cs`
(read-only, already produced) only for cross-checking; the gop exports are independent.

## 3. Join keys

- Row key is **`_key`**, and `_key == _SelfId` for all 57 558 rows (0 violations);
  keys are unique and sorted within every table.
- `_JLabel` encodes `(classIndex << 22) | _SelfId` against `GOP_JLabelHash.m_ClassList`
  (0 formula violations; 1 label-text mismatch, see §7). It is an authoring label id,
  **not** a join key.
- **Localized variants join on `_key`**: measured across 21 base tables × 10 language
  codes = 211 variant tables, every variant row's `_key` exists in its default table
  (`byKey = 1.0` in `_schema.json _meta.variantAlignment`, 211/211). Row **position**
  matches too wherever row counts are equal, but is unsafe in general (Credits tables
  drop rows in translation). `_JLabel` equality is sparse (many rows label 0).
- Variant mapping rule for the runtime: `ItemNameAsset` (default = Japanese) + suffix
  per language (`ItemNameAssetCH`, `ItemNameAssetEN`, …) keyed by `_key`.
- Text-like fields to localize: `_Name`, `_Text`, `_Sgl`, `_Plr`, `_JaText`, `_Def`,
  `_Indef` depending on the label table (see §5). Untranslated variant rows keep
  their Japanese text — that is the build's data.

## 4. Language codes

`BOX.Const+Language` (from the compiled game): `JP=0 KR=1 TW=2 CH=3 EN=4 DE=5 FR=6
ES=7 IT=8 PB=9 LE=10`. Established from character-script profiles over every string
of every variant (`_languages.json`):

| Code | Meaning | Evidence |
|---|---|---|
| (default) | Japanese | kana 294 544 chars |
| `CH` | **Simplified Chinese — exists in this build** | 9 375 simplified-only vs 9 traditional-only chars |
| `TW` | Traditional Chinese | 9 867 traditional-only vs 0 simplified-only chars |
| `KR` | Korean | hangul 238 129 chars |
| `EN/DE/FR/ES/IT` | the obvious Latin languages | vocabulary samples |
| `LE` | Latin-American Spanish (es-419) | 910/1082 item names identical to `ES`; differs in regional vocabulary ("cubeta"/"cubo", "ropa de Dolfo 1"/"ropa de Fausto 1") |
| `PB` | Brazilian Portuguese | "creme curativo", "erva medicinal", "roupa de Fausto 1"; only 87/1082 identical to `ES` |

Samples (`ItemNameAsset._Name`, same key in every language):

| key | ja | CH | TW | LE | PB |
|---|---|---|---|---|---|
| 1 | きずぐすり | 疗伤药膏 | 療傷藥膏 | crema curativa | creme curativo |
| 318 | 木材 | 木材 | 木材 | madera | madeira |
| 986 | ドット草原 | 怀旧草原 | 懷舊草原 | pasto retro | prado retrô |
| 1271 | 禁断の合成ツボ | 禁忌合成罐 | 禁忌合成罐 | altar prohibido | altar proibido |
| 1540 | ロロンドの服１ | 罗隆多的衣服１ | 羅隆多的衣服１ | ropa de Dolfo 1 | ropa de Fausto 1 |

Joined tables resolve `name/description` as `{ja, zh, tw, en}` where **zh = `CH`**
and **tw = `TW`**; other languages resolve with the same recipe on their variant tables.

## 5. Joined tables (`pipeline/out/data/joined/*.jsonl`)

Each row = raw GOP row verbatim + `name {ja,zh,tw,en}`, `nameSource`, and where
available `description`, `actorName` (monster, town_npc), `kindName` (room).
One compact JSON object per line; `nameSource` records the resolution path.

| table | rows | name source (FK chain) | ja/zh/tw/en present | extra |
|---|---|---|---|---|
| item | 1074 | `ItemNameAsset[_ItemName]._Name` | 1073/960/1072/1072 | `description` ← `ItemDescriptionTextAsset[_Description]` |
| block | 256 | `BlockParamAsset[_Param]._Item → ItemNameAsset` | 123/105/114/114 | `_jlabel` fallback |
| craft_recipe | 774 | product `ItemAsset[_Item] → ItemNameAsset` | 738/736/736/736 | label `レシピ：…` in `_jlabel` |
| craft_station | 51 | `ItemAsset[_ItemId] → ItemNameAsset` | 49/49/49/49 | |
| blueprint | 30 | `TextAsset[_Name]._Text` | 30/29/29/29 | |
| monster | 845 | `TextAsset[_Name]._Text` | 842/694/694/694 | `actorName` ← `ActorNameAsset[_ActorName]` |
| quest | 150 | `_jlabel` only (no name FK) | 149/0/0/0 | zh/en unresolved, see §7 |
| room | 85 | `TextAsset[_Name]._Text` | 84/83/83/83 | `kindName` ← `RoomNameAsset[_RoomName]`; `description` ← `TextAsset[_Help]` |
| town_npc | 114 | `TextAsset[_Name]._Text` | 113/77/77/77 | `actorName` ← `ActorNameAsset[_ActorName]` |
| stage | 7 | `_jlabel` (+ unique `TextAsset` exact match for chapter names) | 7/4/4/4 | |

Payload: 3 353 427 bytes total (item 1.07 MB, monster 1.40 MB, recipe 345 KB, …).
Note the field asymmetry in label tables: `ItemNameAsset`/`TextAsset`/`ItemDescriptionTextAsset`
use `_Name`/`_Text`; `ActorNameAsset` uses `_JaText` (ja) and `_Sgl` (others);
`RoomNameAsset` has **no** `_Name` — its Japanese name is `_jlabel`, other languages
use `_Sgl` (the default table's `_Sgl` is already English: 174/176 identical to EN).

## 6. FK graph and evidence

Evidence classes (`pipeline/data/links.py`, strongest first): the compiled row class
declares a companion field `<F>Struct` typed as concrete `XStruct` → table `XAsset`
(**declared-link**); the field's own type is enum `BOX.GOP.XId` → `XAsset`
(**declared-type**); companion typed as abstract `GOP_Struct` → context-dependent
(**declared-link-base**). Every declared link is re-checked on the data.

Statistics over 1 034 integer fields (`_fk.json _meta`):

- **436 declared references, coverage 1.0 (100 % of non-zero values hit the target's
  `_key`) — 0 below threshold.**
- 46 declared-link-base (context-dependent, e.g. quest scene ids into `EventScene1..4`).
- 552 unresolved-by-declaration fields are reported with candidates only. The bare
  "≥95 % of values are keys of U" rule was tested and **rejected as insufficient**:
  76 705 field/table pairs pass it and only 27 fields have exactly one passing table
  (dense key ranges collide across unrelated tables).

Core edges (all coverage 1.0000; "values" = non-zero value count):

```
ItemAsset         <- ItemNameAsset(_ItemName, 1072), ItemDescriptionTextAsset(_Description, 1072), TextAsset(_Name, 1073)
BlockAsset        -> BlockParamAsset(_Param, 115) -> ItemAsset(_Item, 490), drops(_DropItems 470)
CraftRecipeAsset  -> ItemAsset(_Item 736, _Materials[] 1532), CraftCategoryAsset(_Category 736), CraftEventTypeAsset(_CraftEventType 736)
CraftStationAsset -> ItemAsset(_ItemId 49), CraftRecipeAsset(_RecipeId 45, _Recipes[] 839, _RecipeExs[] 566)
BlueprintAsset    -> TextAsset(_Name 29), ItemAsset(_Item 29)
MonsterAsset      -> TextAsset(_Name 694), ActorNameAsset(_ActorName 683), MonsterActTableAsset(_ActionTable 677),
                     ItemAsset(_DropItems[] 901), MonsterDropGroupAsset(_DropGroup 581), GambitAsset(_InitGambit 684)
QuestAsset        -> TownNpcAsset(_Owner 146), ItemAsset(_RewardItem 107, _ConditionItems[] 9),
                     QuestAsset(_ConditionQuests[] 159), WaveAsset(_StartWave 30), DioramaAsset(_MarkerDioramas[] 45)
RoomAsset         -> TextAsset(_Name 83, _Help 83), RoomNameAsset(_RoomName 83),
                     RoomObjectAsset(_Objects[] 343), RoomBonusItemIncreaseAsset(_BonusParams[] 72)
TownNpcAsset      -> TextAsset(_Name 77), ActorNameAsset(_ActorName 77), TownNpcJobAsset(_Job 87),
                     TownNpcTalkAsset(_TalkScene 96), StageAsset(_Stage 48)
StageAsset        -> DioramaAsset(_StartDiorama 1, _Town 5), ItemAsset(_Items[] 26)
```

Incoming references (declared edges into each entity table, all coverage 1.0):
Item 25 (recipes, drops, rewards, starting items, equips…), Block 13 (biome placement,
`ItemUseAsset._Block`), BlockParam 2 (`BlockAsset._Param`, `BGPartsAsset._Param`),
Monster 23 (pop tables, waves, bosses, figures), CraftRecipe 4 (station recipe lists,
`StageResultAsset._Recipes`), Quest 2 (prerequisites, boss awakening), TownNpc 3
(quest owners, guides), Stage 6 (dioramas, night enemies, NPC stages),
CraftStation 0 and Blueprint 0 (leaves of the graph — nothing references them by id).

## 7. Anomalies (verified, keep in mind when consuming)

1. `CraftRecipeAsset` row 786: `_jlabel` "最大数" but its `_JLabel` hash is absent
   from `GOP_JLabelHash` (the single label-text mismatch).
2. `CreditsStaffListAsset` variants have 1718 rows vs 1784 default; `EndCreditsStaffListAsset`
   498 vs 752. Key sets differ; `_key` join still covers every variant row.
3. `RoomNameAsset` default `_Sgl` is English ("empty room"), not Japanese; Japanese
   room-type names exist only in `_jlabel`. The joined `kindName` accounts for this.
4. `DioramaContentsAsset` is empty (0 rows).
5. `CreditsStaffListAsset` and `UIKeyAssignListAsset` are missing from
   `GOP_JLabelHash.m_ClassList`.
6. **Quest and stage display names have no name FK.** Quest rows carry only authoring
   labels (`ピリン：部屋の復元`); the in-game display name is presumably inside
   event-scene command text (not a table column) [unverified]. Joined `quest.name` is
   therefore ja-only. Stage chapter names (rows 1–4) uniquely match `TextAsset` rows
   402–405 and get zh/tw/en through that match; rows 0/5/6 stay ja-only.
7. `ItemNameAssetCH` leaves 115 names empty where TW/EN translate them (all unused
   items, marked `‧未使用` in TW, "not used" in EN). Hence item zh coverage 960 < 1072.
   This is the data, not a join failure.
8. Untranslated variant rows keep Japanese text (e.g. 1300 kana-bearing strings in EN).
9. Design label ≠ display name: `ItemNameAsset` key 1 `_jlabel` "やくそう" vs `_Name`
   "きずぐすり". Always read the label table, never `_jlabel`, for display names
   (except quest/stage, where nothing else exists).
10. Row 0 of most tables is an all-zero placeholder (empty strings, id 0) — kept in
    the joined output for fidelity; filter at runtime.
11. `joined/quest.jsonl` carries `nameSource` / `nameTranslationNote` added by
    `pipeline/data/patch_quest_names.py`: 149/150 rows have a Japanese title copied from
    the authoring `_jlabel`, and no localized variant exists in the tables (verified:
    0/149 label-hash hits in `TextAsset{JP,EN,CH,TW}`). A localized quest title has to be
    composed by the runtime from `town_npc` name + subtitle text.

## 8. Table catalog (188 default tables; class `BOX.GOP.*Asset`)

Variants = number of localized tables (10 = CH DE EN ES FR IT KR LE PB TW).

| table | rows | var | purpose |
|---|---|---|---|
| ActionAsset | 585 | 0 | generic action parameter rows |
| ActionEffectAsset | 497 | 0 | action gameplay/visual effects |
| ActionObjectAsset | 409 | 0 | action objects (projectiles, waves) |
| ActionObjectEventAsset | 835 | 0 | events emitted by action objects |
| ActionObjectMovementAsset | 32 | 0 | action-object movement patterns |
| ActionObjectShapeAsset | 61 | 0 | action-object shapes |
| ActionObjectStartDirAsset | 151 | 0 | launch directions |
| ActionObjectStartPosAsset | 65 | 0 | launch positions |
| ActionObjectStartSpeedAsset | 39 | 0 | launch speeds |
| ActorNameAsset | 199 | 10 | actor/monster names + grammar forms |
| AnimationEventAsset | 39 | 0 | animation timeline events |
| AnimationKindAsset | 453 | 0 | animation clip kinds per model |
| AnimationResourceAsset | 9 | 0 | animation resource bundles |
| BGMAsset | 31 | 0 | background-music tracks |
| BGPartsAsset | 379 | 0 | background/prop parts |
| BGPartsCellAsset | 52 | 0 | cell layouts of background parts |
| BGPartsModelResourceAsset | 409 | 11 | model resources of background parts |
| BalloonAsset | 1271 | 10 | speech-balloon texts |
| BiomeAsset | 256 | 0 | biome definitions (blocks, water, cliffs) |
| BiomeBGPartsAsset | 576 | 0 | biome prop placement |
| BiomeBlockAsset | 432 | 0 | biome block placement rules |
| BiomeCaveAsset | 32 | 0 | cave biome settings |
| BiomeDefineAsset | 25 | 0 | biome constants |
| BiomeFreeCraftAsset | 5 | 0 | free-build biome settings |
| BiomeNoiseAsset | 19 | 0 | terrain noise parameters |
| BlockAsset | 256 | 0 | block types (params, face variations) |
| BlockDamageReactionAsset | 67 | 0 | block damage reactions |
| BlockDependencyAsset | 7 | 0 | block build-dependency rules |
| BlockGimmickAsset | 79 | 0 | block gimmicks (switches, traps) |
| BlockParamAsset | 495 | 0 | block parameters (HP, drops, gimmick) |
| BlueprintAsset | 30 | 0 | player blueprints (saved builds) |
| BossAwakeAsset | 5 | 0 | boss awakening conditions |
| BossContentsAsset | 6 | 0 | boss encounter setups |
| BossDragonlord2ActionSchedulerAsset | 108 | 0 | Dragonlord-2 action scheduling |
| BossDragonlord2MonsterPositionAsset | 5 | 0 | Dragonlord-2 monster positions |
| BossDragonlord2MonsterWaveAsset | 6 | 0 | Dragonlord-2 monster waves |
| BossDragonlord2NpcSchedulerAsset | 78 | 0 | Dragonlord-2 NPC scheduling |
| BossDragonlordAsset | 1 | 0 | Dragonlord boss root |
| BossDragonlordPhaseAsset | 2 | 0 | Dragonlord phases |
| BossDragonlordReinforceAsset | 22 | 0 | Dragonlord reinforcement spawns |
| BossGolemActionAsset | 14 | 0 | Golem boss actions |
| BossGolemMovePointAsset | 13 | 0 | Golem boss move points |
| BossGolemParamAsset | 33 | 0 | Golem boss parameters |
| BossHellCondorCallMonsterAsset | 15 | 0 | Hell Condor summon lists |
| BossHellCondorSchedulerAsset | 161 | 0 | Hell Condor action scheduling |
| BossLavaGlacierActionAsset | 32 | 0 | Lava Glacier boss actions |
| BossLavaGlacierAsset | 3 | 0 | Lava Glacier boss root |
| BossLavaGlacierBarrierMonsterAsset | 49 | 0 | Lava Glacier barrier monsters |
| BossLavaGlacierHandPositionAsset | 24 | 0 | Lava Glacier hand positions |
| BossLavaGlacierPhaseAsset | 6 | 0 | Lava Glacier phases |
| BossLavaGlacierSchedulerAsset | 15 | 0 | Lava Glacier scheduling |
| BossPCSettingAsset | 95 | 0 | boss-fight player-side settings |
| CharacterModelAsset | 223 | 0 | character model lookups |
| CharacterStatusAsset | 24 | 0 | character status presets |
| CollisionShapeAsset | 322 | 0 | collision shapes |
| ColorAsset | 197 | 0 | palette colors |
| CommonTimelineAsset | 13 | 0 | shared timelines |
| CraftCategoryAsset | 14 | 0 | crafting categories |
| CraftEventTypeAsset | 30 | 0 | crafting animation events |
| CraftInfinityTicketAsset | 23 | 0 | infinite-craft ticket recipes |
| CraftRecipeAsset | 774 | 0 | crafting recipes (product + materials) |
| CraftStationAsset | 51 | 0 | crafting stations + recipe lists |
| CreditsStaffListAsset | 1784 | 10 | credits staff lines |
| CutSceneAsset | 544 | 10 | cutscene scripts |
| CutSceneCameraAsset | 170 | 0 | cutscene camera moves |
| CutScenePreviewAsset | 17 | 0 | cutscene preview configs |
| DamageAsset | 334 | 0 | damage kinds/formulas |
| DebugTimeAsset | 19 | 0 | debug time settings |
| DefAsset | 216 | 10 | definite-article word forms |
| DelayTimeAsset | 9 | 0 | delay-time constants |
| DioramaActorAsset | 236 | 0 | diorama actor placements |
| DioramaAsset | 474 | 0 | dioramas (build areas) |
| DioramaContentsAsset | 0 | 0 | (empty) diorama contents root |
| DioramaContentsFreeCraftAsset | 721 | 0 | free-build diorama contents |
| DioramaContentsStage1Asset | 732 | 0 | chapter 1 diorama contents |
| DioramaContentsStage2Asset | 806 | 0 | chapter 2 diorama contents |
| DioramaContentsStage3Asset | 683 | 0 | chapter 3 diorama contents |
| DioramaContentsStage4Asset | 880 | 0 | chapter 4 diorama contents |
| DioramaGuideAsset | 3 | 0 | diorama guide NPCs |
| DioramaResourceAsset | 496 | 0 | diorama resource references |
| EndCreditsStaffListAsset | 752 | 10 | ending credits lines |
| EventScene1Asset | 2432 | 10 | chapter 1 event-scene commands |
| EventScene2Asset | 2325 | 10 | chapter 2 event-scene commands |
| EventScene3Asset | 2263 | 10 | chapter 3 event-scene commands |
| EventScene4Asset | 2283 | 10 | chapter 4 event-scene commands |
| EventSceneFreeAsset | 274 | 10 | free-build event scenes |
| FatalEnemyDataAsset | 16 | 0 | fatal enemy definitions |
| FigureAsset | 57 | 0 | figurine/monster figures |
| FishingAreaAsset | 79 | 0 | fishing areas |
| FishingHitItemTableAsset | 44 | 0 | fishing item results |
| FishingHitMonsterTableAsset | 44 | 0 | fishing monster results |
| FlagLevelAsset | 5 | 0 | story-flag levels |
| FootstepsAsset | 14 | 0 | footstep sounds |
| GambitActAsset | 38 | 0 | gambit actions (AI moves) |
| GambitAsset | 3323 | 0 | AI gambit rows |
| GameConfigAsset | 592 | 0 | gameplay constants |
| GimmickActionAsset | 11 | 0 | gimmick action scripts |
| GimmickTypeAsset | 43 | 0 | gimmick types |
| GolemActionAsset | 11 | 0 | friendly-golem actions |
| GolemFriendAsset | 8 | 0 | friendly golem definitions |
| GolemGridOffsetAsset | 9 | 0 | golem grid offsets |
| GolemParamAsset | 22 | 0 | golem parameters |
| GraphicsConfigAsset | 5 | 0 | graphics option constants |
| GraphicsEnvAsset | 39 | 0 | graphics environment (sky/fog) |
| GroundPopTableAsset | 109 | 0 | ground spawn tables |
| GrowupParamAsset | 13 | 0 | crop growth parameters |
| HitReactionAsset | 104 | 0 | hit reactions |
| HumanTimelineAsset | 16 | 0 | human character timelines |
| InputEffectAsset | 65 | 0 | input feedback effects |
| ItemArmorAsset | 65 | 0 | armor stats |
| ItemAsset | 1074 | 0 | items (kind, icon, name, category) |
| ItemCategoryAsset | 24 | 0 | item categories |
| ItemDescriptionTextAsset | 1173 | 10 | item descriptions |
| ItemDropMonsterAsset | 51 | 0 | item→dropping-monster map |
| ItemNameAsset | 1082 | 10 | item names + grammar forms |
| ItemUseAsset | 969 | 0 | item use effects |
| ItemWeaponAsset | 52 | 0 | weapon stats |
| LevelAreaAsset | 20 | 0 | level areas (chunks of a diorama) |
| LevelAreaResourcesAsset | 112 | 0 | level-area resource lists |
| MEAsset | 13 | 0 | musical effects |
| ModelViewerPositionAsset | 9 | 0 | model-viewer camera positions |
| MonsterActTableAsset | 137 | 0 | monster action tables |
| MonsterActTableKindAsset | 21 | 0 | monster action-table kinds |
| MonsterAnimationAsset | 46 | 0 | monster animation sets |
| MonsterAsset | 845 | 0 | monsters (stats, drops, AI) |
| MonsterDropGroupAsset | 86 | 0 | monster drop groups |
| MonsterGeneratorAsset | 14 | 0 | monster spawners |
| MonsterGroupAsset | 3681 | 0 | monster group rows |
| MonsterPopDataAsset | 277 | 0 | monster spawn data |
| MonsterPopTableAsset | 1276 | 0 | monster spawn tables |
| NightEnemyAsset | 14 | 0 | night-only enemies |
| PhysicsBoneAsset | 79 | 0 | physics bone setups |
| PlayerComboAsset | 15 | 0 | player combo attacks |
| PrecipitationParameterAsset | 15 | 0 | rain/snow parameters |
| PrivacyTextAsset | 230 | 10 | privacy-policy texts |
| PutReactionAsset | 15 | 0 | block-place reactions |
| QuestAsset | 150 | 0 | quests (owner, conditions, rewards) |
| RoomAsset | 85 | 0 | room types (required objects, bonuses) |
| RoomBonusItemIncreaseAsset | 140 | 0 | room bonus item tables |
| RoomNameAsset | 176 | 10 | room-type names + grammar forms |
| RoomObjectAsset | 506 | 0 | room-object definitions |
| RootAsset | 176 | 0 | root/reference registry rows |
| SEAsset | 599 | 0 | sound effects |
| ShareTextAsset | 14 | 10 | share-screen texts |
| SkyDoomAsset | 16 | 0 | sky dome settings |
| SoundFadeoutTimeAsset | 9 | 0 | sound fade times |
| StageAsset | 7 | 0 | stages/chapters (start items, biome map) |
| StageBGMAsset | 13 | 0 | stage music |
| StageLevelAreaAsset | 51 | 0 | stage→level-area map |
| StagePopTableAsset | 33 | 0 | stage spawn tables |
| StageResultAsset | 21 | 0 | stage result screens |
| StageStartEventAsset | 16 | 0 | stage-start events |
| StageStartEventMonsterPopAsset | 85 | 0 | stage-start monster spawns |
| StatusAlimentAsset | 98 | 0 | status ailments |
| StatusAlimentTypeAsset | 38 | 0 | status ailment types |
| TermsTextAsset | 314 | 10 | terms/glossary texts |
| TextAsset | 4240 | 10 | general UI/dialogue strings |
| TextConverterAsset | 604 | 0 | text placeholder conversion rows |
| TimelineListAsset | 715 | 0 | timeline registry |
| TipsAsset | 92 | 0 | loading-screen tips |
| TownLevelAsset | 4 | 0 | town levels |
| TownNpcAsset | 114 | 0 | town NPCs (looks, job, balloons) |
| TownNpcFurnitureActionAsset | 827 | 0 | NPC furniture interactions |
| TownNpcJobAsset | 47 | 0 | NPC jobs (weapons, icons) |
| TownNpcSearchRoomAsset | 136 | 0 | NPC room-search behavior |
| TownNpcSickAsset | 10 | 0 | NPC illnesses |
| TownNpcSickPhaseAsset | 34 | 0 | NPC illness phases (cure items) |
| TownNpcStateAsset | 61 | 0 | NPC states |
| TownNpcTalkAsset | 49 | 0 | NPC talk tables |
| TownNpcTimeScheduleAsset | 5 | 0 | NPC daily schedules |
| TownNpcToCharacterAsset | 10 | 0 | NPC→character map |
| TownPopParameterAsset | 14 | 0 | town population parameters |
| TownPopTableAsset | 24 | 0 | town spawn tables |
| TransactionTextAsset | 29 | 10 | store-transaction texts |
| TreasureAsset | 176 | 0 | treasure chests |
| TutorialAsset | 1 | 0 | tutorial root |
| UIConfigAsset | 44 | 0 | UI constants |
| UIIconListAsset | 1162 | 0 | UI icon registry |
| UIKeyAssignListAsset | 306 | 10 | key-assign UI texts |
| UITexListAsset | 345 | 0 | UI texture registry |
| VfxAsset | 445 | 0 | visual effects |
| VfxEnvAsset | 11 | 0 | environment VFX |
| WaveAsset | 70 | 0 | attack waves (quest battles) |
| WavePhaseAsset | 602 | 0 | wave phases (monster lists) |
| WeaponModelAsset | 43 | 0 | weapon models |
| WeatherAreaDataAsset | 31 | 0 | weather area data |
| WeatherAsset | 55 | 0 | weather kinds |
| WeatherTableAsset | 31 | 0 | weather tables |

`GOP_JLabelHash` is a plain-list asset (not a row table): the authoring-label id →
Japanese label text dictionary used by §3.

## Wave 9 runtime tables

Chapter-complete content tables under `pipeline/out/data/runtime/` so the engine
can load chapters 2–4 the same way as chapter 1. All three are deterministic
(no timestamps, stable ordering) and supersets of the engine's
`engine/public/assets/real/tables/{stages,quests}.json` shapes, so existing
consumers keep working unchanged.

### Files and schemas

| File | Schema |
|---|---|
| `stages.json` | `{ $source, $note, count, stages[] }`; stage entry = `id, chapter, name{ja,zh,tw,en}, hp, strength, defence, startItems[{item,count}], biomeMap, startDiorama, townDiorama, waveDiorama, waveCenter, stageStartEvent, stageResult, buddyMax, popLevels, bossPositions[{x,z}], questIds[], questCount, levelAreaIds[], stageLevelAreaIds[], dioramas[{id,label,resource,level,levelArea,biome,contents,fixed,levelPresent}], levels[], levelCount, missingLevels[], sources{field→provenance}}` |
| `quests_all.json` | `{ $source, $note, decode, count, quests[] }`; quest entry = engine `quests.json` shape (`id, name, owner, ownerName, type, prerequisites, conditionItems, conditionTownLv, completeArgs, rewardItem, rewardCount, rewardTownNpc, balloon, scenes{begin,progress,complete}{ja,en}}`) **plus** `placeholder, editorLabel, stage, manualStart, conditionTravelDoor, condition{kind,target,count,targetTable,note[,suggestedKind]}, rewards{item,count,townNpc}, startWave, afterTalkSequence, sceneIds{...}, markers{dioramas[],actors[]}` |
| `content_index.json` | `{ $source, $note, worldLevelCount, worldLevels[{name,bytes,size,nNpc,nMonster,nBgParts}], chapters{"1".."5"}{stageId,name,dioramaCount,levels[{name,present,dioramaIds}],missingLevels,questIds,levelAreaIds,stageLevelAreaIds}, unattributedLevels[{name,stageGuess,mapping}], onboarding{tutorialDiorama, stageStartEvent, rootQuests[{id,name,owner,gates,condition}], firstQuestChainHint, flagMechanics, tutorialAssetRow, tipsCount} }` |

### Provenance (joins, all table-field backed)

- Chapter = `StageAsset._key` (1..4 story, 5 free-craft, 0/6 debug/editor) per
  `GameManager$$NewGame` 0xB73E30 (spec/stages.md §1.2).
- Quests grouped by `QuestStruct._Stage`; scene texts from the per-chapter
  `EventScene{1..4,Free}Asset`(+`EN`) rows referenced by `_BeginScene/
  _ProgressScene/_CompleteScene` (spec/stages.md §4.1 — all 150 rows' scene ids
  resolve, 0 unresolved).
- Levels join `DioramaAsset._Resource → DioramaResourceAsset._FileName`,
  presence checked against `pipeline/out/world/_index.json` (490 exported DQBW
  levels). Level-area ids from `LevelAreaAsset._StageLevelAreas[stageId]`, with
  the resolved `StageLevelAreaAsset` row ids.
- Owner names from `joined/town_npc.jsonl` (10000+ keys, TownNpcAsset); balloon
  text from `BalloonAsset`(+`EN`).

### Quest condition decode (`quests_all.json:decode`)

| kind | `_QuestType` | `_CompleteArgs` | Evidence |
|---|---|---|---|
| `gather` | 4 | `[itemId, count]` | 0x677A40 case 3 latch; 15/15 args resolve as ItemAsset rows |
| `craft` | 13 | `[recipeId, count]` | 0x677A40 case 12 `IsMadeRecipe`; 21/21 args resolve as CraftRecipeAsset rows |
| `room` | 7 | `[RoomAsset id]` (0 = any room) | 0x677A40 case 6 `TownRoomManager.HasRoom`; labels match room rows |
| `room` | 9 | `[DioramaAsset id]` (`targetTable` tagged) | **deviation below** |
| `talk` | 0/1/2/3/5/6/8/10/11/12/14 | carried verbatim + per-type evidence `note` | talk-to-complete stand-in |

### Approximations and deviations (kept visible in the JSON `note` fields)

1. **type 9 target is a `DioramaAsset` id, not `RoomAsset`.** The decompiled
   completion check (0x677A40 case 8) calls
   `DioramaContentsManager.IsAchievementByDioramaId`; labels match dioramas
   (q1 部屋の復元 → diorama 38「ステージ1拠点」) and several args (308/316/419/445/505/543)
   exceed the RoomAsset key range 0..300. `kind` stays `room` for the engine
   taxonomy; `targetTable: "DioramaAsset"` carries the truth.
2. **type 1 and type 5 stay `talk`** per the decode contract, but carry
   `suggestedKind` + evidence notes: type 1 args look like RoomAsset ids
   (10/14 exact label matches, e.g. q133→room 27 温泉部屋LV2), type 5 args
   resolve 8/8 as items with a `[itemId,count]` shape and share the runtime
   check with type 4 (0x677A40 cases 3/4). Promoting both is a one-line change
   in `pipeline/data/extract_runtime.py`.
3. **Unattributed world levels** (126 of 490: `boss*`, `pub*`, `dioramaNNN`,
   extra `stage*` variants not referenced by any `DioramaAsset._Resource`) get
   `stageGuess` from the engine's `stageIdForLevel` name rule, marked
   `[unverified]` — only the `DioramaAsset._Stage` join is authoritative.
4. Quest display names: no localized quest-name table exists; `name.ja` falls
   back to the editor `_jlabel` (`editorLabel` keeps the raw value).
5. Scene text is the single `EventScene` row `_Text` (raw DQB markup `<key>/
   <pname>/<ruby>`; the runtime strips tags — same as the wave-4 tables).

### Re-run commands (exact)

```bash
cd /Users/audrey/项目/dqb-port
.venv/bin/python -I pipeline/data/extract_runtime.py    # -> pipeline/out/data/runtime/*.json
.venv/bin/python -I pipeline/data/validate_runtime.py   # gate: exits nonzero on failure
```

`validate_runtime.py` prints quests per chapter, decodable-condition count,
resolved rewards, playable levels per chapter and every dangling reference
(owners, prerequisites, scene ids, condition targets, reward items, markers,
diorama levels, level-area rows). Current status: **VALIDATION PASSED** —
150 quests (44/38/43/21 per chapter + 3 debug), 60/149 decodable conditions
(gather 15, craft 21, room 24), 107/107 rewards resolved, 58/73/89/58 levels
on disk with 0 missing, 0 dangling references.
