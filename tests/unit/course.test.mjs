import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COURSE, buildCourseAABBs, buildSolidSpecs, getStation, getPlatform, getBell, getExpectedOrder, serializeCourse,
} from '../../src/world/course.js';
import { overlapsAABB, raycastAABBs } from '../../src/core/collision.js';
import { PLAYER, CAMERA } from '../../src/core/config.js';

const platforms = Object.fromEntries(COURSE.platforms.map((p) => [p.id, p]));

function standingPlatform(x, y, z) {
  return COURSE.platforms.find((p) => Math.abs(p.top - y) < 1e-9
    && Math.abs(x - p.x) <= p.w / 2 - PLAYER.halfWidth
    && Math.abs(z - p.z) <= p.d / 2 - PLAYER.halfWidth);
}

test('关卡数据：第一章眠风原、三座光站与三座风铃的数据完整', () => {
  assert.equal(COURSE.chapter, 1);
  assert.equal(COURSE.title, '眠风原');
  assert.equal(COURSE.stations.length, 3);
  assert.deepEqual(COURSE.stations.map((s) => s.name), ['初火台', '风车台', '望海台']);
  assert.deepEqual(COURSE.stations.map((s) => s.order), [1, 2, 3]);
  assert.equal(COURSE.finishStationId, 'tidewatch');
  assert.ok(getStation(COURSE, COURSE.finishStationId));
  assert.equal(getStation(COURSE, 'missing'), null);
  assert.equal(standingPlatform(COURSE.start.x, COURSE.start.y, COURSE.start.z), platforms.dawn, '出生点应在初火台');

  for (const station of COURSE.stations) {
    const r = station.respawn;
    assert.ok(standingPlatform(r.x, r.y, r.z), station.name + ' 的重生点应位于平台安全范围内');
    const on = COURSE.platforms.find((p) => Math.abs(p.top - station.y) < 1e-9
      && Math.abs(station.x - p.x) <= p.w / 2 && Math.abs(station.z - p.z) <= p.d / 2);
    assert.ok(on, station.name + ' 光站应位于平台上');
    const d = Math.hypot(r.x - station.x, r.z - station.z);
    assert.ok(d > station.triggerRadius + 0.2, station.name + ' 重生点不应立刻触发光站（距离 ' + d + '）');
    assert.ok(d < 8, station.name + ' 光站应离重生点不远（初火台可沿草坡看见光站）');
    const standBox = { minX: r.x - 0.35, maxX: r.x + 0.35, minY: r.y + 0.05, maxY: r.y + 1.8, minZ: r.z - 0.35, maxZ: r.z + 0.35 };
    for (const p of COURSE.pillars) {
      const box = { minX: p.x - p.w / 2, maxX: p.x + p.w / 2, minY: p.base, maxY: p.base + p.h, minZ: p.z - p.d / 2, maxZ: p.z + p.d / 2 };
      assert.equal(overlapsAABB(standBox, box), false, station.name + ' 重生点不应嵌入 / 紧贴柱体 ' + p.id);
    }
  }

  assert.equal(COURSE.bells.length, 3);
  assert.deepEqual(COURSE.sequence, ['double', 'single', 'triple']);
  assert.deepEqual(COURSE.bells.map((b) => [b.id, b.name, b.leaves]), [['double', '双叶铃', 2], ['single', '单叶铃', 1], ['triple', '三叶铃', 3]]);
  assert.deepEqual(getExpectedOrder(COURSE).map((b) => b.id), COURSE.sequence);
  assert.equal(COURSE.hint.text, '双叶 → 单叶 → 三叶');
  assert.deepEqual(COURSE.hint.sequence.map((s) => [s.id, s.leaves]), [['double', 2], ['single', 1], ['triple', 3]]);
  for (const bell of COURSE.bells) {
    const p = getPlatform(COURSE, bell.platformId);
    assert.ok(p, bell.name + ' 应关联平台');
    assert.equal(p.top, bell.y);
    assert.ok(Math.abs(p.x - bell.x) <= p.w / 2 - 1 && Math.abs(p.z - bell.z) <= p.d / 2 - 1, bell.name + ' 应位于平台安全范围内');
    assert.ok(bell.triggerRadius >= 2.2);
    assert.ok(COURSE.sequence.includes(bell.id));
  }
  assert.equal(getBell(COURSE, 'missing'), null);
});

