import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {PointerLook} from '../src/core/input/pointer';

describe('mouse capture across dialogue and host events',()=>{
  let p:PointerLook;
  const request=vi.fn(),release=vi.fn();
  const canvas=Object.assign(new EventTarget(),{requestPointerLock:request});
  const doc=Object.assign(new EventTarget(),{pointerLockElement:null as EventTarget|null,
    exitPointerLock:release,hasFocus:()=>true});
  function change(owns:boolean) {
    doc.pointerLockElement=owns?canvas:null;
    doc.dispatchEvent(new Event('pointerlockchange'));
  }
  const reject=()=>doc.dispatchEvent(new Event('pointerlockerror'));
  const down=(button=0)=>canvas.dispatchEvent(Object.assign(new Event('pointerdown'),
    {pointerType:'mouse',clientX:0,clientY:2,button}));
  const move=(x:number)=>window.dispatchEvent(Object.assign(new Event('pointermove'),
    {pointerType:'mouse',buttons:1,clientX:x,clientY:2,movementX:x,movementY:0}));
  const up=(button=0,type='pointerup')=>window.dispatchEvent(Object.assign(new Event(type),{pointerType:'mouse',button}));
  const escape=()=>window.dispatchEvent(Object.assign(new Event('keydown'),{code:'Escape'}));
  const none={left:0,right:0};
  it('separates precise mining from repeatable swings and releases on blur',()=>{
    down();up();change(true);
    expect(p.attacking).toBe(false);
    down(1);up(1);
    expect(p.consumeClicks()).toEqual({...none,precise:1});
    expect(p.attacking).toBe(false);
    down();
    expect(p.attacking).toBe(true);
    expect(p.consumeClicks()).toEqual({left:1,right:0});
    window.dispatchEvent(new Event('blur'));
    expect(p.attacking).toBe(false);
    expect(p.consumeClicks()).toEqual(none);
  });
  beforeEach(()=>{
    request.mockReset();release.mockReset();doc.pointerLockElement=null;
    vi.stubGlobal('window',new EventTarget());
    vi.stubGlobal('document',doc);
    vi.stubGlobal('matchMedia',()=>({matches:true}));
    p=new PointerLook();
    p.attach(canvas as unknown as HTMLCanvasElement);
  });
  afterEach(()=>{p.detach();vi.unstubAllGlobals();});

  it('consumes advance in the dialogue, then reacquires without an attack',()=>{
    down();change(true);up();move(42);expect(p.dx).toBe(42);
    p.setMode('dialogue');expect(release).toHaveBeenCalledOnce();
    change(false);down();up();expect(p.consumeClicks()).toEqual({left:1,right:0});
    down();p.setMode('world');up();
    expect(request).toHaveBeenCalledTimes(2);
    change(true);move(10);
    expect(p.dx).toBe(10);expect(p.consumeClicks()).toEqual(none);
  });
  it('awaits the browser exit event even if the menu closes before it',()=>{
    down();change(true);up();
    p.setMode('menu');p.setMode('world');move(30);
    expect(p.dx).toBe(0);expect(request).toHaveBeenCalledOnce();
    change(false);expect(request).toHaveBeenCalledTimes(2);
    change(true);expect(p.locked).toBe(true);
  });
  it.each(['escape','blur','native'])('does not relock or fire after %s',cause=>{
    down();change(true);up();
    if(cause==='escape') escape();
    if(cause==='blur') window.dispatchEvent(new Event('blur'));
    if(cause==='native') change(false);
    move(60);expect(p.dx).toBe(0);
    if(cause!=='native') {down();up();change(false);}
    p.setMode('menu');p.setMode('world');
    expect(request).toHaveBeenCalledOnce();expect(p.consumeClicks()).toEqual(none);
  });
  it.each([0,2])('keeps the successful retry gesture separate from button %s actions',button=>{
    p.setMode('dialogue');p.resumeAfterDialogue();p.setMode('world');reject();
    down(button);change(true);move(80);up(button);
    expect(p.consumeClicks()).toEqual(none);
    down(button);up(button);
    expect(p.consumeClicks()).toEqual(button===0?{left:1,right:0}:{left:0,right:1});
  });
  it('charges on a stationary fallback hold without a second attack on release',()=>{
    down();reject();p.updateHold(.5);up();
    expect(p.consumeClicks()).toEqual(none);
    down();p.updateHold(.2);
    expect(p.attacking).toBe(false);
    reject();p.updateHold(.14);p.updateHold(.5);
    expect(p.attacking).toBe(true);
    expect(p.consumeClicks()).toEqual({left:1,right:0});
    up();
    expect(p.takeRelease()).toBe(true);
    expect(p.takeRelease()).toBe(false);
    expect(p.consumeClicks()).toEqual(none);
    down();reject();move(9);p.updateHold(.6);up();
    expect(p.attacking).toBe(false);
    expect(p.consumeClicks()).toEqual(none);
  });
  it('treats a delayed rejection as one fallback click, ignores drags and cancelled gestures',()=>{
    down();reject();up();expect(p.consumeClicks()).toEqual(none);
    down();up();expect(p.consumeClicks()).toEqual(none);
    reject();expect(p.consumeClicks()).toEqual({left:1,right:0});
    down();move(9);up();reject();expect(p.consumeClicks()).toEqual(none);
    down();reject();up(0,'pointercancel');expect(p.consumeClicks()).toEqual(none);
    down(2);reject();up(2);expect(p.consumeClicks()).toEqual({left:0,right:1});
  });
  it('cancels a late successful request after Esc, and discards modal clicks',()=>{
    down();escape();change(true);expect(p.locked).toBe(false);
    expect(release).toHaveBeenCalledOnce();change(false);
    p.setMode('menu');down();up();p.setMode('world');
    expect(request).toHaveBeenCalledOnce();expect(p.consumeClicks()).toEqual(none);
  });
});
