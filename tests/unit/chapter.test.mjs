import test from 'node:test';
import assert from 'node:assert/strict';
import { ChapterState } from '../../src/core/chapter.js';
import { COURSE } from '../../src/world/course.js';

const fresh = () => new ChapterState(COURSE);

test('风铃顺序：必须按 双叶 → 单叶 → 三叶 共鸣，进度与下一目标同步更新', () => {
  const c = fresh();
  assert.equal(c.progress, 0);
  assert.equal(c.nextBellId, 'double');
  assert.equal(c.objectiveText().includes('风纹碑'), true);
  const hint = c.readHint();
  assert.equal(hint.first, true);
  assert.equal(hint.text, '双叶 → 单叶 → 三叶');
  assert.equal(c.readHint().first, false);
  assert.ok(c.objectiveText().includes('双叶铃'));

  let r = c.ringBell('double');
  assert.equal(r.ok, true); assert.equal(r.type, 'correct'); assert.equal(r.progress, 1); assert.equal(r.nextBellId, 'single');
  assert.deepEqual(c.awakened, ['double']);
  assert.ok(c.objectiveText().includes('单叶铃'));

  r = c.ringBell('single');
  assert.equal(r.ok, true); assert.equal(r.progress, 2); assert.equal(r.nextBellId, 'triple');
  assert.ok(c.objectiveText().includes('三叶铃'));

  r = c.ringBell('triple');
  assert.equal(r.ok, true); assert.equal(r.type, 'complete'); assert.equal(r.progress, 3); assert.equal(c.bellsSolved, true); assert.equal(c.nextBellId, null);
  assert.ok(c.objectiveText().includes('滑翔到风车台'));
  assert.equal(c.windmillAwake, false, '三铃齐鸣只解锁风车，不自动唤醒风车');
  assert.equal(c.ringBell('triple').type, 'already');
  assert.equal(c.ringBell('missing').type, 'unknown');
});

test('错序会令已应和的风铃全部沉寂，并告知期望的下一声', () => {
  const c = fresh();
  c.ringBell('double');
  const wrong = c.ringBell('triple');
  assert.equal(wrong.ok, false);
  assert.equal(wrong.type, 'wrong');
  assert.equal(wrong.expectedId, 'single');
  assert.equal(wrong.nextBellId, 'single');
  assert.deepEqual(wrong.resetIds, ['double']);
  assert.equal(c.progress, 0);
  assert.deepEqual(c.awakened, []);
  assert.equal(c.nextBellId, 'double');
  assert.equal(c.hintRead, true, '已解读的提示不会因错序被抹去');
  const firstWrong = c.ringBell('triple');
  assert.equal(firstWrong.type, 'wrong');
  assert.equal(firstWrong.expectedId, 'double');
  assert.equal(firstWrong.progress, 0);

  c.ringBell('double'); c.ringBell('single');
  const repeat = c.ringBell('double');
  assert.equal(repeat.type, 'already');
  assert.equal(repeat.progress, 2, '重复共鸣已应和的风铃不改变进度');
  assert.deepEqual(c.awakened, ['double', 'single']);
});

test('风车必须三铃齐鸣后唤醒；风车唤醒即驱散雾障，灯塔必须风车唤醒后点亮', () => {
  const c = fresh();
  assert.equal(c.awakenWindmill().type, 'locked');
  assert.equal(c.lightLighthouse().type, 'locked');
  assert.equal(c.fogCleared, false);
  c.ringBell('double'); c.ringBell('single'); c.ringBell('triple');
  assert.equal(c.lightLighthouse().type, 'locked', '风车未醒时灯塔仍锁定');
  const w = c.awakenWindmill();
  assert.equal(w.ok, true); assert.equal(w.type, 'awake');
  assert.equal(c.windmillAwake, true); assert.equal(c.fogCleared, true);
  assert.equal(c.awakenWindmill().type, 'already');
  assert.ok(c.objectiveText().includes('望海灯塔'));
  const l = c.lightLighthouse();
  assert.equal(l.ok, true); assert.equal(l.type, 'lit');
  assert.equal(c.lighthouseLit, true);
  assert.equal(c.lightLighthouse().type, 'already');
  assert.ok(c.objectiveText().includes('灯火已亮'));
  assert.equal(c.ringBell('double').type, 'finished');
  assert.equal(c.awakenWindmill().type, 'finished');
});

test('按检查点恢复：初火台重置全部谜题，风车台保留三铃但重置风车/雾障，完成态全部恢复', () => {
  const c = fresh();
  c.readHint(); c.ringBell('double'); c.ringBell('single'); c.ringBell('triple'); c.awakenWindmill();
  assert.equal(c.windmillAwake, true);
  c.restoreForCheckpoint('dawn', { completed: false });
  assert.equal(c.progress, 0); assert.equal(c.windmillAwake, false); assert.equal(c.fogCleared, false); assert.equal(c.hintRead, false); assert.equal(c.lighthouseLit, false);

  c.restoreForCheckpoint('gale', { completed: false });
  assert.equal(c.progress, 3); assert.equal(c.bellsSolved, true); assert.equal(c.hintRead, true);
  assert.equal(c.windmillAwake, false); assert.equal(c.fogCleared, false); assert.equal(c.lighthouseLit, false);
  assert.ok(c.objectiveText().includes('唤醒眠风风车'));
  assert.equal(c.awakenWindmill().ok, true);

  c.restoreForCheckpoint('tidewatch', { completed: true });
  assert.equal(c.progress, 3); assert.equal(c.windmillAwake, true); assert.equal(c.fogCleared, true);
  assert.equal(c.lighthouseLit, true); assert.equal(c.hintRead, true); assert.equal(c.bellsSolved, true);
  c.resetAll();
  assert.equal(c.lighthouseLit, true, '已点亮的灯火不会因普通重置熄灭');
});

test('快照包含 HUD 与测试所需的全部字段且与状态一致', () => {
  const c = fresh();
  c.readHint();
  c.ringBell('double');
  const s = c.snapshot();
  assert.deepEqual(Object.keys(s).sort(), ['awakened', 'bellsSolved', 'fogCleared', 'hintRead', 'lighthouseLit', 'nextBellId', 'nextBellName', 'progress', 'total', 'windmillAwake'].sort());
  assert.equal(s.progress, 1);
  assert.equal(s.total, 3);
  assert.deepEqual(s.awakened, ['double']);
  assert.equal(s.nextBellId, 'single');
  assert.equal(s.nextBellName, '单叶铃');
  assert.equal(s.bellsSolved, false);
  assert.equal(s.hintRead, true);
  assert.equal(s.fogCleared, false);
  assert.equal(s.lighthouseLit, false);
});
