import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DIRECTIONS,
  MIRROR_ORIENTATIONS,
  flipOrientation,
  reflectDirection,
  validatePuzzle,
  tracePulse,
  resolveStrike,
  previewReflection,
} from '../src/rules.js';
import { PUZZLES, PUZZLE_ORDER, getPuzzle } from '../src/puzzles.js';
import { MirrorLakeSession } from '../src/session.js';
import { solvePuzzle, enumerateMirrorConfigurations } from '../src/solver.js';
import { renderPuzzleMap } from '../src/render.js';

const sessionAt = (puzzleId) =>
  new MirrorLakeSession(PUZZLES, { startIndex: PUZZLE_ORDER.indexOf(puzzleId) });

function playPlan(session, plan) {
  const events = [];
  for (const action of plan.actions) {
    if (action.type === 'rotate-mirror') events.push(session.rotateMirror(action.mirrorId));
    else if (action.type === 'strike') events.push(session.strike());
    else throw new Error('未知动作：' + action.type);
  }
  return events;
}

test('四关数据完整：顺序、初始地图与中文线索字段一致', () => {
  assert.deepEqual(PUZZLE_ORDER, ['m1', 'm2', 'm3', 'm4']);
  assert.deepEqual(PUZZLES.map((puzzle) => puzzle.order), [1, 2, 3, 4]);
  for (const puzzle of PUZZLES) {
    assert.equal(validatePuzzle(puzzle), true);
    assert.deepEqual(renderPuzzleMap(puzzle), puzzle.initialMap, puzzle.id + ' 的初始地图应与数据生成结果一致');
    assert.deepEqual(puzzle.requiredOrder, ['moon', 'tide']);
    assert.equal(puzzle.lights.length, 2);
    assert.equal(puzzle.source.direction, 'S');
    assert.ok(puzzle.insight && puzzle.clue && puzzle.wardenWhisper && puzzle.explicitHint && puzzle.successText);
  }
});

test('每关只新增一个变量：回响→镜转向→顺序→双镜协同；规则类型标签自洽', () => {
  const seen = new Set();
  const addedPerPuzzle = [];
  const variables = [];
  for (const puzzle of PUZZLES) {
    const previous = new Set(seen);
    for (const mechanic of puzzle.mechanics) seen.add(mechanic);
    const added = [...seen].filter((mechanic) => !previous.has(mechanic));
    assert.ok(added.length <= 1, puzzle.id + ' 不应一次新增多个规则类型');
    if (puzzle.newMechanic === null) {
      assert.equal(added.length, 0, puzzle.id + ' 声明为综合迁移，不应新增规则类型');
    } else {
      assert.deepEqual(added, [puzzle.newMechanic], puzzle.id + ' 的新增规则类型应与 newMechanic 一致');
    }
    addedPerPuzzle.push(added);
    assert.equal(typeof puzzle.newVariable, 'string', puzzle.id + ' 必须声明本关新增的一个玩法变量');
    assert.ok(puzzle.newVariable.length > 0, puzzle.id + ' 的 newVariable 不能为空');
    variables.push(puzzle.newVariable);
  }
  // 玩法变量口径（2026-12-25 评审结论）：每关恰好新增一个变量，四个变量互不相同。
  assert.deepEqual(variables, ['echo', 'mirror', 'order', 'two-mirror']);
  assert.equal(new Set(variables).size, variables.length);
  // 规则类型标签口径：m4 不新增规则类型，但新增双镜协同变量（第二面镜）。
  assert.deepEqual(addedPerPuzzle, [['echo'], ['mirror'], ['order'], []]);
  assert.equal(PUZZLES[3].newMechanic, null);
  assert.equal(PUZZLES[3].newVariable, 'two-mirror');
  assert.equal(PUZZLES[3].mechanics.includes('two-mirror'), false);
  // 规则类型差集只核对设计自报的标签；m4 的镜数从 1 增至 2（配置空间 2→4），
  // 在玩法变量口径下记为 two-mirror（双镜协同），不是“无新变量”；认知负荷仍待试玩。
  assert.equal(PUZZLES[0].mirrors.length, 0);
  assert.equal(PUZZLES[1].mirrors.length, 1);
  assert.equal(PUZZLES[2].mirrors.length, 1);
  assert.equal(PUZZLES[3].mirrors.length, 2);
  assert.equal(PUZZLES[2].mechanics.includes('order'), true);
  assert.equal(PUZZLES[3].mechanics.includes('order'), true);
  assert.equal(PUZZLES[0].mechanics.includes('mirror'), false);
});

