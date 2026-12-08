import type { Action } from '../ui/settings';

/** Bind-based keyboard/mouse input with pointer lock, plus a minimal touch layer. */
export class Input {
  private held = new Set<string>();
  private pressed = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  locked = false;
  touchActive = false;
  readonly isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  /** When set, the next key/button/wheel is delivered here (key rebinding). */
  capture: ((code: string) => void) | null = null;
  onUnlock: () => void = () => {};
  onLock: () => void = () => {};

  private stickId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  private stick = { x: 0, y: 0 };
  private lookId: number | null = null;
  private lookLast = { x: 0, y: 0 };
  private touchUI: HTMLElement | null = null;

  constructor(private canvas: HTMLCanvasElement, public binds: Record<Action, string>) {
    const press = (code: string, e: Event) => {
      if (this.capture) {
        e.preventDefault();
        const cb = this.capture;
        this.capture = null;
        cb(code);
        return;
      }
      if (!this.active) return;
      e.preventDefault();
      if (!this.held.has(code)) this.pressed.add(code);
      this.held.add(code);
    };
    addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.locked && !this.capture) return this.unlock();
      press(e.code, e);
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('mousedown', (e) => press(`Mouse${e.button}`, e));
    addEventListener('mouseup', (e) => this.held.delete(`Mouse${e.button}`));
    addEventListener('wheel', (e) => {
      const code = e.deltaY < 0 ? 'WheelUp' : 'WheelDown';
      press(code, e);
      this.held.delete(code);
    }, { passive: false });
    addEventListener('contextmenu', (e) => this.active && e.preventDefault());
    addEventListener('blur', () => this.held.clear());
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (this.locked) this.onLock();
      else {
        this.held.clear();
        this.onUnlock();
      }
    });
    if (this.isTouch) this.buildTouchUI();
  }

  get active() {
    return this.locked || this.touchActive;
  }

  async lock(fullscreen: boolean) {
    if (fullscreen && !document.fullscreenElement) {
      try {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        // Keyboard Lock lets the page receive Ctrl+W / Esc etc. while fullscreen (Chromium).
        await (navigator as unknown as { keyboard?: { lock(): Promise<void> } }).keyboard?.lock();
      } catch {
        /* not supported */
      }
    }
    try {
      await (this.canvas.requestPointerLock as (o?: object) => Promise<void>).call(this.canvas, { unadjustedMovement: true });
    } catch {
      try {
        await this.canvas.requestPointerLock();
      } catch {
        /* browser cooldown after Esc; user can click again */
      }
    }
  }

  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  down(a: Action) {
    return this.held.has(this.binds[a]);
  }

  hit(a: Action) {
    return this.pressed.has(this.binds[a]);
  }

  /** Movement axes in [-1, 1]: x = strafe right, y = forward. */
  moveAxes() {
    const x = +this.down('right') - +this.down('left') + this.stick.x;
    const y = +this.down('forward') - +this.down('back') + this.stick.y;
    return { x: Math.max(-1, Math.min(1, x)), y: Math.max(-1, Math.min(1, y)) };
  }

  endFrame() {
    this.pressed.clear();
    this.mouseDX = this.mouseDY = 0;
  }

  setTouchVisible(v: boolean) {
    if (this.touchUI) this.touchUI.style.display = v ? 'block' : 'none';
  }

  private buildTouchUI() {
    const ui = document.createElement('div');
    ui.className = 'touch-ui';
    ui.innerHTML = `<div class="touch-zone"></div><div class="stick"><div class="knob"></div></div>
      <button data-a="fire" class="tb fire">FIRE</button><button data-a="alt" class="tb alt">ALT</button>
      <button data-a="jump" class="tb jump">JUMP</button><button data-a="crouch" class="tb crouch">CRCH</button>
      <button data-a="reload" class="tb reload">R</button><button data-a="next" class="tb swap">⇄</button>
      <button data-a="pause" class="tb pause">II</button>`;
    document.body.appendChild(ui);
    this.touchUI = ui;
    ui.style.display = 'none';
    const stick = ui.querySelector('.stick') as HTMLElement;
    const knob = ui.querySelector('.knob') as HTMLElement;
    const zone = ui.querySelector('.touch-zone') as HTMLElement;
    const touches = (e: TouchEvent) => {
      e.preventDefault();
      return Array.from(e.changedTouches);
    };
    zone.addEventListener('touchstart', (e) => {
      for (const t of touches(e)) {
        if (t.clientX < innerWidth * 0.45 && this.stickId === null) {
          this.stickId = t.identifier;
          this.stickOrigin = { x: t.clientX, y: t.clientY };
          Object.assign(stick.style, { left: `${t.clientX - 60}px`, top: `${t.clientY - 60}px`, display: 'block' });
        } else if (this.lookId === null) {
          this.lookId = t.identifier;
          this.lookLast = { x: t.clientX, y: t.clientY };
        }
      }
    }, { passive: false });
    zone.addEventListener('touchmove', (e) => {
      for (const t of touches(e)) {
        if (t.identifier === this.stickId) {
          const dx = t.clientX - this.stickOrigin.x;
          const dy = t.clientY - this.stickOrigin.y;
          const len = Math.min(50, Math.hypot(dx, dy));
          const a = Math.atan2(dy, dx);
          this.stick = { x: (Math.cos(a) * len) / 50, y: (-Math.sin(a) * len) / 50 };
          knob.style.transform = `translate(${Math.cos(a) * len}px, ${Math.sin(a) * len}px)`;
        } else if (t.identifier === this.lookId) {
          this.mouseDX += (t.clientX - this.lookLast.x) * 2.5;
          this.mouseDY += (t.clientY - this.lookLast.y) * 2.5;
          this.lookLast = { x: t.clientX, y: t.clientY };
        }
      }
    }, { passive: false });
    const end = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.stickId) {
          this.stickId = null;
          this.stick = { x: 0, y: 0 };
          stick.style.display = 'none';
          knob.style.transform = '';
        } else if (t.identifier === this.lookId) this.lookId = null;
      }
    };
    zone.addEventListener('touchend', end);
    zone.addEventListener('touchcancel', end);
    for (const b of Array.from(ui.querySelectorAll<HTMLButtonElement>('.tb'))) {
      const a = b.dataset.a as Action | 'pause';
      b.addEventListener('touchstart', (e) => {
        e.preventDefault();
        if (a === 'pause') return this.onUnlock();
        this.pressed.add(this.binds[a]);
        this.held.add(this.binds[a]);
      }, { passive: false });
      b.addEventListener('touchend', (e) => {
        e.preventDefault();
        if (a !== 'pause') this.held.delete(this.binds[a]);
      });
    }
  }
}
