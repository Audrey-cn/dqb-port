import { existsSync, readFileSync } from 'node:fs';
import { expect, describe, it } from 'vitest';
import { parseChapterScenes, ScenePlayer } from '../src/game/scene';
import { parseCutScenes } from '../src/game/cutscene';
import { withChinese } from '../src/game/chinese';
import { Inventory } from '../src/game/inventory';
import { parseItemTable } from '../src/game/items';
import { parseDioramaWorld, dioramaIndex } from '../src/assets/world-format';
import {
  desktopTutorialText, directionHint, inRange, markerPoint, nextTutorialEntry, resumeTutorial,
  tutorialHint, tutorialReady, TUTORIAL_ENTRIES, TUTORIAL_LEVEL,
} from '../src/game/tutorial';
import { resetInputModeForTests, setInputMode } from '../src/core/input/mode';

describe('tutorial gates', () => {
  it('explains continuous stairs and both equipment controls in the desktop prompts', () => {
    const bag = new Inventory();
    expect(tutorialHint(14051, 3, bag)).toMatch(/WASD.*3 .*20.*楼梯.*直走.*跳跃 空格/);
    expect(tutorialHint(14143, 0, bag)).toMatch(/装备 G.*柏木棍.*装备栏/);
  });
  it('renders touch prompts without any keyboard letters', () => {
    const bag = new Inventory();
    setInputMode('touch');
    try {
      for (const entry of TUTORIAL_ENTRIES) {
        expect(tutorialHint(entry, 3, bag)).not.toMatch(/[A-Za-z]/);
      }
      expect(tutorialHint(14082, 0, bag)).toBe('到树墩旁点交谈制作疗伤药膏');
    } finally {
      resetInputModeForTests('keyboard');
    }
  });
  it('resumes the next event only in the first chapter cave, preserving pre-tutorial saves', () => {
    expect(resumeTutorial(1, TUTORIAL_LEVEL)).toBe(0);
    expect(resumeTutorial(1, TUTORIAL_LEVEL, 0)).toBe(0);
    expect(resumeTutorial(1, TUTORIAL_LEVEL, 999)).toBe(0);
    expect(resumeTutorial(1, TUTORIAL_LEVEL, 14082)).toBe(14082);
    expect(resumeTutorial(1, 'stage01_01_refugees01', 14082)).toBe(0);
    expect(resumeTutorial(2, TUTORIAL_LEVEL, 14082)).toBe(0);
    expect(TUTORIAL_ENTRIES.map(nextTutorialEntry)).toEqual([...TUTORIAL_ENTRIES.slice(1), 0]);
  });

  it('requires movement, three petals, cream use, branch, stick, equipping, earth and exit', () => {
    const bag = new Inventory();
    const gear = bag.loadEquipment(parseItemTable({items:[{
      id:310,category:4,kind:1,sort:4000,use:1001,block:0,bgPart:0,
      equipment:{slot:0,attack:1,defence:0,hp:0,weapon:1,male:0,female:0,effect:0,cursed:false},
    }]}));
    const ready = (entry: number) => tutorialReady(entry, 0, bag, false);
    expect(ready(14051)).toBe(false);
    expect(tutorialReady(14051, 20, bag, false)).toBe(true);
    bag.add(355, 1);
    bag.add(406, 2);
    expect(ready(14072)).toBe(false);
    bag.add(406, 1);
    expect(ready(14072)).toBe(true);
    expect(ready(14082)).toBe(false);
    bag.remove(406, 3);
    bag.add(1, 1);
    expect(ready(14082)).toBe(true);
    expect(ready(14095)).toBe(false);
    bag.remove(1, 1);
    expect(ready(14095)).toBe(true);
    expect(ready(14117)).toBe(false);
    bag.add(438, 1);
    expect(ready(14117)).toBe(true);
    expect(ready(14125)).toBe(false);
    bag.remove(438, 1);
    bag.add(310, 1);
    expect(ready(14125)).toBe(true);
    expect(ready(14143)).toBe(false);
    bag.select(1);
    expect(bag.selectedSlot?.item).toBe(310);
    expect(ready(14143)).toBe(false);
    expect(gear.equip(310)).toBe(true);
    bag.select(0);
    expect(ready(14143)).toBe(true);
    bag.add(1001, 4);
    expect(ready(14160)).toBe(false);
    bag.add(1001, 1);
    expect(ready(14160)).toBe(true);
    expect(ready(14168)).toBe(false);
    expect(tutorialReady(14168, 20, bag, true)).toBe(true);
  });

  it('does not trigger the exit directly below the surface and distinguishes BGParts from markers', () => {
    const exit = markerPoint([
      { kind:'bgpart', id:7, dir:0, x:1, y:1, z:1 },
      { kind:'npc', id:7, dir:0, x:5, y:18, z:7 },
    ], 7)!;
    expect(exit).toEqual({ x:5.5, y:18, z:7.5 });
    expect(inRange({ ...exit, y:5 }, exit, 1.2)).toBe(false);
    expect(inRange({ ...exit, x:6 }, exit, 1.2)).toBe(true);
    expect(directionHint({ ...exit, x:2 }, 0, exit)).toContain('→');
    expect(directionHint({ ...exit, z:12 }, 0, exit)).toContain('↑');
  });
});

