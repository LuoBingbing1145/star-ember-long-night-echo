import { aabbFromBox } from '../core/collision.js';

/**
 * 第一章「眠风原」关卡数据。
 * - 浮空草甸从初火台一路向 -Z 延伸：三座风铃按叶序共鸣，风车唤醒后吹散雾障，
 *   光桥显露并通往望海灯塔。
 * - 平台与残柱是 AABB 碰撞体的唯一数据源；雾障是仅在谜题未解时存在的动态碰撞体。
 * - 单位：米。top 为脚底站立平面高度，thickness 为向下延伸的厚度。
 */
export const BELL_SEQUENCE = Object.freeze(['double', 'single', 'triple']);

export const COURSE = {
  id: 'slumberwind-plains',
  chapter: 1,
  title: '眠风原',
  subtitle: '第一章 · 眠风原',
  tagline: '风从长夜来，灯向旧梦明。',
  start: { x: 0, y: 0, z: 17.4, yaw: 0, pitch: 0.24 },
  finishStationId: 'tidewatch',
  platforms: [
    { id: 'dawn', name: '初火台', x: 0, z: 16.0, top: 0, w: 12.6, d: 13.0, thickness: 2.7, tone: 'meadow', role: 'hub' },
    { id: 'step', name: '风起草坡', x: 0, z: 5.2, top: 0.8, w: 5.2, d: 4.6, thickness: 2.5, tone: 'meadow' },
    { id: 'bellDouble', name: '双叶台', x: 6.6, z: 4.0, top: 1.7, w: 5.6, d: 5.4, thickness: 2.8, tone: 'gold' },
    { id: 'bellSingle', name: '单叶台', x: -6.6, z: 3.3, top: 1.4, w: 5.6, d: 5.2, thickness: 2.8, tone: 'teal' },
    { id: 'stone', name: '踏风石', x: -8.8, z: -1.9, top: 2.4, w: 3.8, d: 3.8, thickness: 2.2, tone: 'stone' },
    { id: 'bellTriple', name: '三叶高台', x: -5.5, z: -8.0, top: 3.4, w: 5.6, d: 5.4, thickness: 3.1, tone: 'teal' },
    { id: 'mill', name: '风车台', x: -0.8, z: -23.2, top: 2.9, w: 12.4, d: 10.0, thickness: 3.4, tone: 'meadow', role: 'hub' },
    { id: 'mistbridge', name: '雾散桥', x: 0, z: -33.0, top: 3.35, w: 5.0, d: 7.0, thickness: 2.5, tone: 'stone' },
    { id: 'seawatch', name: '望海阶', x: 0, z: -39.6, top: 3.95, w: 4.6, d: 4.2, thickness: 2.4, tone: 'stone' },
    { id: 'lighthouseIsle', name: '望海台', x: 0, z: -49.5, top: 4.5, w: 11.6, d: 12.0, thickness: 3.8, tone: 'temple', role: 'hub' },
  ],
  // 残柱/建筑实体：风纹碑、风车塔身与望海灯塔都是真实碰撞体，也用于相机防穿模。
  pillars: [
    { id: 'wind-stele', name: '风纹碑', x: -4.2, z: 12.8, base: 0, w: 0.9, d: 0.9, h: 2.7, tone: 'meadow', role: 'stele' },
    { id: 'windmill-tower', name: '眠风风车', x: -4.8, z: -26.6, base: 2.9, w: 2.8, d: 2.8, h: 11.0, tone: 'temple', role: 'windmill' },
    { id: 'lighthouse-tower', name: '望海灯塔', x: 0, z: -52.2, base: 4.5, w: 3.2, d: 3.2, h: 13.5, tone: 'temple', role: 'lighthouse' },
  ],
  stations: [
    { id: 'dawn', order: 1, name: '初火台', x: 4.2, y: 0, z: 11.6, triggerRadius: 1.7, respawn: { x: 0, y: 0, z: 17.4, yaw: 0 } },
    { id: 'gale', order: 2, name: '风车台', x: -0.8, y: 2.9, z: -25.0, triggerRadius: 2.4, respawn: { x: -0.8, y: 2.9, z: -21.6, yaw: 0 } },
    { id: 'tidewatch', order: 3, name: '望海台', x: 4.2, y: 4.5, z: -45.0, triggerRadius: 1.8, respawn: { x: 0, y: 4.5, z: -44.4, yaw: 0 }, requiresLighthouse: true },
  ],
  // 三座风铃分布在不同高度的草甸高台；顺序由风纹碑给出：双叶 → 单叶 → 三叶。
  bells: [
    { id: 'double', name: '双叶铃', short: '双叶', leaves: 2, x: 6.6, y: 1.7, z: 4.0, triggerRadius: 2.7, accent: 0xffd084, platformId: 'bellDouble' },
    { id: 'single', name: '单叶铃', short: '单叶', leaves: 1, x: -6.6, y: 1.4, z: 3.3, triggerRadius: 2.7, accent: 0x9fe2d4, platformId: 'bellSingle' },
    { id: 'triple', name: '三叶铃', short: '三叶', leaves: 3, x: -5.5, y: 3.4, z: -8.0, triggerRadius: 2.7, accent: 0xffc078, platformId: 'bellTriple' },
  ],
  sequence: BELL_SEQUENCE,
  hint: {
    id: 'wind-stele',
    name: '风纹碑',
    x: -4.2, y: 0, z: 12.8,
    triggerRadius: 2.8,
    text: '双叶 → 单叶 → 三叶',
    sequence: [
      { id: 'double', leaves: 2, label: '双叶' },
      { id: 'single', leaves: 1, label: '单叶' },
      { id: 'triple', leaves: 3, label: '三叶' },
    ],
  },
  windmill: {
    id: 'windmill',
    name: '眠风风车',
    x: -4.8, y: 2.9, z: -26.6,
    triggerRadius: 2.9,
    interactionPoint: { x: -3.7, y: 2.9, z: -24.4 },
  },
  warden: {
    id: 'warden',
    name: '守夜人残响',
    x: 4.6, y: 0, z: 14.2,
    triggerRadius: 2.8,
    lines: [
      { speaker: '守夜人残响', text: '你终于醒了，最后一粒星火。', duration: 3000 },
      { speaker: '守夜人残响', text: '初灯不是被吹灭的……是我们自己关上的。', duration: 3800 },
      { speaker: '守夜人残响', text: '读懂风纹碑的叶序，唤醒三座风铃。风车会替你吹散前路的雾。', duration: 4700 },
    ],
  },
  fogBarrier: {
    id: 'fog-barrier',
    name: '眠风雾障',
    x: -0.8, y: 2.9, z: -27.85,
    w: 12.8, h: 7.2, d: 0.5,
    visual: { width: 12.4, height: 6.8, depth: 1.5 },
  },
  lighthouse: {
    id: 'lighthouse',
    name: '望海灯塔',
    x: 0, y: 4.5, z: -52.2,
    triggerRadius: 3.2,
    interactionPoint: { x: 0, y: 4.5, z: -50.0 },
    height: 16,
  },
  // 目标文案：静态兜底；实际游玩时由 ChapterState 根据谜题进度给出更精确的目标。
  goals: {
    dawn: { text: '解读风纹碑的叶序，依次共鸣三座风铃', short: '共鸣三座风铃' },
    gale: { text: '唤醒风车驱散雾障，沿光桥前往望海灯塔', short: '点亮望海灯塔' },
    tidewatch: { text: '第一章「眠风原」灯火已亮 · 可自由漫步', short: '第一章完成' },
  },
  // 路线引导光点（世界负责渲染；不参与碰撞）。
  guidePaths: [
    { from: [0, 0.15, 10.0], to: [0, 1.0, 6.8], tone: 'warm' },
    { from: [0, 0.95, 3.0], to: [6.3, 1.85, 4.4], tone: 'warm' },
    { from: [0, 0.95, 4.0], to: [-6.2, 1.55, 3.8], tone: 'teal' },
    { from: [-6.6, 1.55, 1.8], to: [-8.5, 2.55, -1.0], tone: 'teal' },
    { from: [-8.0, 2.55, -3.3], to: [-6.0, 3.55, -6.0], tone: 'teal' },
    { from: [-5.4, 3.55, -9.6], to: [-5.0, 3.1, -17.4], tone: 'warm', glide: true },
    { from: [-0.8, 3.05, -29.0], to: [0, 3.5, -36.6], tone: 'warm' },
    { from: [0, 3.65, -36.0], to: [0, 4.05, -38.5], tone: 'teal' },
    { from: [0, 4.1, -40.4], to: [0, 4.65, -43.2], tone: 'warm' },
    { from: [0, 4.65, -44.6], to: [0, 4.7, -48.6], tone: 'warm' },
  ],
  // 3D 场景中的浮空文字标记；具体标签由世界按章节美术放置，这里保留空列表以兼容调试数据。
  labels: [],
  // 仅用于文档、调试与端到端测试的参考锚点（脚底坐标）。
  debugAnchors: {
    dawnStation: { x: 4.2, y: 0, z: 11.6 },
    steleApproach: { x: -3.0, y: 0, z: 12.9 },
    wardenApproach: { x: 3.8, y: 0, z: 14.2 },
    bellDoubleApproach: { x: 6.6, y: 1.7, z: 4.2 },
    bellSingleApproach: { x: -6.6, y: 1.4, z: 3.5 },
    bellTripleApproach: { x: -5.5, y: 3.4, z: -8.0 },
    glideTakeoff: { x: -5.0, y: 3.4, z: -10.3 },
    millLanding: { x: -5.0, y: 2.9, z: -18.5 },
    galeStation: { x: -0.8, y: 2.9, z: -25.0 },
    windmillApproach: { x: -4.2, y: 2.9, z: -24.2 },
    barrierStop: { x: -0.8, y: 2.9, z: -26.6 },
    lighthouseApproach: { x: 0, y: 4.5, z: -49.4 },
    tidewatchStation: { x: 4.2, y: 4.5, z: -45.0 },
  },
};

