/**
 * C-02「镜湖回廊」独立原型 —— ASCII 地图渲染（仅用于阅读、评审与测试对账）。
 * 图例：. 空；~ 回响花链；S 源灯；A/B 按 requiredOrder 顺序的灯；/ 与反斜杠为日晷镜朝向。
 */
export function renderPuzzleMap(puzzle, mirrorStates = null) {
  const rows = Array.from({ length: puzzle.height }, () =>
    Array.from({ length: puzzle.width }, () => '.'));
  for (const [x, y] of puzzle.flowers) rows[y][x] = '~';
  for (const light of puzzle.lights) {
    const index = puzzle.requiredOrder.indexOf(light.id);
    rows[light.y][light.x] = index >= 0 ? String.fromCharCode(65 + index) : '?';
  }
  for (const mirror of puzzle.mirrors) {
    rows[mirror.y][mirror.x] = mirrorStates?.[mirror.id] ?? mirror.initial;
  }
  rows[puzzle.source.y][puzzle.source.x] = 'S';
  return rows.map((row) => row.join(''));
}
