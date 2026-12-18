/**
 * 《星烬：长夜回响》M2 第一章「眠风原」· 界面覆盖层控制器
 *
 * 这个模块只负责覆盖层的显示状态、文案、焦点与轻量计时，不包含渲染、
 * 游戏循环或物理逻辑。所有元素都由构造函数从 root 绑定；新增组件
 * （设置、完成面板、章节卡、字幕、互动提示、风铃进度）在旧版 DOM 缺失时
 * 也会安静降级，不会抛出异常。
 */

const DEFAULT_MAX_FEATHERS = 3;
const DEFAULT_TOAST_DURATION = 2600;
const TOAST_TONES = ['default', 'warm', 'notice'];
const DEFAULT_CHAPTER_DURATION = 4500;
const SUBTITLE_GAP_MS = 280;
const DEFAULT_CHAPTER = Object.freeze({
  eyebrow: '第一章',
  title: '眠风原',
  subtitle: '风从长夜来，灯向旧梦明。',
});
const DEFAULT_COMPLETE_LINE = '灯塔的光穿过长夜，眠风原的风终于有了回音。';
const QUALITY_LEVELS = ['high', 'medium', 'low'];
const DEFAULT_SETTINGS = Object.freeze({
  musicVolume: 0.7,
  sfxVolume: 0.8,
  muted: false,
  sensitivity: 1,
  quality: 'high',
});
const STAT_LABELS = Object.freeze({
  time: '旅程用时',
  bells: '风铃共鸣',
  feathers: '留存光羽',
  falls: '坠入云海',
  fallCount: '坠入云海',
  respawns: '光站回响',
  stations: '点亮光站',
  steps: '步履',
  distance: '行过距离',
});
const STAT_ORDER = ['time', 'bells', 'feathers', 'stations', 'distance', 'steps', 'falls', 'fallCount', 'respawns'];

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