const base = 'public/assets/real/tables/';
const cave = 'public/assets/real/world/stage01_01_tutorial01.blocks.bin';

it.skipIf(!existsSync(cave))('connects the tomb, pickup, workbench and exit by two one-block steps on the original map', () => {
  const data = Uint8Array.from(readFileSync(cave));
  const level = parseDioramaWorld(data.buffer);
  const { cells, sizeX, sizeY, sizeZ } = level;
  const index = (x: number, y: number, z: number) => dioramaIndex(x, y, z, sizeX, sizeZ);
  const npc = (id: number) => level.npcs.find(m => m.id === id)!;
  const indexAt = (id: number) => {
    const p = npc(id);
    return index(p.x, p.y, p.z);
  };
  const solid = (x: number, y: number, z: number) => {
    const cell = cells[index(x, y, z)];
    return cell !== 0 && cell !== 255;
  };
  // Check voxel clearance for a 1.8-block player and jumps of one block.
  // This establishes the geometry, not a recording of physical input.
  function canWalk() {
    const queue = [npc(9)];
    const seen = new Set([indexAt(9)]);
    for (const { x, y, z } of queue) {
      for (const [nx, nz] of [[x-1,z], [x+1,z], [x,z-1], [x,z+1]]) {
        if (nx < 0 || nx >= sizeX || nz < 0 || nz >= sizeZ) continue;
        for (const ny of [y, y+1, y-1]) {
          if (ny < 1 || ny+1 >= sizeY || seen.has(index(nx,ny,nz))) continue;
          if (!solid(nx,ny-1,nz) || solid(nx,ny,nz) || solid(nx,ny+1,nz)) continue;
          if (ny > y && solid(x,y+2,z)) continue;
          if (ny < y && solid(nx,ny+2,nz)) continue;
          seen.add(index(nx,ny,nz));
          queue.push({ x:nx, y:ny, z:nz, dir:0, id:0 });
        }
      }
    }
    return (id: number) => seen.has(indexAt(id));
  }
  const initial = canWalk();
  expect(initial(4)).toBe(true);
  expect(initial(10)).toBe(true);
  expect(initial(7)).toBe(false);
  for (const id of [5, 6]) {
    expect(cells[indexAt(id)]).toBe(0);
    cells[indexAt(id)] = 2;
  }
  expect(canWalk()(7)).toBe(true);
});

describe.skipIf(!existsSync(base + 'chapter_scenes.json'))('first game sequence', () => {
  const read = (name: string) => withChinese(JSON.parse(readFileSync(base + name + '.json', 'utf8')), true);
  it('calls the original throne-room flashback before waking up in the cave', () => {
    const chapters = parseChapterScenes(read('chapter_scenes'));
    const intro = chapters.tutorial(14011)!;
    const cut = parseCutScenes(read('cutscene_scenes')).script(1)!;
    expect(cut.dioramaId).toBe(40);
    expect(cut.lines.map(l => l.id)).toEqual([9,10,11,14,15,16,19,20,21,22,24]);
    expect(cut.lines[0].text).toContain('龙王');
    expect(cut.steps).toContainEqual({ kind:'cameraControl', base:24 });
    expect(cut.steps).toContainEqual(expect.objectContaining({ kind:'timeline', actorId:166, clipId:588 }));
    expect(intro.cameraShots).toEqual([]);
    // Row 14011 CAMERA_LOCK is implicit while gameplay input is suspended.
    expect(intro.steps[1]).toEqual({ kind:'cutscene', id:1 });
    expect(intro.steps[2]).toMatchObject({ kind:'se', id:133, cueName:'se_evbg_cave' });
    const fired: number[] = [];
    const outer = new ScenePlayer(intro, {
      onCutscene: (id) => { outer.hold(); fired.push(id); },
      onLine: (line) => fired.push(line.id),
    });
    outer.start();
    expect(outer.blocked).toBe(true);
    const flashback = new ScenePlayer(cut, { onDone: () => outer.resume() });
    flashback.start();
    expect(flashback.skip()).toBe(true);
    for (let i = 0; i < 20 && !outer.currentLine; i++) outer.tick(5);
    expect(fired).toEqual([1, 14022]);
    expect(outer.currentLine?.text).toContain('你醒来了吗');
    expect(outer.skip()).toBe(true);
    expect(outer.running).toBe(false);
  });

  it('retains all fourteen tutorial scripts and defers 14201 to after escape', () => {
    const chapters = parseChapterScenes(read('chapter_scenes'));
    const lines = TUTORIAL_ENTRIES.slice(0, -1).flatMap(id => chapters.tutorial(id)!.lines);
    expect(lines).toHaveLength(68);
    expect(lines.at(-1)?.id).toBe(14190);
    for (const line of lines) {
      const text = desktopTutorialText(line.id, line.text);
      expect(text).not.toMatch(/\{Item\}|[ぁ-んァ-ヶ]/);
    }
    expect(chapters.start(1)?.id).toBe(14201);
    expect(chapters.tutorial(14201)).toBeNull();
  });
});