test('路线几何：三铃分布在不同高度，常规跳跃可达，最后一段滑翔缺口普通跳跃够不到', () => {
  const seq = ['dawn', 'step'].map((id) => platforms[id]);
  assert.equal(seq.length, 2);
  const gapZ = (a, b) => (a.z - a.d / 2) - (b.z + b.d / 2);
  const gapXRight = (a, b) => (b.x - b.w / 2) - (a.x + a.w / 2);
  const gapXLeft = (a, b) => (a.x - a.w / 2) - (b.x + b.w / 2);
  const overlapX = (a, b) => Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const overlapZ = (a, b) => Math.min(a.z + a.d / 2, b.z + b.d / 2) - Math.max(a.z - a.d / 2, b.z - b.d / 2);

  let gap = gapZ(platforms.dawn, platforms.step);
  assert.ok(gap > 1.4 && gap < 2.2, '初火台→风起草坡 gap=' + gap);
  assert.ok(platforms.step.top - platforms.dawn.top > 0.5 && platforms.step.top - platforms.dawn.top < 1.2);
  gap = gapXRight(platforms.step, platforms.bellDouble);
  assert.ok(gap > 0.8 && gap < 1.8 && overlapZ(platforms.step, platforms.bellDouble) > 1, '风起草坡→双叶台 gap=' + gap);
  assert.ok(platforms.bellDouble.top - platforms.step.top > 0.5 && platforms.bellDouble.top - platforms.step.top < 1.2);
  gap = gapXLeft(platforms.step, platforms.bellSingle);
  assert.ok(gap > 0.8 && gap < 1.8 && overlapZ(platforms.step, platforms.bellSingle) > 1, '风起草坡→单叶台 gap=' + gap);
  assert.ok(platforms.bellSingle.top - platforms.step.top > 0.3 && platforms.bellSingle.top - platforms.step.top < 1.0);
  gap = gapZ(platforms.bellSingle, platforms.stone);
  assert.ok(gap > 0.3 && gap < 1.2 && overlapX(platforms.bellSingle, platforms.stone) > 1, '单叶台→踏风石 gap=' + gap);
  assert.ok(platforms.stone.top - platforms.bellSingle.top > 0.6 && platforms.stone.top - platforms.bellSingle.top < 1.1);
  gap = gapZ(platforms.stone, platforms.bellTriple);
  assert.ok(gap > 0.8 && gap < 2.0 && overlapX(platforms.stone, platforms.bellTriple) > 0.8, '踏风石→三叶高台 gap=' + gap);
  assert.ok(platforms.bellTriple.top - platforms.stone.top > 0.7 && platforms.bellTriple.top - platforms.stone.top < 1.15);

  // 三叶高台 → 风车台：7.5m 宽缺口、下落 0.5m，需要滑翔。
  const triple = platforms.bellTriple, mill = platforms.mill;
  gap = gapZ(triple, mill);
  const drop = triple.top - mill.top;
  assert.ok(gap > 7.0 && gap < 8.4, '三叶高台→风车台 gap=' + gap);
  assert.ok(drop > 0.3 && drop < 0.9);
  assert.ok(overlapX(triple, mill) > 2.5, '滑翔段应有宽裕的对齐通道');
  const tLand = (PLAYER.jumpVelocity + Math.sqrt(PLAYER.jumpVelocity ** 2 + 2 * PLAYER.gravity * drop)) / PLAYER.gravity;
  const normalMax = PLAYER.runSpeed * (tLand + PLAYER.coyoteTime) + PLAYER.halfWidth + PLAYER.edgeForgiveness;
  assert.ok(gap > normalMax + 0.5, '不滑翔不应够到风车台（gap=' + gap + ', 普通跳上限≈' + normalMax.toFixed(2) + '）');
  assert.ok(COURSE.guidePaths.some((p) => p.glide), '应存在滑翔引导弧线');

  gap = gapZ(mill, platforms.mistbridge);
  assert.ok(gap > 0.8 && gap < 2.0, '风车台→雾散桥 gap=' + gap);
  assert.ok(platforms.mistbridge.top - mill.top > 0.2 && platforms.mistbridge.top - mill.top < 0.8);
  gap = gapZ(platforms.mistbridge, platforms.seawatch);
  assert.ok(gap > 0.5 && gap < 1.8, '雾散桥→望海阶 gap=' + gap);
  assert.ok(platforms.seawatch.top - platforms.mistbridge.top > 0.3 && platforms.seawatch.top - platforms.mistbridge.top < 0.9);
  gap = gapZ(platforms.seawatch, platforms.lighthouseIsle);
  assert.ok(gap > 1.0 && gap < 2.6, '望海阶→望海台 gap=' + gap);
  assert.ok(platforms.lighthouseIsle.top - platforms.seawatch.top > 0.3 && platforms.lighthouseIsle.top - platforms.seawatch.top < 0.9);
});