function clampNumber(value, min, max, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function normalizeSettings(input, base = DEFAULT_SETTINGS) {
  const src = input && typeof input === 'object' ? input : {};
  const readNumber = (key, min, max) => {
    if (src[key] === undefined || src[key] === null || src[key] === '') return base[key];
    return clampNumber(src[key], min, max, base[key]);
  };
  return {
    musicVolume: readNumber('musicVolume', 0, 1),
    sfxVolume: readNumber('sfxVolume', 0, 1),
    muted: src.muted === undefined || src.muted === null ? Boolean(base.muted) : Boolean(src.muted),
    sensitivity: readNumber('sensitivity', 0.5, 1.8),
    quality: QUALITY_LEVELS.includes(src.quality) ? src.quality : base.quality,
  };
}

function sameSettings(a, b) {
  return a.musicVolume === b.musicVolume
    && a.sfxVolume === b.sfxVolume
    && a.muted === b.muted
    && a.sensitivity === b.sensitivity
    && a.quality === b.quality;
}

function leafCountFromLabel(label) {
  const text = String(label == null ? '' : label);
  const digit = text.match(/[0-9]+/);
  if (digit) {
    const value = Number(digit[0]);
    if (value >= 1 && value <= 3) return value;
  }
  if (/[三叁]/.test(text)) return 3;
  if (/[双兩两贰二]/.test(text)) return 2;
  if (/[单單一]/.test(text)) return 1;
  return 1;
}

/** 静态的叶片线稿：按 1 / 2 / 3 片展开，颜色与填充由状态样式决定。 */
function leafMarkup(count) {
  const leaf = '<g class="puzzle__leaf">'
    + '<path class="puzzle__leaf-body" d="M0 0C-4.2-2.8-6.3-8-4.3-15.5C-3.4-18.2-1.6-20.2 0-22C1.6-20.2 3.4-18.2 4.3-15.5C6.3-8 4.2-2.8 0 0Z"/>'
    + '<path class="puzzle__leaf-vein" d="M0-3.5V-18.8M0-9.8l-2.5-2.6M0-12.8l2.3-2.4"/>'
    + '</g>';
  let transforms;
  if (count === 1) transforms = ['translate(15 22) scale(.92)'];
  else if (count === 2) transforms = ['translate(15 22) rotate(-25) scale(.82)', 'translate(15 22) rotate(25) scale(.82)'];
  else transforms = ['translate(15 22.5) rotate(-36) scale(.7)', 'translate(15 22.5) scale(.7)', 'translate(15 22.5) rotate(36) scale(.7)'];
  let groups = '';
  for (const transform of transforms) groups += '<g transform="' + transform + '">' + leaf + '</g>';
  return '<svg class="puzzle__glyph" viewBox="0 0 30 24" aria-hidden="true" focusable="false">' + groups + '</svg>';
}

function padClockPart(value) {
  return value < 10 ? '0' + value : String(value);
}

function formatClock(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return hours + ':' + padClockPart(minutes) + ':' + padClockPart(secs);
  return padClockPart(minutes) + ':' + padClockPart(secs);
}

function formatStatValue(key, value) {
  if (typeof value === 'number' && !Number.isFinite(value)) return '';
  if (typeof value === 'boolean') return value ? '是' : '否';
  const trimmed = typeof value === 'string' ? value.trim() : value;
  const isNumericString = typeof trimmed === 'string' && /^-?\d+(\.\d+)?$/.test(trimmed);
  const numeric = typeof trimmed === 'number' ? trimmed : (isNumericString ? Number(trimmed) : null);
  if (key === 'time') return numeric !== null ? formatClock(numeric) : String(trimmed);
  if (key === 'bells' || key === 'feathers') {
    return numeric !== null ? Math.max(0, Math.round(numeric)) + ' / 3' : String(trimmed);
  }
  if (numeric !== null && ['falls', 'fallCount', 'respawns'].includes(key)) return Math.round(numeric) + ' 次';
  if (numeric !== null && key === 'stations') return Math.round(numeric) + ' 座';
  if (numeric !== null && key === 'steps') return Math.round(numeric) + ' 步';
  return String(trimmed);
}

/**
 * 把 Game 传入的 stats 规整成纯文本统计项。支持：
 * - 对象：{ time: '03:21', bells: 3, ... }
 * - 数组：[{ label, value }] 或 ['三铃齐鸣', ...]
 * - 单个字符串
 */
function normalizeStats(stats) {
  const items = [];
  if (stats === null || stats === undefined) return items;
  if (typeof stats === 'string') {
    const text = stats.trim();
    if (text) items.push({ label: '', value: text });
    return items;
  }
  if (Array.isArray(stats)) {
    for (const entry of stats) {
      if (entry === null || entry === undefined) continue;
      if (typeof entry === 'string' || typeof entry === 'number') {
        const text = String(entry).trim();
        if (text) items.push({ label: '', value: text });
        continue;
      }
      if (typeof entry !== 'object') continue;
      const value = entry.value !== undefined ? entry.value : (entry.text !== undefined ? entry.text : entry.amount);
      if (value === null || value === undefined || value === '' || typeof value === 'object') continue;
      const text = formatStatValue(String(entry.key || ''), value);
      if (!text) continue;
      const label = entry.label !== undefined ? entry.label : (entry.name !== undefined ? entry.name : '');
      items.push({ label: label === null ? '' : String(label), value: text });
    }
    return items;
  }
  if (typeof stats === 'object') {
    const keys = Object.keys(stats);
    const ordered = STAT_ORDER.filter((key) => keys.includes(key)).concat(keys.filter((key) => !STAT_ORDER.includes(key)));
    for (const key of ordered) {
      const value = stats[key];
      if (value === null || value === undefined || value === '' || typeof value === 'object' || typeof value === 'function') continue;
      const text = formatStatValue(key, value);
      if (!text) continue;
      items.push({ label: STAT_LABELS[key] || key, value: text });
    }
  }
  return items;
}

function autoSubtitleDuration(text) {
  return Math.min(6500, Math.max(2600, 1500 + String(text).length * 140));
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

  #chapterTimer = null;
  #subtitleTimer = null;
  #subtitleGapTimer = null;
  #subtitleQueue = [];
  #promptSignature = '';
  #puzzleSignature = '';
  #settings = { ...DEFAULT_SETTINGS };
  #settingsOrigin = 'menu';

  /**
   * @param {Document|HTMLElement} [root=document] 提供 getElementById / querySelector 的根节点。
   */
  constructor(root = document) {
    if (!root || typeof root.getElementById !== 'function' || typeof root.querySelector !== 'function') {
      throw new TypeError('OverlayUI 需要一个有效的 root（默认为 document）。');
    }
    this.#root = root;

    const byId = (id) => root.getElementById(id);
    const qualityControls = typeof root.querySelectorAll === 'function'
      ? Array.from(root.querySelectorAll('input[name="settings-quality"]'))
      : [];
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
      menuSettings: byId('btn-menu-settings'),
      pause: byId('screen-pause'),
      pauseReason: byId('pause-reason'),
      resume: byId('btn-resume'),
      returnBtn: byId('btn-return'),
      pauseSettings: byId('btn-pause-settings'),
      pauseMenu: byId('btn-pause-menu'),
      settings: byId('screen-settings'),
      settingsForm: byId('settings-form'),
      settingsMusic: byId('settings-music'),
      settingsMusicValue: byId('settings-music-value'),
      settingsSfx: byId('settings-sfx'),
      settingsSfxValue: byId('settings-sfx-value'),
      settingsMuted: byId('settings-muted'),
      settingsMutedState: byId('settings-muted-state'),
      settingsSensitivity: byId('settings-sensitivity'),
      settingsSensitivityValue: byId('settings-sensitivity-value'),
      settingsQuality: qualityControls,
      settingsBack: byId('btn-settings-back'),
      settingsReturnHint: byId('settings-return-hint'),
      complete: byId('screen-complete'),
      completeStats: byId('complete-stats'),
      completeLine: byId('complete-line'),
      completeContinue: byId('btn-complete-continue'),
      completeMenu: byId('btn-complete-menu'),
      hud: byId('hud'),
      feathers: byId('hud-feathers'),
      featherCount: byId('hud-feather-count'),
      station: byId('hud-station'),
      goal: byId('hud-goal'),
      puzzle: byId('hud-puzzle'),
      puzzleCount: byId('hud-puzzle-count'),
      puzzleState: byId('hud-puzzle-state'),
      puzzleOrder: byId('hud-puzzle-order'),
      puzzleLive: byId('hud-puzzle-live'),
      chapterCard: byId('chapter-card'),
      chapterEyebrow: byId('chapter-card-eyebrow'),
      chapterTitle: byId('chapter-card-title'),
      chapterSubtitle: byId('chapter-card-subtitle'),
      subtitle: byId('hud-subtitle'),
      subtitleSpeaker: byId('hud-subtitle-speaker'),
      subtitleText: byId('hud-subtitle-text'),
      prompt: byId('hud-prompt'),
      promptKey: byId('hud-prompt-key'),
      promptLabel: byId('hud-prompt-label'),
      promptHint: byId('hud-prompt-hint'),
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

    // 事件监听只绑定一次；on* 方法仅替换回调，不会重复注册监听器。
    const handlers = {
      start: null,
      continue: null,
      resume: null,
      return: null,
      pauseMenu: null,
      completeContinue: null,
      completeMenu: null,
      settingsChanged: null,
    };
    this.#handlers = handlers;

    const listen = (target, type, listener, options) => {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, listener, options);
      this.#listeners.push({ target, type, listener, options });
    };

    const bindClick = (button, key, { before } = {}) => {
      listen(button, 'click', () => {
        if (typeof before === 'function') before();
        const callback = handlers[key];
        if (typeof callback === 'function') callback();
      });
    };

    bindClick(els.start, 'start');
    bindClick(els.cont, 'continue');
    bindClick(els.resume, 'resume');
    bindClick(els.returnBtn, 'return');
    bindClick(els.pauseMenu, 'pauseMenu');
    bindClick(els.completeContinue, 'completeContinue', { before: () => this.hideComplete() });
    bindClick(els.completeMenu, 'completeMenu', { before: () => this.hideComplete() });
    bindClick(els.menuSettings, 'openMenuSettings', { before: () => this.#openSettings('menu') });
    bindClick(els.pauseSettings, 'openPauseSettings', { before: () => this.#openSettings('pause') });
    bindClick(els.settingsBack, 'closeSettings', { before: () => this.#closeSettings({ restoreFocus: true }) });

    // 设置表单：滑杆的 input、开关与画质选项的 input/change 都即时同步并去重回调。
    listen(els.settingsForm, 'input', () => this.#onSettingsInput());
    listen(els.settingsForm, 'change', () => this.#onSettingsInput());
    listen(els.settingsForm, 'submit', (event) => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
    });

    // Esc 仅用于关闭设置；Tab 只在设置/完成这类模态面板内收束焦点。
    listen(root, 'keydown', (event) => this.#onKeyDown(event), true);

    // 以 HTML 中现有的光羽为基线同步无障碍标签与计数。
    if (els.feathers) {
      const nodes = els.feathers.querySelectorAll('.feather');
      const initialMax = nodes.length || DEFAULT_MAX_FEATHERS;
      const initialCount = nodes.length
        ? els.feathers.querySelectorAll('.feather.active').length
        : DEFAULT_MAX_FEATHERS;
      this.setFeathers(initialCount, initialMax);
    }

    // 按控件初值同步默认设置与滑杆已填充长度（不触发回调）。
    this.#renderSettings();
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

  /** 暂停面板「返回主菜单」回调（由 Game 切回菜单并调用 showMenu）。 */
  onPauseMenu(handler) {
    this.#setHandler('pauseMenu', handler);
    return this;
  }

  /** 完成面板「继续漫步」回调；面板在回调前已自行隐藏。 */
  onCompleteContinue(handler) {
    this.#setHandler('completeContinue', handler);
    return this;
  }

  /** 完成面板「返回主菜单」回调；面板在回调前已自行隐藏。 */
  onCompleteMenu(handler) {
    this.#setHandler('completeMenu', handler);
    return this;
  }

  /** 设置被用户修改时的回调；handler 收到完整设置对象。 */
  onSettingsChanged(handler) {
    this.#setHandler('settingsChanged', handler);
    return this;
  }

  /* ───────────────────────── 主界面切换 ───────────────────────── */

  /** 显示唤醒画面，并复位上一次的启动错误。 */
  showBoot() {
    const { boot, bootError, menu, pause, settings, complete } = this.#els;
    this.#closeSettings({ restoreFocus: false });
    this.hideComplete();
    this.#blurWithin([menu, pause, settings, complete]);
    this.#pointerLocked = false;
    this.#hideTransient();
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
    const { boot, bootError, settings, complete } = this.#els;
    const detail = message == null ? '' : String(message).trim();
    const friendly =
      '星火未能点亮，旅程暂时无法开始。请刷新页面重试；若仍无回应，请确认浏览器已开启硬件加速，或换用桌面版 Chrome / Edge。';
    this.#closeSettings({ restoreFocus: false });
    this.hideComplete();
    this.#blurWithin([settings, complete]);
    if (boot) {
      boot.hidden = false;
      boot.classList.add('has-error');
    }
    if (bootError) {
      bootError.textContent = detail ? friendly + '\n错误信息：' + detail : friendly;
      bootError.hidden = false;
    }
    this.#hideTransient();
    this.#syncInert();
    this.#syncPointerHint();
  }

  /**
   * 展示 WebGL2 不可用的友好说明。
   * @param {string} [detail=''] 附带的排查细节，写入 #fallback-detail。
   */
  showFallback(detail = '') {
    const { boot, fallback, fallbackDetail, fallbackDetailBox, menu, pause, settings, complete, hud } = this.#els;
    const text = detail == null ? '' : String(detail);
    this.#closeSettings({ restoreFocus: false });
    this.hideComplete();
    this.#blurWithin([menu, pause, settings, complete]);
    this.#pointerLocked = false;
    if (boot) boot.hidden = true;
    if (menu) menu.hidden = true;
    if (pause) pause.hidden = true;
    if (settings) settings.hidden = true;
    if (hud) hud.hidden = true;
    if (fallback) fallback.hidden = false;
    if (fallbackDetail) fallbackDetail.textContent = text;
    if (fallbackDetailBox) fallbackDetailBox.hidden = text.trim() === '';
    this.#hideTransient();
    this.#syncInert();
    this.#syncPointerHint();
  }

  /**
   * 展示主菜单，并根据存档状态更新按钮、提示与主次层级。
   * @param {{ hasSave?: boolean, checkpointName?: string, completed?: boolean }} [options]
   */
  showMenu({ hasSave = false, checkpointName = '', completed = false } = {}) {
    const { boot, fallback, menu, pause, settings, complete, hud, start, cont, saveHint } = this.#els;
    const save = Boolean(hasSave);
    const finished = Boolean(completed);
    const cp = checkpointName == null ? '' : String(checkpointName).trim();
    const active = this.#root.activeElement ?? null;
    const continueHadFocus = Boolean(cont && active && (cont === active || cont.contains(active)));

    this.#closeSettings({ restoreFocus: false });
    this.hideComplete();
    this.#blurWithin([menu, pause, settings, complete]);
    this.#pointerLocked = false;
    if (boot) boot.hidden = true;
    if (fallback) fallback.hidden = true;
    if (pause) pause.hidden = true;
    if (settings) settings.hidden = true;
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
        hint = cp ? '眠风原的灯塔已点亮 · 最近光站「' + cp + '」' : '眠风原的灯塔已点亮 · 可回到最近光站重温';
      } else {
        hint = cp ? '旅程已记下 · 最近光站「' + cp + '」' : '旅程已记下 · 可回到最近光站继续';
      }
    } else {
      hint = finished ? '灯塔曾为你亮起 · 可再次从初火台启程' : '尚无旅程记录 · 从初火台启程';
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
    const { boot, fallback, menu, pause, settings, complete, hud, toast, pointerHint } = this.#els;
    this.#closeSettings({ restoreFocus: false });
    this.hideComplete();
    this.#blurWithin([menu, pause, settings, complete]);
    if (boot) boot.hidden = true;
    if (fallback) fallback.hidden = true;
    if (menu) menu.hidden = true;
    if (pause) pause.hidden = true;
    if (settings) settings.hidden = true;
    if (complete) complete.hidden = true;
    if (hud) hud.hidden = false;
    this.#hideTransient();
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
  showPause(reason = '', options = {}) {
    const checkpointName = options && typeof options === 'object' ? options.checkpointName : undefined;
    const { boot, menu, fallback, settings, complete, hud, pause, pauseReason, resume } = this.#els;
    const cp = checkpointName == null ? '' : String(checkpointName).trim();
    this.#closeSettings({ restoreFocus: false });
    this.hideComplete();
    this.#blurWithin([menu, hud, settings, complete]);
    this.#pointerLocked = false;
    if (boot) boot.hidden = true;
    if (menu) menu.hidden = true;
    if (fallback) fallback.hidden = true;
    if (settings) settings.hidden = true;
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
    this.#closeSettings({ restoreFocus: false });
    this.#blurWithin([pause]);
    if (pause) pause.hidden = true;
    if (hud) hud.hidden = false;
    this.#syncInert();
    this.#syncPointerHint();
  }

  /* ───────────────────────── 设置 ───────────────────────── */

  /**
   * 同步设置控件（不发回调）。支持完整或部分字段；数值会被限制在合法范围。
   * @param {Partial<{musicVolume:number,sfxVolume:number,muted:boolean,sensitivity:number,quality:'high'|'medium'|'low'}>} settings
   */
  setSettings(settings) {
    this.#settings = normalizeSettings(settings, this.#settings);
    this.#renderSettings();
    return this;
  }

  /** 返回当前设置的副本。 */
  getSettings() {
    return { ...this.#settings };
  }

  /* ───────────────────────── 完成面板 ───────────────────────── */

  /**
   * 显示第一章完成面板。stats 可为对象（time / bells / feathers 等）、
   * 自定义 { label, value } 数组或字符串数组；line 为纯文本感言。
   * @param {{ stats?: object|Array|string, line?: string }} [options]
   */
  showComplete(options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const { complete, completeStats, completeLine, completeContinue, pause, menu, settings, boot, fallback } = this.#els;
    this.#closeSettings({ restoreFocus: false });
    if (boot) boot.hidden = true;
    if (fallback) fallback.hidden = true;
    if (settings) settings.hidden = true;
    if (pause) pause.hidden = true;
    if (menu) menu.hidden = true;
    this.#hideTransient();
    if (!complete) {
      this.#syncInert();
      this.#syncPointerHint();
      return;
    }

    const line = opts.line === undefined ? DEFAULT_COMPLETE_LINE : (opts.line == null ? '' : String(opts.line));
    this.#setText(completeLine, line);

    if (completeStats) {
      const items = normalizeStats(opts.stats);
      completeStats.textContent = '';
      const doc = completeStats.ownerDocument ?? this.#root.ownerDocument ?? document;
      for (const item of items) {
        const stat = doc.createElement('div');
        stat.className = 'complete__stat' + (item.label ? '' : ' complete__stat--text');
        if (item.label) {
          const dt = doc.createElement('dt');
          dt.className = 'complete__stat-label';
          dt.textContent = item.label;
          stat.appendChild(dt);
        }
        const dd = doc.createElement('dd');
        dd.className = 'complete__stat-value';
        dd.textContent = item.value;
        stat.appendChild(dd);
        completeStats.appendChild(stat);
      }
      completeStats.hidden = items.length === 0;
    }

    complete.hidden = false;
    this.#syncInert();
    this.#syncPointerHint();
    this.#focus(completeContinue ?? complete);
  }

  /** 关闭完成面板，露出其下的 HUD 或场景。 */
  hideComplete() {
    const { complete } = this.#els;
    this.#blurWithin([complete]);
    if (complete) complete.hidden = true;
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
   * 更新风铃进度。未解读时显示「叶序未解」；inspected 后按 order 顺序显示
   * 三枚带叶数图形与「已鸣 / 未鸣」语义的小标记；solved 后显示「三铃齐鸣」。
   * @param {{ inspected?: boolean, order?: Array<{id: any, label: string}>, awakened?: Array<any>, solved?: boolean }} state
   */
  setPuzzle(state = {}) {
    const raw = state && typeof state === 'object' ? state : {};
    const inspected = Boolean(raw.inspected);
    const solved = Boolean(raw.solved);
    const orderRaw = Array.isArray(raw.order) ? raw.order : [];
    const order = [];
    for (let index = 0; index < orderRaw.length; index += 1) {
      const entry = orderRaw[index];
      if (!entry || typeof entry !== 'object') continue;
      const id = entry.id === undefined || entry.id === null ? 'bell-' + index : String(entry.id);
      const labelRaw = entry.label === undefined || entry.label === null ? '' : String(entry.label).trim();
      order.push({ id, label: labelRaw || '风铃' });
    }
    let awakenedRaw = raw.awakened;
    if (awakenedRaw instanceof Set) awakenedRaw = Array.from(awakenedRaw);
    if (!Array.isArray(awakenedRaw)) awakenedRaw = [];
    const awakenedSet = new Set();
    for (const id of awakenedRaw) {
      if (id !== undefined && id !== null) awakenedSet.add(String(id));
    }

    const total = Math.max(3, order.length);
    const activeIds = [];
    if (order.length > 0) {
      for (const item of order) {
        if (solved || awakenedSet.has(item.id)) activeIds.push(item.id);
      }
    }
    const activeSet = new Set(activeIds);
    const activeCount = solved ? total : (order.length > 0 ? activeIds.length : Math.min(3, awakenedSet.size));
    const stateKey = solved ? 'solved' : (inspected ? 'inspected' : 'unread');
    const stateText = solved ? '三铃齐鸣' : (inspected ? '叶序已解' : '叶序未解');
    const countText = activeCount + ' / ' + total;
    const summary = '风铃进度：' + stateText + '，已鸣 ' + countText;
    const signature = JSON.stringify({ stateKey, order, activeIds, activeCount, total });
    if (signature === this.#puzzleSignature) return;
    this.#puzzleSignature = signature;

    const { puzzle, puzzleCount, puzzleState, puzzleOrder, puzzleLive } = this.#els;
    if (puzzle) {
      puzzle.dataset.state = stateKey;
      puzzle.dataset.awakened = String(activeCount);
      puzzle.classList.toggle('is-solved', solved);
      puzzle.setAttribute('aria-label', summary);
    }
    this.#setText(puzzleCount, countText);
    this.#setText(puzzleState, stateText);

    if (puzzleOrder) {
      const showList = (inspected || solved) && order.length > 0;
      puzzleOrder.textContent = '';
      puzzleOrder.hidden = !showList;
      if (showList) {
        const doc = puzzleOrder.ownerDocument ?? this.#root.ownerDocument ?? document;
        for (const item of order) {
          const active = activeSet.has(item.id);
          const status = active ? '已鸣' : '未鸣';
          const li = doc.createElement('li');
          li.className = 'puzzle__item';
          li.dataset.id = item.id;
          li.dataset.awakened = active ? 'true' : 'false';
          li.setAttribute('aria-label', item.label + '，' + status);

          const leaves = doc.createElement('span');
          leaves.className = 'puzzle__leaves';
          leaves.setAttribute('aria-hidden', 'true');
          leaves.innerHTML = leafMarkup(leafCountFromLabel(item.label));

          const copy = doc.createElement('span');
          copy.className = 'puzzle__item-copy';
          copy.setAttribute('aria-hidden', 'true');
          const label = doc.createElement('span');
          label.className = 'puzzle__item-label';
          label.textContent = item.label;
          const statusEl = doc.createElement('span');
          statusEl.className = 'puzzle__item-status';
          statusEl.textContent = status;
          copy.appendChild(label);
          copy.appendChild(statusEl);
          li.appendChild(leaves);
          li.appendChild(copy);
          puzzleOrder.appendChild(li);
        }
      }
    }
    if (puzzleLive) {
      puzzleLive.textContent = solved
        ? '三铃齐鸣，已鸣 ' + countText
        : (inspected ? '叶序已解，已鸣 ' + countText : summary);
    }
  }

  /**
   * 显示或隐藏互动提示。prompt 为 null 时隐藏；对象含 key、label 与可选 hint。
   * 相同内容的重复调用会被去重，可在每帧调用。
   * @param {null|{key?: string, label: string, hint?: string}} prompt
   */
  setPrompt(prompt) {
    const { prompt: promptEl, promptKey, promptLabel, promptHint } = this.#els;
    let next = null;
    if (prompt && typeof prompt === 'object') {
      const label = prompt.label === undefined || prompt.label === null ? '' : String(prompt.label).trim();
      if (label) {
        const keyRaw = prompt.key === undefined || prompt.key === null ? '' : String(prompt.key).trim();
        const hint = prompt.hint === undefined || prompt.hint === null ? '' : String(prompt.hint).trim();
        next = { key: keyRaw || 'E', label, hint };
      }
    }
    const signature = next ? JSON.stringify(next) : '';
    if (signature === this.#promptSignature) return;
    this.#promptSignature = signature;

    if (!promptEl) {
      this.#syncPointerHint();
      return;
    }
    if (!next) {
      promptEl.classList.remove('is-visible');
      promptEl.hidden = true;
    } else {
      this.#setText(promptKey, next.key);
      this.#setText(promptLabel, next.label);
      this.#setText(promptHint, next.hint);
      if (promptHint) promptHint.hidden = !next.hint;
      promptEl.hidden = false;
      promptEl.classList.remove('is-visible');
      void promptEl.offsetWidth;
      promptEl.classList.add('is-visible');
    }
    this.#syncPointerHint();
  }

  /** 隐藏互动提示（等同于 setPrompt(null)）。 */
  hidePrompt() {
    this.setPrompt(null);
  }

  /* ───────────────────────── 章节标题卡与字幕 ───────────────────────── */

  /**
   * 非阻塞的章节标题卡：不获焦、不拦截输入，约 4.5 秒后自动淡出。
   * @param {{eyebrow?: string, title?: string, subtitle?: string}} [options]
   */
  showChapterCard(options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const pick = (value, fallback) => (value === undefined || value === null ? fallback : String(value));
    const eyebrow = pick(opts.eyebrow, DEFAULT_CHAPTER.eyebrow);
    const title = pick(opts.title, DEFAULT_CHAPTER.title);
    const subtitle = pick(opts.subtitle, DEFAULT_CHAPTER.subtitle);
    const { chapterCard, chapterEyebrow, chapterTitle, chapterSubtitle } = this.#els;
    this.#clearChapterTimer();
    this.#setText(chapterEyebrow, eyebrow);
    this.#setText(chapterTitle, title);
    this.#setText(chapterSubtitle, subtitle);
    if (!chapterCard) return;
    chapterCard.classList.remove('visible');
    void chapterCard.offsetWidth;
    chapterCard.setAttribute('aria-hidden', 'false');
    chapterCard.classList.add('visible');
    this.#chapterTimer = setTimeout(() => {
      this.#chapterTimer = null;
      if (chapterCard) {
        chapterCard.classList.remove('visible');
        chapterCard.setAttribute('aria-hidden', 'true');
      }
    }, DEFAULT_CHAPTER_DURATION);
  }

  /** 立即撤下章节标题卡并清理计时器。 */
  hideChapterCard() {
    this.#clearChapterTimer();
    const { chapterCard } = this.#els;
    if (!chapterCard) return;
    chapterCard.classList.remove('visible');
    chapterCard.setAttribute('aria-hidden', 'true');
  }

  /**
   * 显示一条字幕并自动淡出；会替换当前字幕并清空待播队列。
   * @param {string} speaker 说话者名（可留空）
   * @param {string} text 字幕文本
   * @param {{duration?: number}} [options] 毫秒；未给出时按文本长度估算，Infinity 表示常驻
   */
  showSubtitle(speaker, text, options = {}) {
    const duration = options && typeof options === 'object' ? options.duration : undefined;
    this.#clearSubtitleTimers();
    this.#subtitleQueue = [];
    const body = text === undefined || text === null ? '' : String(text).trim();
    if (!body) {
      this.#hideSubtitleVisual();
      this.#syncPointerHint();
      return;
    }
    const who = speaker === undefined || speaker === null ? '' : String(speaker).trim();
    this.#presentSubtitle(who, body, duration);
  }

  /**
   * 按顺序自动播放一组字幕，每条淡出后接续下一条。
   * @param {Array<{speaker?: string, text: string, duration?: number}>} lines
   */
  showSubtitleQueue(lines) {
    this.#clearSubtitleTimers();
    this.#subtitleQueue = [];
    if (Array.isArray(lines)) {
      for (const line of lines) {
        if (!line || typeof line !== 'object') continue;
        const body = line.text === undefined || line.text === null ? '' : String(line.text).trim();
        if (!body) continue;
        const who = line.speaker === undefined || line.speaker === null ? '' : String(line.speaker).trim();
        this.#subtitleQueue.push({ speaker: who, text: body, duration: line.duration });
      }
    }
    if (this.#subtitleQueue.length === 0) {
      this.#hideSubtitleVisual();
      this.#syncPointerHint();
      return;
    }
    this.#playNextSubtitle();
  }

  /** 立即隐藏当前字幕、清空队列并清理所有字幕计时器。 */
  hideSubtitle() {
    this.#clearSubtitleTimers();
    this.#subtitleQueue = [];
    this.#hideSubtitleVisual();
    this.#syncPointerHint();
  }

  #presentSubtitle(speaker, text, duration) {
    const { subtitle, subtitleSpeaker, subtitleText } = this.#els;
    if (!subtitle) return;
    this.#setText(subtitleSpeaker, speaker);
    this.#setText(subtitleText, text);
    subtitle.classList.toggle('subtitle--narration', !speaker);
    subtitle.classList.remove('is-visible');
    void subtitle.offsetWidth;
    subtitle.classList.add('is-visible');
    this.#syncPointerHint();

    let ms = duration === undefined || duration === null || duration === '' ? NaN : Number(duration);
    if (ms === Infinity) return;
    if (!Number.isFinite(ms) || ms <= 0) ms = autoSubtitleDuration(text);
    this.#subtitleTimer = setTimeout(() => {
      this.#subtitleTimer = null;
      this.#finishSubtitle();
    }, ms);
  }

  #finishSubtitle() {
    this.#hideSubtitleVisual();
    this.#syncPointerHint();
    if (this.#subtitleQueue.length > 0) {
      this.#subtitleGapTimer = setTimeout(() => {
        this.#subtitleGapTimer = null;
        this.#playNextSubtitle();
      }, SUBTITLE_GAP_MS);
    }
  }

  #playNextSubtitle() {
    const next = this.#subtitleQueue.shift();
    if (!next) {
      this.#hideSubtitleVisual();
      this.#syncPointerHint();
      return;
    }
    this.#presentSubtitle(next.speaker, next.text, next.duration);
  }

  #hideSubtitleVisual() {
    if (this.#els.subtitle) this.#els.subtitle.classList.remove('is-visible');
  }

  #clearSubtitleTimers() {
    if (this.#subtitleTimer != null) {
      clearTimeout(this.#subtitleTimer);
      this.#subtitleTimer = null;
    }
    if (this.#subtitleGapTimer != null) {
      clearTimeout(this.#subtitleGapTimer);
      this.#subtitleGapTimer = null;
    }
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
      this.#syncPointerHint();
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
    this.#syncPointerHint();

    let ms = duration == null ? DEFAULT_TOAST_DURATION : Number(duration);
    if (!Number.isFinite(ms) || ms < 0) ms = DEFAULT_TOAST_DURATION;
    this.#toastTimer = setTimeout(() => {
      this.#toastTimer = null;
      this.#hideToastVisual();
      this.#syncPointerHint();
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
   * 记录指针锁定状态。仅游玩界面可见、未锁定且没有底部提示时显示 #pointer-hint。
   * @param {boolean} locked
   */
  setPointerLocked(locked) {
    this.#pointerLocked = Boolean(locked);
    this.#syncPointerHint();
  }

  /** 返回当前处于最上层的主要界面：boot / fallback / settings / complete / pause / menu / playing。 */
  getVisibleScreen() {
    const { fallback, boot, settings, complete, pause, menu, hud } = this.#els;
    if (this.#shown(boot)) return 'boot';
    if (this.#shown(fallback)) return 'fallback';
    if (this.#shown(settings)) return 'settings';
    if (this.#shown(complete)) return 'complete';
    if (this.#shown(pause)) return 'pause';
    if (this.#shown(menu)) return 'menu';
    if (this.#shown(hud)) return 'playing';
    return 'boot';
  }

  /* ───────────────────────── 可选的清理接口 ───────────────────────── */

  /** 隐藏所有瞬态视觉提示：toast、pointer-hint、章节卡、字幕、互动提示与 fade 遮罩。 */
  hideAllTransient() {
    this.#hideTransient();
    this.setFade(0);
  }

  /** 解绑监听器并清除所有界面计时器；可重复调用。 */
  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#clearToastTimer();
    this.#clearChapterTimer();
    this.#clearSubtitleTimers();
    this.#subtitleQueue = [];
    for (const entry of this.#listeners) {
      entry.target.removeEventListener(entry.type, entry.listener, entry.options);
    }
    this.#listeners.length = 0;
    for (const key of Object.keys(this.#handlers)) this.#handlers[key] = null;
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

  #clearChapterTimer() {
    if (this.#chapterTimer != null) {
      clearTimeout(this.#chapterTimer);
      this.#chapterTimer = null;
    }
  }

  #hideToastVisual() {
    const { toast } = this.#els;
    if (!toast) return;
    toast.classList.remove('visible', 'is-visible');
  }

  #hidePromptVisual() {
    const { prompt } = this.#els;
    if (!prompt) return;
    prompt.classList.remove('is-visible');
    prompt.hidden = true;
  }

  #hideTransient() {
    this.#clearToastTimer();
    this.#hideToastVisual();
    this.#clearSubtitleTimers();
    this.#subtitleQueue = [];
    this.#hideSubtitleVisual();
    this.#clearChapterTimer();
    const { chapterCard } = this.#els;
    if (chapterCard) {
      chapterCard.classList.remove('visible');
      chapterCard.setAttribute('aria-hidden', 'true');
    }
    this.#promptSignature = '';
    this.#hidePromptVisual();
    if (this.#els.pointerHint) this.#els.pointerHint.hidden = true;
  }

  #hasBottomCue() {
    const { toast, subtitle, prompt } = this.#els;
    return Boolean(
      (toast && toast.classList.contains('visible'))
      || (subtitle && subtitle.classList.contains('is-visible'))
      || (prompt && !prompt.hidden),
    );
  }

  #syncPointerHint() {
    const { pointerHint } = this.#els;
    if (!pointerHint) return;
    const shouldShow = !this.#pointerLocked && this.getVisibleScreen() === 'playing' && !this.#hasBottomCue();
    pointerHint.hidden = !shouldShow;
  }

  #syncInert() {
    const { boot, fallback, menu, pause, settings, complete } = this.#els;
    const bootTop = this.#shown(boot);
    const fallbackTop = this.#shown(fallback);
    const settingsTop = this.#shown(settings);
    const completeTop = this.#shown(complete);
    const blocked = bootTop || fallbackTop;
    const setInert = (node, on) => {
      if (!node || typeof node.setAttribute !== 'function') return;
      if (on) node.setAttribute('inert', '');
      else if (typeof node.removeAttribute === 'function') node.removeAttribute('inert');
    };
    setInert(menu, blocked || settingsTop || completeTop);
    setInert(pause, blocked || settingsTop || completeTop);
    setInert(fallback, bootTop);
    setInert(settings, blocked || completeTop);
    setInert(complete, blocked || settingsTop);
  }

  #openSettings(origin = 'menu') {
    const { settings, menu, pause, settingsReturnHint } = this.#els;
    if (!settings) return;
    const source = origin === 'pause' ? 'pause' : 'menu';
    if (source === 'pause' && !this.#shown(pause)) return;
    if (source === 'menu' && !this.#shown(menu)) return;
    this.#settingsOrigin = source;
    this.#setText(settingsReturnHint, source === 'pause' ? '返回暂停界面' : '返回主菜单');
    settings.hidden = false;
    this.#syncInert();
    this.#syncPointerHint();
    this.#focus(this.#els.settingsMusic ?? this.#els.settingsBack ?? settings);
  }

  #closeSettings({ restoreFocus = false } = {}) {
    const { settings } = this.#els;
    const wasOpen = this.#shown(settings);
    if (wasOpen) {
      this.#blurWithin([settings]);
      settings.hidden = true;
    }
    this.#syncInert();
    if (restoreFocus && wasOpen) {
      const target = this.#settingsOrigin === 'pause' ? this.#els.pauseSettings : this.#els.menuSettings;
      if (target && !target.hidden && !target.disabled) this.#focus(target);
    }
  }

  #readSettingsFromControls() {
    const { settingsMusic, settingsSfx, settingsMuted, settingsSensitivity, settingsQuality } = this.#els;
    const base = this.#settings;
    const read = (input, key) => {
      if (!input) return base[key];
      return input.value;
    };
    let quality = base.quality;
    for (const input of settingsQuality) {
      if (input && input.checked && QUALITY_LEVELS.includes(input.value)) quality = input.value;
    }
    return normalizeSettings({
      musicVolume: read(settingsMusic, 'musicVolume'),
      sfxVolume: read(settingsSfx, 'sfxVolume'),
      muted: settingsMuted ? Boolean(settingsMuted.checked) : base.muted,
      sensitivity: read(settingsSensitivity, 'sensitivity'),
      quality,
    }, base);
  }

  #onSettingsInput() {
    const next = this.#readSettingsFromControls();
    const changed = !sameSettings(next, this.#settings);
    this.#settings = next;
    this.#renderSettings();
    if (!changed) return;
    const callback = this.#handlers.settingsChanged;
    if (typeof callback === 'function') callback({ ...next });
  }

  #renderSettings() {
    const {
      settingsMusic, settingsSfx, settingsMuted, settingsSensitivity, settingsQuality,
      settingsMusicValue, settingsSfxValue, settingsMutedState, settingsSensitivityValue,
    } = this.#els;
    const s = this.#settings;

    const paintRange = (input, output, value, min, max, text, ariaText) => {
      if (input) {
        if (Number(input.value) !== value) input.value = String(value);
        const ratio = Math.max(0, Math.min(1, (value - min) / (max - min)));
        if (input.style && typeof input.style.setProperty === 'function') {
          input.style.setProperty('--fill', (ratio * 100).toFixed(2) + '%');
        }
        input.setAttribute('aria-valuetext', ariaText);
      }
      if (output) output.textContent = text;
    };

    const musicPercent = Math.round(s.musicVolume * 100);
    const sfxPercent = Math.round(s.sfxVolume * 100);
    const sensitivityText = s.sensitivity.toFixed(2) + '×';
    paintRange(settingsMusic, settingsMusicValue, s.musicVolume, 0, 1, musicPercent + '%', musicPercent + '%');
    paintRange(settingsSfx, settingsSfxValue, s.sfxVolume, 0, 1, sfxPercent + '%', sfxPercent + '%');
    paintRange(settingsSensitivity, settingsSensitivityValue, s.sensitivity, 0.5, 1.8, sensitivityText, s.sensitivity.toFixed(2) + ' 倍');
    if (settingsMuted) settingsMuted.checked = s.muted;
    if (settingsMutedState) settingsMutedState.textContent = s.muted ? '已静音' : '未静音';
    for (const input of settingsQuality) {
      if (input) input.checked = input.value === s.quality;
    }
  }

  #onKeyDown(event) {
    if (this.#destroyed || !event) return;
    const key = event.key;
    const { settings, complete, pause, menu, boot, fallback } = this.#els;
    const blocked = this.#shown(boot) || this.#shown(fallback);
    const settingsOpen = !blocked && this.#shown(settings);
    if (key === 'Escape' || key === 'Esc' || event.code === 'Escape') {
      if (settingsOpen) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
        else if (typeof event.stopPropagation === 'function') event.stopPropagation();
        this.#closeSettings({ restoreFocus: true });
      }
      return;
    }
    // 设置打开时，键盘只服务于面板本身：不让游戏输入层把手持按键记下，
    // 更不让它 preventDefault 取消方向键调滑杆、方向键选画质或空格拨开关。
    if (settingsOpen) {
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      if (key === 'Tab') this.#handleTab(event);
      return;
    }
    // 焦点位于任意覆盖层按钮/表单控件时，同样把原生键盘操作留给控件（空格激活按钮等），
    // 避免窗口层的游戏按键拦截覆盖默认行为；画布持有焦点时不做任何拦截。
    const target = event.target;
    if (target && typeof target.closest === 'function') {
      const control = target.closest('button, input, select, textarea, a[href], [role="button"], [role="tab"]');
      if (control) {
        for (const section of [menu, pause, complete]) {
          if (section && typeof section.contains === 'function' && section.contains(control)) {
            if (typeof event.stopPropagation === 'function') event.stopPropagation();
            break;
          }
        }
      }
    }
    if (key === 'Tab') this.#handleTab(event);
  }

  #handleTab(event) {
    const { boot, fallback, settings, complete } = this.#els;
    if (this.#shown(boot) || this.#shown(fallback)) return;
    const modal = this.#shown(settings) ? settings : (this.#shown(complete) ? complete : null);
    if (!modal || typeof modal.querySelectorAll !== 'function') return;
    const focusables = Array.from(modal.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'))
      .filter((el) => el
        && !el.disabled
        && !el.hidden
        && el.tabIndex >= 0
        && el.getAttribute('aria-hidden') !== 'true'
        && (typeof el.closest !== 'function' || !el.closest('[hidden]')));
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = this.#root.activeElement ?? null;
    const inside = Boolean(active && typeof modal.contains === 'function' && modal.contains(active));
    if (event.shiftKey) {
      if (!inside || active === first) {
        event.preventDefault();
        this.#focus(last);
      }
    } else if (!inside || active === last) {
      event.preventDefault();
      this.#focus(first);
    }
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