/** 把平台与残柱统一转换为世界碰撞规格 { id, x, top, z, w, d, thickness }。 */
export function buildSolidSpecs(course = COURSE) {
  const solids = course.platforms.map((p) => ({
    id: p.id, kind: 'platform', role: p.role || 'platform', tone: p.tone || 'stone',
    x: p.x, top: p.top, z: p.z, w: p.w, d: p.d, thickness: p.thickness,
  }));
  for (const pillar of course.pillars) {
    solids.push({
      id: pillar.id, kind: 'pillar', role: pillar.role || 'pillar', tone: pillar.tone || 'stone',
      x: pillar.x, top: pillar.base + pillar.h, z: pillar.z, w: pillar.w, d: pillar.d, thickness: pillar.h,
    });
  }
  return solids;
}

/** 雾障碰撞规格：顶面在雾墙顶端，向下延伸至风车台面。 */
export function buildBarrierSpec(course = COURSE) {
  const b = course.fogBarrier;
  return {
    id: b.id, kind: 'barrier', role: 'barrier', tone: 'mist',
    x: b.x, top: b.y + b.h, z: b.z, w: b.w, d: b.d, thickness: b.h,
  };
}

/** 生成 AABB：底 y = top - thickness。默认包含尚未驱散的雾障。 */
export function buildCourseAABBs(course = COURSE, { includeBarrier = true } = {}) {
  const solids = buildSolidSpecs(course);
  if (includeBarrier && course.fogBarrier) solids.push(buildBarrierSpec(course));
  return solids.map((s) => ({
    ...aabbFromBox({ x: s.x, y: s.top - s.thickness, z: s.z, w: s.w, d: s.d, h: s.thickness }),
    id: s.id, kind: s.kind, role: s.role,
  }));
}