test('关卡碰撞盒：平台互不重叠，雾障仅封锁风车台出口，风车/灯塔/风纹碑塔身位于平台内', () => {
  const all = buildCourseAABBs(COURSE);
  const noBarrier = buildCourseAABBs(COURSE, { includeBarrier: false });
  const solids = buildSolidSpecs(COURSE);
  assert.equal(solids.length, COURSE.platforms.length + COURSE.pillars.length);
  assert.equal(all.length, solids.length + 1);
  assert.equal(noBarrier.length, solids.length);
  assert.equal(new Set(all.map((b) => b.id)).size, all.length, '每个碰撞盒都应有唯一 id');
  for (const box of all) {
    for (const key of ['minX', 'minY', 'minZ', 'maxX', 'maxY', 'maxZ']) assert.ok(Number.isFinite(box[key]), key + ' 应为有限数值');
    assert.ok(box.maxX > box.minX && box.maxY > box.minY && box.maxZ > box.minZ);
  }
  const platformBoxes = all.filter((b) => b.kind === 'platform');
  for (let i = 0; i < platformBoxes.length; i++) {
    for (let j = i + 1; j < platformBoxes.length; j++) {
      assert.equal(overlapsAABB(platformBoxes[i], platformBoxes[j]), false, '平台 ' + platformBoxes[i].id + ' 与 ' + platformBoxes[j].id + ' 不应重叠');
    }
  }
  const barrier = all.find((b) => b.role === 'barrier');
  assert.ok(barrier);
  assert.equal(noBarrier.some((b) => b.role === 'barrier'), false);
  const hubBox = platformBoxes.find((b) => b.id === 'mill');
  const bridgeBox = platformBoxes.find((b) => b.id === 'mistbridge');
  assert.ok(barrier.minX <= hubBox.minX + 0.05 && barrier.maxX >= hubBox.maxX - 0.05, '雾障应覆盖风车台整个出口宽度');
  assert.ok(barrier.minZ >= hubBox.minZ - 0.2 && barrier.maxZ <= hubBox.maxZ, '雾障应位于风车台前缘之内');
  assert.ok(bridgeBox.maxZ < hubBox.minZ, '雾散桥应与风车台留有跳跃间隙');
  assert.ok(barrier.maxY > barrier.minY + 6, '雾障应足够高，不能直接跳过');

  // 风车塔身、灯塔与风纹碑落在对应的可站立平台内（不越界）。
  for (const p of COURSE.pillars) {
    assert.ok(standingPlatform(p.x + 0.9, p.base, p.z + 0.9) || standingPlatform(p.x, p.base, p.z), p.id + ' 的基座应在平台上');
    for (const plat of COURSE.platforms) {
      if (Math.abs(plat.top - p.base) > 1e-9) continue;
      assert.ok(
        p.x - p.w / 2 >= plat.x - plat.w / 2 + 0.05 && p.x + p.w / 2 <= plat.x + plat.w / 2 - 0.05
        && p.z - p.d / 2 >= plat.z - plat.d / 2 + 0.05 && p.z + p.d / 2 <= plat.z + plat.d / 2 - 0.05,
        p.id + ' 应完整位于平台 ' + plat.id + ' 内'
      );
    }
  }

  // 光站本体不被柱体阻挡。
  const pillarBoxes = all.filter((b) => b.kind === 'pillar');
  for (const station of COURSE.stations) {
    const standBox = { minX: station.x - 0.5, maxX: station.x + 0.5, minY: station.y, maxY: station.y + 1.8, minZ: station.z - 0.5, maxZ: station.z + 0.5 };
    for (const pillar of pillarBoxes) assert.equal(overlapsAABB(standBox, pillar), false, station.name + ' 光站不应被柱体阻挡');
    assert.equal(overlapsAABB(standBox, barrier), false, station.name + ' 光站不应被雾障覆盖');
  }
});

