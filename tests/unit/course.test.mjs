import test from 'node:test';
import assert from 'node:assert/strict';
import { COURSE, buildCourseAABBs, buildSolidSpecs, getStation, getPlatform, serializeCourse } from '../../src/world/course.js';
import { aabbFromBox, overlapsAABB } from '../../src/core/collision.js';
import { PLAYER, CAMERA, WORLD, RESPAWN } from '../../src/core/config.js';

test('关卡数据：3 座光站按序命名，终点站存在，且检查点都在对应平台上方', () => {
  assert.equal(COURSE.stations.length, 3);
  assert.deepEqual(COURSE.stations.map((s) => s.order), [1, 2, 3]);
  assert.deepEqual(COURSE.stations.map((s) => s.name), ['初火台', '回风台', '望风台']);
  assert.ok(getStation(COURSE, COURSE.finishStationId));
  assert.equal(getStation(COURSE, 'missing'), null);
  for (const station of COURSE.stations) {
    const r = station.respawn;
    const standing = COURSE.platforms.find((p) =>
      Math.abs(p.top - r.y) < 1e-9 &&
      Math.abs(r.x - p.x) <= p.w / 2 - PLAYER.halfWidth &&
      Math.abs(r.z - p.z) <= p.d / 2 - PLAYER.halfWidth
    );
    assert.ok(standing, `${station.name} 的重生点应位于平台顶面安全范围内`);
    const stationOn = COURSE.platforms.find((p) =>
      Math.abs(p.top - station.y) < 1e-9 &&
      Math.abs(station.x - p.x) <= p.w / 2 &&
      Math.abs(station.z - p.z) <= p.d / 2
    );
    assert.ok(stationOn, `${station.name} 光站应位于平台上`);
    const d = Math.hypot(r.x - station.x, r.z - station.z);
    assert.ok(d > station.triggerRadius + 0.2, `${station.name} 重生点不应立刻触发光站（距离 ${d}）`);
    assert.ok(d < 4, `${station.name} 光站应离重生点不远`);
  }
});

test('路线几何：顺序平台之间的距离在高差与跳跃/滑翔能力的预期范围内', () => {
  const seq = ['start', 'ledge', 'beam', 'bridge', 'hub', 'hop1', 'hop2', 'lookout'].map((id) => getPlatform(COURSE, id));
  assert.ok(seq.every(Boolean));
  // 沿 -Z 推进，后一个平台的 farEdge（更负）应在前一个平台后方；直接相接的平台 gap=0。
  const gaps = [];
  for (let i = 0; i < seq.length - 1; i++) {
    const a = seq[i], b = seq[i + 1];
    const aFront = a.z - a.d / 2;
    const bBack = b.z + b.d / 2;
    const gapZ = aFront - bBack; // 正数表示沿 Z 有间隙，负数表示重叠
    const gapX = Math.max(0, Math.abs(a.x - b.x) - a.w / 2 - b.w / 2);
    gaps.push({ from: a.id, to: b.id, gapZ, gapX, rise: b.top - a.top });
  }
  // 起点 -> 风蚀阶：小间隙 + 0.9m 高差；风蚀阶 -> 听风梁：0.7m 间隙；听风梁 -> 断云桥：1.5m 间隙；两 hub 与前序无缝。
  const [g1, g2, g3, g4, g5, g6, g7] = gaps;
  assert.ok(g1.gapZ > 0.5 && g1.gapZ < 2.0, `起点→风蚀阶 gap=${g1.gapZ}`);
  assert.ok(g1.rise > 0.5 && g1.rise < 1.3);
  assert.ok(g2.gapZ > 0.2 && g2.gapZ < 1.2, `风蚀阶→听风梁 gap=${g2.gapZ}`);
  assert.ok(g3.gapZ > 0.8 && g3.gapZ < 2.2, `听风梁→断云桥 gap=${g3.gapZ}`);
  assert.ok(g4.gapZ <= 0.001, '断云桥与回风台应无缝衔接');
  assert.ok(g5.gapZ > 0.4 && g5.gapZ < 1.2 && g5.rise > 0.3 && g5.rise < 1.2, '回风台→浮石一');
  assert.ok(g6.gapZ > 0.2 && g6.gapZ < 1.0 && g6.rise > 0.6 && g6.rise < 1.3, '浮石一→浮石二');
  assert.ok(g7.gapZ > 6.0 && g7.gapZ < 9.0, `浮石二→望风台应为需要滑翔的宽缺口，gap=${g7.gapZ}`);
  assert.ok(g7.rise < -0.8, '滑翔终点应更低');
  // 滑翔缺口至少大于普通满速跳跃理论上限（含土狼窗口水平位移）的余量。
  const tLand = (PLAYER.jumpVelocity + Math.sqrt(PLAYER.jumpVelocity ** 2 + 2 * PLAYER.gravity * -g7.rise)) / PLAYER.gravity;
  const normalMax = PLAYER.runSpeed * (tLand + PLAYER.coyoteTime) + PLAYER.halfWidth + PLAYER.edgeForgiveness;
  assert.ok(g7.gapZ > normalMax + 0.5, `不滑翔不应够到望风台（gap=${g7.gapZ}, 普通跳上限≈${normalMax.toFixed(2)}）`);
  assert.equal(g7.gapX, 0, '滑翔段应在同一左右通道上');
});

