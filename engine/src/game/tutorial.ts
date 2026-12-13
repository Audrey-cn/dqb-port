/**
 * Chapter 1. DioramaTutorialModule.ProcessSequence (RVA 0x514DE0).
 * A checkpoint is the NEXT EventScene entry. Its preceding condition can
 * be rechecked from inventory, position and equipped slot after a reload.
 */
import { doorAccessAllowed } from './door-motion';
import type { SpawnMarker } from '../world/sources';
import { hint as H, pressHint, type ActionId } from '../ui/hints';
import { inputMode } from '../core/input/mode';

export const TUTORIAL_LEVEL = 'stage01_01_tutorial01';
export const TUTORIAL_ENTRIES = [
  14011, 14051, 14065, 14072, 14078, 14082, 14095,
  14113, 14117, 14125, 14143, 14160, 14165, 14168, 14201,
] as const;

export function nextTutorialEntry(entry: number): number {
  const index = TUTORIAL_ENTRIES.findIndex(id => id === entry);
  return index < 0 ? 0 : TUTORIAL_ENTRIES[index + 1] ?? 0;
}

/** Undefined is an existing pre-tutorial save. Never force it through the
 * cave. A new character starts only when startChapterIntro is requested. */
export function resumeTutorial(chapter: number, level: string | null, entry?: number): number {
  if (chapter !== 1 || level !== TUTORIAL_LEVEL) return 0;
  return TUTORIAL_ENTRIES.find(id => id === entry) ?? 0;
}

type Point = { x: number; y: number; z: number };
type Bag = { count(id: number): number; equippedToolId:number };

/** Repair inconsistent checkpoints with the existing pickup marker / craft.
 * In particular the marker remains usable after both physical twigs are gone.
 * Never grant a finished weapon or undo an already successful craft. */
export function reachableTutorial(entry: number, bag: Pick<Bag, 'count'>): number {
  if ((entry === 14143 || entry === 14125) && !bag.count(310)) {
    return bag.count(438) ? 14125 : 14117;
  }
  if (entry === 14082 && !bag.count(1) && bag.count(406) < 3) return 14072;
  return entry;
}

export function markerPoint(markers: readonly SpawnMarker[], id: number): Point | null {
  const m = markers.find((m) => m.kind === 'npc' && m.id === id);
  // DioramaTutorialModule.GetGeneralPos (0x513590) centres the workbench.
  if (m && id === 10) {
    const turn=(m.turn??0)&3;
    return {x:m.x+Number(turn<2),y:m.y+.5,z:m.z+Number(turn===1||turn===2)};
  }
  return m ? { x: m.x + 0.5, y: m.y, z: m.z + 0.5 } : null;
}

export function inRange(p: Point, target: Point | null, reach: number): boolean {
  return !!target && Math.hypot(target.x - p.x, target.y - p.y, target.z - p.z) <= reach;
}

/** Only the three collection instructions have a running stock target. */
export function tutorialNeed(entry:number, item:number):number|undefined {
  if (entry === 14072 && item === 406) return 3;
  if (entry === 14117 && item === 438) return 1;
  if (entry === 14160 && item === 1001) return 5;
  return undefined;
}

export function tutorialReady(entry: number, walked: number, bag: Bag, atExit: boolean): boolean {
  switch (entry) {
    case 14051: return walked >= 20; // TutorialAsset._MoveDistance
    case 14072: return bag.count(406) >= 3;
    case 14082: return bag.count(1) >= 1;
    case 14095: return bag.count(1) === 0;
    case 14117: return bag.count(438) >= 1;
    case 14125: return bag.count(310) >= 1;
    case 14143: return bag.equippedToolId === 310;
    case 14160: return bag.count(1001) >= 5;
    case 14168: return atExit;
    default: return entry > 0;
  }
}

/** The guide is a desktop adaptation of the original touch tutorial. */
export function tutorialHint(entry: number, walked: number, bag: Bag): string {
  const p = (action: ActionId) => pressHint(action);
  switch (entry) {
    case 14051: {
      const mode = inputMode();
      const move = mode === 'touch' ? '左下摇杆' : mode === 'gamepad' ? '左摇杆' : 'WASD';
      return move + ' 移动　' + Math.min(20, Math.floor(walked)) +
        ' / 20　楼梯直走即可　' + H('jump');
    }
    case 14072: return '走到标记处捡起白色花瓣　持有 ' + bag.count(406) + ' / 需 3';
    case 14082: return '到树墩旁' + p('interact') + '制作疗伤药膏';
    case 14095: return p('place') + '使用疗伤药膏';
    case 14117: return '走到标记处捡起粗树枝　持有 ' + bag.count(438) + ' / 需 1';
    case 14125: return '到树墩旁' + p('interact') + '制作柏木棍';
    case 14143: return H('equip') + '装备柏木棍，也可打开装备栏';
    case 14160: return H('attack') + '挖取土　持有 ' + bag.count(1001) + ' / 需 5';
    case 14168: return H('place') + '放土搭台阶，沿标记前往洞口';
    default: return '';
  }
}

/** CH embeds Japanese item keys and <button(Item)> controller tokens.
 * Use the desktop bindings that actually complete each instruction. */
export function desktopTutorialText(id: number, text: string): string {
  if (id < 14011 || id > 14225) return text;
  const names: Record<string, string> = {
    'きずぐすり': '疗伤药膏', '白い花びら': '白色花瓣', 'きりかぶ': '树墩工作台',
    'ふとい枝': '粗树枝', 'ひのきのぼう': '柏木棍', '希望のはた': '希望旗帜',
  };
  return text.replace(/【([^】]+)】/g, (s, key: string) => names[key] ? '【' + names[key] + '】' : s)
    .replace('{Item}按钮', id === 14162 ? pressHint('place') : pressHint('interact'));
}

export function directionHint(player: Point, yaw: number, target: Point): string {
  const dx = target.x - player.x;
  const dz = target.z - player.z;
  const delta = yaw - Math.atan2(-dx, -dz);
  const angle = Math.round(delta * 4 / Math.PI);
  const arrow = '↑↗→↘↓↙←↖'[(angle % 8 + 8) % 8];
  const dy = target.y - player.y;
  const altitude = dy > 1 ? ' 上方' : dy < -1 ? ' 下方' : '';
  return arrow + ' ' + Math.ceil(Math.hypot(dx, dy, dz)) + ' 格' + altitude;
}

/** DoorGimmick tests the DioramaTutorialModule state, not the EventScene
 * key. During the only controllable escape phase (14168 pending), the
 * native guide is already at SEQ_GUIDE_MARKER..SEQ_WAIT_LEAVE (53..62).
 * All earlier controllable checkpoints are below 53. */
export function tutorialDoorAllowed(entry:number,locked:boolean):boolean {
  if (!entry || entry===14201) return doorAccessAllowed(locked);
  return entry===14168 && doorAccessAllowed(locked,62);
}

/** GameSequence.OnTutorialEnd -> SetPlayerPos(7,8). */
export function tutorialLanding(markers:readonly SpawnMarker[]){
  const m=markers.find(m=>m.kind==='npc'&&m.id===8);
  return m ? {x:m.x+.5,y:m.y,z:m.z+.5,yaw:(m.dir&3)*Math.PI/2} : null;
}

export function exitInstruction(needsStep:boolean,gate:'closed'|'open'|null):string {
  if (gate==='closed') return '对准牢门向前走，或' + pressHint('interact') + '开门';
  if (gate==='open') return '穿过牢门，走出洞穴';
  return needsStep?pressHint('place') + '放土搭台阶，沿标记前往洞口':'沿标记前往洞口，穿过牢门';
}
