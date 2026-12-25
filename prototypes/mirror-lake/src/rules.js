/**
 * C-02「镜湖回廊」独立纯逻辑原型 —— 规则内核。
 *
 * 本目录不属于正式游戏运行时：不导入 src/、DOM、Three.js 或浏览器 API。
 * 坐标约定：x 向右、y 向下，取整格坐标。
 * - flowers 为回响花链的可传播格集合；日晷镜与湖心双灯也必须位于花链上。
 * - 一次共鸣从源灯出发；进入灯火格不改变传播方向。
 * - 日晷镜只有两种朝向（/ 与反斜杠），每次旋转翻转一次（等价于转 90°）。
 */

export const MIRROR_ORIENTATIONS = Object.freeze(['/', '\\']);

export const DIRECTIONS = Object.freeze({
  N: Object.freeze({ dx: 0, dy: -1 }),
  E: Object.freeze({ dx: 1, dy: 0 }),
  S: Object.freeze({ dx: 0, dy: 1 }),
  W: Object.freeze({ dx: -1, dy: 0 }),
});

// 屏幕坐标下的斜镜反射表（y 向下）。
const REFLECTIONS = Object.freeze({
  '/': Object.freeze({ N: 'E', E: 'N', S: 'W', W: 'S' }),
  '\\': Object.freeze({ N: 'W', W: 'N', S: 'E', E: 'S' }),
});

export function cellKey(x, y) {
  return x + ',' + y;
}

/** 将日晷镜翻到另一个朝向；非法输入返回 null。 */
export function flipOrientation(orientation) {
  if (orientation === '/') return '\\';
  if (orientation === '\\') return '/';
  return null;
}

/** 方向 direction 射入朝向为 orientation 的日晷镜后折向哪个方向；非法输入返回 null。 */
export function reflectDirection(direction, orientation) {
  const table = REFLECTIONS[orientation];
  if (!table) return null;
  return table[direction] ?? null;
}

/**
 * 校验一关谜题数据；通过返回 true，失败抛出带中文原因与谜题 id 的错误。
 * 只校验结构不变量，不负责证明可解（可解性由 solver 穷举验证）。
 */