test('风车塔为相机防穿模验收提供实用遮挡，雾障也参与相机碰撞', () => {
  const anchor = COURSE.debugAnchors.windmillApproach;
  const targetY = anchor.y + CAMERA.targetHeight;
  const dir = { x: 0, y: Math.sin(0.2), z: -Math.cos(0.2) };
  const boxes = buildCourseAABBs(COURSE, { includeBarrier: false });
  const hit = raycastAABBs({ x: anchor.x, y: targetY, z: anchor.z }, dir, CAMERA.distance, boxes, CAMERA.collisionRadius);
  assert.ok(hit && hit.distance > 0.5 && hit.distance < 2.2, '风车塔应挡住朝 -Z 的相机视线，hit=' + (hit && hit.distance));
  assert.ok(CAMERA.distance > hit.distance + 0.2, '发生遮挡时相机距离应明显小于期望距离');
  const pillar = COURSE.pillars.find((p) => p.id === 'windmill-tower');
  const box = { minX: pillar.x - pillar.w / 2, maxX: pillar.x + pillar.w / 2, minY: pillar.base, maxY: pillar.base + pillar.h, minZ: pillar.z - pillar.d / 2, maxZ: pillar.z + pillar.d / 2 };
  assert.ok(targetY > box.minY && targetY < box.maxY, '目标高度应落在塔身高度范围内');
  assert.ok(Math.abs(box.maxX - (pillar.x + pillar.w / 2)) < 1e-9);

  const allBoxes = buildCourseAABBs(COURSE);
  const scene = COURSE.debugAnchors.barrierStop;
  const hitBarrier = raycastAABBs({ x: scene.x, y: scene.y + CAMERA.targetHeight, z: scene.z }, dir, CAMERA.distance, allBoxes, CAMERA.collisionRadius);
  assert.ok(hitBarrier && hitBarrier.box && hitBarrier.box.role === 'barrier', '未解谜时相机应把雾障当作实体遮挡');
  const hitNoBarrier = raycastAABBs({ x: scene.x, y: scene.y + CAMERA.targetHeight, z: scene.z }, dir, CAMERA.distance, boxes, CAMERA.collisionRadius);
  assert.equal(Boolean(hitNoBarrier && hitNoBarrier.box && hitNoBarrier.box.role === 'barrier'), false, '解谜后雾障碰撞应消失');
});

test('序列化后的关卡元数据可供调试/测试使用', () => {
  const data = serializeCourse(COURSE);
  assert.equal(data.id, COURSE.id);
  assert.equal(data.chapter, 1);
  assert.equal(data.title, '眠风原');
  assert.equal(data.stations.length, 3);
  assert.equal(data.platforms.length, COURSE.platforms.length);
  assert.equal(data.pillars.length, COURSE.pillars.length);
  assert.equal(data.bells.length, 3);
  assert.deepEqual(data.sequence, ['double', 'single', 'triple']);
  assert.equal(data.bells.find((b) => b.id === 'double').order, 0);
  assert.equal(data.hint.text, '双叶 → 单叶 → 三叶');
  assert.equal(data.fogBarrier.id, 'fog-barrier');
  assert.ok(data.windmill && data.lighthouse && data.warden);
  assert.equal(JSON.stringify(data).includes('undefined'), false);
});
