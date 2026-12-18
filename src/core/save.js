import { SAVE_KEY, SAVE_VERSION } from './config.js';

/**
 * M2 章节检查点存档（版本 2，键 star-ember-save-v2）。
 * 仅记录最近光站、已访问光站、白盒/第一章完成标记与已点亮灯塔；不保存半完成的谜题状态。
 * 谜题按检查点确定性恢复：初火台回到三铃未鸣，风车台保证三铃已鸣但风车/雾障重置，
 * 灯塔点亮后的完成态则整体恢复为灯火已亮。任何读写失败都不会抛到游戏主流程。
 */
export class SaveStore {
  constructor(storage = null, key = SAVE_KEY) {
    this.key = key;
    this.storage = storage === null ? defaultStorage() : storage;
  }

  /** 返回合法的存档数据；不存在、损坏、旧版本或结构不合法时返回 null。 */
  load() {
    if (!this.storage) return null;
    let raw;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      return validateSave(data) ? normalizeSave(data) : null;
    } catch {
      return null;
    }
  }

  /** 写入存档；storage 不可用或配额已满时返回 false，不抛错。 */
  save(data) {
    if (!this.storage) return false;
    if (!validateSave(data)) return false;
    const payload = normalizeSave(data);
    payload.savedAt = Date.now();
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
    // 触发一次访问以确认没有被隐私策略禁用。
    const probe = '__star_ember_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null;
  }
}

/** 校验结构；旧版本（version !== SAVE_VERSION）一律视为无效并回退到安全默认值。 */
export function validateSave(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (data.version !== SAVE_VERSION) return false;
  if (typeof data.checkpointId !== 'string' || data.checkpointId.length === 0) return false;
  if (!Array.isArray(data.visited) || data.visited.some((id) => typeof id !== 'string')) return false;
  if (typeof data.completed !== 'boolean') return false;
  if (typeof data.lighthouseLit !== 'boolean') return false;
  if (data.chapterId != null && (typeof data.chapterId !== 'string' || data.chapterId.length === 0)) return false;
  return true;
}

export function normalizeSave(data) {
  const lit = Boolean(data.completed || data.lighthouseLit);
  const visited = [...new Set(data.visited)];
  if (!visited.includes(data.checkpointId)) visited.unshift(data.checkpointId);
  const out = {
    version: SAVE_VERSION,
    checkpointId: data.checkpointId,
    visited,
    completed: lit,
    lighthouseLit: lit,
    savedAt: Number.isFinite(data.savedAt) ? data.savedAt : Date.now(),
  };
  if (data.chapterId) out.chapterId = data.chapterId;
  return out;
}

/**
 * 存档引用的光站必须存在于当前关卡；第一章存档还必须满足检查点不变量：
 * - 灯塔点亮 = completed = lighthouseLit，且检查点必为望海台；
 * - 未点亮时不能在望海台检查点（该检查点只随通关解锁）。
 */
export function sanitizeLoadedSave(data, course) {
  if (!data) return null;
  if (data.chapterId && data.chapterId !== course.id) return null;
  const ids = new Set(course.stations.map((s) => s.id));
  if (!ids.has(data.checkpointId)) return null;
  const lit = Boolean(data.completed || data.lighthouseLit);
  const finishId = course.finishStationId;
  let checkpointId = data.checkpointId;
  if (lit) checkpointId = finishId;
  else if (checkpointId === finishId) return null;
  const visited = [...new Set(data.visited.filter((id) => ids.has(id)))];
  if (!visited.includes(checkpointId)) visited.push(checkpointId);
  if (!visited.includes('dawn') && checkpointId === 'dawn') visited.unshift('dawn');
  const out = { ...data, checkpointId, visited, completed: lit, lighthouseLit: lit };
  if (lit && !out.visited.includes(finishId)) out.visited.push(finishId);
  return out;
}