test('关卡碰撞盒：数量、有效性、平台/残柱几何与重生点/光站不嵌入残柱', () => {
  const boxes = buildCourseAABBs(COURSE);
  const solids = buildSolidSpecs(COURSE);
  assert.equal(boxes.length, COURSE.platforms.length + COURSE.pillars.length);
  assert.equal(solids.length, boxes.length);
  for (const box of boxes) {
    for (const key of ['minX', 'minY', 'minZ', 'maxX', 'maxY', 'maxZ']) assert.ok(Number.isFinite(box[key]), key);
    assert.ok(box.maxX > box.minX && box.maxY > box.minY && box.maxZ > box.minZ);
  }
  // 任意两个“可站立平台”（不含残柱）不应互相重叠（断云桥与回风台除外：它们切边贴合而非重叠）。
  const platformBoxes = boxes.slice(0, COURSE.platforms.length);
  for (let i = 0; i < platformBoxes.length; i++) {
    for (let j = i + 1; j < platformBoxes.length; j++) {
      assert.equal(overlapsAABB(platformBoxes[i], platformBoxes[j]), false, `平台 ${i} 与 ${j} 不应重叠`);
    }
  }
  // 残柱不会挡住光站或重生点。
  const pillarBoxes = boxes.slice(COURSE.platforms.length);
  for (const station of COURSE.stations) {
    const standBox = { minX: station.x - 0.5, maxX: station.x + 0.5, minY: station.y, maxY: station.y + 1.8, minZ: station.z - 0.5, maxZ: station.z + 0.5 };
    for (const pillar of pillarBoxes) assert.equal(overlapsAABB(standBox, pillar), false, `${station.name} 光站不应被残柱阻挡`);
  }
});

test('残柱场景为相机防穿模验收提供可用遮挡（回风台东柱在玩家与期望相机位之间）', () => {
  const anchor = COURSE.debugAnchors.pillarTest;
  const east = COURSE.pillars.find((p) => p.id === 'pillar-east');
  assert.ok(east);
  assert.ok(Math.abs(east.x - anchor.x) < 2 && Math.abs(east.z - anchor.z) < 0.1);
  const box = aabbFromBox({ x: east.x, y: east.base, z: east.z, w: east.w, d: east.d, h: east.h });
  // 玩家面向 +X 时期望相机在 +X 方向；扩张 0.24m 后目标与柱面距离仍应大于 0，保证射线有正命中距离。
  const gap = box.minX - CAMERA.collisionRadius - (anchor.x);
  assert.ok(gap > 0.2, `测试锚点到扩张柱面应有余量，实际 ${gap}`);
  assert.ok(east.h > 3);
});

test('序列化后的关卡元数据可供调试/测试使用', () => {
  const data = serializeCourse(COURSE);
  assert.equal(data.id, COURSE.id);
  assert.equal(data.stations.length, 3);
  assert.equal(data.platforms.length, COURSE.platforms.length);
  assert.equal(data.pillars.length, COURSE.pillars.length);
  assert.equal(JSON.stringify(data).includes('undefined'), false);
});