test('反射表符合屏幕坐标：/ 与反斜杠把四个方向各折 90°，且同向反射两次回原方向', () => {
  assert.equal(reflectDirection('S', '/'), 'W');
  assert.equal(reflectDirection('S', '\\'), 'E');
  assert.equal(reflectDirection('E', '/'), 'N');
  assert.equal(reflectDirection('E', '\\'), 'S');
  for (const orientation of MIRROR_ORIENTATIONS) {
    for (const direction of Object.keys(DIRECTIONS)) {
      const reflected = reflectDirection(direction, orientation);
      assert.ok(reflected && reflected !== direction);
      assert.equal(reflectDirection(reflected, orientation), direction);
    }
    assert.equal(flipOrientation(orientation), orientation === '/' ? '\\' : '/');
  }
  assert.equal(flipOrientation('x'), null);
  assert.equal(reflectDirection('S', 'x'), null);
});

test('P1 初响：直链一次共鸣按 月牙→满月 点亮并立即升起光桥', () => {
  const puzzle = getPuzzle('m1');
  const analysis = solvePuzzle(puzzle);
  assert.equal(analysis.solvable, true);
  assert.equal(analysis.minimalActions, 1);
  assert.deepEqual(analysis.shortestPlans[0].actions, [{ type: 'strike' }]);
  assert.equal(analysis.singlePulseSolutions.length, 1);

  const session = sessionAt('m1');
  assert.equal(session.currentPuzzle.id, 'm1');
  const strike = session.strike();
  assert.equal(strike.ok, true);
  assert.equal(strike.type, 'solved');
  assert.deepEqual(strike.newlyLit, ['moon', 'tide']);
  assert.deepEqual(strike.rejected, []);
  assert.deepEqual(strike.litLights, ['moon', 'tide']);
  assert.equal(strike.bridgeRaised, true);
  assert.equal(session.bridgeRaised, true);
  assert.equal(strike.trace.stopReason, 'out-of-bounds');
  assert.ok(strike.trace.encounteredLights.indexOf('moon') < strike.trace.encounteredLights.indexOf('tide'));

  const again = session.strike();
  assert.equal(again.ok, false);
  assert.equal(again.type, 'already-solved');
});

test('P2 折光：初始镜向落空；旋转一次后一次共鸣点亮双灯', () => {
  const puzzle = getPuzzle('m2');
  const analysis = solvePuzzle(puzzle);
  assert.equal(analysis.solvable, true);
  assert.equal(analysis.minimalActions, 2);
  assert.equal(analysis.singlePulseSolutions.length, 1);
  assert.deepEqual(analysis.singlePulseSolutions[0].mirrors, { m1: '\\' });
  assert.deepEqual(analysis.shortestPlans[0].actions, [
    { type: 'rotate-mirror', mirrorId: 'm1' },
    { type: 'strike' },
  ]);
  assert.equal(analysis.configurations.find((config) => config.mirrors.m1 === '/').outcome, 'incomplete');
  assert.equal(analysis.configurations.find((config) => config.mirrors.m1 === '\\').outcome, 'solved');

  const session = sessionAt('m2');
  const first = session.strike();
  assert.equal(first.ok, false);
  assert.equal(first.type, 'incomplete');
  assert.deepEqual(first.newlyLit, []);
  assert.deepEqual(first.litLights, []);
  assert.equal(session.bridgeRaised, false);
  assert.equal(first.trace.stopReason, 'left-flower-chain');

  const rotation = session.rotateMirror('m1');
  assert.equal(rotation.type, 'rotated');
  assert.equal(rotation.from, '/');
  assert.equal(rotation.to, '\\');

  const second = session.strike();
  assert.equal(second.ok, true);
  assert.equal(second.type, 'solved');
  assert.deepEqual(second.newlyLit, ['moon', 'tide']);
  assert.equal(session.bridgeRaised, true);
});

