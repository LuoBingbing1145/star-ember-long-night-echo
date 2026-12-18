import test from 'node:test';
import assert from 'node:assert/strict';
import { SaveStore, sanitizeLoadedSave, validateSave, normalizeSave } from '../../src/core/save.js';
import { COURSE } from '../../src/world/course.js';
import { SAVE_KEY, SAVE_VERSION, VERSION } from '../../src/core/config.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); },
  };
}

const validPayload = (overrides = {}) => ({
  version: SAVE_VERSION, chapterId: COURSE.id, checkpointId: 'gale',
  visited: ['dawn', 'gale'], completed: false, lighthouseLit: false, ...overrides,
});

test('版本与存档键已升级为 M2 v2，并写入/读取风车台检查点', () => {
  assert.equal(VERSION, '0.2.0');
  assert.equal(SAVE_VERSION, 2);
  assert.equal(SAVE_KEY, 'star-ember-save-v2');
  const storage = memoryStorage();
  const store = new SaveStore(storage);
  assert.equal(store.key, SAVE_KEY);
  const ok = store.save(validPayload());
  assert.equal(ok, true);
  const raw = storage.map.get(SAVE_KEY);
  assert.ok(raw.includes('"checkpointId":"gale"'));
  const loaded = store.load();
  assert.equal(loaded.version, 2);
  assert.equal(loaded.chapterId, COURSE.id);
  assert.equal(loaded.checkpointId, 'gale');
  assert.deepEqual(loaded.visited, ['dawn', 'gale']);
  assert.equal(loaded.completed, false);
  assert.equal(loaded.lighthouseLit, false);
  assert.equal(typeof loaded.savedAt, 'number');
  // 模拟刷新：新的 SaveStore 实例读同一个 storage。
  assert.equal(new SaveStore(storage).load().checkpointId, 'gale');
});

test('validateSave/normalizeSave：去重、补齐最近光站并统一 completed/lighthouseLit', () => {
  const input = { version: 2, checkpointId: 'tidewatch', visited: ['dawn', 'gale', 'dawn'], completed: true, lighthouseLit: true, savedAt: 123 };
  assert.equal(validateSave(input), true);
  const normalized = normalizeSave(input);
  assert.deepEqual(normalized.visited, ['tidewatch', 'dawn', 'gale']);
  assert.equal(normalized.savedAt, 123);
  assert.equal(normalized.completed, true);
  assert.equal(normalized.lighthouseLit, true);
  // 任一完成字段为真即一致地视为灯火已点亮。
  const lit = normalizeSave({ ...input, completed: false, lighthouseLit: true });
  assert.equal(lit.completed, true);
  assert.equal(lit.lighthouseLit, true);
  assert.equal(validateSave(null), false);
  assert.equal(validateSave([]), false);
  assert.equal(validateSave({ ...input, version: 1 }), false);
  assert.equal(validateSave({ ...input, visited: [1, 2] }), false);
  assert.equal(validateSave({ ...input, completed: 'yes' }), false);
  assert.equal(validateSave({ ...input, lighthouseLit: 'yes' }), false);
  assert.equal(validateSave({ ...input, checkpointId: '' }), false);
  assert.equal(validateSave({ ...input, chapterId: 42 }), false);
});

test('损坏 JSON、旧版本 v1、未知结构与旧存档键都回退为 null，不会抛出异常', () => {
  const storage = memoryStorage({ [SAVE_KEY]: '{not json' });
  const store = new SaveStore(storage);
  assert.equal(store.load(), null);
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 0, checkpointId: 'dawn' }));
  assert.equal(store.load(), null);
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 1, checkpointId: 'ember', visited: ['ember'], completed: false }));
  assert.equal(store.load(), null, '旧版白盒存档应被安全忽略');
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 2, checkpointId: 42, visited: [], completed: false, lighthouseLit: false }));
  assert.equal(store.load(), null);
  storage.setItem(SAVE_KEY, 'null');
  assert.equal(store.load(), null);
  assert.equal(store.save({ broken: true }), false);
  // 旧键 star-ember-save-v1 不再被 v2 store 读取。
  const legacy = memoryStorage({ 'star-ember-save-v1': JSON.stringify({ version: 1, checkpointId: 'ember', visited: ['ember'], completed: true }) });
  assert.equal(new SaveStore(legacy).load(), null);
});

test('localStorage 抛异常（隐私模式/配额满）时读写安全降级', () => {
  const broken = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('denied'); },
  };
  const store = new SaveStore(broken);
  assert.equal(store.load(), null);
  assert.equal(store.save(validPayload()), false);
  store.remove();
  const empty = new SaveStore(null);
  assert.equal(empty.storage, null);
  assert.equal(empty.load(), null);
  assert.equal(empty.save(validPayload()), false);
});

test('sanitizeLoadedSave：过滤未知光站、校验章节与检查点不变量', () => {
  const valid = sanitizeLoadedSave({ ...validPayload({ visited: ['ghost', 'dawn', 'gale', 'lookout'] }), savedAt: 1 }, COURSE);
  assert.deepEqual(valid.visited, ['dawn', 'gale']);
  assert.equal(valid.checkpointId, 'gale');
  assert.equal(valid.completed, false);
  assert.equal(valid.lighthouseLit, false);

  assert.equal(sanitizeLoadedSave(validPayload({ checkpointId: 'nowhere' }), COURSE), null);
  assert.equal(sanitizeLoadedSave(validPayload({ chapterId: 'moor-of-winds-graybox' }), COURSE), null);
  assert.equal(sanitizeLoadedSave(null, COURSE), null);
  // 未点亮灯塔时不能停留在只随通关解锁的望海台检查点。
  assert.equal(sanitizeLoadedSave(validPayload({ checkpointId: 'tidewatch', visited: ['dawn', 'tidewatch'], completed: false, lighthouseLit: false }), COURSE), null);

  // 完成态：检查点归一为望海台，visited 补全终点，两个完成字段一致。
  const done = sanitizeLoadedSave(validPayload({ checkpointId: 'gale', visited: ['dawn', 'gale'], completed: true, lighthouseLit: true }), COURSE);
  assert.equal(done.checkpointId, 'tidewatch');
  assert.equal(done.completed, true);
  assert.equal(done.lighthouseLit, true);
  assert.ok(done.visited.includes('tidewatch'));

  // 非完成态但不小心放入望海台 visited 仍会被过滤（只保留合法 id）。
  const partial = sanitizeLoadedSave(validPayload({ checkpointId: 'gale', visited: ['dawn', 'gale', 'tidewatch'], completed: false, lighthouseLit: false }), COURSE);
  assert.equal(partial.checkpointId, 'gale');
  assert.equal(partial.completed, false);
  assert.ok(partial.visited.includes('tidewatch'));
});
