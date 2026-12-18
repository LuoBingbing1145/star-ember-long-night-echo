import { aabbFromBox } from '../core/collision.js';

/**
 * 风蚀回廊：M1 核心手感白盒试炼路线。
 * - 所有可站立的平面都是实体碰撞盒；全部沿 -Z 方向推进。
 * - 单位：米。top 为顶面高度，thickness 为向下延伸的厚度。
 * - 这条路线依次验证：连续移动与转向 → 基础跳 → 窄梁落点 → 斜向跨沟 → 光站检查点
 *   → 连续高差跳 → 起跳后按住空格滑翔跨越 7.2m 断口。
 */
export const COURSE = {
  id: 'moor-of-winds-graybox',
  title: '风蚀回廊',
  subtitle: 'M1 核心手感白盒试炼',
  start: { x: 0, y: 0, z: 7.9, yaw: 0, pitch: 0.30 },
  finishStationId: 'lookout',
  platforms: [
    { id: 'start', name: '初火台', x: 0, z: 6.5, top: 0, w: 10, d: 9, thickness: 1.6, tone: 'ember', role: 'hub' },
    { id: 'ledge', name: '风蚀阶', x: 0, z: -1.1, top: 0.9, w: 4.4, d: 3.8, thickness: 1.0, tone: 'ember' },
    { id: 'beam', name: '听风梁', x: -1.6, z: -5.7, top: 1.1, w: 1.7, d: 4.0, thickness: 0.75, tone: 'slate' },
    { id: 'bridge', name: '断云桥', x: 0.6, z: -11.3, top: 1.3, w: 4.0, d: 4.2, thickness: 0.8, tone: 'slate' },
    { id: 'hub', name: '回风台', x: 0, z: -16.3, top: 1.3, w: 6.8, d: 5.8, thickness: 1.3, tone: 'dusk', role: 'hub' },
    { id: 'hop1', name: '浮石·一', x: -2.1, z: -21.2, top: 2.0, w: 2.8, d: 2.6, thickness: 0.65, tone: 'dusk' },
    { id: 'hop2', name: '浮石·二', x: 0.8, z: -24.3, top: 3.0, w: 2.8, d: 2.6, thickness: 0.65, tone: 'dusk' },
    { id: 'lookout', name: '望风台', x: 0, z: -36.3, top: 1.6, w: 8.0, d: 7.0, thickness: 1.5, tone: 'aether', role: 'hub' },
  ],
  // 残柱：与平台一样是实体盒，同时用于验证第三人称相机防穿模。
  pillars: [
    { id: 'pillar-east', name: '听风柱·东', x: 2.55, z: -17.3, base: 1.3, w: 1.1, d: 1.1, h: 4.8, tone: 'dusk', role: 'pillar' },
    { id: 'pillar-west', name: '听风柱·西', x: -2.5, z: -15.4, base: 1.3, w: 0.9, d: 0.9, h: 3.2, tone: 'dusk', role: 'pillar' },
    { id: 'lookout-marker', name: '望风碑', x: 3.1, z: -38.4, base: 1.6, w: 0.85, d: 0.85, h: 2.4, tone: 'aether', role: 'pillar' },
  ],
  // 光站即检查点；index 从 1 开始，与 HUD 的进度提示对应。
  stations: [
    { id: 'ember', order: 1, name: '初火台', x: 3.3, y: 0, z: 8.4, triggerRadius: 1.45, respawn: { x: 0, y: 0, z: 7.9, yaw: 0 } },
    { id: 'return', order: 2, name: '回风台', x: 0, y: 1.3, z: -17.3, triggerRadius: 1.65, respawn: { x: 0, y: 1.3, z: -14.8, yaw: 0 } },
    { id: 'lookout', order: 3, name: '望风台', x: 0, y: 1.6, z: -37.2, triggerRadius: 1.7, respawn: { x: 0, y: 1.6, z: -34.2, yaw: 0 } },
  ],
  // 目标文案：随最近光站变化。
  goals: {
    ember: { text: '向东穿过风蚀阶，抵达回风台', short: '前往回风台' },
    return: { text: '连跳浮石，再借光翼滑翔飞向望风台', short: '滑翔飞向望风台' },
    lookout: { text: '白盒路线已走通 · 可自由试手', short: '路线已走通' },
  },
  // 3D 场景中的浮空文字标记（由 canvas 程序化生成贴图，不加载外部字体）。
  // 路线中不放置 3D 标牌：站名由 HUD 与光站本身表达，滑翔提示由 HUD 目标与落到浮石二时的 toast 给出，避免远处标牌遮挡视野。
  labels: [],
  // 仅用于文档与调试的参考落点。
  debugAnchors: {
    pillarTest: { x: 1.2, y: 1.3, z: -17.3 },
    glideTakeoff: { x: 0.8, y: 3.0, z: -24.3 },
    hubArrival: { x: 0, y: 1.3, z: -15.6 },
  },
};

/** 把平台与残柱统一转换为世界碰撞规格 { x, top, z, w, d, thickness }。 */
export function buildSolidSpecs(course = COURSE) {
  const solids = course.platforms.map((p) => ({
    id: p.id, kind: 'platform', role: p.role || 'platform', tone: p.tone || 'slate',
    x: p.x, top: p.top, z: p.z, w: p.w, d: p.d, thickness: p.thickness,
  }));
  for (const pillar of course.pillars) {
    solids.push({
      id: pillar.id, kind: 'pillar', role: 'pillar', tone: pillar.tone || 'slate',
      x: pillar.x, top: pillar.base + pillar.h, z: pillar.z, w: pillar.w, d: pillar.d, thickness: pillar.h,
    });
  }
  return solids;
}

/** 生成 AABB：底 y = top - thickness。 */
export function buildCourseAABBs(course = COURSE) {
  return buildSolidSpecs(course).map((s) => aabbFromBox({
    x: s.x, y: s.top - s.thickness, z: s.z, w: s.w, d: s.d, h: s.thickness,
  }));
}

export function getStation(course, id) {
  return course.stations.find((station) => station.id === id) || null;
}

export function getPlatform(course, id) {
  return course.platforms.find((platform) => platform.id === id) || null;
}

export function serializeCourse(course = COURSE) {
  return {
    id: course.id,
    title: course.title,
    finishStationId: course.finishStationId,
    start: course.start,
    stations: course.stations,
    platforms: course.platforms.map((p) => ({ id: p.id, name: p.name, x: p.x, z: p.z, top: p.top, w: p.w, d: p.d })),
    pillars: course.pillars.map((p) => ({ id: p.id, name: p.name, x: p.x, z: p.z, base: p.base, w: p.w, d: p.d, h: p.h })),
  };
}
