import test from 'node:test';
import assert from 'node:assert/strict';
import { SaveStore, sanitizeLoadedSave, validateSave, normalizeSave } from '../../src/core/save.js';
import { COURSE } from '../../src/world/course.js';
import { SAVE_KEY, SAVE_VERSION } from '../../src/core/config.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); },
  };
}

test('SaveStore 写入并读取有效的检查点存档（键带版本号）', () => {
  const storage = memoryStorage();
  const store = new SaveStore(storage);
  assert.equal(store.key, SAVE_KEY);
  const ok = store.save({ version: SAVE_VERSION, checkpointId: 'return', visited: ['ember', 'return'], completed: false });
  assert.equal(ok, true);
  const raw = storage.map.get(SAVE_KEY);
  assert.ok(raw.includes('return'));
  const loaded = store.load();
  assert.equal(loaded.checkpointId, 'return');
  assert.deepEqual(loaded.visited, ['ember', 'return']);
  assert.equal(loaded.completed, false);
  assert.equal(typeof loaded.savedAt, 'number');
});

test('validateSave/normalizeSave：去重并确保最近光站在已访问集合中', () => {
  const input = { version: 1, checkpointId: 'lookout', visited: ['ember', 'return', 'ember'], completed: true, savedAt: 123 };
  assert.equal(validateSave(input), true);
  const normalized = normalizeSave(input);
  assert.deepEqual(normalized.visited, ['lookout', 'ember', 'return']);
  assert.equal(normalized.savedAt, 123);
  assert.equal(validateSave(null), false);
  assert.equal(validateSave([]), false);
  assert.equal(validateSave({ ...input, version: 2 }), false);
  assert.equal(validateSave({ ...input, visited: [1, 2] }), false);
  assert.equal(validateSave({ ...input, completed: 'yes' }), false);
});

test('损坏 JSON、旧版本与结构错误都回退为 null，不会抛出异常', () => {
  const storage = memoryStorage({ [SAVE_KEY]: '{not json' });
  const store = new SaveStore(storage);
  assert.equal(store.load(), null);
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 0, checkpointId: 'ember' }));
  assert.equal(store.load(), null);
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 1, checkpointId: 42, visited: [], completed: false }));
  assert.equal(store.load(), null);
  storage.setItem(SAVE_KEY, 'null');
  assert.equal(store.load(), null);
  assert.equal(store.save({ broken: true }), false);
});

test('localStorage 抛异常（隐私模式/配额满）时读写安全降级', () => {
  const broken = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('denied'); },
  };
  const store = new SaveStore(broken);
  assert.equal(store.load(), null);
  assert.equal(store.save({ version: 1, checkpointId: 'ember', visited: ['ember'], completed: false }), false);
  store.remove();
  const empty = new SaveStore(null);
  assert.equal(empty.storage, null);
  assert.equal(empty.load(), null);
  assert.equal(empty.save({ version: 1, checkpointId: 'ember', visited: ['ember'], completed: false }), false);
});

test('sanitizeLoadedSave：未知光站丢弃，最近光站无效则整档作废', () => {
  const valid = sanitizeLoadedSave({ version: 1, checkpointId: 'return', visited: ['ghost', 'ember', 'return', 'lookout'], completed: false, savedAt: 1 }, COURSE);
  assert.deepEqual(valid.visited, ['ember', 'return', 'lookout']);
  assert.equal(valid.checkpointId, 'return');
  assert.equal(sanitizeLoadedSave({ version: 1, checkpointId: 'nowhere', visited: [], completed: false, savedAt: 1 }, COURSE), null);
  assert.equal(sanitizeLoadedSave(null, COURSE), null);
});