export function validatePuzzle(puzzle) {
  if (!puzzle || typeof puzzle !== 'object') {
    throw new Error('谜题数据无效：不是对象');
  }
  const errors = [];
  const fail = (message) => errors.push(message);
  const isInt = (value) => Number.isInteger(value);
  const width = puzzle.width;
  const height = puzzle.height;
  if (!isInt(width) || width <= 0) fail('width 必须为正整数');
  if (!isInt(height) || height <= 0) fail('height 必须为正整数');
  const inside = (cell) => Boolean(cell) && isInt(cell.x) && isInt(cell.y)
    && cell.x >= 0 && cell.y >= 0 && cell.x < width && cell.y < height;

  if (!puzzle.id) fail('缺少 id');
  if (!puzzle.title) fail('缺少 title');
  if (!inside(puzzle.source)) fail('source 坐标越界或缺失');
  if (!DIRECTIONS[puzzle.source?.direction]) fail('source.direction 必须为 N/E/S/W');

  const flowerCells = Array.isArray(puzzle.flowers) ? puzzle.flowers : [];
  if (!Array.isArray(puzzle.flowers)) fail('flowers 必须为数组');
  else if (flowerCells.length === 0) fail('flowers 不能为空');
  const flowers = new Set();
  for (const cell of flowerCells) {
    if (!Array.isArray(cell) || cell.length !== 2 || !isInt(cell[0]) || !isInt(cell[1])) {
      fail('flowers 的每一格必须为 [x, y] 整数坐标');
      continue;
    }
    if (cell[0] < 0 || cell[1] < 0 || cell[0] >= width || cell[1] >= height) fail('flowers 中有越界格');
    flowers.add(cellKey(cell[0], cell[1]));
  }

  const mirrorIds = new Set();
  const mirrorCells = new Set();
  const mirrors = Array.isArray(puzzle.mirrors) ? puzzle.mirrors : [];
  if (!Array.isArray(puzzle.mirrors)) fail('mirrors 必须为数组（无镜时写 []）');
  for (const mirror of mirrors) {
    if (!mirror || typeof mirror !== 'object' || Array.isArray(mirror)) {
      fail('mirrors 的每一项必须为对象');
      continue;
    }
    if (!mirror.id) fail('日晷镜缺少 id');
    if (mirrorIds.has(mirror.id)) fail('日晷镜 id 重复：' + mirror.id);
    mirrorIds.add(mirror.id);
    if (!inside(mirror)) fail('日晷镜 ' + mirror.id + ' 坐标越界');
    if (inside(mirror) && !flowers.has(cellKey(mirror.x, mirror.y))) fail('日晷镜 ' + mirror.id + ' 不在回响花链上');
    if (!MIRROR_ORIENTATIONS.includes(mirror.initial)) fail('日晷镜 ' + mirror.id + ' 的 initial 必须为 / 或反斜杠');
    const key = cellKey(mirror.x, mirror.y);
    if (mirrorCells.has(key)) fail('两面日晷镜不能位于同一格');
    mirrorCells.add(key);
  }

  const lights = Array.isArray(puzzle.lights) ? puzzle.lights : [];
  const lightIds = new Set();
  const lightCells = new Set();
  if (!Array.isArray(puzzle.lights)) fail('lights 必须为数组');
  if (lights.length !== 2) fail('本原型固定为湖心双灯（2 盏）');
  for (const light of lights) {
    if (!light || typeof light !== 'object' || Array.isArray(light)) {
      fail('lights 的每一项必须为对象');
      continue;
    }
    if (!light.id) fail('灯缺少 id');
    if (lightIds.has(light.id)) fail('灯 id 重复：' + light.id);
    lightIds.add(light.id);
    if (!inside(light)) fail('灯 ' + light.id + ' 坐标越界');
    if (inside(light) && !flowers.has(cellKey(light.x, light.y))) fail('灯 ' + light.id + ' 不在回响花链上');
    if (mirrorCells.has(cellKey(light.x, light.y))) fail('灯 ' + light.id + ' 与日晷镜重叠');
    const key = cellKey(light.x, light.y);
    if (lightCells.has(key)) fail('两盏灯不能位于同一格');
    lightCells.add(key);
  }

  const order = puzzle.requiredOrder;
  if (!Array.isArray(order) || order.length !== lightIds.size || new Set(order).size !== order.length
      || order.some((id) => !lightIds.has(id))) {
    fail('requiredOrder 必须恰好包含每盏灯一次');
  }
  if (puzzle.source && inside(puzzle.source)) {
    const key = cellKey(puzzle.source.x, puzzle.source.y);
    if (mirrorCells.has(key) || lightCells.has(key)) fail('源灯不能与日晷镜或灯位于同一格');
  }
  if (typeof puzzle.reflectionAxisY !== 'number' || !Number.isFinite(puzzle.reflectionAxisY) || puzzle.reflectionAxisY <= 0) {
    fail('reflectionAxisY 必须为有限正数');
  }

  if (errors.length > 0) {
    throw new Error('谜题数据无效（' + (puzzle.id || '未命名') + '）：' + errors.join('；'));
  }
  return true;
}

/**
 * 只追踪几何光路：从源灯出发，沿回响花链传播，经过日晷镜时按当前朝向反射。
 *
 * 返回：
 * - path：从源灯格开始、所有进入过的花链格（含源灯、镜、灯；最后有效格）。
 * - encounteredLights：按首次经过顺序记录的灯 id。
 * - stopReason：out-of-bounds | left-flower-chain | loop | invalid-mirror | step-limit。
 * - stopCell：停止位置（越界时为界外虚拟坐标；离开花链时为第一格非花链格）。
 * - finalDirection / steps：调试用。
 *
 * 纯函数：不修改 puzzle、mirrorStates 或任何外部状态。
 */