test('P3 先后：未轮到的满月灯不接应；已亮月牙灯保留；重置清空本节进展', () => {
  const session = sessionAt('m3');
  const untouched = session.resetSection();
  assert.equal(untouched.type, 'unchanged');
  assert.equal(untouched.changed, false);
  let result = session.strike();
  assert.equal(result.ok, false);
  assert.equal(result.type, 'wrong-order');
  assert.deepEqual(result.newlyLit, []);
  assert.deepEqual(result.rejected, ['tide']);
  assert.deepEqual(result.litLights, []);
  assert.equal(session.bridgeRaised, false);
  assert.equal(session.snapshot().lastOutcome, 'wrong-order');

  const rotation = session.rotateMirror('m1');
  assert.equal(rotation.to, '/');
  result = session.strike();
  assert.equal(result.ok, true);
  assert.equal(result.type, 'progress');
  assert.deepEqual(result.newlyLit, ['moon']);
  assert.deepEqual(result.litLights, ['moon']);
  assert.equal(session.bridgeRaised, false);

  // R / 回站：当前未完成小节清空，不留下半完成。
  const reset = session.resetSection();
  assert.equal(reset.type, 'reset');
  assert.equal(reset.changed, true);
  assert.deepEqual(session.snapshot().mirrors, { m1: '\\' });
  assert.deepEqual(session.snapshot().litLights, []);
  assert.equal(session.snapshot().lastOutcome, null);
  assert.equal(session.bridgeRaised, false);

  const analysis = solvePuzzle(getPuzzle('m3'));
  assert.equal(analysis.solvable, true);
  assert.equal(analysis.minimalActions, 4);
  assert.equal(analysis.singlePulseSolutions.length, 0);
  const events = playPlan(session, analysis.shortestPlans[0]);
  assert.equal(events.filter((event) => event.type === 'rotated').length, 2);
  assert.equal(events.filter((event) => event.type === 'progress').length, 1);
  assert.equal(events.length, 4);
  assert.equal(events.at(-1).type, 'solved');
  assert.deepEqual(events.at(-1).newlyLit, ['tide']);
  assert.equal(session.bridgeRaised, true);

  // 完成后回站不回退已升起的光桥与双灯。
  const after = session.resetSection();
  assert.equal(after.type, 'already-completed');
  assert.equal(after.changed, false);
  assert.equal(session.bridgeRaised, true);
  assert.deepEqual(session.snapshot().litLights, ['moon', 'tide']);
});

