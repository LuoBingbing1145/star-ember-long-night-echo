/**
 * 《星烬：长夜回响》M1 核心手感白盒 · 界面覆盖层控制器
 *
 * 这个模块只负责覆盖层的显示状态、文案与轻量动效，不包含渲染、
 * 游戏循环或物理逻辑。所有元素都由构造函数从 root 绑定。
 */

const DEFAULT_MAX_FEATHERS = 3;
const DEFAULT_TOAST_DURATION = 2600;
const TOAST_TONES = ['default', 'warm', 'notice'];

const FEATHER_INNER = [
  '<path class="feather__vane" d="M23 2.8C14.5 7.4 6.6 16.8 7.3 26.4c.4 5.4 5.1 8.4 9.9 7.2 6.6-1.7 10.8-10 10.2-17.6C27 10.6 24.7 5.8 23 2.8Z"/>',
  '<path class="feather__shaft" d="M12.3 39c.8-6.6 2.8-13.2 6.6-19.9 2.4-4.3 3.7-9.6 4.1-16"/>',
  '<path class="feather__barb" d="M13.5 31.2c-2.3-2-4.1-4.4-5.1-7M15.7 25.6c-3.1-2.5-4.9-5.4-5.8-8.4M18.6 19.5c-2.9-2.7-4.4-5.7-4.7-8.7M20.8 13.4c-1.8-2.1-3-4.5-3.6-6.8M14.6 27.2c3.6-1.4 7.6-3.8 10.4-6.8M18.2 20.8c2.8-1.8 5.4-4.3 7.6-7"/>',
].join('');

function normalizeTone(tone) {
  if (typeof tone !== 'string') return 'default';
  const value = tone.trim().toLowerCase();
  return TOAST_TONES.includes(value) ? value : 'default';
}

export class OverlayUI {
  #root;
  #els;
  #labels;
  #handlers;
  #listeners = [];
  #toastTimer = null;
  #toastTone = 'default';
  #pointerLocked = false;
  #destroyed = false;

  /**
   * @param {Document|HTMLElement} [root=document] 提供 getElementById / querySelector 的根节点。
   */
  constructor(root = document) {
    if (!root || typeof root.getElementById !== 'function' || typeof root.querySelector !== 'function') {
      throw new TypeError('OverlayUI 需要一个有效的 root（默认为 document）。');
    }
    this.#root = root;

    const byId = (id) => root.getElementById(id);
    const els = {
      boot: byId('boot-screen'),
      bootError: byId('boot-error'),
      fallback: byId('webgl-fallback'),
      fallbackDetail: byId('fallback-detail'),
      fallbackDetailBox: byId('fallback-detail-box'),
      menu: byId('screen-menu'),
      start: byId('btn-start'),
      cont: byId('btn-continue'),
      saveHint: byId('menu-save-hint'),
      pause: byId('screen-pause'),
      pauseReason: byId('pause-reason'),
      resume: byId('btn-resume'),
      returnBtn: byId('btn-return'),
      hud: byId('hud'),
      feathers: byId('hud-feathers'),
      featherCount: byId('hud-feather-count'),
      station: byId('hud-station'),
      goal: byId('hud-goal'),
      toast: byId('toast'),
      toastText: null,
      pointerHint: byId('pointer-hint'),
      fade: byId('fade'),
    };
    els.toastText = els.toast?.querySelector('.toast__text') ?? null;
    this.#els = els;

    // 按钮内部的可更新文案节点；若 DOM 被精简，则回退到按钮自身。
    this.#labels = {
      start: els.start?.querySelector('.btn__label') ?? els.start ?? null,
      cont: els.cont?.querySelector('.btn__label') ?? els.cont ?? null,
      resume: els.resume?.querySelector('.btn__label') ?? els.resume ?? null,
      returnBtn: els.returnBtn?.querySelector('.btn__label') ?? els.returnBtn ?? null,
    };

