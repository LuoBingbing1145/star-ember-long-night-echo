/**
 * C-02「镜湖回廊」独立纯逻辑原型 —— 四关递进谜题数据。
 *
 * 这是临时原型的独立数据，不是正式关卡数据，不进入 src/ 或构建产物。
 * 坐标系与规则见 rules.js。ASCII 初始地图由 render.js 生成并受单测核对：
 *   .  空      ~  回响花链      S  源灯（方向见 source.direction）
 *   A  月牙灯  B  满月灯        /、\  日晷镜初始朝向
 *
 * 规则类型标签：mechanics 是“截至本关累计出现的规则类型集合”，
 * newMechanic 是相对上一关新增的规则类型；null 表示本关不新增规则类型。
 * 新增变量：newVariable 是本关相对上一关新增的那一个玩法变量（每关恰好一个）：
 *   m1 echo 回响传导 → m2 mirror 日晷镜转向 → m3 order 双灯顺序 → m4 two-mirror 双镜协同（第二面镜）。
 * 注意：m4 不新增规则类型，但把日晷镜从 1 面增至 2 面（配置空间 2→4），
 * 属于同一规则的第二实例与组合难度；2026-12-25 设计评审确认按上述变量口径记录，
 * 认知负荷是否合适仍待试玩（H4）验证。
 */

import { validatePuzzle } from './rules.js';

/** 取一段水平或垂直、两端都包含的回响花链格（按坐标去重）。 */
function cellsAlongRun([x1, y1], [x2, y2]) {
  const cells = [];
  if (x1 === x2) {
    const from = Math.min(y1, y2);
    const to = Math.max(y1, y2);
    for (let y = from; y <= to; y += 1) cells.push([x1, y]);
  } else if (y1 === y2) {
    const from = Math.min(x1, x2);
    const to = Math.max(x1, x2);
    for (let x = from; x <= to; x += 1) cells.push([x, y1]);
  } else {
    throw new Error('回响花链的每一段必须是水平或垂直直线');
  }
  return cells;
}

function flowerRuns(...runs) {
  const unique = new Map();
  for (const run of runs) {
    for (const [x, y] of cellsAlongRun(run[0], run[1])) unique.set(x + ',' + y, [x, y]);
  }
  return [...unique.values()];
}

const MOON = Object.freeze({ id: 'moon', name: '月牙灯', glyph: '☾' });
const TIDE = Object.freeze({ id: 'tide', name: '满月灯', glyph: '●' });