test('P4 镜湖回廊：两面镜 + 顺序综合；最短 5 步且两面镜都必须被旋转', () => {
  const puzzle = getPuzzle('m4');
  const analysis = solvePuzzle(puzzle);
  assert.equal(analysis.solvable, true);
  assert.equal(analysis.minimalActions, 5);
  assert.ok(analysis.shortestPlans.length >= 1);
  for (const plan of analysis.shortestPlans) {
    assert.equal(plan.actions.length, 5);
    assert.equal(plan.actions.filter((action) => action.type === 'strike').length, 2);
    for (const mirrorId of ['m1', 'm2']) {
      assert.ok(
        plan.actions.some((action) => action.type === 'rotate-mirror' && action.mirrorId === mirrorId),
        '最短解必须旋转过 ' + mirrorId,
      );
    }
    const session = sessionAt('m4');
    const events = playPlan(session, plan);
    assert.equal(events.at(-1).type, 'solved');
    assert.equal(session.bridgeRaised, true);
    assert.deepEqual(session.snapshot().litLights, ['moon', 'tide']);
  }

  assert.equal(analysis.singlePulseSolutions.length, 0);
  assert.equal(analysis.configurations.length, 4);
  const configAt = (m1, m2) => analysis.configurations.find((config) => config.mirrors.m1 === m1 && config.mirrors.m2 === m2);
  assert.equal(configAt('\\', '/').outcome, 'incomplete');
  assert.deepEqual(configAt('\\', '/').encounteredLights, []);
  assert.equal(configAt('\\', '\\').outcome, 'wrong-order');
  assert.deepEqual(configAt('\\', '\\').rejected, ['tide']);
  assert.equal(configAt('/', '/').outcome, 'progress');
  assert.deepEqual(configAt('/', '/').newlyLit, ['moon']);
  assert.equal(configAt('/', '\\').outcome, 'progress');

  // 手玩核对：初始共鸣无灯 → 左镜转 / 共鸣点亮月牙 → 左镜转回、右镜转成反斜杠 → 共鸣点亮满月。
  const session = sessionAt('m4');
  assert.equal(session.strike().type, 'incomplete');
  session.rotateMirror('m1');
  let result = session.strike();
  assert.equal(result.type, 'progress');
  assert.deepEqual(result.newlyLit, ['moon']);
  session.rotateMirror('m1');
  session.rotateMirror('m2');
  result = session.strike();
  assert.equal(result.type, 'solved');
  assert.deepEqual(result.newlyLit, ['tide']);
  assert.deepEqual(result.litLights, ['moon', 'tide']);
  assert.equal(session.bridgeRaised, true);
});

test('同一次脉冲先遇满月再遇月牙：只拒绝满月，随后月牙仍点亮；已亮月牙不会被清空', () => {
  // 顺序规则夹具：直接复用规则内核，不属于四关主线数据，也不接入正式游戏。
  const fixture = {
    id: 'fixture-order',
    title: '顺序规则夹具',
    width: 1,
    height: 5,
    reflectionAxisY: 5,
    source: { x: 0, y: 0, direction: 'S' },
    mirrors: [],
    lights: [
      { id: 'moon', x: 0, y: 4 },
      { id: 'tide', x: 0, y: 2 },
    ],
    requiredOrder: ['moon', 'tide'],
    flowers: [[0, 1], [0, 2], [0, 3], [0, 4]],
  };
  let result = resolveStrike(fixture, {}, []);
  assert.deepEqual(result.trace.encounteredLights, ['tide', 'moon']);
  assert.deepEqual(result.rejected, ['tide']);
  assert.deepEqual(result.newlyLit, ['moon']);
  assert.equal(result.outcome, 'progress');

  result = resolveStrike(fixture, {}, ['moon']);
  assert.equal(result.outcome, 'solved');
  assert.deepEqual(result.newlyLit, ['tide']);
  assert.deepEqual(result.litLights, ['moon', 'tide']);
});