    // 点击监听只绑定一次；on* 方法仅替换回调，不会重复注册监听器。
    const handlers = { start: null, continue: null, resume: null, return: null };
    this.#handlers = handlers;
    const bindClick = (button, key) => {
      if (!button || typeof button.addEventListener !== 'function') return;
      const listener = () => {
        const callback = handlers[key];
        if (typeof callback === 'function') callback();
      };
      button.addEventListener('click', listener);
      this.#listeners.push([button, listener]);
    };
    bindClick(els.start, 'start');
    bindClick(els.cont, 'continue');
    bindClick(els.resume, 'resume');
    bindClick(els.returnBtn, 'return');

    // 以 HTML 中现有的光羽为基线同步无障碍标签与计数。
    if (els.feathers) {
      const nodes = els.feathers.querySelectorAll('.feather');
      const initialMax = nodes.length || DEFAULT_MAX_FEATHERS;
      const initialCount = nodes.length
        ? els.feathers.querySelectorAll('.feather.active').length
        : DEFAULT_MAX_FEATHERS;
      this.setFeathers(initialCount, initialMax);
    }

    this.#syncInert();
  }

  /* ───────────────────────── 回调注册 ───────────────────────── */

  onStartNew(handler) {
    this.#setHandler('start', handler);
    return this;
  }

  onContinue(handler) {
    this.#setHandler('continue', handler);
    return this;
  }

  onResume(handler) {
    this.#setHandler('resume', handler);
    return this;
  }

  onReturn(handler) {
    this.#setHandler('return', handler);
    return this;
  }

  /* ───────────────────────── 主界面切换 ───────────────────────── */

  /** 显示唤醒画面，并复位上一次的启动错误。 */
  showBoot() {
    const { boot, bootError, menu, pause } = this.#els;
    this.#blurWithin([menu, pause]);
    this.#pointerLocked = false;
    if (boot) {
      boot.hidden = false;
      boot.classList.remove('has-error');
    }
    if (bootError) {
      bootError.hidden = true;
      bootError.textContent = '';
    }
    this.#syncInert();
    this.#syncPointerHint();
  }

  /** 仅隐藏唤醒画面，露出其下已存在的主菜单或场景。 */
  hideBoot() {
    const { boot } = this.#els;
    if (boot) boot.hidden = true;
    this.#syncInert();
    this.#syncPointerHint();
  }

  /**
   * 在唤醒画面内展示初始化失败信息。
   * @param {string} message 原始错误摘要；会与友好提示一起以纯文本写入 #boot-error。
   */
  showBootError(message) {
    const { boot, bootError } = this.#els;
    const detail = message == null ? '' : String(message).trim();
    const friendly =
      '星火未能点亮，旅程暂时无法开始。请刷新页面重试；若仍无回应，请确认浏览器已开启硬件加速，或换用桌面版 Chrome / Edge。';
    if (boot) {
      boot.hidden = false;
      boot.classList.add('has-error');
    }
    if (bootError) {
      bootError.textContent = detail ? friendly + '\n错误信息：' + detail : friendly;
      bootError.hidden = false;
    }
    this.#syncInert();
    this.#syncPointerHint();
  }

  /**
   * 展示 WebGL2 不可用的友好说明。
   * @param {string} [detail=''] 附带的排查细节，写入 #fallback-detail。
   */
  showFallback(detail = '') {
    const { boot, fallback, fallbackDetail, fallbackDetailBox, menu, pause, hud } = this.#els;
    const text = detail == null ? '' : String(detail);
    this.#blurWithin([menu, pause]);
    this.#pointerLocked = false;
    if (boot) boot.hidden = true;
    if (menu) menu.hidden = true;
    if (pause) pause.hidden = true;
    if (hud) hud.hidden = true;
    if (fallback) fallback.hidden = false;
    if (fallbackDetail) fallbackDetail.textContent = text;
    if (fallbackDetailBox) fallbackDetailBox.hidden = text.trim() === '';
    this.#hideTransient();
    this.#syncInert();
  }

  /**
   * 展示主菜单，并根据存档状态更新按钮、提示与主次层级。
   * @param {{ hasSave?: boolean, checkpointName?: string, completed?: boolean }} [options]
   */
  showMenu({ hasSave = false, checkpointName = '', completed = false } = {}) {
    const { boot, fallback, menu, pause, hud, start, cont, saveHint } = this.#els;
    const save = Boolean(hasSave);
    const finished = Boolean(completed);
    const cp = checkpointName == null ? '' : String(checkpointName).trim();
    const active = this.#root.activeElement ?? null;
    const continueHadFocus = Boolean(cont && active && (cont === active || cont.contains(active)));

    this.#pointerLocked = false;
    if (boot) boot.hidden = true;
    if (fallback) fallback.hidden = true;
    if (pause) pause.hidden = true;
    if (hud) hud.hidden = true;
    if (menu) menu.hidden = false;

    if (start) {
      start.disabled = false;
      start.classList.toggle('btn--primary', !save);
      start.classList.toggle('btn--ghost', save);
      this.#setText(this.#labels.start, save ? '从头开始' : '开始旅程');
    }

    if (cont) {
      cont.hidden = !save;
      cont.disabled = false;
      cont.classList.toggle('btn--primary', save);
      cont.classList.toggle('btn--ghost', !save);
      this.#setText(this.#labels.cont, save && cp ? '继续旅程 · ' + cp : '继续旅程');
    }

    let hint;
    if (save) {
      if (finished) {
        hint = cp ? '白盒路线已走通 · 最近光站「' + cp + '」' : '白盒路线已走通 · 可回到最近光站重温';
      } else {
        hint = cp ? '旅程已记下 · 最近光站「' + cp + '」' : '旅程已记下 · 可回到最近光站继续';
      }
    } else {
      hint = finished ? '白盒路线已走通 · 可再次从初火台启程' : '尚无旅程记录 · 从初火台启程';
    }
    this.#setText(saveHint, hint);

    if (menu) {
      menu.dataset.hasSave = save ? 'true' : 'false';
      menu.dataset.completed = finished ? 'true' : 'false';
    }

    this.#hideTransient();
    this.#syncInert();
    this.#syncPointerHint();
    if (continueHadFocus && !save) this.#focus(start);
  }

  /** 进入游玩界面：隐藏其它主界面，显示 HUD，并复位仍在计时或可见的瞬态提示。 */
  showPlaying() {
    const { boot, fallback, menu, pause, hud, toast, pointerHint } = this.#els;
    this.#blurWithin([menu, pause]);
    if (boot) boot.hidden = true;
    if (fallback) fallback.hidden = true;
    if (menu) menu.hidden = true;
    if (pause) pause.hidden = true;
    if (hud) hud.hidden = false;
    this.#clearToastTimer();
    this.#hideToastVisual();
    if (toast) toast.hidden = false;
    if (pointerHint) pointerHint.hidden = true;
    this.#syncInert();
    this.#syncPointerHint();
  }

  /**
   * 展示暂停面板。
   * @param {string} [reason=''] 暂停原因文本。
   * @param {{ checkpointName?: string }} [options]
   */
  showPause(reason = '', { checkpointName = '' } = {}) {
    const { boot, menu, fallback, hud, pause, pauseReason, resume } = this.#els;
    const cp = checkpointName == null ? '' : String(checkpointName).trim();
    this.#blurWithin([menu, hud]);
    this.#pointerLocked = false;
    if (boot) boot.hidden = true;
    if (menu) menu.hidden = true;
    if (fallback) fallback.hidden = true;
    if (hud) hud.hidden = true;
    if (pause) pause.hidden = false;
    this.#setText(pauseReason, reason == null ? '' : String(reason));
    this.#setText(this.#labels.returnBtn, cp ? '回到最近光站 · ' + cp : '回到最近光站');
    this.#hideTransient();
    this.#syncInert();
    this.#syncPointerHint();
    this.#focus(resume);
  }

  /** 关闭暂停面板并恢复 HUD（也用于淡出回站后的恢复）。 */
  hidePause() {
    const { pause, hud } = this.#els;
    this.#blurWithin([pause]);
    if (pause) pause.hidden = true;
    if (hud) hud.hidden = false;
    this.#syncInert();
    this.#syncPointerHint();
  }

  /* ───────────────────────── HUD 内容 ───────────────────────── */

  /**
   * 设置 HUD 当前光站。可传光站名（"回风台"）或已经带前缀的完整文本。
   */
  setStation(name) {
    const raw = name == null ? '' : String(name).trim();
    const alreadyLabeled = /^(最近光站|当前光站|光站|尚未抵达光站)/.test(raw);
    const text = raw ? (alreadyLabeled ? raw : '最近光站 · ' + raw) : '尚未抵达光站';
    this.#setText(this.#els.station, text);
  }

  /** 设置 HUD 当前目标文字；空文本时隐藏目标行（CSS :empty）。 */
  setGoal(text) {
    this.#setText(this.#els.goal, text == null ? '' : String(text));
  }

  /**
   * 更新光羽数量。数量、明暗、填充/空心与辉光同时表达状态，并同步读屏标签。
   * @param {number} count 点亮的数量（会被限制在 0..max）。
   * @param {number} [max=3] 光羽槽位总数，也是界面上显示的枚数。
   */
  setFeathers(count, max = DEFAULT_MAX_FEATHERS) {
    const { feathers, featherCount } = this.#els;
    if (!feathers) return;

    let safeMax = Math.trunc(Number(max));
    if (!Number.isFinite(safeMax) || safeMax < 1) safeMax = DEFAULT_MAX_FEATHERS;
    let safeCount = Math.trunc(Number(count));
    if (!Number.isFinite(safeCount)) safeCount = 0;
    safeCount = Math.min(Math.max(safeCount, 0), safeMax);

    const nodes = Array.from(feathers.querySelectorAll('.feather'));
    while (nodes.length < safeMax) {
      const first = nodes[0];
      const node = first ? first.cloneNode(true) : this.#createFeather();
      feathers.appendChild(node);
      nodes.push(node);
    }
    while (nodes.length > safeMax) {
      const extra = nodes.pop();
      if (extra && extra.parentNode === feathers) feathers.removeChild(extra);
    }
    nodes.forEach((node, index) => {
      const active = index < safeCount;
      node.classList.toggle('active', active);
      node.dataset.state = active ? 'active' : 'inactive';
      node.setAttribute('aria-hidden', 'true');
      node.setAttribute('focusable', 'false');
    });

    const label = '光羽 ' + safeCount + ' / ' + safeMax;
    feathers.setAttribute('aria-label', label);
    feathers.dataset.count = String(safeCount);
    feathers.dataset.max = String(safeMax);
    if (featherCount) featherCount.textContent = safeCount + ' / ' + safeMax;
  }

  /**
   * 显示一条自动淡出的提示；新的提示会覆盖旧计时器。
   * @param {string} text 提示文本。
   * @param {{ duration?: number, tone?: 'default'|'warm'|'notice' }} [options]
   */
  showToast(text, { duration = DEFAULT_TOAST_DURATION, tone = 'default' } = {}) {
    const { toast, toastText } = this.#els;
    if (!toast) return;
    const message = text == null ? '' : String(text);
    this.#clearToastTimer();

    if (message.trim() === '') {
      this.#hideToastVisual();
      if (toastText) toastText.textContent = '';
      else toast.textContent = '';
      return;
    }

    const safeTone = normalizeTone(tone);
    toast.classList.remove('default', 'warm', 'notice', 'tone-default', 'tone-warm', 'tone-notice');
    toast.classList.add(safeTone, 'tone-' + safeTone);
    this.#toastTone = safeTone;
    toast.dataset.tone = safeTone;
    if (toastText) toastText.textContent = message;
    else toast.textContent = message;
    toast.hidden = false;
    toast.classList.add('visible', 'is-visible');

    let ms = duration == null ? DEFAULT_TOAST_DURATION : Number(duration);
    if (!Number.isFinite(ms) || ms < 0) ms = DEFAULT_TOAST_DURATION;
    this.#toastTimer = setTimeout(() => {
      this.#toastTimer = null;
      this.#hideToastVisual();
    }, ms);
  }

  /**
   * 设置深夜色遮罩的不透明度（每次调用取 0..1，超出会被夹取）。
   * @param {number} alpha
   */
  setFade(alpha) {
    const { fade } = this.#els;
    if (!fade) return;
    const value = Number(alpha);
    const clamped = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
    fade.style.opacity = String(clamped);
    fade.style.pointerEvents = clamped > 0.9 ? 'auto' : 'none';
  }

  /**
   * 记录指针锁定状态。仅游玩界面可见且未锁定时显示 #pointer-hint。
   * @param {boolean} locked
   */
  setPointerLocked(locked) {
    this.#pointerLocked = Boolean(locked);
    this.#syncPointerHint();
  }

  /** 返回当前处于最上层的主要界面。 */
  getVisibleScreen() {
    const { fallback, boot, pause, menu, hud } = this.#els;
    if (this.#shown(boot)) return 'boot';
    if (this.#shown(fallback)) return 'fallback';
    if (this.#shown(pause)) return 'pause';
    if (this.#shown(menu)) return 'menu';
    if (this.#shown(hud)) return 'playing';
    return 'boot';
  }

  /* ───────────────────────── 可选的清理接口 ───────────────────────── */

  /** 隐藏所有瞬态视觉提示：toast、pointer-hint 与 fade 遮罩。 */
  hideAllTransient() {
    this.#hideTransient();
    this.setFade(0);
  }

  /** 解绑监听器并清除未触发的 toast 计时器；可重复调用。 */
  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#clearToastTimer();
    for (const [target, listener] of this.#listeners) {
      target.removeEventListener('click', listener);
    }
    this.#listeners.length = 0;
    this.#handlers.start = null;
    this.#handlers.continue = null;
    this.#handlers.resume = null;
    this.#handlers.return = null;
  }

  /* ───────────────────────── 内部工具 ───────────────────────── */

  #shown(el) {
    return Boolean(el && !el.hidden);
  }

  #setHandler(key, handler) {
    this.#handlers[key] = typeof handler === 'function' ? handler : null;
  }

  #setText(target, text) {
    if (target) target.textContent = text;
  }

  #clearToastTimer() {
    if (this.#toastTimer != null) {
      clearTimeout(this.#toastTimer);
      this.#toastTimer = null;
    }
  }

  #hideToastVisual() {
    const { toast } = this.#els;
    if (!toast) return;
    toast.classList.remove('visible', 'is-visible');
  }

  #hideTransient() {
    this.#clearToastTimer();
    this.#hideToastVisual();
    if (this.#els.pointerHint) this.#els.pointerHint.hidden = true;
  }

  #syncPointerHint() {
    const { pointerHint } = this.#els;
    if (!pointerHint) return;
    const shouldShow = !this.#pointerLocked && this.getVisibleScreen() === 'playing';
    pointerHint.hidden = !shouldShow;
  }

  #syncInert() {
    const { boot, fallback, menu, pause } = this.#els;
    const bootTop = this.#shown(boot);
    const fallbackTop = this.#shown(fallback);
    const setInert = (node, on) => {
      if (!node) return;
      if (on) node.setAttribute('inert', '');
      else node.removeAttribute('inert');
    };
    setInert(menu, bootTop || fallbackTop);
    setInert(pause, bootTop || fallbackTop);
    setInert(fallback, bootTop);
  }

  #blurWithin(elements) {
    const active = this.#root?.activeElement;
    if (!active || typeof active.blur !== 'function') return;
    if (active === this.#root?.body) return;
    for (const container of elements) {
      if (!container) continue;
      if (container === active || (typeof container.contains === 'function' && container.contains(active))) {
        active.blur();
        return;
      }
    }
  }

  #focus(target) {
    if (!target || typeof target.focus !== 'function') return;
    try {
      target.focus({ preventScroll: true });
    } catch {
      try {
        target.focus();
      } catch {
        /* 忽略不可聚焦环境（如无头测试 DOM）。 */
      }
    }
  }

  #createFeather() {
    const doc = this.#els.feathers?.ownerDocument ?? this.#root?.ownerDocument ?? document;
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'feather');
    svg.setAttribute('viewBox', '0 0 32 40');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.innerHTML = FEATHER_INNER;
    return svg;
  }
}