export function getStation(course, id) {
  return course.stations.find((station) => station.id === id) || null;
}

export function getPlatform(course, id) {
  return course.platforms.find((platform) => platform.id === id) || null;
}

export function getBell(course, id) {
  return course.bells.find((bell) => bell.id === id) || null;
}

export function getExpectedOrder(course = COURSE) {
  return course.sequence.map((id) => getBell(course, id)).filter(Boolean);
}

/** 供 HUD 与谜题状态机使用的叶序投影。 */
export function getOrderLabels(course = COURSE) {
  const bells = new Map(course.bells.map((bell) => [bell.id, bell]));
  return course.sequence.map((id) => {
    const bell = bells.get(id);
    return { id, label: bell ? bell.short : id };
  });
}

export function serializeCourse(course = COURSE) {
  return {
    id: course.id,
    chapter: course.chapter,
    title: course.title,
    subtitle: course.subtitle,
    finishStationId: course.finishStationId,
    start: course.start,
    stations: course.stations,
    platforms: course.platforms.map((p) => ({ id: p.id, name: p.name, x: p.x, z: p.z, top: p.top, w: p.w, d: p.d })),
    pillars: course.pillars.map((p) => ({ id: p.id, name: p.name, x: p.x, z: p.z, base: p.base, w: p.w, d: p.d, h: p.h, role: p.role })),
    bells: course.bells.map((b) => ({ id: b.id, name: b.name, short: b.short, leaves: b.leaves, x: b.x, y: b.y, z: b.z, triggerRadius: b.triggerRadius, order: course.sequence.indexOf(b.id) })),
    sequence: [...course.sequence],
    hint: course.hint,
    windmill: course.windmill,
    fogBarrier: course.fogBarrier,
    lighthouse: course.lighthouse,
    warden: course.warden,
    goals: course.goals,
    debugAnchors: course.debugAnchors,
  };
}
