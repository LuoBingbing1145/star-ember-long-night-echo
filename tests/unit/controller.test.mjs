import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerController } from '../../src/player/controller.js';
import { PLAYER } from '../../src/core/config.js';
import { aabbFromBox, raycastAABBs, overlapsAABB } from '../../src/core/collision.js';

const DT = 1 / 120;
const close = (actual, expected, tolerance, message) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message || ''} 期望 ${expected} ± ${tolerance}，实际 ${actual}`);
};

/** 以平台顶面 top 建一个厚度 thickness 的实体盒。 */
function platform(x, top, z, w, d, thickness = 1) {
  return aabbFromBox({ x, z, w, d, y: top - thickness, h: thickness });
}

/** 以固定步长推进 seconds 秒；每步可给出输入，事件全部收集返回。 */
function simulate(controller, world, seconds, input = () => ({})) {
  const events = [];
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    const state = input(i, controller) || {};
    const stepEvents = controller.step(DT, state, world);
    for (const event of stepEvents) events.push({ ...event, step: i, t: (i + 1) * DT });
  }
  return events;
}

const stillInput = () => ({ moveX: 0, moveZ: 0, jumpDown: false, jumpPressed: false });

test('站在平台上保持稳定，W 前进平滑加速且不会下落', () => {
  const world = { boxes: [platform(0, 0, 0, 20, 20)] };
  const c = new PlayerController();
  c.reset({ x: 0, y: 0, z: 5 });
  simulate(c, world, 0.5, stillInput);
  assert.equal(c.grounded, true);
  close(c.position.y, 0, 1e-9, '静止高度');
  assert.deepEqual(c.velocity, { x: 0, y: 0, z: 0 });

  const events = simulate(c, world, 1.0, () => ({ moveX: 0, moveZ: -1, jumpDown: false, jumpPressed: false }));
  assert.equal(c.grounded, true);
  close(c.velocity.z, -PLAYER.runSpeed, 1e-6, '全速前进');
  assert.ok(c.position.z < 5 - 4.9, `前进距离应接近满速，实际 z=${c.position.z}`);
  assert.equal(events.filter((e) => e.type === 'jump').length, 0);
});

test('斜向输入会被归一化，不产生斜向加速', () => {
  const world = { boxes: [platform(0, 0, 0, 80, 80)] };
  const c = new PlayerController();
  c.reset({ x: -15, y: 0, z: 15 });
  simulate(c, world, 1.0, () => ({ moveX: 1, moveZ: -1, jumpDown: false, jumpPressed: false }));
  close(Math.hypot(c.velocity.x, c.velocity.z), PLAYER.runSpeed, 1e-6, '斜向最大速度');
});

test('长按空格跳起到约 1.54m；落地可再次起跳，但长按不会自动连跳', () => {
  const world = { boxes: [platform(0, 0, 0, 20, 20)] };
  const c = new PlayerController();
  c.reset({ x: 0, y: 0, z: 0 });
  let peak = 0;
  const events = simulate(c, world, 2.0, (i) => ({
    moveX: 0, moveZ: 0, jumpDown: true, jumpPressed: i === 0,
  }), c);
  // 上面的 simulate 没有每步收集 peak，这里重新逐帧观察。
  const c2 = new PlayerController();
  c2.reset({ x: 0, y: 0, z: 0 });
  let jumps = 0;
  for (let i = 0; i < 120 * 2; i++) {
    const stepEvents = c2.step(DT, { moveX: 0, moveZ: 0, jumpDown: true, jumpPressed: i === 0 }, world);
    if (stepEvents.some((e) => e.type === 'jump')) jumps++;
    peak = Math.max(peak, c2.position.y);
  }
  assert.equal(jumps, 1, '长按只应起跳一次');
  close(peak, (PLAYER.jumpVelocity ** 2) / (2 * PLAYER.gravity), 0.06, '最大跳高');
  assert.equal(c2.grounded, true);
  close(c2.position.y, 0, 1e-9, '落地后高度');
  assert.equal(events.filter((e) => e.type === 'jump').length, 1);
  assert.ok(events.some((e) => e.type === 'land'));
  assert.ok(events.some((e) => e.type === 'glideStart'), '长按到顶点应自动展开滑翔');
});

test('可变跳高：提前松开空格明显降低跳跃高度', () => {
  const world = { boxes: [platform(0, 0, 0, 20, 20)] };
  const c = new PlayerController();
  c.reset({ x: 0, y: 0, z: 0 });
  let peak = 0;
  for (let i = 0; i < 90; i++) {
    const ev = c.step(DT, { moveX: 0, moveZ: 0, jumpDown: i < 5, jumpPressed: i === 0 }, world);
    if (ev.some((e) => e.type === 'jump')) assert.ok(i === 0);
    peak = Math.max(peak, c.position.y);
  }
  assert.ok(peak < 0.85 && peak > 0.25, `短跳高度应在 0.25~0.85m，实际 ${peak}`);
  const cut = new PlayerController();
  cut.reset({ x: 0, y: 0, z: 0 });
  let cutArmedAfter = null;
  for (let i = 0; i < 20; i++) {
    cut.step(DT, { moveX: 0, moveZ: 0, jumpDown: i < 5, jumpPressed: i === 0 }, world);
    if (i === 5) cutArmedAfter = cut.jumpCutArmed;
  }
  assert.equal(cutArmedAfter, false, '跳高削减只执行一次');
});

test('土狼时间：走出平台 0.12s 内仍可起跳，超过后不可起跳', () => {
  const world = { boxes: [platform(0, 0, -5, 20, 10)] };
  const c = new PlayerController();
  c.reset({ x: 0, y: 0, z: -0.15 });
  // 向 +Z（后方）走出平台，直到 leftGround。
  let leftAt = -1;
  for (let i = 0; i < 120; i++) {
    const ev = c.step(DT, { moveX: 0, moveZ: 1, jumpDown: false, jumpPressed: false }, world);
    if (ev.some((e) => e.type === 'leftGround')) { leftAt = i; break; }
  }
  assert.ok(leftAt >= 0, '应走出平台边缘');
  assert.equal(c.grounded, false);
  // 出界后的第 6 步（约 0.05s）按跳 —— 仍在土狼窗口内。
  let jumped = false;
  for (let i = 0; i < 7; i++) {
    const ev = c.step(DT, { moveX: 0, moveZ: 1, jumpDown: true, jumpPressed: i === 5 }, world);
    if (ev.some((e) => e.type === 'jump' && e.coyote)) jumped = true;
  }
  assert.equal(jumped, true, '土狼窗口内应允许起跳');
  assert.ok(c.velocity.y > 0);

  const late = new PlayerController();
  late.reset({ x: 0, y: 0, z: -0.15 });
  for (let i = 0; i < 120; i++) {
    const ev = late.step(DT, { moveX: 0, moveZ: 1, jumpDown: false, jumpPressed: false }, world);
    if (ev.some((e) => e.type === 'leftGround')) break;
  }
  simulate(late, world, 0.2, stillInput);
  close(late.coyoteTimer, 0, 1e-9, '超过土狼时间');
  const lateEvents = simulate(late, world, 0.05, (i) => ({ moveX: 0, moveZ: 0, jumpDown: true, jumpPressed: i === 0 }));
  assert.equal(lateEvents.some((e) => e.type === 'jump'), false, '超过土狼时间不应起跳');
  assert.ok(late.velocity.y < 0);
});

test('跳跃缓冲：落地前按下空格会在触地后自动起跳；过早按下则不会', () => {
  const world = { boxes: [platform(0, 0, 0, 30, 30, 1)] };
  function runDrop(pressAfterSeconds) {
    const c = new PlayerController();
    c.reset({ x: 0, y: 3.0, z: 0, grounded: false });
    const events = [];
    let pressed = false;
    const pressStep = Math.round(pressAfterSeconds / DT);
    for (let i = 0; i < Math.round(1.4 / DT); i++) {
      if (!pressed && i === pressStep) pressed = true;
      const jumpPressed = i === pressStep;
      const stepEvents = c.step(DT, { moveX: 0, moveZ: 0, jumpDown: jumpPressed, jumpPressed }, world);
      for (const e of stepEvents) events.push({ ...e, i });
      if (i > pressStep && stepEvents.some((e) => e.type === 'jump')) break;
    }
    return events;
  }
  // 自由落体 3m 到地面约需 0.5s。
  const free = new PlayerController();
  free.reset({ x: 0, y: 3.0, z: 0, grounded: false });
  let fallTime = 0;
  for (let i = 0; i < 240; i++) {
    const ev = free.step(DT, stillInput(), world);
    if (ev.some((e) => e.type === 'land')) { fallTime = (i + 1) * DT; break; }
  }
  assert.ok(fallTime > 0.4 && fallTime < 0.7, `自由落体时间 ${fallTime}`);
  const buffered = runDrop(fallTime - 0.06);
  assert.ok(buffered.some((e) => e.type === 'jump'), '落地前 0.06s 按下应触发缓冲跳');
  const landIndex = buffered.findIndex((e) => e.type === 'land');
  const jumpIndex = buffered.findIndex((e) => e.type === 'jump');
  assert.ok(landIndex >= 0 && jumpIndex > landIndex, '应先触地再自动起跳');
  assert.ok(buffered[jumpIndex].i - buffered[landIndex].i <= 2, '缓冲跳应在落地后极短时间内触发');
  const early = runDrop(fallTime - 0.32);
  assert.equal(early.some((e) => e.type === 'jump'), false, '过早按下不应触发缓冲跳');
});

test('边缘支撑宽容：中心悬出 0.36m 仍站立，悬出 0.45m 后离地', () => {
  const world = { boxes: [platform(0, 0, -10, 20, 20)] };
  const a = new PlayerController();
  a.reset({ x: 0, y: 0, z: 0.36 });
  const evA = simulate(a, world, 0.2, stillInput);
  assert.equal(a.grounded, true, '悬出 0.36m 时仍应由边缘支撑（碰撞半宽 0.30 + 宽容 0.10）');
  close(a.position.y, 0, 1e-9);
  assert.equal(evA.some((e) => e.type === 'leftGround'), false);
  const b = new PlayerController();
  b.reset({ x: 0, y: 0, z: 0.45 });
  const evB = simulate(b, world, 0.2, stillInput);
  assert.equal(b.grounded, false, '悬出 0.45m 应开始下落');
  assert.ok(evB.some((e) => e.type === 'leftGround'));
  assert.ok(b.position.y < 0);
});

test('滑翔：空中按住空格终速 2.6m/s 且水平更快；松开后恢复重力并能重新展开', () => {
  const world = { boxes: [] };
  const c = new PlayerController();
  c.reset({ x: 0, y: 60, z: 0, grounded: false });
  const events = simulate(c, world, 1.2, () => ({ moveX: 0, moveZ: -1, jumpDown: true, jumpPressed: false }));
  assert.equal(c.gliding, true);
  close(c.velocity.y, -PLAYER.glideFallSpeed, 1e-6, '滑翔竖直终速');
  close(Math.abs(c.velocity.z), PLAYER.glideSpeed, 1e-6, '滑翔水平速度');
  assert.ok(events.some((e) => e.type === 'glideStart'));
  const yGlide = c.position.y;

  simulate(c, world, 0.5, () => ({ moveX: 0, moveZ: -1, jumpDown: false, jumpPressed: false }));
  assert.equal(c.gliding, false);
  assert.ok(c.velocity.y < -2.6 - 8, '松开后应恢复自由落体重力');
  const yFree = c.position.y;
  assert.ok(yGlide - yFree > 2.0, '松开滑翔后在相同时间内的下落距离应明显增加');

  const reEvents = simulate(c, world, 0.2, () => ({ moveX: 0, moveZ: -1, jumpDown: true, jumpPressed: false }));
  assert.equal(c.gliding, true, '再次按住可重新展开');
  assert.ok(reEvents.some((e) => e.type === 'glideStart'));
  close(c.velocity.y, -PLAYER.glideFallSpeed, 1e-6);
});

test('滑翔落地立即取消，落地后可正常行走与再次跳跃', () => {
  const world = { boxes: [platform(0, 0, 0, 20, 20)] };
  const c = new PlayerController();
  c.reset({ x: 0, y: 2.4, z: 0, grounded: false });
  let landed = false;
  let ended = false;
  for (let i = 0; i < 240; i++) {
    const ev = c.step(DT, { moveX: 0, moveZ: 0, jumpDown: true, jumpPressed: false }, world);
    if (ev.some((e) => e.type === 'land')) landed = true;
    if (ev.some((e) => e.type === 'glideEnd')) ended = true;
    if (landed) break;
  }
  assert.equal(landed, true);
  assert.equal(ended, true);
  assert.equal(c.grounded, true);
  assert.equal(c.gliding, false);
  close(c.position.y, 0, 1e-9);
  // 一直按住空格落地后不会自动起跳。
  const ev2 = simulate(c, world, 0.3, stillInput);
  assert.equal(ev2.some((e) => e.type === 'jump'), false);
  const ev3 = simulate(c, world, 0.1, (i) => ({ moveX: 0, moveZ: -1, jumpDown: true, jumpPressed: i === 0 }));
  assert.ok(ev3.some((e) => e.type === 'jump'));
});

test('水平碰撞：撞墙后贴边停住，不穿墙；斜着推墙也不穿过', () => {
  const wall = aabbFromBox({ x: 2, y: 0, z: 0, w: 1, h: 5, d: 8 });
  const floor = platform(0, 0, 0, 12, 12);
  const world = { boxes: [floor, wall] };
  const c = new PlayerController();
  c.reset({ x: 0, y: 0, z: 0 });
  const events = simulate(c, world, 1.0, () => ({ moveX: 1, moveZ: -1, jumpDown: false, jumpPressed: false }));
  assert.ok(c.position.x <= 1.5 - PLAYER.halfWidth + 1e-3, `应停在墙前，实际 x=${c.position.x}`);
  assert.ok(c.position.x > 1.5 - PLAYER.halfWidth - 0.02);
  assert.equal(c.velocity.x, 0);
  assert.ok(events.some((e) => e.type === 'hitWall' && e.axis === 'x'));
  assert.equal(c.grounded, true);
  close(c.position.y, 0, 1e-9);
  // 墙体范围在 z 轴内，角色应能沿墙滑动。
  assert.ok(c.position.z < -1, '应能沿墙滑动');
});

test('不会穿过薄平台：从高空自由落体可被 0.4m 薄板接住', () => {
  const world = { boxes: [platform(0, 0, 0, 8, 8, 0.4)] };
  const c = new PlayerController();
  c.reset({ x: 0, y: 25, z: 0, grounded: false });
  let landedAt = null;
  for (let i = 0; i < 1200; i++) {
    const ev = c.step(DT, stillInput(), world);
    if (ev.some((e) => e.type === 'land')) { landedAt = c.position.y; break; }
    assert.ok(c.position.y > -0.5, '不应穿透薄平台');
  }
  assert.equal(landedAt, 0);
  assert.equal(c.grounded, true);
});

test('平台边缘之外下落不会“吸附”到台面；从侧面撞平台被挡住', () => {
  const world = { boxes: [platform(0, 5, 0, 4, 4, 1)] };
  const outside = new PlayerController();
  outside.reset({ x: 2.6, y: 8, z: 0, grounded: false });
  simulate(outside, world, 0.8, stillInput);
  assert.equal(outside.grounded, false, '平台外侧应继续下落');
  assert.ok(outside.position.y < 2, `不应被吸在台面上，实际 y=${outside.position.y}`);

  // 空中从侧面撞向平台侧壁：应被挡住，且任何一步都不能与平台盒重叠。
  const side = new PlayerController();
  side.reset({ x: 2.5, y: 3.2, z: 0, grounded: false });
  const ev = [];
  for (let i = 0; i < 36; i++) {
    ev.push(...side.step(DT, { moveX: -1, moveZ: 0, jumpDown: false, jumpPressed: false }, world));
    assert.equal(overlapsAABB({ minX: side.position.x - PLAYER.halfWidth, maxX: side.position.x + PLAYER.halfWidth, minY: side.position.y, maxY: side.position.y + PLAYER.height, minZ: side.position.z - PLAYER.halfWidth, maxZ: side.position.z + PLAYER.halfWidth }, world.boxes[0]), false, '任何时候都不应与侧面重叠');
  }
  assert.ok(ev.some((e) => e.type === 'hitWall' && e.axis === 'x'), '侧撞应触发 hitWall');
  assert.equal(ev.some((e) => e.type === 'land'), false, '侧撞不应被吸附到台面');
});

test('天花板：上升时撞到低顶会停止上升并被推回', () => {
  const floor = platform(0, 0, 0, 10, 10);
  const ceiling = aabbFromBox({ x: 0, y: 2.45, z: 0, w: 10, h: 0.5, d: 10 });
  const world = { boxes: [floor, ceiling] };
  const c = new PlayerController();
  c.reset({ x: 0, y: 0, z: 0 });
  let hit = false;
  let peak = 0;
  for (let i = 0; i < 120; i++) {
    const ev = c.step(DT, { moveX: 0, moveZ: 0, jumpDown: true, jumpPressed: i === 0 }, world);
    if (ev.some((e) => e.type === 'hitCeiling')) hit = true;
    peak = Math.max(peak, c.position.y);
  }
  assert.equal(hit, true);
  assert.ok(peak <= 0.9001, `不应穿入天花板，实际 peak=${peak}`);
  close(peak, 0.9, 0.02);
  assert.equal(c.grounded, true);
});

test('raycastAABBs：命中距离、法线、扩张半径、起点在盒内与未命中', () => {
  const boxes = [aabbFromBox({ x: 0, y: 0, z: -5, w: 4, h: 2, d: 2 })];
  const hit = raycastAABBs({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: -1 }, 20, boxes, 0.25);
  assert.ok(hit);
  close(hit.distance, 3.75, 1e-6, '扩张 0.25 后应在 z=-3.75 命中');
  assert.deepEqual(hit.normal, { x: 0, y: 0, z: 1 });
  const side = raycastAABBs({ x: 5, y: 1, z: -5 }, { x: -1, y: 0, z: 0 }, 20, boxes, 0);
  assert.ok(side);
  close(side.distance, 3, 1e-6);
  assert.deepEqual(side.normal, { x: 1, y: 0, z: 0 });
  const inside = raycastAABBs({ x: 0, y: 1, z: -5 }, { x: 0, y: 0, z: 1 }, 20, boxes, 0);
  assert.ok(inside);
  assert.equal(inside.distance, 0);
  assert.equal(inside.inside, true);
  const miss = raycastAABBs({ x: 0, y: 5, z: 0 }, { x: 0, y: 0, z: -1 }, 20, boxes, 0.25);
  assert.equal(miss, null);
  const tooShort = raycastAABBs({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: -1 }, 3.0, boxes, 0.25);
  assert.equal(tooShort, null);
});
