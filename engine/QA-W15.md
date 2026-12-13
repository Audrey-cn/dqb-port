# QA-W15 — 8-step browser runbook (chapter scenes + water pass)

Prereq: `cd engine && npm run build && npm run preview` (http://localhost:4173).

## 1. Sync + data gates

```bash
cd engine
node scripts/sync-real-assets.mjs        # writes real/tables/chapter_scenes.json + manifest entry
node scripts/verify-wave8-assets.mjs     # QA PASSED (638 entries / 67.52 MiB)
node scripts/verify-wave9-matrix.mjs     # W9 MATRIX PASSED
npm run check && npm run test             # 38 files / 312 tests
```

## 2. Chapter start scene (ch1)

Open `?chapter=1&qa=1&fresh=1`. After the loading overlay hides:

```js
dqbPlay.qaSceneState
// { kind: 'start', running: true, line: 1..10, total: 10, skippable: true, ... }
document.querySelector('.dialogue-box .dialogue-text').textContent
// "The land you see before you was once known as Cantlin."
```

The curtain is black with “CHAPTER 1 · Cantlin”, and the dialogue box is above
the curtain.

## 3. Advance the start scene

Run repeatedly (WAIT rows return `false`, so sleep ~250 ms between calls):

```js
// paste in the preview console
(async () => {
  for (let i = 0; i < 60; i++) {
    const s = dqbPlay.qaSceneState;
    if (s === null) break;
    dqbPlay.qaAdvanceScene();
    await new Promise(r => setTimeout(r, 220));
  }
  return { scene: dqbPlay.qaSceneState, curtain: document.querySelector('.chapter-curtain').style.background };
})()
```

Expect `scene: null`, `curtain: rgba(0, 0, 0, 0)`, dialogue hidden, WASD works.

## 4. Skip path

Reload `?chapter=1&qa=1&fresh=1`, wait for the scene, then:

```js
({ before: dqbPlay.qaSceneState, skipped: dqbPlay.qaSkipScene(), after: dqbPlay.qaSceneState })
```

Expect `skipped: true`, `after: null`. A canvas click or Esc takes the same path.

## 5. Farewell scene

In the same session (start scene skipped):

```js
dqbPlay.qaCompleteChapter()                  // 204 = ch1 end quest
await new Promise(r => setTimeout(r, 1600));
({ phase: dqbPlay.chapterState.phase, scene: dqbPlay.qaSceneState })
```

Expect `phase: 'farewell'`, `scene.kind: 'farewell'`, `total: 13`, speaker
“Rollo”. Advance as in step 3 (the WAIT rows return false).

## 6. Result text + recipe unlock

After the farewell reports done, wait ~1.5 s:

```js
({ phase: dqbPlay.chapterState.phase, scene: dqbPlay.qaSceneState, free: dqbPlay.qaFreeCraftRecipes })
```

Expect `phase: 'result'`, `scene.kind: 'result'`, `total: 5`, `free: 335`.
The five lines are the real StageResultAsset text (`textId` 736–740). Advance
them; the curtain reads “CHAPTER 1 COMPLETE”. After the `next` phase the URL
becomes `?chapter=2&qa=1&world=real&level=stage02_01_startpoint`.

## 7. ch4 farewell absence (data + browser)

```bash
cd engine && node scripts/inspect-w15-scenes.mjs | grep -A2 'chapter 4'
```

Expect `farewell: 12450 0 0 lines` and `farewell(null)`-style absence, i.e.
`SceneTable.farewell(4) === null` (covered by
`tests/scene.test.ts` → “parses 4 chapters…”). Browser: `?chapter=4&qa=1&fresh=1`
→ `qaCompleteChapter()` reaches fade/result without a farewell scene or toast.

## 8. Water frame diff

Open `?world=island&stage=1&qa=1&fresh=1`, wait for `dqbManager.queuedJobs === 0`.
Set the water-heavy view, hide the HUD, pause the loop after a completed frame,
then screenshot twice 100 ms apart:

```js
dqbPlayer.mode = 'fly';
dqbPlayer.teleport(11.5, 12, 25.5);
dqbPlayer.yaw = 0; dqbPlayer.pitch = -0.18;
for (const sel of ['#stats', '#hint', '#game-hud', '.chapter-curtain']) {
  const el = document.querySelector(sel); if (el) el.style.display = 'none';
}
dqbLoop.stop();               // canonical idle frame (IAB active capture races the GPU)
```

Take `water-a.png` and `water-b.png` 100 ms apart, then:

```bash
cd engine && node scripts/inspect-wave6e-framediff.mjs water-a.png water-b.png
```

Expect **changed px: 0 = 0.00 %** on the water-heavy view. Repeat on the ground
view (`dqbPlayer.mode='walk'; dqbPlayer.teleport(48.5,9,48.5); yaw=0.785398;
pitch=-0.05`) and expect 0.00 % as well. `node scripts/inspect-w15-diffbox.mjs`
prints the bbox/signed deltas if a capture is not identical.