export const PUZZLES = [
  {
    id: 'm1',
    title: '初响',
    order: 1,
    mechanics: ['echo'],
    newMechanic: 'echo',
    newVariable: 'echo',
    insight: '一次共鸣不必逐盏走近：回响会沿回响花链自己走到两盏灯前。',
    clue: '花链从源灯一路垂到湖心；近处灯座刻着月牙，远处灯座刻着一轮满月。',
    wardenWhisper: '别急着走过去。站在源灯旁，把第一声共鸣交给回响花。',
    explicitHint: '走到高处的源灯旁，按 E 共鸣一次，让回响沿花链走完。',
    successText: '回响先拂过月牙灯，再唤醒满月灯；沉在水下的光桥缓缓升起。',
    width: 5,
    height: 6,
    reflectionAxisY: 6,
    source: { x: 2, y: 0, direction: 'S' },
    mirrors: [],
    lights: [
      { ...MOON, x: 2, y: 2 },
      { ...TIDE, x: 2, y: 4 },
    ],
    requiredOrder: ['moon', 'tide'],
    flowers: flowerRuns([[2, 1], [2, 5]]),
    initialMap: [
      '..S..',
      '..~..',
      '..A..',
      '..~..',
      '..B..',
      '..~..',
    ],
  },
  {
    id: 'm2',
    title: '折光',
    order: 2,
    mechanics: ['echo', 'mirror'],
    newMechanic: 'mirror',
    newVariable: 'mirror',
    insight: '转一下日晷镜，回响就会换一个方向走。',
    clue: '日晷镜斜挡在花链拐角；转动它时，水面倒影里的线也会跟着改道。',
    wardenWhisper: '回响只肯走花铺成的路。让它先朝右，再折向两盏灯。',
    explicitHint: '在日晷镜旁按 E，把它转成反斜杠朝向（向下入射时折向右），再回源灯共鸣一次。',
    successText: '被折向右的回响依次拂过月牙灯与满月灯，光桥在水下醒来。',
    width: 7,
    height: 5,
    reflectionAxisY: 5,
    source: { x: 2, y: 0, direction: 'S' },
    mirrors: [
      { id: 'm1', x: 2, y: 4, initial: '/' },
    ],
    lights: [
      { ...MOON, x: 4, y: 4 },
      { ...TIDE, x: 6, y: 4 },
    ],
    requiredOrder: ['moon', 'tide'],
    flowers: flowerRuns([[2, 1], [2, 4]], [[2, 4], [6, 4]]),
    initialMap: [
      '..S....',
      '..~....',
      '..~....',
      '..~....',
      '../~A~B',
    ],
  },
  {
    id: 'm3',
    title: '先后',
    order: 3,
    mechanics: ['echo', 'mirror', 'order'],
    newMechanic: 'order',
    newVariable: 'order',
    insight: '两盏灯有先后：先唤醒月牙灯，满月灯才肯接应。',
    clue: '灯座上，一弯月牙的刻纹在前，一轮满月的刻纹在后；左灯座刻着月牙，右灯座刻着满月。',
    wardenWhisper: '先去左边唤醒月牙；等它亮了，再把回响带回满月这一侧。',
    explicitHint: '把镜子转成「/」并共鸣一次点亮月牙灯；再把镜子转回反斜杠朝向，共鸣一次点亮满月灯。',
    successText: '月牙先亮，满月随后应和；水下的光桥托着星辉升起。',
    width: 9,
    height: 5,
    reflectionAxisY: 5,
    source: { x: 4, y: 0, direction: 'S' },
    mirrors: [
      { id: 'm1', x: 4, y: 3, initial: '\\' },
    ],
    lights: [
      { ...MOON, x: 2, y: 3 },
      { ...TIDE, x: 6, y: 3 },
    ],
    requiredOrder: ['moon', 'tide'],
    flowers: flowerRuns([[4, 1], [4, 3]], [[1, 3], [3, 3]], [[5, 3], [7, 3]]),
    initialMap: [
      '....S....',
      '....~....',
      '....~....',
      '.~A~\\~B~.',
      '.........',
    ],
  },
  {
    id: 'm4',
    title: '镜湖回廊',
    order: 4,
    mechanics: ['echo', 'mirror', 'order'],
    newMechanic: null,
    newVariable: 'two-mirror',
    insight: '两面镜各守着一盏灯：先借第一面镜去唤月牙，再让两面镜把回响送到满月。',
    clue: '往左的回响花一路铺到月牙灯；往右的花链在第二面日晷镜处拐向湖心深处。',
    wardenWhisper: '灯的顺序没有变。先让月牙亮起，再想怎么把回响交给第二面镜。',
    explicitHint: '先把上方日晷镜转成「/」，共鸣一次点亮月牙灯；再把上方日晷镜转回反斜杠朝向、把右侧日晷镜转成反斜杠朝向，共鸣一次点亮满月灯。',
    successText: '两次回响先后落定，双灯同明，光桥从湖心完整地升起。',
    width: 9,
    height: 5,
    reflectionAxisY: 5,
    source: { x: 4, y: 0, direction: 'S' },
    mirrors: [
      { id: 'm1', x: 4, y: 2, initial: '\\' },
      { id: 'm2', x: 6, y: 2, initial: '/' },
    ],
    lights: [
      { ...MOON, x: 1, y: 2 },
      { ...TIDE, x: 6, y: 4 },
    ],
    requiredOrder: ['moon', 'tide'],
    flowers: flowerRuns([[4, 1], [4, 2]], [[1, 2], [6, 2]], [[6, 3], [6, 4]]),
    initialMap: [
      '....S....',
      '....~....',
      '.A~~\\~/..',
      '......~..',
      '......B..',
    ],
  },
];

export const PUZZLE_ORDER = PUZZLES.map((puzzle) => puzzle.id);

// 模块加载即校验静态数据；非法数据应立刻以中文原因失败。
for (const puzzle of PUZZLES) validatePuzzle(puzzle);

export function getPuzzle(id) {
  return PUZZLES.find((puzzle) => puzzle.id === id) ?? null;
}
