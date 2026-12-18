import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SettingsStore, normalizeSettings, settingsEqual, scaledSensitivity, DEFAULT_SETTINGS, SETTINGS_KEY, SETTINGS_RANGES,
} from '../../src/core/settings.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); },
  };
}

test('normalizeSettings：缺失/非法值回退默认，数值按范围夹取并保留两位小数，画质仅接受三档', () => {
  assert.deepEqual(normalizeSettings(null), { ...DEFAULT_SETTINGS });
  assert.deepEqual(normalizeSettings('bad'), { ...DEFAULT_SETTINGS });
  assert.deepEqual(normalizeSettings([]), { ...DEFAULT_SETTINGS });
  const c = normalizeSettings({ musicVolume: 2, sfxVolume: -1, muted: 1, sensitivity: 99, quality: 'ultra' });
  assert.equal(c.musicVolume, 1);
  assert.equal(c.sfxVolume, 0);
  assert.equal(c.muted, false);
  assert.equal(c.sensitivity, SETTINGS_RANGES.sensitivity.max);
  assert.equal(c.quality, 'high');
  const d = normalizeSettings({ musicVolume: 0.33333, sfxVolume: '0.5', sensitivity: 0.71, quality: 'medium', muted: true });
  assert.equal(d.musicVolume, 0.33);
  assert.equal(d.sfxVolume, 0.5);
  assert.equal(d.sensitivity, 0.71);
  assert.equal(d.quality, 'medium');
  assert.equal(d.muted, true);
});

test('settingsEqual 与 scaledSensitivity：按规整后的值比较并只缩放镜头灵敏度', () => {
  assert.equal(settingsEqual({ musicVolume: 1, sensitivity: 1 }, { musicVolume: 1, sensitivity: 1, quality: 'high' }), true);
  assert.equal(settingsEqual({ musicVolume: 0.5 }, { musicVolume: 0.6 }), false);
  assert.equal(settingsEqual({ muted: true }, { muted: false }), false);
  const base = 0.00225;
  assert.ok(Math.abs(scaledSensitivity(base, { sensitivity: 1 }) - base) < 1e-12);
  assert.ok(Math.abs(scaledSensitivity(base, { sensitivity: 1.5 }) - base * 1.5) < 1e-12);
  assert.ok(Math.abs(scaledSensitivity(base, { sensitivity: 99 }) - base * SETTINGS_RANGES.sensitivity.max) < 1e-12);
});

test('SettingsStore 读写独立键，损坏 JSON/旧结构/非法值回退默认值，不抛异常', () => {
  const storage = memoryStorage();
  const store = new SettingsStore(storage);
  assert.equal(store.key, SETTINGS_KEY);
  assert.deepEqual(store.load(), { ...DEFAULT_SETTINGS });
  const saved = store.save({ musicVolume: 0.3, sfxVolume: 0.4, muted: true, sensitivity: 1.25, quality: 'low' });
  assert.equal(saved, true);
  assert.ok(storage.map.get(SETTINGS_KEY).includes('"quality":"low"'));
  assert.deepEqual(store.load(), { musicVolume: 0.3, sfxVolume: 0.4, muted: true, sensitivity: 1.25, quality: 'low' });
  storage.setItem(SETTINGS_KEY, '{broken');
  assert.deepEqual(store.load(), { ...DEFAULT_SETTINGS });
  storage.setItem(SETTINGS_KEY, JSON.stringify({ musicVolume: 9, quality: 'nope' }));
  const loaded = store.load();
  assert.equal(loaded.musicVolume, 1);
  assert.equal(loaded.quality, DEFAULT_SETTINGS.quality);
  store.remove();
  assert.equal(storage.map.has(SETTINGS_KEY), false);
});

test('存储被禁用/抛异常时设置安全降级', () => {
  const broken = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('denied'); },
  };
  const store = new SettingsStore(broken);
  assert.deepEqual(store.load(), { ...DEFAULT_SETTINGS });
  assert.equal(store.save({ musicVolume: 0.5 }), false);
  store.remove();
  const empty = new SettingsStore(null);
  assert.equal(empty.storage, null);
  assert.deepEqual(empty.load(), { ...DEFAULT_SETTINGS });
  assert.equal(empty.save({ musicVolume: 0.5 }), false);
});
