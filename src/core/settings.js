/**
 * 用户设置（音乐音量、音效音量、静音、镜头灵敏度、画质）。
 * 与关卡存档分开持久化：设置不属于旅程进度，新游戏或删除存档不应重置偏好。
 * M2 提前落地了设置面板所需的最小集合；完整章节选择/终局快照等仍归 M4。
 */
export const SETTINGS_KEY = 'star-ember-settings-v1';

export const QUALITY_OPTIONS = Object.freeze(['high', 'medium', 'low']);

export const SETTINGS_RANGES = Object.freeze({
  musicVolume: Object.freeze({ min: 0, max: 1 }),
  sfxVolume: Object.freeze({ min: 0, max: 1 }),
  sensitivity: Object.freeze({ min: 0.5, max: 1.8 }),
});

export const DEFAULT_SETTINGS = Object.freeze({
  musicVolume: 0.62,
  sfxVolume: 0.78,
  muted: false,
  sensitivity: 1.0,
  quality: 'high',
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function numberIn(value, range, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(clamp(n, range.min, range.max) * 100) / 100;
}

/** 把任意对象规整为完整、合法的设置；缺失/非法字段回到安全默认值。 */
export function normalizeSettings(input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  return {
    musicVolume: numberIn(src.musicVolume, SETTINGS_RANGES.musicVolume, DEFAULT_SETTINGS.musicVolume),
    sfxVolume: numberIn(src.sfxVolume, SETTINGS_RANGES.sfxVolume, DEFAULT_SETTINGS.sfxVolume),
    muted: typeof src.muted === 'boolean' ? src.muted : DEFAULT_SETTINGS.muted,
    sensitivity: numberIn(src.sensitivity, SETTINGS_RANGES.sensitivity, DEFAULT_SETTINGS.sensitivity),
    quality: QUALITY_OPTIONS.includes(src.quality) ? src.quality : DEFAULT_SETTINGS.quality,
  };
}

/** 比较两份设置的关键字段是否一致（用于跳过重复持久化/应用）。 */
export function settingsEqual(a, b) {
  const x = normalizeSettings(a);
  const y = normalizeSettings(b);
  return x.musicVolume === y.musicVolume && x.sfxVolume === y.sfxVolume && x.muted === y.muted
    && x.sensitivity === y.sensitivity && x.quality === y.quality;
}

/** 将设置乘到基础镜头上：只返回缩放后的灵敏度，不修改全局 CAMERA。 */
export function scaledSensitivity(baseSensitivity, settings) {
  const factor = normalizeSettings(settings).sensitivity;
  return baseSensitivity * factor;
}

export class SettingsStore {
  constructor(storage = null, key = SETTINGS_KEY) {
    this.key = key;
    this.storage = storage === null ? defaultStorage() : storage;
  }

  /** 读取设置；不存在、损坏或非法时回退默认值，绝不抛错。 */
  load() {
    if (!this.storage) return normalizeSettings(null);
    let raw;
    try { raw = this.storage.getItem(this.key); } catch { return normalizeSettings(null); }
    if (!raw) return normalizeSettings(null);
    try { return normalizeSettings(JSON.parse(raw)); } catch { return normalizeSettings(null); }
  }

  /** 写入设置；storage 不可用时返回 false，不抛错。 */
  save(settings) {
    const payload = normalizeSettings(settings);
    if (!this.storage) return false;
    try {
      this.storage.setItem(this.key, JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  remove() {
    if (!this.storage) return;
    try { this.storage.removeItem(this.key); } catch { /* 忽略存储异常 */ }
  }
}

function defaultStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const probe = '__star_ember_settings_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null;
  }
}
