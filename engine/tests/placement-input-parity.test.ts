import { afterEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../src/core/input';
import { GamepadInput } from '../src/core/input/gamepad';
import { inputMode, resetInputModeForTests } from '../src/core/input/mode';
import { PartOccupancy } from '../src/game/part-occupancy';
import { snapPlacement } from '../src/game/placement-snap';
import { PlaySession } from '../src/game/play';

const block = {id: 7, mining: {support: {dependency: 6}}};
const snow = {id:18, mining: {support: {dependency: 6}}};
const part = {key:22500, cell:{x:2,y:1,z:1}, mining:{support:{dependency:6}}};
const grass = {key:22501, cell:{x:1,y:1,z:1}, mining:{overwrite:true}};
const face = {x:4,y:4,z:0,nx:1,ny:0,nz:0,distance:2};

function setup(blockId: number, partAtHit = false, obstacle = false, furniture = obstacle) {
  const session = Object.create(PlaySession.prototype);
  const occupied = new PartOccupancy();
  if (partAtHit) occupied.register(grass as never,4,4,0,0);
  // The anchor is (5,4,0) and the other cell is (5,4,-1) only for dir 1.
  const getBlock = (x:number,y:number,z:number) => {
    if (x===4 && y===4 && z===0) return partAtHit ? 255 : blockId;
    if (obstacle && x===5 && y===4 && z===-1) return 7;
    return 0;
  };
  const item = furniture ? 1001 : 1000;
  const show = vi.fn(), placementError = vi.fn(), commitPlacement = vi.fn();
  const store = {getBlock,setBlock:vi.fn()};
  Object.defineProperty(session, 'menuOpen', {value:false});
  Object.assign(session, {
    hover: face, buildHover: face, partAtCell:occupied,
    voxels:{isLoaded:()=>true}, ghost:{hide:vi.fn(),show}, placementError, commitPlacement,
    pendingParts:new Set(), bgRenderer:{prepare:vi.fn(async()=>true)},
    inventory:{selectedSlot:{item},remove:vi.fn()},
    options:{chapter:0, store, blockTable:{get:(id:number)=>id===18 ? snow : block},
      items:{blockOf:(selected:number)=>selected===1000 ? 7 : 0, get:()=>({bgPart:part.key})},
      bgParts:{get:()=>part}, player:{position:{x:2,y:8,z:2},yaw:Math.PI/2},
      config:{playerWidth:.8,playerHeight:1.6}},
  });
  return {session,show,placementError,commitPlacement,store};
}

describe('cavity, physical hit and placement plan parity', () => {
  it('skips foreground ground-adjacent air and lands in the recessed cell', () => {
    const world = {isSolid:(x:number,y:number,z:number)=>y===0 || (y===1 && x===1 && z===3),
      isOccupied:()=>false,isPlayerCell:()=>false};
    const hit = snapPlacement({x:.5,y:1.5,z:.6},{x:0,y:0,z:1},3.5,world);
    expect(hit?.kind).toBe('hole');
    expect(hit && [hit.x+hit.nx,hit.y+hit.ny,hit.z+hit.nz]).toEqual([0,1,3]);
  });

  it('shows the same overwrite anchor used at commit for powder snow and grass', () => {
    for (const grass of [false,true]) {
      const {session,show,commitPlacement,store} = setup(18,grass);
      session.paintHighlight(false);
      expect(show).toHaveBeenCalledWith(4,4,0,'valid');
      expect(store.setBlock).not.toHaveBeenCalled();
      expect(session.inventory.remove).not.toHaveBeenCalled();
      session.placeOnce();
      expect(commitPlacement).toHaveBeenCalledExactlyOnceWith(
        1000,7,undefined,0,expect.objectContaining({anchor:{x:4,y:4,z:0}}));
      const plan = commitPlacement.mock.calls[0]![4];
      expect([...plan.clear]).toHaveLength(grass ? 1 : 0);
      expect(plan.snow).toHaveLength(grass ? 0 : 1);
    }
  });

  it('uses the whole rotated footprint and blocks both green ghost and commit', async () => {
    const {session,show,placementError,commitPlacement} = setup(7,false,true);
    expect(session.planPlacement(face,0,part,0).ok).toBe(true);
    session.paintHighlight(false);
    expect(show).toHaveBeenCalledWith(5,4,0,'invalid');
    session.placeOnce();
    expect(placementError).toHaveBeenCalledWith('这里没有足够的空间');
    expect(session.bgRenderer.prepare).not.toHaveBeenCalled();
    expect(commitPlacement).not.toHaveBeenCalled();
  });

  it('rechecks furniture aim orientation after asynchronous preparation', async () => {
    const {session,show,placementError,commitPlacement} = setup(7,false,false,true);
    let ready!: (ready: boolean) => void;
    session.bgRenderer.prepare.mockImplementation(() => new Promise<boolean>(resolve => {ready=resolve;}));
    session.paintHighlight(false);
    expect(show).toHaveBeenCalledWith(5,4,0,'valid');
    session.placeOnce();
    session.options.player.yaw = 0;
    ready(true);
    await Promise.resolve();
    expect(placementError).toHaveBeenCalledWith('放置方向已改变，请重新瞄准');
    expect(commitPlacement).not.toHaveBeenCalled();
  });

  it('precise digging targets the physical hit instead of the build ghost', () => {
    const {session} = setup(7);
    const request = vi.fn(() => true);
    session.strikes = {request};
    session.inventory.equippedToolId = 7;
    session.options.player.grounded = true;
    session.options.input = {attackHeld:false, rumble:vi.fn()};
    session.attackLevel = () => 0;
    session.buildHover = {...face, x:20};
    expect(session.attackOrDig(true)).toBe(true);
    expect(request).toHaveBeenCalledWith(7,'normal',0,true,face);
  });
});

afterEach(() => {
  resetInputModeForTests('keyboard');
  vi.unstubAllGlobals();
});

it('uses one movement/look owner during pad → touch → keyboard with residual drift', () => {
  resetInputModeForTests('gamepad');
  let tilt = .4;
  const buttons = Array.from({length:16},()=>({pressed:false}));
  vi.stubGlobal('navigator',{getGamepads:()=>[{connected:true, axes:[tilt,-tilt,tilt,0],buttons}]});
  const input = Object.create(InputManager.prototype) as InputManager;
  const keyboardActivity = vi.fn(() => false);
  const touchActivity = vi.fn(() => false).mockReturnValueOnce(true);
  buttons[7]!.pressed = true;
  const pointerActivity = vi.fn(() => false);
  Object.assign(input,{
    keyboard:{takeActivity:keyboardActivity,isDown:(code:string)=>code==='KeyA'},
    pointer:{takeTouchActivity:pointerActivity,takeMouseActivity:pointerActivity,reset:vi.fn(), dx:10,dy:4,touchDx:7,touchDy:3},
    touch:{takeActivity:touchActivity,consumeJump:vi.fn(),consumeToggle:vi.fn(),moveX:-.6,moveY:.2,attackHeld:false},
    gamepad:new GamepadInput(),
  });
  input.update(.016,true);
  expect(inputMode()).toBe('touch');
  expect(input.gamepad.axisX).toBeGreaterThan(0);
  expect(input.attackHeld).toBe(false);
  expect([input.moveX,input.moveY]).toEqual([-.6,.2]);
  const look = {x:0,y:0};
  input.takeLook(look);
  expect(look).toEqual({x:7,y:3});
  input.update(.016,true);
  expect(inputMode()).toBe('touch');
  keyboardActivity.mockReturnValueOnce(true);
  input.update(.016,true);
  expect([input.moveX,input.moveY]).toEqual([-1,0]);
  tilt = .85;
  input.update(.016,true);
  expect(inputMode()).toBe('gamepad');
  expect(input.moveX).toBeGreaterThan(.8);
  expect(input.attackHeld).toBe(false);
  buttons[7]!.pressed = false;
  input.update(.016,true);
  buttons[7]!.pressed = true;
  input.update(.016,true);
  expect(input.attackHeld).toBe(true);
});
