const PREVENT_DEFAULT = new Set([
  'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

/**
 * 键盘、鼠标与指针锁定输入层（不包含任何游戏规则）。
 * - 键盘：WASD / Space / KeyR / Escape；按下沿保存在 pressed 中，由游戏按物理步消费。
 * - 鼠标：指针锁定时读 movementX/Y；未锁定时允许按住右键拖动作为后备环视。
 * - callbacks 由主循环注入：onPointerLockChange / onPointerLockError / onBlur / onFocus / onVisibilityHidden。
 */
export class InputController {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressed = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.pointerLocked = false;
    this.dragging = false;
    this.lastDragX = 0;
    this.lastDragY = 0;
    this.callbacks = {};
    this._onKeyDown = (event) => {
      const code = event.code;
      if (PREVENT_DEFAULT.has(code)) event.preventDefault();
      if (!event.repeat) {
        this.pressed.add(code);
        this.keys.add(code);
      }
    };
    this._onKeyUp = (event) => {
      this.keys.delete(event.code);
    };
    this._onMouseMove = (event) => {
      if (this.pointerLocked) {
        const mx = Number.isFinite(event.movementX) ? event.movementX : 0;
        const my = Number.isFinite(event.movementY) ? event.movementY : 0;
        // 某些浏览器在刚锁定时会抛出异常大的 movement 值；过滤明显的离群值。
        if (Math.abs(mx) < 600) this.mouseDX += mx;
        if (Math.abs(my) < 600) this.mouseDY += my;
      } else if (this.dragging) {
        this.mouseDX += event.clientX - this.lastDragX;
        this.mouseDY += event.clientY - this.lastDragY;
        this.lastDragX = event.clientX;
        this.lastDragY = event.clientY;
      }
    };
    this._onMouseDown = (event) => {
      if (event.button === 2 && !this.pointerLocked) {
        this.dragging = true;
        this.lastDragX = event.clientX;
        this.lastDragY = event.clientY;
        event.preventDefault();
      } else if (event.button === 0 && !this.pointerLocked) {
        // 点击画布只负责重新请求锁定；是否接受由浏览器的 pointer lock 策略决定。
        this.callbacks.onCanvasClick?.();
      }
    };
    this._onMouseUp = (event) => {
      if (event.button === 2) this.dragging = false;
    };
    this._onContextMenu = (event) => event.preventDefault();
    this._onBlur = () => {
      this.dragging = false;
      this.clear();
      this.callbacks.onBlur?.();
    };
    this._onFocus = () => {
      this.callbacks.onFocus?.();
    };
    this._onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        this.dragging = false;
        this.clear();
        this.callbacks.onVisibilityHidden?.();
      } else {
        this.callbacks.onVisibilityVisible?.();
      }
    };
    this._onPointerLockChange = () => {
      const locked = document.pointerLockElement === this.canvas;
      const changed = locked !== this.pointerLocked;
      this.pointerLocked = locked;
      if (!locked) {
        this.mouseDX = 0;
        this.mouseDY = 0;
      }
      if (changed) this.callbacks.onPointerLockChange?.(locked);
    };
    this._onPointerLockError = () => {
      this.callbacks.onPointerLockError?.();
    };
    this._bound = false;
  }

  bind() {
    if (this._bound) return;
    this._bound = true;
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('blur', this._onBlur);
    window.addEventListener('focus', this._onFocus);
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    document.addEventListener('pointerlockchange', this._onPointerLockChange);
    document.addEventListener('pointerlockerror', this._onPointerLockError);
    this.canvas.addEventListener('mousedown', this._onMouseDown);
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
  }

  destroy() {
    if (!this._bound) return;
    this._bound = false;
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('focus', this._onFocus);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    document.removeEventListener('pointerlockchange', this._onPointerLockChange);
    document.removeEventListener('pointerlockerror', this._onPointerLockError);
    this.canvas.removeEventListener('mousedown', this._onMouseDown);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
  }

  isDown(code) {
    return this.keys.has(code);
  }

  /** 读取并清除某键的按下沿。 */
  consumePressed(code) {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }

  consumeMouseDelta() {
    const delta = { dx: this.mouseDX, dy: this.mouseDY };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return delta;
  }

  /** 暂停/切换界面时清掉残留键与鼠标增量，避免恢复后“幽灵移动”。 */
  clear() {
    this.keys.clear();
    this.pressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.dragging = false;
  }

  requestPointerLock() {
    if (document.pointerLockElement === this.canvas) return;
    try {
      const result = this.canvas.requestPointerLock();
      if (result && typeof result.catch === 'function') {
        result.catch(() => this.callbacks.onPointerLockError?.());
      }
    } catch {
      this.callbacks.onPointerLockError?.();
    }
  }

  exitPointerLock() {
    if (document.pointerLockElement === this.canvas) {
      try { document.exitPointerLock(); } catch { /* 忽略：浏览器已释放锁 */ }
    }
  }
}
