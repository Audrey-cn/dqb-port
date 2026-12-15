/**
 * Pointer input: pointer lock for mouse, drag-look for touch and a mouse-drag
 * fallback when pointer lock is unavailable (e.g. sandboxed iframes).
 *
 * Deltas are accumulated in CSS pixels; the player controller converts them
 * with the sensitivity from the config table.
 */
export type PointerMode = 'world' | 'dialogue' | 'menu';

export class PointerLook {
  dx = 0;
  dy = 0;
  touchDx = 0;
  touchDy = 0;
  locked = false;

  private leftClicks = 0;
  private preciseClicks = 0;
  private leftHeld = false;
  private released = false;
  /** Input-mode detection: last pointer presses by device family. */
  private touchActivity = 0;
  private mouseActivity = 0;
  takeRelease():boolean {
    const released=this.released;
    this.released=false;
    return released;
  }
  get attacking():boolean { return this.leftHeld; }
  private rightClicks = 0;
  private wheelDelta = 0;

  private canvas: HTMLCanvasElement | null = null;
  private mouseDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private touchId: number | null = null;
  private lastTouchX = 0;
  private lastTouchY = 0;

  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('pointerlockerror', this.onLockFailure);
    window.addEventListener('keydown',this.onEscape,true);
    window.addEventListener('blur',this.cancelCapture);
  }

  detach(): void {
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this.onPointerDown);
      this.canvas.removeEventListener('wheel', this.onWheel);
      this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('pointerlockerror', this.onLockFailure);
    window.removeEventListener('keydown',this.onEscape,true);
    window.removeEventListener('blur',this.cancelCapture);
    this.cancelCapture();
    this.releasing=false;
    this.canvas = null;
    this.touchId = null;
    this.mouseDragging = false;
  }

  private mode: PointerMode = 'world';
  private wanted = false;
  private pending = false;
  private generation = 0;
  private fallback = false;
  private releasing = false;
  private dragButton:0|1|2|null = null;
  private deferredClick:0|1|2|null = null;
  private travel = 0;
  private holdSeconds=0;

  /** On hosts without pointer lock, separate a resting press from dragging
   * to look. Never fire on the initial focus click or while a retry waits. */
  updateHold(dt:number):void{
    if(!this.fallback||this.pending||!this.wanted||this.mode!=='world'||
       !this.mouseDragging||this.dragButton!==0||this.travel>4)return;
    this.holdSeconds+=dt;
    if(this.holdSeconds<.1)return;
    this.leftHeld=true;
    this.dragButton=null; // the release must not enqueue another click
    this.click(0);
  }

  /** A dialogue owns advance clicks, a menu owns all its own controls.
   * Only return mouse look when the player actually used it. */
  setMode(mode: PointerMode): void {
    if (mode===this.mode) return;
    this.mode=mode;
    this.clear();
    this.pending=false;
    this.generation++;
    const owns=this.canvas && document.pointerLockElement===this.canvas;
    if (mode!=='world') {
      this.releaseLock();
    } else if (this.wanted && !this.releasing && !owns && document.hasFocus()) {
      this.requestCapture();
    }
  }

  /** Finishing the opening with a mouse click is also a play gesture. */
  resumeAfterDialogue(): void {
    if (this.mode==='dialogue' && matchMedia('(pointer: fine)').matches) this.wanted=true;
  }

  private readonly onEscape=(event:KeyboardEvent):void=>{
    if (event.code==='Escape') this.cancelCapture();
  };

  private releaseLock():void {
    this.locked=false;
    if (!this.releasing && this.canvas && document.pointerLockElement===this.canvas) {
      // The browser reports completion later, possibly after a rapid menu close.
      this.releasing=true;
      document.exitPointerLock();
    }
  }

  private readonly cancelCapture=():void=>{
    this.wanted=this.fallback=this.pending=false;
    this.generation++;
    this.clear();
    this.releaseLock();
  };

  private readonly onLockFailure=():void=>{
    if (!this.pending) return;
    this.pending=false;
    this.fallback=this.wanted && this.mode==='world';
    if (this.fallback && this.deferredClick!==null) this.click(this.deferredClick);
    this.deferredClick=null;
  };

  private requestCapture():void {
    if (!this.canvas || this.pending || this.releasing || this.mode!=='world') return;
    this.wanted=true;
    const ticket=++this.generation;
    this.pending=true;
    if (!this.canvas.requestPointerLock) return this.onLockFailure();
    try {
      const result=this.canvas.requestPointerLock();
      result?.catch(()=>{if(this.generation===ticket)this.onLockFailure();});
    } catch { this.onLockFailure(); }
  }

  clear(): void {
    this.reset();
    this.released=this.leftHeld=false;
    this.mouseDragging=false;
    this.dragButton=this.deferredClick=null;
    this.touchId = null;
    this.consumeClicks();
    this.consumeWheel();
  }

  reset(): void {
    this.dx = 0;
    this.dy = 0;
    this.touchDx = 0;
    this.touchDy = 0;
  }

  /** Queued left/right clicks for the interaction layer (edge-triggered). */
  consumeClicks(): { left: number; right: number; precise?: number } {
    const counts = { left: this.leftClicks, right: this.rightClicks, ...(this.preciseClicks?{precise:this.preciseClicks}:{}) };
    this.preciseClicks=0;
    this.leftClicks = 0;
    this.rightClicks = 0;
    return counts;
  }

  /** Consumes accumulated touch-pointer presses (input-mode switching). */
  takeTouchActivity(): boolean {
    if (this.touchActivity === 0) return false;
    this.touchActivity = 0;
    return true;
  }

  /** Consumes accumulated mouse presses (input-mode switching). */
  takeMouseActivity(): boolean {
    if (this.mouseActivity === 0) return false;
    this.mouseActivity = 0;
    return true;
  }

  /** Wheel steps since the last poll, positive = away from the user. */
  consumeWheel(): number {
    const steps = Math.sign(this.wheelDelta);
    this.wheelDelta = 0;
    return steps;
  }

  private readonly onWheel = (event: WheelEvent): void => {
    // Works with and without pointer lock; only the canvas receives it, so the
    // craft panel (a separate DOM layer) is unaffected.
    event.preventDefault();
    if (this.mode==='world') this.wheelDelta += event.deltaY;
  };

  private readonly onContextMenu = (event: Event): void => {
    // Right click places blocks; the browser menu would swallow it.
    event.preventDefault();
  };

  private readonly onPointerLockChange = (): void => {
    if (this.canvas && document.pointerLockElement===this.canvas) {
      this.pending=this.fallback=false;
      this.mouseDragging=false;
      this.dragButton=this.deferredClick=null;
      if (!this.wanted || this.mode!=='world' || this.releasing) this.releaseLock();
      else this.locked=true;
    } else if (this.releasing) {
      this.releasing=false;
      if (this.wanted && this.mode==='world' && document.hasFocus()) this.requestCapture();
    } else if (this.locked) {
      // Escape can be swallowed by the host and reported only as a lock change.
      this.cancelCapture();
    }
  };

  private click(button:number):void {
    if (button===0) this.leftClicks++;
    if (button===2) this.rightClicks++;
    if (button===1 && this.mode==='world') this.preciseClicks++;
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'touch' || event.pointerType === 'pen') this.touchActivity = Math.min(this.touchActivity + 1, 8);
    else if (event.pointerType === 'mouse') this.mouseActivity = Math.min(this.mouseActivity + 1, 8);
    if (this.mode!=='world') {
      if (this.mode==='dialogue') {
        this.click(event.button);
      }
      return;
    }
    if (event.pointerType === 'touch') {
      if (this.touchId === null) {
        this.touchId = event.pointerId;
        this.lastTouchX = event.clientX;
        this.lastTouchY = event.clientY;
        this.canvas?.setPointerCapture(event.pointerId);
      }
      return;
    }

    if (event.pointerType !== 'mouse' || this.releasing) return;
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    if(event.button===1)event.preventDefault();
    // A focus click never mines a block. On restricted hosts the cursor
    // can still look around. Retry native capture on the next real press.
    if (this.locked) {
      if(event.button===0)this.leftHeld=true;
      this.click(event.button);
      return;
    }
    // Retrying capture and playing a world action are mutually exclusive.
    this.dragButton=this.fallback && this.wanted ? event.button : null;
    this.travel=this.holdSeconds=0;
    this.mouseDragging = true;
    this.requestCapture();
    this.lastMouseX = event.clientX;
    this.lastMouseY = event.clientY;
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if(this.mode!=='world') return;
    if (event.pointerType === 'touch') {
      if (event.pointerId !== this.touchId) return;
      const x = event.clientX - this.lastTouchX;
      const y = event.clientY - this.lastTouchY;
      this.dx += x;
      this.dy += y;
      this.touchDx += x;
      this.touchDy += y;
      this.lastTouchX = event.clientX;
      this.lastTouchY = event.clientY;
      return;
    }

    if (this.locked || (this.fallback && this.wanted && !this.mouseDragging && event.target===this.canvas)) {
      this.dx += event.movementX;
      this.dy += event.movementY;
      return;
    }

    if (this.mouseDragging && (event.buttons & 7) !== 0) {
      this.travel += Math.abs(event.clientX-this.lastMouseX)+Math.abs(event.clientY-this.lastMouseY);
      this.dx += event.clientX - this.lastMouseX;
      this.dy += event.clientY - this.lastMouseY;
      this.lastMouseX = event.clientX;
      this.lastMouseY = event.clientY;
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      if (event.pointerId === this.touchId) {
        this.canvas?.releasePointerCapture(event.pointerId);
        this.touchId = null;
      }
      return;
    }
    if (event.pointerType === 'mouse') {
      if(this.leftHeld&&event.type==='pointerup'&&event.button===0)this.released=true;
      this.leftHeld=false;
      if (event.type==='pointerup' && this.dragButton===event.button &&
          this.travel<=4 && this.mode==='world' && this.wanted) {
        if (this.pending) this.deferredClick=this.dragButton;
        else if (this.fallback) this.click(this.dragButton);
      }
      this.mouseDragging=false;
      this.dragButton=null;
    }
  };
}
