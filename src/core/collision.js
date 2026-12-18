// 轻量、可单测的碰撞工具：无需物理引擎，全部采用轴对齐盒（AABB）。
// 盒对象格式：{ minX, minY, minZ, maxX, maxY, maxZ }。

export function aabbFromBox(box) {
  const halfW = box.w / 2;
  const halfD = box.d / 2;
  return {
    minX: box.x - halfW,
    maxX: box.x + halfW,
    minY: box.y,
    maxY: box.y + box.h,
    minZ: box.z - halfD,
    maxZ: box.z + halfD,
  };
}

export function overlapsAABB(a, b) {
  return (
    a.minX < b.maxX && a.maxX > b.minX &&
    a.minY < b.maxY && a.maxY > b.minY &&
    a.minZ < b.maxZ && a.maxZ > b.minZ
  );
}

export function pointInsideAABB(point, box, tolerance = 0) {
  return (
    point.x > box.minX + tolerance && point.x < box.maxX - tolerance &&
    point.y > box.minY + tolerance && point.y < box.maxY - tolerance &&
    point.z > box.minZ + tolerance && point.z < box.maxZ - tolerance
  );
}

/**
 * 让一根视线（相机防穿模使用）命中扩张后的 AABB。
 * - boxes 是未被扩张的实体盒；inflate 是相机碰撞球半径。
 * - 返回最近命中的距离（未归一化 dir 会被自动归一化）；未命中返回 null。
 * - 起点已在扩张盒内时返回 distance: 0 且 inside: true。
 */
export function raycastAABBs(origin, direction, maxDistance, boxes, inflate = 0) {
  const dx = direction.x, dy = direction.y, dz = direction.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-9 || maxDistance <= 0) return null;
  const ix = dx / len, iy = dy / len, iz = dz / len;
  let best = null;

  for (const box of boxes) {
    const minX = box.minX - inflate, maxX = box.maxX + inflate;
    const minY = box.minY - inflate, maxY = box.maxY + inflate;
    const minZ = box.minZ - inflate, maxZ = box.maxZ + inflate;
    if (origin.x > minX && origin.x < maxX && origin.y > minY && origin.y < maxY && origin.z > minZ && origin.z < maxZ) {
      if (!best || best.distance > 0) {
        best = { distance: 0, inside: true, normal: { x: 0, y: 0, z: 0 }, box };
      }
      continue;
    }

    let tmin = 0;
    let tmax = maxDistance;
    let hitAxis = -1;
    let hitSign = 0;
    let rejected = false;

    // 逐轴 slab 检测。方向为 0 时，起点必须在扩张后的 slab 内。
    for (let axis = 0; axis < 3; axis++) {
      const o = axis === 0 ? origin.x : axis === 1 ? origin.y : origin.z;
      const d = axis === 0 ? ix : axis === 1 ? iy : iz;
      const lo = axis === 0 ? minX : axis === 1 ? minY : minZ;
      const hi = axis === 0 ? maxX : axis === 1 ? maxY : maxZ;
      if (Math.abs(d) < 1e-9) {
        if (o < lo || o > hi) { rejected = true; break; }
        continue;
      }
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      let sign = -1;
      if (t1 > t2) {
        const tmp = t1; t1 = t2; t2 = tmp;
        sign = 1;
      }
      if (t1 > tmin) { tmin = t1; hitAxis = axis; hitSign = sign; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) { rejected = true; break; }
    }
    if (rejected || hitAxis < 0 || tmin < 0 || tmin > maxDistance) continue;
    if (!best || tmin < best.distance) {
      const normal = { x: 0, y: 0, z: 0 };
      if (hitAxis === 0) normal.x = hitSign;
      else if (hitAxis === 1) normal.y = hitSign;
      else normal.z = hitSign;
      best = { distance: tmin, inside: false, normal, box };
    }
  }
  return best;
}