test('倒影预演：是当前镜向真实光路的镜像、纯函数、不点亮任何灯', () => {
  const puzzle = getPuzzle('m2');
  const session = sessionAt('m2');
  const before = session.snapshot();
  const preview = session.preview();
  const trace = tracePulse(puzzle, { m1: '/' });
  assert.equal(preview.path.length, trace.path.length);
  assert.deepEqual(preview.path, trace.path.map(({ x, y }) => ({ x, y: 2 * puzzle.reflectionAxisY - y })));
  assert.equal(preview.axisY, 5);
  assert.equal(preview.stopReason, 'left-flower-chain');
  assert.deepEqual(session.snapshot(), before);
  assert.deepEqual(preview.litLights, []);
  assert.equal(preview.completed, false);

  // 直接调用纯函数与经过会话的预演一致。
  assert.deepEqual(previewReflection(puzzle, { m1: '/' }).path, preview.path);

  // 旋转镜后倒影随之改道，并映出两盏灯所在坐标的镜像。
  session.rotateMirror('m1');
  const changed = session.preview();
  assert.notDeepEqual(changed.path, preview.path);
  const mirrorY = (y) => 2 * puzzle.reflectionAxisY - y;
  assert.ok(changed.path.some((point) => point.x === 4 && point.y === mirrorY(4)));
  assert.ok(changed.path.some((point) => point.x === 6 && point.y === mirrorY(4)));
  assert.deepEqual(session.snapshot().litLights, [], '预演不得点亮灯');
  assert.deepEqual(session.snapshot().mirrors, { m1: '\\' });

  // 每关的倒影均满足镜像公式，且预演不会写入会话。
  for (const item of PUZZLES) {
    const current = sessionAt(item.id);
    const snapshot = current.snapshot();
    const geometry = tracePulse(item, snapshot.mirrors);
    const reflected = current.preview();
    assert.deepEqual(reflected.path, geometry.path.map(({ x, y }) => ({ x, y: 2 * item.reflectionAxisY - y })));
    assert.equal(reflected.axisY, item.reflectionAxisY);
    assert.deepEqual(current.snapshot(), snapshot);
  }
});

test('P3 的倒影在旋转前后分别映出满月分支与月牙分支', () => {
  const puzzle = getPuzzle('m3');
  const session = sessionAt('m3');
  const axis = puzzle.reflectionAxisY;
  const first = session.preview();
  assert.ok(first.path.some((point) => point.x === 6 && point.y === 2 * axis - 3), '初始镜向的倒影映出满月灯');
  session.rotateMirror('m1');
  const second = session.preview();
  assert.ok(second.path.some((point) => point.x === 2 && point.y === 2 * axis - 3), '旋转后的倒影映出月牙灯');
  assert.ok(!second.path.some((point) => point.x === 6 && point.y === 2 * axis - 3));
});

test('初始一次共鸣的反馈符合递进设计', () => {
  const results = {};
  for (const puzzle of PUZZLES) {
    const result = sessionAt(puzzle.id).strike();
    results[puzzle.id] = { type: result.type, newlyLit: result.newlyLit, rejected: result.rejected };
  }
  assert.deepEqual(results, {
    m1: { type: 'solved', newlyLit: ['moon', 'tide'], rejected: [] },
    m2: { type: 'incomplete', newlyLit: [], rejected: [] },
    m3: { type: 'wrong-order', newlyLit: [], rejected: ['tide'] },
    m4: { type: 'incomplete', newlyLit: [], rejected: [] },
  });
});

test('会话流转：未完成不能前进；四关按最短解连续通关；完成后操作不改状态', () => {
  const session = new MirrorLakeSession();
  assert.equal(session.currentPuzzle.id, 'm1');
  const locked = session.nextPuzzle();
  assert.equal(locked.ok, false);
  assert.equal(locked.type, 'locked');
  assert.equal(session.rotateMirror('missing').type, 'unknown-mirror');

  for (const puzzle of PUZZLES) {
    assert.equal(session.currentPuzzle.id, puzzle.id);
    const analysis = solvePuzzle(puzzle);
    const events = playPlan(session, analysis.shortestPlans[0]);
    assert.equal(events.at(-1).type, 'solved', puzzle.id + ' 的最短解应重建为通关');
    assert.equal(session.bridgeRaised, true);

    const snapshot = session.snapshot();
    for (const mirror of puzzle.mirrors) {
      const result = session.rotateMirror(mirror.id);
      assert.equal(result.ok, false);
      assert.equal(result.type, 'already-solved');
      assert.deepEqual(session.snapshot(), snapshot);
    }
    const again = session.strike();
    assert.equal(again.ok, false);
    assert.equal(again.type, 'already-solved');
    assert.deepEqual(session.snapshot(), snapshot);

    const advanced = session.nextPuzzle();
    if (puzzle.id === 'm4') {
      assert.equal(advanced.ok, false);
      assert.equal(advanced.type, 'finished');
    } else {
      assert.equal(advanced.ok, true);
      assert.equal(advanced.type, 'advanced');
      assert.equal(session.snapshot().litLights.length, 0);
      assert.deepEqual(session.snapshot().mirrors, Object.fromEntries(session.currentPuzzle.mirrors.map((mirror) => [mirror.id, mirror.initial])));
    }
  }
  assert.equal(session.chapterComplete, true);
  assert.deepEqual(session.snapshot().completed, ['m1', 'm2', 'm3', 'm4']);

  const restarted = session.restartAll();
  assert.equal(restarted.ok, true);
  assert.equal(session.currentPuzzle.id, 'm1');
  assert.equal(session.chapterComplete, false);
  assert.deepEqual(session.snapshot().completed, []);
  assert.deepEqual(session.snapshot().litLights, []);
});

