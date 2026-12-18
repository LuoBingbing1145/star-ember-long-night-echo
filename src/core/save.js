import { SAVE_KEY, SAVE_VERSION } from './config.js';

/**
 * 最小可用的 localStorage 存档（M1）：只记录最近光站、已访问光站与白盒路线完成标记。
 * 文档 6.3 中的设置、章节进度与终局快照在后续里程碑扩展；这里先把容错与版本化做对。
 * 任何读写失败都不会抛到游戏主流程。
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
  return true;
}

export function normalizeSave(data) {
  const visited = [...new Set(data.visited)];
  if (!visited.includes(data.checkpointId)) visited.unshift(data.checkpointId);
  return {
    version: SAVE_VERSION,
    checkpointId: data.checkpointId,
    visited,
    completed: Boolean(data.completed),
    savedAt: Number.isFinite(data.savedAt) ? data.savedAt : Date.now(),
  };
}

/** 存档引用的光站必须存在于当前关卡；否则视为无效存档。 */
export function sanitizeLoadedSave(data, course) {
  if (!data) return null;
  const ids = new Set(course.stations.map((s) => s.id));
  if (!ids.has(data.checkpointId)) return null;
  const visited = [...new Set(data.visited.filter((id) => ids.has(id)))];
  if (!visited.includes(data.checkpointId)) visited.push(data.checkpointId);
  return { ...data, visited };
}