export function tracePulse(puzzle, mirrorStates = {}) {
  const flowers = new Set(puzzle.flowers.map(([x, y]) => cellKey(x, y)));
  const mirrorByCell = new Map(puzzle.mirrors.map((mirror) => [cellKey(mirror.x, mirror.y), mirror]));
  const lightByCell = new Map(puzzle.lights.map((light) => [cellKey(light.x, light.y), light]));

  let x = puzzle.source.x;
  let y = puzzle.source.y;
  let direction = puzzle.source.direction;
  const path = [{ x, y }];
  const encounteredLights = [];
  const visited = new Set([cellKey(x, y) + ':' + direction]);
  const stepLimit = puzzle.width * puzzle.height * 4 + 4;
  let stopReason = 'step-limit';
  let stopCell = null;
  let steps = 0;

  for (; steps < stepLimit; steps += 1) {
    const vector = DIRECTIONS[direction];
    const nx = x + vector.dx;
    const ny = y + vector.dy;
    if (nx < 0 || ny < 0 || nx >= puzzle.width || ny >= puzzle.height) {
      stopReason = 'out-of-bounds';
      stopCell = { x: nx, y: ny };
      break;
    }
    const nextKey = cellKey(nx, ny);
    if (!flowers.has(nextKey)) {
      stopReason = 'left-flower-chain';
      stopCell = { x: nx, y: ny };
      break;
    }

    x = nx;
    y = ny;
    path.push({ x, y });

    const mirror = mirrorByCell.get(nextKey);
    if (mirror) {
      const orientation = mirrorStates[mirror.id] ?? mirror.initial;
      const reflected = reflectDirection(direction, orientation);
      if (!reflected) {
        stopReason = 'invalid-mirror';
        stopCell = { x, y };
        break;
      }
      direction = reflected;
    }

    const light = lightByCell.get(nextKey);
    if (light && !encounteredLights.includes(light.id)) encounteredLights.push(light.id);

    const stateKey = cellKey(x, y) + ':' + direction;
    if (visited.has(stateKey)) {
      stopReason = 'loop';
      stopCell = { x, y };
      break;
    }
    visited.add(stateKey);
  }

  return {
    path,
    encounteredLights,
    stopReason,
    stopCell,
    finalDirection: direction,
    steps,
  };
}

/**
 * 以当前镜向与已亮灯状态“共鸣一次”，返回本次结果但不改外部状态。
 *
 * 双灯规则（原型暂定，待试玩验证）：
 * - requiredOrder 中第一盏未亮的灯是“当前应亮灯”；其他未亮灯若被提前遇到，只拒绝、不点亮。
 * - 脉冲继续前进；同一次脉冲后面若遇到当前应亮灯，仍可点亮它。
 * - 已亮的灯不再重复点亮；也不会因为这次脉冲而熄灭。
 * - 结果分类：solved（全部亮）/ progress（有新增但未全亮）/
 *   wrong-order（无新增且拒绝了未轮到新灯）/ incomplete（无新增、无拒绝）。
 */
export function resolveStrike(puzzle, mirrorStates = {}, litLights = []) {
  const trace = tracePulse(puzzle, mirrorStates);
  const lit = new Set(litLights);
  const newlyLit = [];
  const rejected = [];

  for (const lightId of trace.encounteredLights) {
    if (lit.has(lightId)) continue;
    const nextExpected = puzzle.requiredOrder.find((id) => !lit.has(id));
    if (!nextExpected) break;
    if (lightId === nextExpected) {
      lit.add(lightId);
      newlyLit.push(lightId);
    } else if (!rejected.includes(lightId)) {
      rejected.push(lightId);
    }
  }

  const litLightsOut = puzzle.requiredOrder.filter((id) => lit.has(id));
  let outcome = 'incomplete';
  if (litLightsOut.length === puzzle.requiredOrder.length) outcome = 'solved';
  else if (newlyLit.length > 0) outcome = 'progress';
  else if (rejected.length > 0) outcome = 'wrong-order';

  return {
    outcome,
    newlyLit,
    rejected,
    litLights: litLightsOut,
    trace,
  };
}

/**
 * 水面倒影预演：把“按当前镜向、尚未共鸣时”真实几何光路镜像到水面。
 * 镜像公式（屏幕坐标 y 向下）：y' = 2 * reflectionAxisY - y。
 * 纯函数；不会点亮灯、不会写入任何状态。
 */
export function previewReflection(puzzle, mirrorStates = {}) {
  const trace = tracePulse(puzzle, mirrorStates);
  const axisY = puzzle.reflectionAxisY;
  const mirrorPoint = (point) => ({ x: point.x, y: 2 * axisY - point.y });
  return {
    axisY,
    path: trace.path.map(mirrorPoint),
    stopCell: trace.stopCell ? mirrorPoint(trace.stopCell) : null,
    stopReason: trace.stopReason,
  };
}