test('可解性穷举摘要：配置数、单次成解与最短操作数符合设计', () => {
  const summary = PUZZLES.map((puzzle) => {
    const analysis = solvePuzzle(puzzle);
    return {
      id: puzzle.id,
      minimalActions: analysis.minimalActions,
      configurations: analysis.configurations.length,
      singlePulse: analysis.singlePulseSolutions.length,
    };
  });
  assert.deepEqual(summary, [
    { id: 'm1', minimalActions: 1, configurations: 1, singlePulse: 1 },
    { id: 'm2', minimalActions: 2, configurations: 2, singlePulse: 1 },
    { id: 'm3', minimalActions: 4, configurations: 2, singlePulse: 0 },
    { id: 'm4', minimalActions: 5, configurations: 4, singlePulse: 0 },
  ]);
  for (const puzzle of PUZZLES) {
    assert.equal(enumerateMirrorConfigurations(puzzle).length, 2 ** puzzle.mirrors.length);
    assert.equal(solvePuzzle(puzzle).solvable, true);
  }
});

test('校验器用中文拒绝非法谜题数据', () => {
  const clone = () => JSON.parse(JSON.stringify(getPuzzle('m2')));

  let puzzle = clone();
  puzzle.mirrors.push({ ...puzzle.mirrors[0] });
  assert.throws(() => validatePuzzle(puzzle), /日晷镜 id 重复/);

  puzzle = clone();
  puzzle.lights[0].x = 0;
  puzzle.lights[0].y = 0;
  assert.throws(() => validatePuzzle(puzzle), /不在回响花链上/);

  puzzle = clone();
  puzzle.requiredOrder = ['moon'];
  assert.throws(() => validatePuzzle(puzzle), /requiredOrder/);

  puzzle = clone();
  puzzle.source.direction = 'Q';
  assert.throws(() => validatePuzzle(puzzle), /source.direction/);

  puzzle = clone();
  puzzle.mirrors = null;
  assert.throws(() => validatePuzzle(puzzle), /mirrors 必须为数组/);

  puzzle = clone();
  puzzle.mirrors = [null];
  assert.throws(() => validatePuzzle(puzzle), /mirrors 的每一项必须为对象/);

  puzzle = clone();
  puzzle.lights = [null, null];
  assert.throws(() => validatePuzzle(puzzle), /lights 的每一项必须为对象/);

  puzzle = clone();
  puzzle.flowers = 'not-an-array';
  assert.throws(() => validatePuzzle(puzzle), /flowers 必须为数组/);

  puzzle = clone();
  puzzle.reflectionAxisY = Infinity;
  assert.throws(() => validatePuzzle(puzzle), /有限正数/);
  puzzle.reflectionAxisY = '5';
  assert.throws(() => validatePuzzle(puzzle), /有限正数/);

  assert.throws(() => validatePuzzle(null), /不是对象/);
});
