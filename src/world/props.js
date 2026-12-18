/**
 * 《星烬：长夜回响》M2 · 第一章「眠风原」
 * 程序化主视觉道具库（纯 three.js 几何 / 材质 / 少量运行时着色器，无外部资源）。
 *
 * 设计约定：
 *  - 所有工厂返回一个 THREE.Group，原点在道具基座中心（y=0 落地）；position 参数即根 group.position。
 *  - 道具面向 +Z；配色在暮蓝夜色中以暖金（风车、点亮的灯塔、风铃）与青白（石碑、残响、雾墙）对话。
 *  - 静态零件按材质合并（Batch），动态部件独立成组；几何与静态材质均按 key 缓存复用。
 *  - 发光透明特效一律 AdditiveBlending + depthWrite:false + 显式 renderOrder，核心保持可读。
 *  - 所有 update 用 safeDt = clamp(dt,0,0.05)；时间与状态量均经过有限数校验，可安全重复调用。
 *  - 本文件不读取存档、不直接访问 DOM；标签与光晕贴图由 visual-utils.js 的既有工厂提供。
 */
import * as THREE from 'three';
import { getGlowTexture, makeGlowSprite, makeLabelSprite } from './visual-utils.js';

// ────────────────────────────── 1. 基础常量与小工具 ──────────────────────────────
const TAU = Math.PI * 2;
const HALF_PI = Math.PI / 2;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

/** 眠风原调色盘：所有工厂共用，便于整体美术统一。 */
const C = {
  gold: 0xffc77a, amber: 0xff9f55, paleGold: 0xffe1a8, honey: 0xffd28a,
  cyan: 0x7ce9e2, aqua: 0x4bcbd0, ice: 0xc2efff, moon: 0x8dbbff,
  rose: 0xff8a78, violet: 0xb7a6ff,
};

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function clamp01(v) { return clamp(v, 0, 1); }
/** 有限数保护：任何外部传入的数值都可安全进入动画状态。 */
function nf(v, fallback = 0) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}
/** 所有 update 共用的安全时间步长。 */
function safeDt(dt) { return clamp(nf(dt, 0), 0, 0.05); }
/** 读取调用方 elapsed；非法或缺失时退回内部累计时间。 */
function useElapsed(elapsed, own) {
  const value = nf(elapsed, NaN);
  return Number.isFinite(value) ? value : own;
}
function damp(cur, target, lambda, dt) {
  if (!(dt > 0)) return cur;
  return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
}
function smooth(edge0, edge1, x) {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
function mod(a, n) { return ((a % n) + n) % n; }

/** 确定性伪随机（Miller-Rabin 风格混合的单值发生器风格：mulberry32），避免每次刷新粒子布局跳变。 */
function seededRandom(seed) {
  let a = (nf(seed, 1) >>> 0) || 1;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 把数组 / Vector3 / 缺省值统一成新 Vector3（不保留调用方引用，避免被动画误改）。 */
function readVec(value, fallback = [0, 0, 0]) {
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return new THREE.Vector3(nf(value[0], fallback[0]), nf(value[1], fallback[1]), nf(value[2], fallback[2]));
  }
  if (value && typeof value === 'object') {
    return new THREE.Vector3(nf(value.x, fallback[0]), nf(value.y, fallback[1]), nf(value.z, fallback[2]));
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}
function readScale(value, fallback = 1) {
  if (typeof value === 'number') { const s = nf(value, fallback); return new THREE.Vector3(s, s, s); }
  if (Array.isArray(value) && value.length === 3) {
    const f = nf(value[0], fallback);
    return new THREE.Vector3(f, nf(value[1], f), nf(value[2], f));
  }
  return new THREE.Vector3(fallback, fallback, fallback);
}
function readScaleScalar(value, fallback = 1) {
  if (typeof value === 'number') return Math.abs(nf(value, fallback)) || fallback;
  if (Array.isArray(value)) return Math.abs(nf(value[0], fallback)) || fallback;
  return fallback;
}

const _one = new THREE.Vector3(1, 1, 1);
const _tmpColor = new THREE.Color();

function makeEuler(rot) {
  if (rot && typeof rot === 'object' && !Array.isArray(rot) && 'isEuler' in rot) return rot;
  if (Array.isArray(rot)) return new THREE.Euler(nf(rot[0]), nf(rot[1]), nf(rot[2]), 'XYZ');
  return new THREE.Euler(0, 0, 0, 'XYZ');
}
/** 生成 TRS 矩阵；r 为欧拉角（XYZ），也可用 q 四元数。 */
function trsMatrix(p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1], q = null) {
  const pos = Array.isArray(p) ? new THREE.Vector3(nf(p[0]), nf(p[1]), nf(p[2])) : p && p.isVector3 ? p : new THREE.Vector3();
  let sc;
  if (typeof s === 'number') sc = new THREE.Vector3(s, s, s);
  else if (Array.isArray(s)) sc = new THREE.Vector3(nf(s[0], 1), nf(s[1], 1), nf(s[2], 1));
  else if (s && s.isVector3) sc = s;
  else sc = _one;
  const quat = q || new THREE.Quaternion().setFromEuler(makeEuler(r));
  return new THREE.Matrix4().compose(pos, quat, sc);
}

// ────────────────────────────── 2. 几何 / 材质缓存与静态合并 ──────────────────────────────
const _geometryCache = new Map();
const _materialCache = new Map();

function sharedGeo(key, create) {
  let g = _geometryCache.get(key);
  if (!g) { g = create(); _geometryCache.set(key, g); }
  return g;
}
function sharedMat(key, create) {
  let m = _materialCache.get(key);
  if (!m) { m = create(); _materialCache.set(key, m); }
  return m;
}

// 常用基础几何的缓存构造器。
const gBox = (w, h, d) => sharedGeo('box', () => new THREE.BoxGeometry(1, 1, 1)); // 注意：配合 scale 使用的单位盒
const gBoxSized = (w, h, d) => sharedGeo('box:' + w + ':' + h + ':' + d, () => new THREE.BoxGeometry(w, h, d));
const gCyl = (rt, rb, h, seg = 8, open = false, thetaStart = 0, thetaLength = TAU) =>
  sharedGeo('cyl:' + rt + ':' + rb + ':' + h + ':' + seg + ':' + (open ? 1 : 0) + ':' + thetaStart + ':' + thetaLength,
    () => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open, thetaStart, thetaLength));
const gCone = (r, h, seg = 8, open = false) =>
  sharedGeo('cone:' + r + ':' + h + ':' + seg + ':' + (open ? 1 : 0), () => new THREE.ConeGeometry(r, h, seg, 1, open));
const gTorus = (r, tube, radial = 5, tubular = 20, arc = TAU) =>
  sharedGeo('torus:' + r + ':' + tube + ':' + radial + ':' + tubular + ':' + arc, () => new THREE.TorusGeometry(r, tube, radial, tubular, arc));
const gOcta = (r) => sharedGeo('octa:' + r, () => new THREE.OctahedronGeometry(r, 0));
const gIco = (r, detail = 0) => sharedGeo('ico:' + r + ':' + detail, () => new THREE.IcosahedronGeometry(r, detail));
const gSphere = (r, w = 8, h = 6, ts = 0, tl = TAU) =>
  sharedGeo('sph:' + r + ':' + w + ':' + h + ':' + ts + ':' + tl, () => new THREE.SphereGeometry(r, w, h, 0, TAU, ts, tl));

/** 单位柱体（沿 Y，高 1，半径 1），配合 TRS 用于梁/柱/杆件，避免为每个长度单独缓存几何。 */
function unitRodGeo(seg = 5) {
  return sharedGeo('unit-rod:' + seg, () => new THREE.CylinderGeometry(1, 1, 1, seg, 1, false));
}
/** 单位棱柱的锥形版本（上端略细），用于枝架与斜撑。 */
function unitTaperRodGeo(seg = 5) {
  return sharedGeo('unit-taper-rod:' + seg, () => new THREE.CylinderGeometry(0.72, 1, 1, seg, 1, false));
}

/** 标准材质快捷方式：统一低多边形切面与适度的夜景色调自发光。 */
function std(color, emissive = 0x000000, intensity = 0, roughness = 0.82, metalness = 0.08, extra = {}) {
  return new THREE.MeshStandardMaterial({
    color, emissive, emissiveIntensity: intensity, roughness, metalness, flatShading: true, ...extra,
  });
}
/** 动态发光标准材质（每实例独立）：emissiveIntensity/color/opacity 可在 update 内平滑修改。 */
function glowStd(color, emissive, intensity = 1, roughness = 0.35, metalness = 0.1, extra = {}) {
  return new THREE.MeshStandardMaterial({
    color, emissive, emissiveIntensity: intensity, roughness, metalness, flatShading: true, ...extra,
  });
}
/** 纯发光叠加材质：用于光带、光环、符线等不参与受光的部分。 */
function additiveMat(color, opacity = 0.7, extra = {}) {
  return new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false, ...extra,
  });
}
/** 普通透明材质：用于需要遮挡/体积感但又不写深度的部分。 */
function softMat(color, opacity = 0.25, extra = {}) {
  return new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, toneMapped: true, fog: false, ...extra,
  });
}

/** 用矩阵烘焙一个几何到新的非索引数组片段（仅保留 position 与 normal）。 */
function bakePart(geometry, matrix) {
  const clone = geometry.clone().applyMatrix4(matrix);
  const flat = clone.index ? clone.toNonIndexed() : clone;
  const pos = flat.getAttribute('position');
  const nor = flat.getAttribute('normal');
  const out = {
    position: new Float32Array(pos.array),
    normal: nor ? new Float32Array(nor.array) : null,
  };
  flat.dispose();
  if (flat !== clone) clone.dispose();
  return out;
}

/** 合并若干已烘焙片段为一个 BufferGeometry。 */
function combineBaked(parts) {
  let vertexCount = 0;
  for (const part of parts) vertexCount += part.position.length / 3;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  let offset = 0;
  for (const part of parts) {
    positions.set(part.position, offset);
    if (part.normal) normals.set(part.normal, offset);
    offset += part.position.length;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/** 从若干 (geometry, matrix) 直接生成单个合并几何（动态部件用）。 */
function mergedGeometry(parts) {
  const baked = [];
  for (const item of parts) {
    const geometry = item[0];
    const matrix = item[1] || new THREE.Matrix4();
    baked.push(bakePart(geometry, matrix));
  }
  return combineBaked(baked);
}

/**
 * 静态零件收集器：同材质零件在 flush() 时合并为一个 Mesh，大幅减少 draw call。
 * add(geometry, material, {p, r, s, q}) 或 addM(geometry, material, matrix)。
 */
class Batch {
  constructor() { this.buckets = new Map(); }
  addM(geometry, material, matrix) {
    let list = this.buckets.get(material);
    if (!list) { list = []; this.buckets.set(material, list); }
    list.push(bakePart(geometry, matrix));
    return this;
  }
  add(geometry, material, opts = {}) {
    const matrix = trsMatrix(opts.p || [0, 0, 0], opts.r || [0, 0, 0], opts.s === undefined ? 1 : opts.s, opts.q || null);
    return this.addM(geometry, material, matrix);
  }
  /** 轴向杆件：从 a 到 b，用半径 radius、径向分段 seg 的单位柱缩放对齐。 */
  rod(a, b, radius, material, opts = {}) {
    const A = readVec(a); const B = readVec(b);
    const dir = B.clone().sub(A);
    const len = dir.length();
    if (!(len > 1e-5)) return this;
    const mid = A.clone().add(B).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir.normalize());
    const geo = opts.taper ? unitTaperRodGeo(nf(opts.seg, 5)) : unitRodGeo(nf(opts.seg, 5));
    this.addM(geo, material, new THREE.Matrix4().compose(mid, q, new THREE.Vector3(radius, len, radius)));
    return this;
  }
  flush(parent, name = 'merged', opts = {}) {
    let index = 0;
    for (const [material, parts] of this.buckets) {
      const geometry = combineBaked(parts);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name + ':' + (material.name || ('mat' + index));
      mesh.castShadow = opts.castShadow === true;
      mesh.receiveShadow = opts.receiveShadow === true;
      if (material.transparent) mesh.renderOrder = nf(opts.renderOrder, 0);
      parent.add(mesh);
      index += 1;
    }
    this.buckets.clear();
    return parent;
  }
}

/** 圆环上一点与朝向（平面法线朝外径向，保证局部 +Z 朝圆心外侧）。 */
function radialPose(radius, angle, y) {
  return { p: [Math.sin(angle) * radius, y, Math.cos(angle) * radius], r: [0, angle, 0] };
}
/** 把局部坐标 p 放到绕 Y 轴 angle 旋转后的帧中。 */
function inFrame(angle, p, localRot = [0, 0, 0]) {
  // 先用局部旋转，再绕 Y 轴 angle，最后平移 p（p 为局部坐标）；返回可直接烘焙的矩阵。
  const m = new THREE.Matrix4();
  const local = trsMatrix([0, 0, 0], localRot, 1);
  m.makeRotationY(angle);
  m.multiply(trsMatrix(p, [0, 0, 0], 1));
  m.multiply(local);
  return m;
}

/** TubeGeometry 快捷构造：points 为 [x,y,z] 数组，Catmull-Rom 曲线。 */
function curveTube(points, radius = 0.03, tubular = 24, radial = 5, closed = false, tension = 0.5) {
  const vecs = points.map((pt) => readVec(pt));
  const curve = new THREE.CatmullRomCurve3(vecs, closed, 'catmullrom', tension);
  return new THREE.TubeGeometry(curve, tubular, radius, radial, closed);
}

/** 两点之间的细管（曲线弯折用）：接受控制点数组。 */
function addTube(batch, material, points, radius, tubular = 24, radial = 5, closed = false) {
  batch.add(curveTube(points, radius, tubular, radial, closed), material);
}

/**
 * 手工雕出的叶片几何：根部在 y=0、尖端在 y=1、宽约 0.5，正面朝 +Z，带中脉隆起。
 * 用于风铃叶纹饰片与石碑浮雕；配合双面材质与 flatShading 使用。
 */
function leafGeometry() {
  return sharedGeo('leaf:sculpt', () => {
    const v = [];
    const tri = (a, b, c) => { v.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    const B = [0, 0.0, 0.015], MB = [0, 0.14, 0.055], MM = [0, 0.46, 0.105], MT = [0, 0.80, 0.060], T = [0, 1.0, 0.012];
    const LA = [-0.20, 0.20, 0.0], LL = [-0.24, 0.46, 0.012], LC = [-0.15, 0.76, 0.008];
    const RA = [0.20, 0.20, 0.0], RL = [0.24, 0.46, 0.012], RC = [0.15, 0.76, 0.008];
    // 每个三角面都以 +Z 一侧为正，便于 flatShading 得到清晰的切面明暗。
    tri(B, MB, LA); tri(MB, LL, LA); tri(MB, MM, LL);
    tri(MM, LC, LL); tri(MM, MT, LC); tri(MT, T, LC);
    tri(B, RA, MB); tri(MB, RA, RL); tri(MB, RL, MM);
    tri(MM, RL, RC); tri(MM, RC, MT); tri(MT, RC, T);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals();
    return g;
  });
}

/** 若调用方传入的叶片位数不在 1..5，收敛到合理范围。 */
function normalizeLeafCount(v) { return clamp(Math.round(nf(v, 1)), 1, 5); }

/** 标准脉冲环池：叠加圆环由 update 推进；pulse 只激活池中下一环，不累积 DOM/几何。 */
function makePulsePool(count = 3) {
  const items = [];
  for (let i = 0; i < count; i += 1) {
    const material = additiveMat(0xffd48a, 0, { side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(sharedGeo('pulse-ring:unit', () => new THREE.RingGeometry(0.948, 1.0, 48, 1)), material);
    mesh.visible = false;
    mesh.renderOrder = 9;
    mesh.frustumCulled = false;
    items.push({ mesh, material, active: false, age: 0, life: 1, baseScale: 1, fromScale: 1, color: 0xffd48a, spin: 0 });
  }
  let cursor = 0;
  return {
    items, cursor: 0,
    spawn(opts = {}) {
      const it = items[cursor];
      cursor = (cursor + 1) % items.length;
      it.active = true; it.age = 0; it.life = Math.max(0.08, nf(opts.life, 0.9));
      it.fromScale = nf(opts.fromScale, 0.4); it.toScale = nf(opts.toScale, 2.4);
      it.baseScale = it.fromScale;
      it.delay = nf(opts.delay, 0);
      it.color = opts.color === undefined ? 0xffd48a : opts.color;
      it.spin = nf(opts.spin, 0);
      it.delay = nf(opts.delay, 0);
      it.opacity = nf(opts.opacity, 0.85);
      it.mesh.scale.setScalar(it.fromScale);
      it.mesh.visible = false; // delay 结束前不显示
      if (!opts.delay) { it.delay = 0; it.mesh.visible = true; }
      it.mesh.rotation.z = nf(opts.rotZ, 0);
      it.mesh.rotation.x = nf(opts.rotX, 0);
      it.mesh.rotation.y = nf(opts.rotY, 0);
      return it;
    },
    update(dt, targetVisible = true) {
      for (const it of items) {
        if (!it.active) continue;
        if (!targetVisible) { it.active = false; it.mesh.visible = false; continue; }
        it.age += dt;
        const t = clamp01((it.age - it.delay) / it.life);
        if (t >= 1) { it.active = false; it.mesh.visible = false; continue; }
        it.mesh.visible = true;
        const e = 1 - Math.pow(1 - t, 3); // 快速推出、尾部放慢
        const s = it.fromScale + (it.toScale - it.fromScale) * e;
        it.mesh.scale.set(s, s, s);
        it.material.color.setHex(it.color);
        it.material.opacity = (1 - smooth(0.35, 1, t)) * (1 - t * 0.35) * it.opacity;
        if (it.spin) it.mesh.rotation.z += it.spin * dt;
      }
    },
    dispose() {
      for (const it of items) it.material.dispose();
      items.length = 0;
    },
  };
}

/** 稳定的精灵创建包装：确保叠加混合、禁用深度写入、设置渲染顺序。 */
function glowSprite(color, size, opacity, order = 7) {
  const sprite = makeGlowSprite(color, size, opacity);
  sprite.material.depthWrite = false;
  sprite.material.depthTest = true;
  sprite.renderOrder = order;
  return sprite;
}

// ────────────────────────────── 3. 公共小型造型库 ──────────────────────────────

/** 半圆厚盘（位于 XY 平面、y>=0、正面朝 +Z），用于拱窗拱顶和拱门木楣。 */
function halfDiscGeo(r, depth, seg = 14) {
  return sharedGeo('half-disc:' + r + ':' + depth + ':' + seg, () => {
    const g = new THREE.CylinderGeometry(r, r, depth, seg, 1, false, 0, Math.PI);
    g.rotateX(-HALF_PI);
    return g;
  });
}

/** 面向 +Z 的半圆环（y>=0），用于拱窗的金边/木边。 */
function halfRingGeo(inner, outer, seg = 16) {
  return sharedGeo('half-ring:' + inner + ':' + outer + ':' + seg, () => new THREE.RingGeometry(inner, outer, seg, 1, 0, Math.PI));
}

/**
 * 风车用大帆布几何：在局部 XY 内由 y=inner 延展至 y=outer，随 t 渐变宽度并向前鼓风。
 * 三列 × 七行顶点（24 个三角面），边缘与木框贴合；不生成背面，材质用 DoubleSide。
 */
function buildSailGeometry(inner, outer, bulge = 0.085) {
  return sharedGeo('wm:sail:' + inner + ':' + outer + ':' + bulge, () => {
    const rows = 7, cols = 3, halfAt = (t) => 0.38 + 0.47 * Math.sin(t * Math.PI * 0.72);
    const pos = [], idx = [];
    for (let iy = 0; iy < rows; iy += 1) {
      const t = iy / (rows - 1);
      const y = inner + (outer - inner) * t;
      const half = halfAt(t) - 0.045;
      for (let ix = 0; ix < cols; ix += 1) {
        const u = ix / (cols - 1) * 2 - 1;
        const x = u * half;
        // 中段鼓风最饱满，靠近木框的两侧逐渐收回到框内侧；随时间向端部收束。
        const wind = Math.sin(Math.PI * t) * (1 - 0.52 * u * u) * bulge;
        pos.push(x, y, 0.022 + wind);
      }
    }
    for (let iy = 0; iy < rows - 1; iy += 1) {
      for (let ix = 0; ix < cols - 1; ix += 1) {
        const a = iy * cols + ix, b = a + 1, c = a + cols, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const smooth = g.toNonIndexed();
    g.dispose();
    smooth.computeVertexNormals();
    return smooth;
  });
}
/** 帆布纵剖面上的宽度（叶片木框用，与帆布几何保持同样的轮廓比例）。 */
function sailHalfAt(t) { return 0.38 + 0.47 * Math.sin(clamp01(t) * Math.PI * 0.72); }

/** 木框增强：以一块平面贴附倾斜塔面。返回变换矩阵。 */
function faceMatrix(angle, planeRadius, y, outward = 0.02, slope = 0) {
  const r = planeRadius + outward;
  const pos = [Math.sin(angle) * r, y, Math.cos(angle) * r];
  const m = new THREE.Matrix4().makeRotationY(angle);
  m.multiply(trsMatrix(pos, [-slope, 0, 0], 1));
  return m;
}
/** 某个角度射线上的半径点。 */
function polar(angle, radius, y) { return [Math.sin(angle) * radius, y, Math.cos(angle) * radius]; }

// ────────────────────────────── 4. 风车 · 眠风原的暖石木构地标 ──────────────────────────────

/**
 * 巨大暖石/木构风车。默认朝 +Z 可见，四片大帆叶绕 Z 轴旋转，轮心位于塔前上方。
 * 塔高约 12.2m（含屋脊饰），叶轮半径约 5.04m；底径约 5.0m（基座台阶） / 塔身底径约 3.7m。
 * 状态：未唤醒时缓慢转动 + 暖色微光；setAwake(true) 平稳加速、符环与窗光变亮并带金色余辉。
 */
export function createWindmill(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const position = readVec(opts.position, [0, 0, 0]);
  const scaleVec = readScale(opts.scale, 1);

  const root = new THREE.Group();
  root.name = 'prop-windmill';
  root.position.copy(position);
  root.scale.copy(scaleVec);

  const tower = new THREE.Group();
  tower.name = 'windmill-tower';
  root.add(tower);

  // —— 共享静态材质（缓存；不随实例状态改变） ——
  const M = {
    stone: sharedMat('wm.stone', () => std(0xb0967e, 0x422717, 0.28, 0.9, 0.02)),
    stoneWarm: sharedMat('wm.stoneWarm', () => std(0xd0b18f, 0x4c2f1d, 0.26, 0.86, 0.03)),
    stoneDark: sharedMat('wm.stoneDark', () => std(0x6e5952, 0x241414, 0.27, 0.92, 0.03)),
    stoneAlt: sharedMat('wm.stoneAlt', () => std(0x9c8272, 0x3b2217, 0.27, 0.9, 0.03)),
    wood: sharedMat('wm.wood', () => std(0x422c25, 0x170c07, 0.3, 0.86, 0.05)),
    woodLight: sharedMat('wm.woodLight', () => std(0x6c4a34, 0x24130a, 0.3, 0.82, 0.05)),
    roof: sharedMat('wm.roof', () => std(0x335957, 0x0d2020, 0.32, 0.62, 0.36)),
    bronze: sharedMat('wm.bronze', () => std(0xbc884f, 0x54300f, 0.42, 0.36, 0.58)),
    gold: sharedMat('wm.gold', () => std(0xeac27c, 0x82501b, 0.45, 0.3, 0.62)),
  };

  // —— 动态材质（每实例独立） ——
  const sailMat = new THREE.MeshStandardMaterial({
    color: 0xcf9a66, emissive: 0xff9148, emissiveIntensity: 0.22, roughness: 0.9, metalness: 0.02,
    flatShading: true, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: true,
  });
  sailMat.name = 'sail-cloth';
  const runeMat = glowStd(0x7a411c, 0xffa34a, 1.05, 0.4, 0.2);
  runeMat.name = 'rune-window-glow';
  const coreMat = additiveMat(0xffd898, 0.95);
  coreMat.name = 'hub-core';
  const windMat = additiveMat(0xffd694, 0.3);
  windMat.name = 'wind-trace-gold';
  const windMatCool = additiveMat(0x9ce7ff, 0.24);
  windMatCool.name = 'wind-trace-cool';

  const batch = new Batch();
  const runeBatch = new Batch(); // 所有窗、门缝、符环共用一个动态发光材质

  // — 基座：三层十二边石阶 + 金环与斜切饰块 —
  batch.add(gCyl(2.52, 2.70, 0.24, 12), M.stoneDark, { p: [0, 0.12, 0] });
  batch.add(gCyl(2.18, 2.36, 0.30, 12), M.stone, { p: [0, 0.39, 0] });
  batch.add(gCyl(1.97, 2.10, 0.14, 8, false, -Math.PI / 8), M.stoneWarm, { p: [0, 0.61, 0] });
  for (const [r, y, tube, mat] of [[2.58, 0.245, 0.035, M.gold], [2.25, 0.55, 0.04, M.bronze]]) {
    const ring = new THREE.TorusGeometry(r, tube, 4, 48);
    batch.add(ring, mat, { p: [0, y, 0], r: [HALF_PI, 0, 0] });
  }
  // 十二块放射状石饰（台阶侧面），以及顶部一圈金色小菱钉。
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * TAU;
    batch.addM(gBoxSized(0.36, 0.17, 0.14), M.stoneWarm, faceMatrix(a, 2.36, 0.39, -0.015, 0.24));
    const stud = polar(a, 2.18, 0.72);
    batch.add(gOcta(0.09), M.gold, { p: stud, r: [0, a, 0], s: [0.8, 1.1, 0.5] });
  }
  // 基座金色符文：十二枚小菱光，未唤醒也提供温暖的入口暗示（进入动态材质合并）。
  for (let i = 0; i < 12; i += 1) {
    const a = (i + 0.5) / 12 * TAU;
    runeBatch.add(gOcta(0.075), runeMat, { p: polar(a, 2.205, 0.47), r: [0, a, 0], s: [0.65, 1.25, 0.35] });
  }

  // — 塔身三层：正八边形切面，底部半径 > 顶部，层间收分并叠压石箍 —
  const COS8 = Math.cos(Math.PI / 8);
  const LAYERS = {
    A: { y0: 0.68, y1: 3.50, rBot: 2.00, rTop: 1.68 },
    B: { y0: 3.86, y1: 6.96, rBot: 1.66, rTop: 1.36 },
    C: { y0: 7.24, y1: 9.66, rBot: 1.34, rTop: 0.98 },
  };
  /** 某层在 y 高处“平面中心”到塔轴的距离（正八边形内切半径）。 */
  const planeR = (layer, y) => {
    const t = clamp01((y - layer.y0) / (layer.y1 - layer.y0));
    return (layer.rBot + (layer.rTop - layer.rBot) * t) * COS8;
  };
  const layerSlope = (layer) => Math.atan2(layer.rBot - layer.rTop, layer.y1 - layer.y0);
  const addLayerBody = (L, mat, bodyH) => {
    batch.add(gCyl(L.rTop, L.rBot, bodyH, 8, false, -Math.PI / 8), mat, { p: [0, (L.y0 + L.y1) / 2, 0] });
  };
  addLayerBody(LAYERS.A, M.stone, 2.82);
  addLayerBody(LAYERS.B, M.stone, 3.10);
  addLayerBody(LAYERS.C, M.stoneAlt, 2.42);

  // 层间压顶石箍、木挑檐。从下到上形成清晰节奏。
  batch.add(gCyl(1.82, 1.95, 0.24, 8, false, -Math.PI / 8), M.stoneWarm, { p: [0, 3.58, 0] });
  batch.add(gCyl(2.16, 2.00, 0.16, 8, false, -Math.PI / 8), M.wood, { p: [0, 3.76, 0] });
  batch.add(gCyl(1.46, 1.60, 0.20, 8, false, -Math.PI / 8), M.stoneWarm, { p: [0, 7.02, 0] });
  batch.add(gCyl(1.74, 1.58, 0.14, 8, false, -Math.PI / 8), M.wood, { p: [0, 7.16, 0] });
  batch.add(gCyl(1.22, 1.37, 0.22, 8, false, -Math.PI / 8), M.stoneWarm, { p: [0, 9.74, 0] });
  batch.add(gCyl(1.44, 1.27, 0.16, 8, false, -Math.PI / 8), M.wood, { p: [0, 9.92, 0] });

  // 八边木檐与石箍上的金色包边（薄八边开口环，贴合多边形）。
  const addOctRing = (targetBatch, mat, rTop, rBot, y, h = 0.045) =>
    targetBatch.add(gCyl(rTop, rBot, h, 8, true, -Math.PI / 8), mat, { p: [0, y, 0] });
  addOctRing(batch, M.gold, 2.175, 2.14, 3.735, 0.055);
  addOctRing(batch, M.gold, 1.75, 1.70, 7.135, 0.05);
  addOctRing(batch, M.gold, 1.455, 1.425, 9.895, 0.05);
  addOctRing(batch, M.bronze, 1.85, 1.87, 3.535, 0.05);

  // 棱线壁柱：A 层粗、C 层细。它们让八面体的转折更硬朗，也遮住面与面的拼接。
  for (let k = 0; k < 8; k += 1) {
    const a = (k + 0.5) * Math.PI / 4;
    batch.rod(polar(a, 2.00, 0.68), polar(a, 1.77, 3.30), 0.125, M.stoneDark, { seg: 4 });
    batch.add(gBoxSized(0.31, 0.15, 0.31), M.stoneWarm, { p: polar(a, 1.80, 3.38), r: [0, a, 0] });
    batch.rod(polar(a, 1.32, 7.28), polar(a, 1.045, 9.52), 0.072, M.stoneWarm, { seg: 4 });
    batch.add(gOcta(0.075), M.gold, { p: polar(a, 1.05, 9.55), r: [0, a, 0] });
  }
  // 木构托臂：挑檐之下各八根，稳固且有手工木构的层次。
  for (let k = 0; k < 8; k += 1) {
    const a = k * Math.PI / 4;
    batch.rod(polar(a, 1.87, 2.86), polar(a, 2.06, 3.66), 0.062, M.wood, { seg: 4, taper: false });
    batch.rod(polar(a, 1.45, 6.44), polar(a, 1.68, 7.08), 0.05, M.wood, { seg: 4 });
    batch.rod(polar(a, 1.18, 9.18), polar(a, 1.36, 9.84), 0.052, M.wood, { seg: 4 });
  }

  // 交错石纹：每层每个面嵌一块略凸的浅/深色石片，避免大面积纯色。
  const addFaceStone = (L, y, width, height, mat, dx = 0) => {
    const r = planeR(L, y) + 0.028;
    const m = faceMatrix(0, planeR(L, y), y, 0.028, layerSlope(L));
    m.multiply(trsMatrix([dx, 0, 0], 0, 1));
    batch.addM(gBoxSized(width, height, 0.055), mat, m);
  };
  for (let k = 0; k < 8; k += 1) {
    const a = k * Math.PI / 4;
    // 避开正面门/窗区域，选在每面的边缘侧作为砌石肌理。
    const mA = faceMatrix(a, planeR(LAYERS.A, 2.55), 2.55, 0.026, layerSlope(LAYERS.A));
    mA.multiply(trsMatrix([k % 2 ? 0.44 : -0.44, 0, 0], 0, 1));
    batch.addM(gBoxSized(0.26, 0.22, 0.05), k % 2 ? M.stoneAlt : M.stoneWarm, mA);
    const mB = faceMatrix(a, planeR(LAYERS.B, 4.42), 4.42, 0.026, layerSlope(LAYERS.B));
    mB.multiply(trsMatrix([k % 2 ? -0.42 : 0.42, 0, 0], 0, 1));
    batch.addM(gBoxSized(0.2, 0.2, 0.05), k % 3 ? M.stoneAlt : M.stoneWarm, mB);
    const mC = faceMatrix(a, planeR(LAYERS.C, 8.92), 8.92, 0.026, layerSlope(LAYERS.C));
    mC.multiply(trsMatrix([k % 2 ? 0.19 : -0.19, 0, 0], 0, 1));
    batch.addM(gBoxSized(0.2, 0.2, 0.05), k % 2 ? M.stoneWarm : M.stoneAlt, mC);
  }
  // 正面石墙上的暖色窄金线：窗楣下方、层中段各一截。
  batch.rod(polar(0, planeR(LAYERS.B, 4.28) + 0.04, 4.28), polar(0, planeR(LAYERS.B, 4.78) + 0.04, 4.78), 0.024, M.gold, { seg: 4 });
  batch.rod(polar(0, planeR(LAYERS.C, 8.68) + 0.04, 8.68), polar(0, planeR(LAYERS.C, 9.38) + 0.04, 9.38), 0.024, M.gold, { seg: 4 });

  // —— 前置拱门（+Z），带木门、铜钉、门楣与两盏石灯 ——
  {
    const doorZ = planeR(LAYERS.A, 1.55) + 0.14;
    const frameZ = doorZ - 0.03;
    // 竖门框（石质两侧柱）
    batch.add(gBoxSized(0.17, 1.72, 0.2), M.stoneWarm, { p: [-0.53, 1.52, frameZ] });
    batch.add(gBoxSized(0.17, 1.72, 0.2), M.stoneWarm, { p: [0.53, 1.52, frameZ] });
    batch.add(halfRingGeo(0.46, 0.64, 18), M.stoneWarm, { p: [0, 2.31, frameZ + 0.08] });
    batch.add(gBoxSized(0.22, 0.2, 0.3), M.stoneDark, { p: [-0.53, 0.74, frameZ + 0.02] });
    batch.add(gBoxSized(0.22, 0.2, 0.3), M.stoneDark, { p: [0.53, 0.74, frameZ + 0.02] });
    // 木门与半圆门楣
    batch.add(gBoxSized(0.78, 1.54, 0.12), M.wood, { p: [0, 1.52, doorZ + 0.03] });
    batch.add(halfDiscGeo(0.39, 0.12, 14), M.wood, { p: [0, 2.29, doorZ + 0.03] });
    // 门板竖向木条与两道铜箍
    for (const x of [-0.25, 0, 0.25]) batch.add(gBoxSized(0.035, 1.5, 0.035), M.woodLight, { p: [x, 1.52, doorZ + 0.095] });
    for (const y of [1.12, 2.08]) batch.add(gBoxSized(0.76, 0.055, 0.045), M.bronze, { p: [0, y, doorZ + 0.10] });
    for (const x of [-0.33, 0.33]) for (const y of [1.12, 2.08]) batch.add(gOcta(0.045), M.gold, { p: [x, y, doorZ + 0.14] });
    // 拱心石与月牙形小窗（金饰）
    batch.add(gOcta(0.11), M.gold, { p: [0, 2.99, frameZ + 0.1], s: [0.8, 1.35, 0.45] });
    // 拱门上方的门廊木挑檐
    batch.add(gBoxSized(1.52, 0.11, 0.46), M.wood, { p: [0, 3.12, frameZ + 0.05] });
    batch.add(gBoxSized(1.55, 0.035, 0.05), M.gold, { p: [0, 3.185, frameZ + 0.27] });
    batch.rod([-0.68, 2.66, frameZ - 0.02], [-0.52, 3.04, frameZ + 0.15], 0.045, M.wood, { seg: 4 });
    batch.rod([0.68, 2.66, frameZ - 0.02], [0.52, 3.04, frameZ + 0.15], 0.045, M.wood, { seg: 4 });
    // 门缝光与门楣半月光
    batch.add(gBoxSized(0.028, 1.42, 0.022), M.gold, { p: [0, 1.50, doorZ + 0.10] });
    runeBatch.add(gBoxSized(0.028, 1.36, 0.022), runeMat, { p: [0, 1.50, doorZ + 0.118] });
    runeBatch.add(halfDiscGeo(0.2, 0.03, 12), runeMat, { p: [0, 2.29, doorZ + 0.115], s: [1.4, 0.46, 1] });
    batch.add(halfRingGeo(0.19, 0.235, 12), M.gold, { p: [0, 2.29, doorZ + 0.135], s: [1.4, 0.46, 1] });
    batch.add(gBoxSized(0.055, 0.36, 0.05), M.woodLight, { p: [0, 2.31, doorZ + 0.15] });
    // 石灯托架
    for (const side of [-1, 1]) {
      batch.add(gBoxSized(0.075, 0.075, 0.3), M.bronze, { p: [side * 0.86, 2.42, frameZ + 0.05] });
      batch.add(gBoxSized(0.22, 0.05, 0.22), M.bronze, { p: [side * 0.86, 2.47, frameZ + 0.2] });
      batch.add(gCone(0.15, 0.16, 4), M.bronze, { p: [side * 0.86, 2.74, frameZ + 0.2], r: [0, Math.PI / 4, 0] });
      runeBatch.add(gOcta(0.088), runeMat, { p: [side * 0.86, 2.58, frameZ + 0.2], s: [0.8, 1.3, 0.8] });
    }
  }

  // —— 拱窗辅助：把局部坐标 (x 横向, y 高度, z 径向) 放到塔面角度 angle 处 ——
  const place = (target, geo, mat, angle, lp, lr = [0, 0, 0], ls = 1) => {
    const m = new THREE.Matrix4().makeRotationY(angle);
    m.multiply(trsMatrix(lp, lr, ls));
    return target.addM(geo, mat, m);
  };
  /** 拱顶长窗：矩形发光窗 + 半圆上拱 + 十字窗棂 + 金边 + 木窗台。 */
  const addArchedWindow = (angle, yc, width, height, z, opts = {}) => {
    const glowMat = opts.glowMat || runeMat;
    const archR = width / 2;
    const rectH = height - archR;
    const windowY = yc - archR * 0.5; // 整个窗（含拱）的视觉中心，矩形居下
    const rectCenterY = windowY - archR * 0.22;
    const archCenterY = rectCenterY + rectH / 2;
    // 外框（木）
    place(batch, gBoxSized(width + 0.26, rectH + 0.24, 0.14), M.wood, angle, [0, rectCenterY, z]);
    place(batch, halfRingGeo(archR + 0.02, archR + 0.15, 16), M.wood, angle, [0, archCenterY, z + 0.072]);
    // 发光窗面（合并入动态符光批次）
    place(runeBatch, gBoxSized(width, rectH, 0.055), glowMat, angle, [0, rectCenterY, z + 0.075]);
    place(runeBatch, halfDiscGeo(archR, 0.055, 14), glowMat, angle, [0, archCenterY, z + 0.075]);
    // 十字窗棂与金边
    place(batch, gBoxSized(0.062, height + 0.06, 0.07), M.wood, angle, [0, yc - archR * 0.36, z + 0.115]);
    place(batch, gBoxSized(width + 0.04, 0.06, 0.07), M.wood, angle, [0, rectCenterY, z + 0.115]);
    place(batch, gBoxSized(0.035, rectH + 0.08, 0.035), M.gold, angle, [-(width / 2 + 0.09), rectCenterY, z + 0.10]);
    place(batch, gBoxSized(0.035, rectH + 0.08, 0.035), M.gold, angle, [width / 2 + 0.09, rectCenterY, z + 0.10]);
    place(batch, halfRingGeo(archR + 0.015, archR + 0.055, 16), M.gold, angle, [0, archCenterY, z + 0.125]);
    if (opts.sill !== false) {
      place(batch, gBoxSized(width + 0.5, 0.095, 0.34), M.woodLight, angle, [0, rectCenterY - rectH / 2 - 0.075, z + 0.07]);
      place(batch, gBoxSized(width + 0.54, 0.028, 0.035), M.bronze, angle, [0, rectCenterY - rectH / 2 - 0.12, z + 0.235]);
      for (const s of [-1, 1]) {
        const bx = s * (width / 2 + 0.06);
        place(batch, gBoxSized(0.055, 0.27, 0.07), M.wood, angle, [bx, rectCenterY - rectH / 2 - 0.24, z - 0.035], [-0.42, 0, 0]);
      }
    }
  };
  // 塔身中段主窗（+Z，y≈5.42）。
  addArchedWindow(0, 5.42, 0.66, 1.30, planeR(LAYERS.B, 5.42) + 0.085);
  // B 层两侧的窄拱窗（左右对称），C 层两个斜前方的星窗。
  addArchedWindow(-HALF_PI, 5.62, 0.42, 1.06, planeR(LAYERS.B, 5.62) + 0.08, { sill: true });
  addArchedWindow(HALF_PI, 5.62, 0.42, 1.06, planeR(LAYERS.B, 5.62) + 0.08, { sill: true });
  addArchedWindow(Math.PI / 4, 8.50, 0.38, 0.98, planeR(LAYERS.C, 8.50) + 0.075, { sill: false });
  addArchedWindow(-Math.PI / 4, 8.50, 0.38, 0.98, planeR(LAYERS.C, 8.50) + 0.075, { sill: false });
  // 主窗上方的菱形金饰（风车之眼，静态）。
  {
    const zEye = planeR(LAYERS.B, 6.42) + 0.075;
    batch.add(gOcta(0.15), M.gold, { p: [0, 6.36, zEye], s: [0.75, 1.3, 0.45] });
    batch.add(gOcta(0.07), M.bronze, { p: [0, 6.36, zEye + 0.045], s: [1, 1.3, 0.5] });
  }

  // —— 暖金符环：绕 C 层一周的两道细八边环与面心菱形符 ——
  {
    const yRingTop = 8.00, yRingBot = 7.38;
    for (const [y, rr] of [[yRingBot, planeR(LAYERS.C, yRingBot) + 0.035], [yRingTop, planeR(LAYERS.C, yRingTop) + 0.035]]) {
      const oct = rr / COS8;
      runeBatch.add(gCyl(oct * 0.995, oct * 1.003, 0.036, 8, true, -Math.PI / 8), runeMat, { p: [0, y, 0] });
    }
    for (let k = 0; k < 8; k += 1) {
      const a = (k + 0.25) * Math.PI / 4;
      const z = planeR(LAYERS.C, 7.69) + 0.045;
      const sx = k % 2 === 0 ? 1 : 0.8;
      // 每面一枚风叶菱形符
      place(runeBatch, gOcta(0.14), runeMat, a, [0, 7.69, z], [0, 0, 0], [0.62 * sx, 1.45, 0.3]);
      // 两侧各一斜向风羽短划
      place(runeBatch, gBoxSized(0.04, 0.26, 0.03), runeMat, a, [-0.29, 7.78, z], [0, 0, 0.5]);
      place(runeBatch, gBoxSized(0.04, 0.26, 0.03), runeMat, a, [0.29, 7.60, z], [0, 0, 0.5]);
    }
  }

  // —— 鼓座与铜青尖顶（屋顶）——
  {
    const drumR0 = 1.04, drumR1 = 0.84, drumH = 0.62;
    batch.add(gCyl(drumR1, drumR0, drumH, 8, false, -Math.PI / 8), M.roof, { p: [0, 10.31, 0] });
    // 鼓座八条铜骨与正面小钟窗
    for (let k = 0; k < 8; k += 1) {
      const a = (k + 0.5) * Math.PI / 4;
      batch.rod(polar(a, drumR0 * COS8 + 0.015, 10.03), polar(a, drumR1 * COS8 + 0.015, 10.60), 0.045, M.bronze, { seg: 4 });
    }
    batch.add(gBoxSized(0.42, 0.43, 0.12), M.wood, { p: [0, 10.31, drumR1 * COS8 + 0.02] });
    runeBatch.add(gBoxSized(0.24, 0.28, 0.045), runeMat, { p: [0, 10.31, drumR1 * COS8 + 0.09] });
    batch.add(gBoxSized(0.045, 0.36, 0.055), M.gold, { p: [0, 10.31, drumR1 * COS8 + 0.12] });
    batch.add(gBoxSized(0.3, 0.04, 0.055), M.gold, { p: [0, 10.31, drumR1 * COS8 + 0.12] });
    // 八坡尖顶
    const roofR = 1.42, roofH = 1.36, roofBaseY = 10.59;
    batch.add(gCone(roofR, roofH, 8, false), M.roof, { p: [0, roofBaseY + roofH / 2, 0], r: [0, Math.PI / 8, 0] });
    batch.add(gCyl(roofR * 1.01, roofR * 1.045, 0.075, 8, true, -Math.PI / 8), M.gold, { p: [0, roofBaseY + 0.045, 0] });
    batch.add(gCyl(roofR * 1.035, roofR * 1.035, 0.07, 8, true, -Math.PI / 8), M.bronze, { p: [0, roofBaseY - 0.005, 0] });
    // 八条铜青色屋脊线通往顶珠；每条屋檐端再加一小枚上翘的金叶饰。
    for (let k = 0; k < 8; k += 1) {
      const a = (k + 0.5) * Math.PI / 4;
      batch.rod(polar(a, roofR * 1.003, roofBaseY + 0.03), [0, roofBaseY + roofH - 0.07, 0], 0.038, M.bronze, { seg: 4 });
      if (k % 2 === 0) {
        const leafM = new THREE.Matrix4().makeRotationY(a);
        leafM.multiply(trsMatrix(polar(0, roofR + 0.06, roofBaseY + 0.14), [-0.65, 0, 0], 0.21));
        leafM.multiply(trsMatrix([0, 0.95, 0], 0, [0.62, 1, 0.42]));
        // 直接以叶片几何沿屋脊翘角；材质用暖金，在夜色中勾出檐角。
        const upM = new THREE.Matrix4().makeRotationY(a);
        upM.multiply(trsMatrix([0, roofBaseY + 0.15, roofR + 0.08], [-0.7, 0, 0], [0.19, 0.2, 0.16]));
        batch.addM(leafGeometry(), M.gold, upM);
      }
    }
    // 顶珠、星芒与风针：细而克制，保证轮廓有漂亮的收梢。
    batch.add(gCyl(0.17, 0.22, 0.10, 8), M.bronze, { p: [0, roofBaseY + roofH + 0.015, 0] });
    batch.add(gOcta(0.15), M.gold, { p: [0, roofBaseY + roofH + 0.17, 0], s: [0.95, 1.15, 0.95] });
    batch.add(gSphere(0.085, 8, 6), M.gold, { p: [0, roofBaseY + roofH + 0.34, 0] });
    batch.add(gOcta(0.085), M.bronze, { p: [0, roofBaseY + roofH + 0.46, 0], s: [0.75, 1.5, 0.75] });
    batch.rod([0, roofBaseY + roofH + 0.38, 0], [0, roofBaseY + roofH + 0.68, 0], 0.022, M.gold, { seg: 4 });
    // 顶部小风标：一片朝 +X 的风向叶，固定于竖针中部。
    batch.rod([-0.28, roofBaseY + roofH + 0.52, 0], [0.28, roofBaseY + roofH + 0.52, 0], 0.016, M.bronze, { seg: 4 });
    const flagM = trsMatrix([0.26, roofBaseY + roofH + 0.53, 0], [0, 0, -HALF_PI], [0.15, 0.22, 0.08]);
    batch.addM(leafGeometry(), M.gold, flagM);
    batch.addM(leafGeometry(), M.bronze, trsMatrix([-0.26, roofBaseY + roofH + 0.52, 0], [0, 0, HALF_PI], [0.11, 0.16, 0.05]));
  }

  // —— 固定轴套（不随叶轮旋转）：从塔身 C 层前壁伸出到轮毂后方 ——
  {
    const hubY = 8.55;
    batch.rod([0, hubY, planeR(LAYERS.C, hubY) - 0.12], [0, hubY, 2.32], 0.25, M.wood, { seg: 8 });
    batch.add(gTorus(0.32, 0.075, 5, 14), M.bronze, { p: [0, hubY, 1.92] });
    batch.add(gOcta(0.25), M.bronze, { p: [0, hubY, planeR(LAYERS.C, hubY) + 0.18], s: [1.15, 1.15, 0.5] });
    for (let k = 0; k < 4; k += 1) {
      const a = k * HALF_PI + Math.PI / 4;
      batch.rod([Math.cos(a) * 0.28, hubY + Math.sin(a) * 0.28, 1.52], [Math.cos(a) * 0.36, hubY + Math.sin(a) * 0.36, planeR(LAYERS.C, hubY) + 0.09], 0.045, M.bronze, { seg: 4 });
    }
  }

  // 风车静态塔身合并：按材质分成若干 Mesh。
  batch.flush(tower, 'windmill-stone-and-timber', { castShadow: false, receiveShadow: false });
  runeBatch.flush(tower, 'windmill-lit-windows', { castShadow: false });

  // ── 叶轮：四片大帆叶、木框、半透明暖帆、铜金轮毂 ─────────────────
  const rotorZ = 2.36;
  const hubY = 8.55;
  const rotor = new THREE.Group();
  rotor.name = 'windmill-rotor';
  rotor.position.set(0, hubY, rotorZ);
  tower.add(rotor);

  // 轮毂（合并为铜/木两件）
  const hubBatch = new Batch();
  hubBatch.add(gCyl(0.5, 0.57, 0.46, 12), M.bronze, { p: [0, 0, -0.06], r: [HALF_PI, 0, 0] });
  hubBatch.add(gCyl(0.33, 0.42, 0.16, 10), M.gold, { p: [0, 0, 0.25], r: [HALF_PI, 0, 0] });
  hubBatch.add(gTorus(0.58, 0.06, 5, 20), M.gold, { p: [0, 0, 0.06] });
  hubBatch.add(gTorus(0.41, 0.035, 4, 16), M.bronze, { p: [0, 0, 0.34] });
  for (let k = 0; k < 8; k += 1) {
    const a = k * Math.PI / 4;
    hubBatch.add(gBoxSized(0.075, 0.56, 0.09), M.bronze, { p: [Math.cos(a) * 0.0, Math.sin(a) * 0.0, 0.32], r: [0, 0, a - HALF_PI] });
    hubBatch.add(gOcta(0.065), M.gold, { p: [Math.cos(a + Math.PI / 8) * 0.56, Math.sin(a + Math.PI / 8) * 0.56, 0.1], s: [1, 1, 0.6] });
  }
  hubBatch.add(gCyl(0.22, 0.3, 0.2, 8), M.wood, { p: [0, 0, -0.36], r: [HALF_PI, 0, 0] });
  hubBatch.flush(rotor, 'windmill-hub', {});

  // 轮心可动态发光的晶体（八面体）
  const coreMesh = new THREE.Mesh(gOcta(0.165), coreMat);
  coreMesh.name = 'windmill-hub-core';
  coreMesh.position.set(0, 0, 0.43);
  coreMesh.scale.set(0.85, 1.2, 0.5);
  coreMesh.renderOrder = 5;
  rotor.add(coreMesh);

  const sailGeo = buildSailGeometry(0.76, 4.94, 0.085);
  const blades = [];
  for (let bi = 0; bi < 4; bi += 1) {
    const blade = new THREE.Group();
    blade.name = 'windmill-blade-' + bi;
    blade.rotation.z = bi * HALF_PI;
    rotor.add(blade);

    const fr = new Batch();
    const rIn = 0.66, rOut = 4.99;
    // 中心主梁、四根侧梁（贴近帆布轮廓），以及六根横向肋木。
    fr.add(gBoxSized(0.105, rOut - 0.30, 0.125), M.wood, { p: [0, 0.30 + (rOut - 0.30) / 2, -0.035] });
    const sideTs = [0.025, 0.25, 0.5, 0.75, 0.97];
    const sidePts = sideTs.map((t) => ({ t, y: rIn + (rOut - rIn) * t, w: sailHalfAt(t) - 0.045 }));
    for (const s of [-1, 1]) {
      for (let i = 0; i < sidePts.length - 1; i += 1) {
        const p0 = sidePts[i], p1 = sidePts[i + 1];
        fr.rod([s * p0.w, p0.y, 0.018], [s * p1.w, p1.y, 0.018], 0.047, M.woodLight, { seg: 4 });
      }
      // 外侧铜色收边段：最后一段用铜，作为帆边耐磨包角
      const pe = sidePts[sidePts.length - 1], pe0 = sidePts[sidePts.length - 2];
      fr.rod([s * pe0.w, pe0.y, 0.022], [s * pe.w, pe.y, 0.022], 0.052, M.bronze, { seg: 4 });
    }
    for (const t of [0.06, 0.22, 0.38, 0.54, 0.70, 0.86]) {
      const y = rIn + (rOut - rIn) * t;
      const w = sailHalfAt(t) - 0.06;
      fr.add(gBoxSized(w * 2, 0.062, 0.085), M.woodLight, { p: [0, y, 0.085] });
    }
    // 端梁
    fr.add(gBoxSized((sailHalfAt(0.06) - 0.06) * 2, 0.085, 0.095), M.wood, { p: [0, rIn + (rOut - rIn) * 0.02, 0.02] });
    fr.add(gBoxSized((sailHalfAt(0.92) - 0.06) * 2, 0.07, 0.095), M.bronze, { p: [0, rIn + (rOut - rIn) * 0.92, 0.025] });
    // 尖端的铜帽与三道金线镶饰（画龙点睛，不过度）
    fr.add(gBoxSized(0.13, 0.3, 0.135), M.bronze, { p: [0, rOut + 0.02, -0.02] });
    fr.add(gOcta(0.095), M.gold, { p: [0, rOut + 0.19, -0.01], s: [0.7, 1.4, 0.55] });
    for (const t of [0.34, 0.58, 0.78]) {
      const y = rIn + (rOut - rIn) * t;
      const w = (sailHalfAt(t) - 0.085) * 1.28;
      fr.add(gBoxSized(w, 0.026, 0.022), M.gold, { p: [0, y, 0.137] });
    }
    // 主梁前侧的星芒钉：四枚小菱钉，呼应底座的符文。
    for (const t of [0.14, 0.42, 0.70]) {
      const y = rIn + (rOut - rIn) * t;
      fr.add(gOcta(0.06), M.gold, { p: [0, y, 0.105], s: [0.9, 1.65, 0.55] });
    }
    fr.flush(blade, 'blade-frame-' + bi, { castShadow: false });

    const sail = new THREE.Mesh(sailGeo, sailMat);
    sail.name = 'blade-sail-' + bi;
    sail.renderOrder = 0;
    blade.add(sail);
    blades.push(blade);
  }

  // — 灯窗/轮毂/门的柔光精灵与点光源（柔和，不刺眼）—
  const glowGroup = new THREE.Group();
  glowGroup.name = 'windmill-glow';
  root.add(glowGroup);
  const windowGlow = glowSprite(C.gold, 2.7, 0.3, 7);
  windowGlow.position.set(0, 5.45, 1.72);
  glowGroup.add(windowGlow);
  const doorGlow = glowSprite(C.amber, 1.15, 0.28, 7);
  doorGlow.position.set(0, 1.7, 2.22);
  glowGroup.add(doorGlow);
  const hubGlow = glowSprite(C.paleGold, 1.45, 0.4, 7);
  hubGlow.position.set(0, hubY, rotorZ + 0.5);
  glowGroup.add(hubGlow);
  const lampGlows = [];
  for (const side of [-1, 1]) {
    const sg = glowSprite(C.gold, 0.62, 0.36, 7);
    sg.position.set(side * 0.86, 2.58, planeR(LAYERS.A, 2.58) + 0.42);
    glowGroup.add(sg);
    lampGlows.push(sg);
  }
  const roofGlow = glowSprite(C.honey, 1.1, 0.2, 6);
  roofGlow.position.set(0, 11.98, 0.1);
  glowGroup.add(roofGlow);

  const light = new THREE.PointLight(C.gold, 9, 15, 2);
  light.name = 'windmill-warm-light';
  light.position.set(0, 5.4, 2.3);
  glowGroup.add(light);

  // — 风痕：两条环塔而上的细金/冷青流线，在夜色里给出“风正在此停留”的轨迹 —
  const windTrace = new THREE.Group();
  windTrace.name = 'windmill-wind-traces';
  root.add(windTrace);
  {
    const ptsGold = [];
    for (let i = 0; i <= 13; i += 1) {
      const t = i / 13;
      const a = -0.86 + t * TAU * 0.64;
      const r = 2.65 + 0.48 * Math.sin(t * Math.PI) + 0.14 * Math.sin(t * 9.0);
      ptsGold.push(polar(a, r, 1.0 + t * 10.55));
    }
    const traceG = new THREE.Mesh(curveTube(ptsGold, 0.023, 52, 4), windMat);
    traceG.name = 'wind-trail-gold';
    traceG.renderOrder = 6;
    windTrace.add(traceG);
    const ptsCool = [];
    for (let i = 0; i <= 11; i += 1) {
      const t = i / 11;
      const a = 2.4 - t * TAU * 0.56;
      const r = 3.15 + 0.36 * Math.sin(t * Math.PI) - 0.16 * Math.sin(t * 7.0);
      ptsCool.push(polar(a, r, 1.25 + t * 9.15));
    }
    const traceC = new THREE.Mesh(curveTube(ptsCool, 0.018, 44, 4), windMatCool);
    traceC.name = 'wind-trail-cool';
    traceC.renderOrder = 6;
    windTrace.add(traceC);
  }

  // — 光尘：两簇环绕塔身的黄金/冷青光点（Points 点阵，低开销） —
  const makeWindDust = (count, seed, color, size, minR, maxR, minY, maxY) => {
    const rng = seededRandom(seed);
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const a = rng() * TAU;
      const r = minR + Math.pow(rng(), 0.7) * (maxR - minR);
      arr[i * 3] = Math.sin(a) * r;
      arr[i * 3 + 1] = minY + rng() * (maxY - minY);
      arr[i * 3 + 2] = Math.cos(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const material = new THREE.PointsMaterial({
      map: getGlowTexture(), color, size, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending,
      depthWrite: false, sizeAttenuation: true, fog: false, toneMapped: false,
    });
    const points = new THREE.Points(geo, material);
    points.name = 'wind-dust';
    points.frustumCulled = false;
    points.renderOrder = 6;
    return points;
  };
  const dustGold = makeWindDust(46, 7101, C.gold, 0.17, 2.5, 4.7, 0.8, 12.2);
  const dustCool = makeWindDust(18, 7102, C.ice, 0.12, 2.2, 4.0, 1.0, 10.5);
  const dustRig = new THREE.Group();
  dustRig.name = 'windmill-dust-rig';
  dustRig.add(dustGold, dustCool);
  root.add(dustRig);

  // —— 状态与动画 ——
  const state = {
    awakeTarget: false,
    awake: 0, // 平滑的唤醒量 0..1
    speed: 0.12, // rad/s，未唤醒时仅缓慢转动
    angle: Math.PI / 4, // 初始呈 X 形四叶，正面一眼可认
    time: 0,
    pulse: 0, // 金色余韵，指数衰减
    pulseAge: 0,
  };

  const setAwake = (value) => {
    state.awakeTarget = Boolean(value);
    if (state.awakeTarget) state.pulse = Math.max(state.pulse, 0.35);
    return api;
  };
  const pulse = () => {
    state.pulse = 1;
    state.pulseAge = 0;
    return api;
  };

  const update = (dtRaw, elapsedRaw) => {
    const dt = safeDt(dtRaw);
    state.time += dt;
    const t = useElapsed(elapsedRaw, state.time);
    state.awake = clamp01(damp(state.awake, state.awakeTarget ? 1 : 0, 1.55, dt));
    state.pulse = Math.max(0, state.pulse - dt * 0.72);
    state.pulseAge += dt;
    const a = state.awake;
    const breath = 0.5 + 0.5 * Math.sin(t * 1.05);
    const shiver = Math.sin(t * 0.43) * 0.018 * (1 - a * 0.6);

    // 叶轮：未唤醒时缓慢转动并随呼吸微摆；唤醒后平稳加速到 0.86rad/s 左右，带轻微风息起伏。
    const targetSpeed = (0.115 + 0.018 * Math.sin(t * 0.5)) + a * (0.66 + 0.035 * Math.sin(t * 0.7));
    state.speed = damp(state.speed, targetSpeed, a > 0.02 ? 1.25 : 0.9, dt);
    state.speed = clamp(state.speed, 0.06, 1.0);
    state.angle -= state.speed * dt;
    if (state.angle < -TAU) state.angle += TAU;
    rotor.rotation.z = state.angle + shiver + Math.sin(t * 0.33) * 0.016;

    // 符环、灯窗与轮心：由琥珀微光到明亮暖金；pulse 叠加一次柔和的金色余波。
    const warm = 0.86 + a * 0.86 + state.pulse * 0.5 + breath * (0.08 + a * 0.05);
    runeMat.emissiveIntensity = warm;
    runeMat.color.setHex(a > 0.5 ? 0x9a5d27 : 0x6b3c1b);
    coreMat.opacity = clamp01(0.52 + a * 0.28 + state.pulse * 0.1);
    coreMat.color.setRGB(1.0, 0.8 + a * 0.1, 0.55 + a * 0.25);
    coreMesh.rotation.z = state.angle + Math.PI / 2;
    sailMat.emissiveIntensity = 0.2 + a * 0.13 + state.pulse * 0.06;
    sailMat.opacity = 0.87 + a * 0.025;

    const glowBase = 0.84 + 0.16 * breath + state.pulse * 0.22;
    windowGlow.material.opacity = clamp01((0.19 + a * 0.23) * glowBase);
    windowGlow.scale.setScalar(2.25 + a * 0.28 + breath * 0.1 + state.pulse * 0.3);
    doorGlow.material.opacity = clamp01((0.17 + a * 0.17) * glowBase);
    doorGlow.scale.setScalar(1.04 + a * 0.12 + breath * 0.05);
    hubGlow.material.opacity = clamp01((0.26 + a * 0.22) * glowBase);
    hubGlow.scale.setScalar(1.22 + a * 0.26 + breath * 0.06 + state.pulse * 0.3);
    for (const sg of lampGlows) sg.material.opacity = clamp01((0.21 + a * 0.19) * glowBase);
    roofGlow.material.opacity = clamp01((0.1 + a * 0.11) * glowBase);
    light.intensity = 3.5 + a * 11 + state.pulse * 4 + breath * (0.5 + a * 1.0);
    light.color.setHex(a > 0.4 ? C.gold : C.honey);

    windMat.opacity = clamp01((0.11 + a * 0.17 + state.pulse * 0.08) * (0.86 + 0.14 * Math.sin(t * 0.9)));
    windMatCool.opacity = clamp01((0.11 + a * 0.09) * (0.86 + 0.14 * Math.sin(t * 0.72 + 1.2)));
    windTrace.rotation.y += dt * (0.035 + a * 0.035);
    dustGold.material.opacity = clamp01((0.32 + a * 0.19) * (0.84 + 0.16 * Math.sin(t * 1.15)));
    dustCool.material.opacity = clamp01((0.26 + a * 0.1) * (0.84 + 0.16 * Math.sin(t * 0.8 + 0.8)));
    dustRig.rotation.y += dt * (0.045 + a * 0.065);
    dustRig.position.y = Math.sin(t * 0.42) * 0.11;
    dustGold.material.size = 0.14 + 0.016 * breath;
    // 极轻微的整机呼吸，不改变根节点位置；让静态塔与叶轮在夜景里都“活着”。
    tower.rotation.z = Math.sin(t * 0.27) * 0.0025;
  };

  const api = {
    group: root,
    /** 以属性返回会让外部误改内部状态；方法同样幂等，可随时调用。 */
    setAwake: (value) => setAwake(value),
    pulse: () => pulse(),
    update: (dt, elapsed) => update(dt, elapsed),
    blades,
    tower,
    rotor,
    hub: coreMesh,
    light,
    get awake() { return state.awakeTarget; },
    get awakeAmount() { return state.awake; },
    get angularSpeed() { return state.speed; },
  };
  root.userData.propType = 'windmill';
  root.userData.bounds = { radius: 5.04, towerHeight: 12.2, hub: [0, hubY, rotorZ], baseWidth: 5.4 };
  root.userData.blades = blades;
  root.userData.rotor = rotor;
  root.userData.tower = tower;
  root.userData.glow = glowGroup;
  update(0, 0);
  return api;
}


// ────────────────────────────── 5. 风纹石碑 · 2 → 1 → 3 的叶序谜面 ──────────────────────────────

/**
 * 叶片浮雕排布：以每片叶的视觉中心为原点，返回 {x,y,rz,s}。
 * 叶片几何单位高 1、宽约 0.48；圆徽半径 0.23 时，下列布局均保证叶片落在圆盘内且互不遮挡到难以计数。
 */
function leafLayout(n) {
  const count = normalizeLeafCount(n);
  if (count === 1) return [{ x: 0, y: 0, rz: 0, s: 0.95 }];
  if (count === 2) return [
    { x: -0.056, y: -0.015, rz: 0.27, s: 0.84 }, { x: 0.056, y: -0.015, rz: -0.27, s: 0.84 },
  ];
  if (count === 3) return [
    { x: 0, y: 0.012, rz: 0, s: 0.86 },
    { x: -0.095, y: -0.022, rz: 0.52, s: 0.67 }, { x: 0.095, y: -0.022, rz: -0.52, s: 0.67 },
  ];
  if (count === 4) return [
    { x: -0.052, y: 0.045, rz: 0.62, s: 0.58 }, { x: 0.052, y: 0.045, rz: -0.62, s: 0.58 },
    { x: -0.052, y: -0.055, rz: -0.62, s: 0.58 }, { x: 0.052, y: -0.055, rz: 0.62, s: 0.58 },
  ];
  return [
    { x: 0, y: 0.015, rz: 0, s: 0.6 },
    { x: -0.087, y: 0.03, rz: 0.72, s: 0.51 }, { x: 0.087, y: 0.03, rz: -0.72, s: 0.51 },
    { x: -0.082, y: -0.064, rz: 1.85, s: 0.48 }, { x: 0.082, y: -0.064, rz: -1.85, s: 0.48 },
  ];
}

/** 默认的叶序提示：双叶 → 单叶 → 三叶。 */
const DEFAULT_STELE_SEQUENCE = Object.freeze([
  Object.freeze({ leaves: 2, label: '双叶' }),
  Object.freeze({ leaves: 1, label: '单叶' }),
  Object.freeze({ leaves: 3, label: '三叶' }),
]);
function defaultLeafName(n) {
  return ({ 1: '单叶', 2: '双叶', 3: '三叶', 4: '四叶', 5: '五叶' })[n] || (n + '叶');
}

/**
 * 约 3.2m 高的风纹祭碑：冷石尖拱碑身、三级祭台、两枚守护短柱与可数的叶纹圆徽。
 * 浮雕用实体几何表现 sequence 顺序（默认 2 → 1 → 3），并配小巧的中文标签辅助远读。
 * setInspected(true) 后浮雕与纹路由青金转亮并带暖金余辉；pulse() 在碑前推出青金风环。
 */
export function createWindStele(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const position = readVec(opts.position, [0, 0, 0]);

  let sequence = Array.isArray(opts.sequence) ? opts.sequence.filter(Boolean) : null;
  if (!sequence || sequence.length === 0) sequence = DEFAULT_STELE_SEQUENCE.map((item) => ({ ...item }));
  // 超过三枚时自动减小间距与徽章，碑面两侧短柱也向外让位。
  const count = clamp(sequence.length, 1, 5);
  const panelWidth = count <= 3 ? 1.62 : 1.80;
  const spacing = count === 1 ? 0 : (count === 2 ? 0.56 : count === 3 ? 0.53 : 0.43);
  const badgeRadius = count === 1 ? 0.25 : count === 2 ? 0.245 : count === 3 ? 0.23 : 0.195;
  const panelCY = 1.89, panelH = 1.32;
  const badgeCY = 1.74, labelCY = 2.32;

  const root = new THREE.Group();
  root.name = 'prop-wind-stele';
  root.position.copy(position);

  const M = {
    slate: sharedMat('st.slate', () => std(0x566d89, 0x14243c, 0.32, 0.86, 0.06)),
    slateDark: sharedMat('st.slateDark', () => std(0x253650, 0x0c1628, 0.34, 0.86, 0.08)),
    slateLight: sharedMat('st.slateLight', () => std(0x839bae, 0x1f364c, 0.3, 0.82, 0.06)),
    iceSlate: sharedMat('st.iceSlate', () => std(0x668a9c, 0x1a3746, 0.32, 0.8, 0.1)),
    bronze: sharedMat('st.bronze', () => std(0xb48d5a, 0x442d14, 0.35, 0.4, 0.52)),
    gold: sharedMat('st.gold', () => std(0xdfba81, 0x6f4a20, 0.4, 0.32, 0.56)),
  };
  // 动态材质：叶片/徽环为青金，线饰为暖金，背光为叠加发光。
  const leafMat = glowStd(0x6fc7cc, 0x3ebdce, 0.8, 0.32, 0.3);
  leafMat.name = 'stele-leaf-relief';
  leafMat.side = THREE.DoubleSide; // 叶片几何单面建模，徽章与背叶双面使用更稳
  const goldMat = glowStd(0xa8763a, 0xffbd62, 0.45, 0.36, 0.45);
  goldMat.name = 'stele-gold-line';
  const auraMat = additiveMat(0x77e1ef, 0.6);
  auraMat.name = 'stele-aura-lines';

  const batch = new Batch();
  const glowBatch = new Batch();

  // — 三级十二边祭台，底部外扩、顶面留出短柱站位 —
  batch.add(gCyl(1.65, 1.79, 0.17, 12), M.slateDark, { p: [0, 0.085, 0] });
  batch.add(gCyl(1.48, 1.61, 0.17, 12), M.slate, { p: [0, 0.255, 0] });
  batch.add(gCyl(1.30, 1.45, 0.18, 8, false, -Math.PI / 8), M.slateLight, { p: [0, 0.43, 0] });
  // 祭台铜金双环与青金内环
  batch.add(gTorus(1.66, 0.034, 4, 48), M.bronze, { p: [0, 0.175, 0], r: [HALF_PI, 0, 0] });
  batch.add(gTorus(1.49, 0.028, 4, 44), M.gold, { p: [0, 0.345, 0], r: [HALF_PI, 0, 0] });
  glowBatch.add(gTorus(1.285, 0.022, 4, 44), leafMat, { p: [0, 0.525, 0], r: [HALF_PI, 0, 0] });
  // 台阶侧面的十二枚金菱钉
  for (let i = 0; i < 12; i += 1) {
    const a = (i + 0.5) / 12 * TAU;
    batch.add(gOcta(0.075), M.bronze, { p: polar(a, 1.705, 0.085), r: [0, a, 0], s: [0.6, 1.05, 0.4] });
    if (i % 2 === 0) batch.add(gOcta(0.065), M.gold, { p: polar(a, 1.55, 0.255), r: [0, a, 0], s: [0.6, 1.05, 0.4] });
  }
  // 正面的嵌入式“风眼踏石”
  batch.add(gBoxSized(0.62, 0.065, 0.3), M.iceSlate, { p: [0, 0.495, 1.11] });
  batch.add(gBoxSized(0.38, 0.05, 0.18), M.slateDark, { p: [0, 0.54, 1.08] });
  glowBatch.add(gOcta(0.07), leafMat, { p: [0, 0.578, 1.08], s: [1.0, 0.45, 1.0] });
  // 顶台前方三枚青金小菱灯，与三枚叶徽呼应
  for (const x of [-0.44, 0.44]) {
    glowBatch.add(gOcta(0.062), leafMat, { p: [x, 0.295, 1.515], s: [0.72, 1.15, 0.45] });
  }
  // 两块低矮的基脚残石（低多边形，给祭台一点“在原野中矗立已久”的层次）
  batch.add(gIco(0.2, 0), M.slateDark, { p: [-1.32, 0.1, 0.52], r: [0.4, 0.5, 0.3], s: [1.3, 0.62, 1.0] });
  batch.add(gIco(0.14, 0), M.slate, { p: [1.27, 0.075, 0.66], r: [0.2, 1.6, 0.4], s: [1.3, 0.65, 1.0] });

  // — 尖拱碑身（Extrude，带真实的厚度与斜切倒角）—
  const shape = new THREE.Shape();
  shape.moveTo(-0.94, 0.0);
  shape.lineTo(-0.94, 2.16);
  shape.quadraticCurveTo(-0.94, 2.43, -0.60, 2.64);
  shape.lineTo(-0.24, 2.85);
  shape.quadraticCurveTo(0.0, 3.0, 0.0, 3.08);
  shape.quadraticCurveTo(0.0, 3.0, 0.24, 2.85);
  shape.lineTo(0.60, 2.64);
  shape.quadraticCurveTo(0.94, 2.43, 0.94, 2.16);
  shape.lineTo(0.94, 0.0);
  shape.closePath();
  const steleGeo = sharedGeo('st:body-extrude-v2', () => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.24, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 1, curveSegments: 6 });
    g.translate(0, 0, -0.12);
    g.computeVertexNormals();
    return g;
  });
  const FRONT_Z = 0.158; // 碑身正表面的大致 z 位置（倒角之后）
  const BASE_Y = 0.52;
  batch.add(steleGeo, M.slate, { p: [0, BASE_Y, 0] });
  // 碑身侧缘的铜色束带
  for (const side of [-1, 1]) {
    batch.rod([side * 0.975, BASE_Y + 0.03, 0.035], [side * 0.975, BASE_Y + 1.98, 0.035], 0.035, M.bronze, { seg: 4 });
    batch.add(gOcta(0.075), M.gold, { p: [side * 0.975, BASE_Y + 0.24, 0.075], s: [0.55, 1.2, 0.45] });
  }
  // 正面内凹深色面板，用来衬托亮色叶纹与标签
  batch.add(gBoxSized(panelWidth + 0.14, panelH + 0.15, 0.06), M.slateDark, { p: [0, panelCY, FRONT_Z + 0.025] });
  // 面板四边古铜细框 + 四角金钉
  const fx = panelWidth / 2 + 0.07, fy = panelH / 2 + 0.075;
  for (const side of [-1, 1]) {
    batch.add(gBoxSized(0.032, panelH + 0.19, 0.04), M.bronze, { p: [side * fx, panelCY, FRONT_Z + 0.065] });
    batch.add(gBoxSized(panelWidth + 0.172, 0.032, 0.04), M.bronze, { p: [0, panelCY + side * fy, FRONT_Z + 0.065] });
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    batch.add(gOcta(0.05), M.gold, { p: [sx * fx, panelCY + sy * fy, FRONT_Z + 0.088], s: [1, 1, 0.6] });
  }
  // 面板内的两道细金线（左右内侧）
  for (const sx of [-1, 1]) {
    glowBatch.add(gBoxSized(0.014, panelH - 0.08, 0.018), goldMat, { p: [sx * (panelWidth / 2 - 0.005), panelCY, FRONT_Z + 0.06] });
  }
  // 面板下部的横向冷青细线（呼应叶徽）
  glowBatch.add(gBoxSized(panelWidth * 0.62, 0.016, 0.02), leafMat, { p: [0, badgeCY - badgeRadius - 0.175, FRONT_Z + 0.066] });
  for (const sx of [-1, 1]) glowBatch.add(gOcta(0.034), goldMat, { p: [sx * panelWidth * 0.32, badgeCY - badgeRadius - 0.175, FRONT_Z + 0.071] });

  // — 叶纹圆徽：底板 + 古铜金外环 + 青金内环 + 实体叶片浮雕 —
  const badges = [];
  const labels = [];
  const leafWBase = badgeRadius * 0.72; // 单位叶宽 0.48 → 实际叶宽基值
  for (let i = 0; i < count; i += 1) {
    const item = sequence[i] || {};
    const leaves = normalizeLeafCount(item.leaves);
    const x = (i - (count - 1) / 2) * spacing;
    // 圆徽冰青石板与深色内盘（Cylinder 绕 X 旋转 90°，正面朝 +Z）
    batch.add(gCyl(badgeRadius, badgeRadius * 1.04, 0.05, 20), M.iceSlate, { p: [x, badgeCY, FRONT_Z + 0.075], r: [HALF_PI, 0, 0] });
    batch.add(gCyl(badgeRadius * 0.87, badgeRadius * 0.87, 0.026, 20), M.slateDark, { p: [x, badgeCY, FRONT_Z + 0.108], r: [HALF_PI, 0, 0] });
    // 金外环与青金发光内环
    batch.add(gTorus(badgeRadius, 0.023, 5, 26), M.gold, { p: [x, badgeCY, FRONT_Z + 0.115] });
    glowBatch.add(gTorus(badgeRadius * 0.76, 0.012, 4, 26), leafMat, { p: [x, badgeCY, FRONT_Z + 0.128] });
    // 对角四枚刻度金条
    for (let k = 0; k < 4; k += 1) {
      const da = k * HALF_PI + Math.PI / 4;
      batch.add(gBoxSized(0.024, 0.05, 0.026), M.gold, {
        p: [x + Math.cos(da) * (badgeRadius + 0.042), badgeCY + Math.sin(da) * (badgeRadius + 0.042), FRONT_Z + 0.105],
        r: [0, 0, da - HALF_PI],
      });
    }
    // 若干短枝托（多叶时把叶根汇聚在中央小节点）
    batch.add(gOcta(badgeRadius * 0.075), M.gold, { p: [x, badgeCY - badgeRadius * 0.13, FRONT_Z + 0.135], s: [1, 1.35, 0.55] });
    // 实体叶片浮雕
    const layout = leafLayout(leaves);
    for (const leaf of layout) {
      const height = badgeRadius * 1.34 * leaf.s;
      const width = leafWBase * 1.38 * leaf.s;
      const m = trsMatrix([x + leaf.x, badgeCY + leaf.y, FRONT_Z + 0.16], [0, 0, leaf.rz], 1);
      m.multiply(trsMatrix([0, -height * 0.5, 0], [0, 0, 0], [width, height, 0.42]));
      glowBatch.addM(leafGeometry(), leafMat, m);
    }
    // 徽章下方的小菱形饰（数量与叶片一致，让眼光从圆徽自然落到底部）
    for (let k = 0; k < leaves; k += 1) {
      glowBatch.add(gOcta(0.017), leafMat, {
        p: [x + (k - (leaves - 1) / 2) * 0.043, badgeCY - badgeRadius - 0.085, FRONT_Z + 0.12],
      });
    }
    // 中文名牌：worldHeight 0.235（文字实际高度约 0.13m），深色圆角底、青白光字
    const labelText = String(item.label === undefined || item.label === null || item.label === '' ? defaultLeafName(leaves) : item.label);
    const label = makeLabelSprite(labelText, {
      color: '#e8fbff', worldHeight: count >= 4 ? 0.195 : 0.235, serif: true, weight: 600, fontScale: 1,
      background: 'rgba(7, 20, 34, 0.9)',
    });
    label.name = 'stele-label-' + i;
    label.userData.text = labelText;
    label.position.set(x, labelCY, FRONT_Z + 0.245);
    label.material.opacity = 0.96;
    label.renderOrder = 5;
    root.add(label);
    labels.push(label);
    // 标签下方一枚小金雀点，使字牌与圆徽之间有视觉联系
    glowBatch.add(gOcta(0.032), goldMat, { p: [x, (labelCY - 0.11 + badgeCY + badgeRadius + 0.06) / 2, FRONT_Z + 0.125], s: [0.8, 1.4, 0.5] });
    glowBatch.add(gBoxSized(0.018, 0.09, 0.018), goldMat, { p: [x, labelCY - 0.155, FRONT_Z + 0.125] });

    badges.push({ x, leaves, label: labelText });
  }

  // — 碑面顶饰：两片向外舒展的金叶、金环与青金凤眼晶石 —
  for (const side of [-1, 1]) {
    const leafM = trsMatrix([side * 0.215, BASE_Y + 2.14, FRONT_Z + 0.05], [0, 0, -side * 0.52], 1);
    leafM.multiply(trsMatrix([0, 0, 0], 0, [0.13, 0.32, 0.16]));
    batch.addM(leafGeometry(), M.gold, leafM);
    // 从顶饰向下延续的两道纤细金线，像风在碑面留下的笔触
    batch.rod([side * 0.36, BASE_Y + 2.25, FRONT_Z + 0.035], [side * 0.37, BASE_Y + 1.8, FRONT_Z + 0.035], 0.018, M.bronze, { seg: 4 });
  }
  batch.add(gTorus(0.13, 0.027, 5, 20), M.gold, { p: [0, BASE_Y + 2.31, FRONT_Z + 0.05] });
  glowBatch.add(gOcta(0.082), leafMat, { p: [0, BASE_Y + 2.31, FRONT_Z + 0.078], s: [0.76, 1.45, 0.5] });
  // 次级的横向小臂饰（尖端两侧）
  for (const side of [-1, 1]) {
    batch.add(gBoxSized(0.17, 0.03, 0.035), M.bronze, { p: [side * 0.42, BASE_Y + 1.99, 0.21], r: [0, 0, side * 0.32] });
  }

  // — 两枚守护短柱：六边短石柱，顶端各托一枚缓缓自旋的青金风晶 —
  const crystalHomes = [];
  const crystalGlows = [];
  for (const side of [-1, 1]) {
    const cx = side * (panelWidth / 2 + 0.255), cz = 0.035;
    batch.add(gCyl(0.15, 0.2, 0.2, 6), M.slateDark, { p: [cx, 0.62, cz] });
    batch.add(gCyl(0.078, 0.125, 1.18, 6), M.slate, { p: [cx, 1.31, cz] });
    batch.add(gTorus(0.11, 0.03, 5, 12), M.gold, { p: [cx, 1.82, cz], r: [HALF_PI, 0, 0] });
    batch.add(gCyl(0.15, 0.085, 0.12, 6), M.slateLight, { p: [cx, 1.96, cz] });
    batch.add(gCyl(0.18, 0.18, 0.055, 6), M.bronze, { p: [cx, 2.04, cz] });
    batch.add(gOcta(0.052), M.gold, { p: [cx, 2.09, cz], s: [1, 1, 0.6] });
    crystalHomes.push([cx, 2.31, cz, side]);
    batch.rod([cx - side * 0.08, 2.06, cz], [cx - side * 0.015, 2.25, cz], 0.022, M.bronze, { seg: 4 });
  }
  const crystalMat = glowStd(0x98e4e8, 0x5ed5e2, 1.05, 0.25, 0.25);
  crystalMat.name = 'stele-crystal';
  const crystalGeo = sharedGeo('stele-crystal', () => new THREE.OctahedronGeometry(0.085, 0));
  const crystals = crystalHomes.map((home, i) => {
    const mesh = new THREE.Mesh(crystalGeo, crystalMat);
    mesh.name = 'stele-crystal-' + i;
    mesh.position.set(home[0], home[1], home[2]);
    mesh.scale.set(0.82, 1.45, 0.82);
    root.add(mesh);
    const sg = glowSprite(0x9ceaf2, 0.68, 0.3, 7);
    sg.position.set(home[0], home[1], home[2] + 0.02);
    sg.name = 'stele-crystal-glow-' + i;
    root.add(sg);
    crystalGlows.push(sg);
    return mesh;
  });

  // — 碑背：一片大叶浮雕、一枚风眼金环与两道冷青/暖金风弧 —
  {
    const back = trsMatrix([0, BASE_Y + 0.56, -FRONT_Z - 0.035], [0, Math.PI, 0], 1);
    back.multiply(trsMatrix([0, 0, 0], 0, [0.62, 1.22, 0.42]));
    glowBatch.addM(leafGeometry(), leafMat, back);
    batch.add(gTorus(0.13, 0.027, 5, 20), M.gold, { p: [0, BASE_Y + 2.31, -FRONT_Z - 0.05] });
    glowBatch.add(gOcta(0.082), leafMat, { p: [0, BASE_Y + 2.31, -FRONT_Z - 0.078], s: [0.76, 1.45, 0.5] });
    for (const side of [-1, 1]) {
      const pts = [
        [side * 0.66, 0.86, -0.21], [side * 0.77, 1.25, -0.21], [side * 0.68, 1.7, -0.21],
        [side * 0.46, 2.06, -0.21], [side * 0.3, 2.34, -0.21], [side * 0.12, 2.58, -0.205],
      ];
      glowBatch.add(curveTube(pts, 0.016, 22, 4), goldMat);
    }
    // 背面的短石肋（固定背叶的“枝干”）
    batch.rod([0, BASE_Y + 0.2, -0.17], [0, BASE_Y + 0.95, -0.17], 0.032, M.bronze, { seg: 4 });
    for (const side of [-1, 1]) {
      batch.rod([0, BASE_Y + 0.85, -0.17], [side * 0.33, BASE_Y + 1.25, -0.17], 0.02, M.bronze, { seg: 4 });
    }
  }

  // 合并静态与发光零件。
  batch.flush(root, 'stele-stone', { castShadow: false });
  glowBatch.flush(root, 'stele-glow-relief', { castShadow: false });

  // — 青金氛围光晕与环绕光尘 —
  const halo = glowSprite(0x6fdcf0, 2.5, 0.23, 6);
  halo.position.set(0, 1.78, 0.52);
  root.add(halo);
  const topGlow = glowSprite(0xa8f1ff, 0.92, 0.34, 7);
  topGlow.position.set(0, 2.83, 0.28);
  root.add(topGlow);

  const dustRng = seededRandom(9203);
  const dustCount = 24;
  const dustPositions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i += 1) {
    const a = dustRng() * TAU;
    const r = 0.82 + dustRng() * 1.45;
    dustPositions[i * 3] = Math.sin(a) * r;
    dustPositions[i * 3 + 1] = 0.62 + dustRng() * 2.45;
    dustPositions[i * 3 + 2] = Math.cos(a) * r * 0.62 + 0.12;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    map: getGlowTexture(), color: 0x9ce8f2, size: 0.12, transparent: true, opacity: 0.4,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false, toneMapped: false,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.name = 'stele-dust';
  dust.frustumCulled = false;
  dust.renderOrder = 6;
  root.add(dust);

  // 碑侧的倾斜风环（两道极细的叠加光环，缓慢呼吸，不挡住碑面）
  const auraRig = new THREE.Group();
  auraRig.name = 'stele-aura';
  root.add(auraRig);
  const auraRing = new THREE.Mesh(gTorus(1.17, 0.012, 4, 48), auraMat);
  auraRing.name = 'stele-wind-halo';
  auraRing.position.set(0, 1.74, -0.03);
  // 细环竖立在碑身后方，只从轮廓两侧与碑尖外沿露出——它是轮廓光，不横切叶纹或名牌。
  auraRing.scale.set(1, 1.07, 1);
  auraRing.renderOrder = 5;
  auraRig.add(auraRing);

  // — 脉冲环池（青金 + 暖金各一环），浮现在徽面之前 —
  const rings = makePulsePool(4);
  const ringRig = new THREE.Group();
  ringRig.name = 'stele-pulse-rings';
  ringRig.position.set(0, 1.76, FRONT_Z + 0.34);
  root.add(ringRig);
  for (const it of rings.items) ringRig.add(it.mesh);

  const state = { inspected: false, amount: 0, time: 0, pulse: 0 };
  const pulse = () => {
    state.pulse = 1;
    rings.spawn({ color: 0x7fdde9, fromScale: 0.32, toScale: 1.25, life: 0.9, opacity: 0.44 });
    rings.spawn({ color: 0xffcc80, fromScale: 0.22, toScale: 0.96, life: 1.0, delay: 0.11, opacity: 0.34 });
    return api;
  };
  const setInspected = (value) => {
    const next = Boolean(value);
    if (next && !state.inspected) state.pulse = Math.max(state.pulse, 0.3);
    state.inspected = next;
    return api;
  };

  const update = (dtRaw, elapsedRaw) => {
    const dt = safeDt(dtRaw);
    state.time += dt;
    const t = useElapsed(elapsedRaw, state.time);
    state.amount = clamp01(damp(state.amount, state.inspected ? 1 : 0, 1.8, dt));
    state.pulse = Math.max(0, state.pulse - dt * 0.85);
    const a = state.amount;
    const breath = 0.5 + 0.5 * Math.sin(t * 1.25);
    // 冰青色叶纹：未查看时清冷；查看后增亮并透出少许暖金。
    leafMat.emissiveIntensity = (0.68 + breath * 0.1) + a * (0.42 + breath * 0.13) + state.pulse * 0.45;
    leafMat.color.setRGB(0.36 + a * 0.14, 0.68 + a * 0.09, 0.76);
    leafMat.emissive.setRGB(0.17 + a * 0.2, 0.59 + a * 0.03, 0.71 - a * 0.08);
    crystalMat.emissiveIntensity = 0.78 + a * 0.48 + state.pulse * 0.42 + breath * 0.15;
    goldMat.emissiveIntensity = 0.3 + a * 0.52 + state.pulse * 0.32 + breath * 0.07;
    auraMat.opacity = clamp01(0.22 + a * 0.2 + breath * 0.06);
    halo.material.opacity = clamp01((0.11 + a * 0.13 + state.pulse * 0.06) * (0.88 + 0.12 * breath));
    halo.scale.setScalar(2.2 + a * 0.28 + breath * 0.08 + state.pulse * 0.2);
    topGlow.material.opacity = clamp01(0.2 + a * 0.17 + state.pulse * 0.12 + breath * 0.05);
    topGlow.scale.setScalar(0.82 + a * 0.14 + breath * 0.06);
    crystals.forEach((c, i) => {
      const home = crystalHomes[i];
      c.position.y = home[1] + Math.sin(t * 1.3 + i * 1.7) * 0.03 + a * 0.03;
      c.rotation.y = t * (0.45 + a * 0.5) + i * 1.2;
      c.scale.set(0.82, 1.45 + breath * 0.06, 0.82);
    });
    crystalGlows.forEach((sg, i) => {
      const home = crystalHomes[i];
      sg.position.y = home[1] + Math.sin(t * 1.3 + i * 1.7) * 0.03 + a * 0.03;
      sg.material.opacity = clamp01((0.18 + a * 0.14 + breath * 0.05) * (0.9 + 0.1 * breath));
      sg.scale.setScalar(0.56 + a * 0.12 + breath * 0.05);
    });
    auraRing.rotation.z = Math.sin(t * 0.32) * 0.055;
    auraRing.rotation.x = Math.sin(t * 0.27) * 0.045;
    dust.rotation.y = t * (0.06 + a * 0.05);
    dustMat.opacity = 0.3 + a * 0.2 + breath * 0.06;
    dustMat.size = 0.11 + breath * 0.018;
    dust.position.y = Math.sin(t * 0.6) * 0.05;
    for (const label of labels) label.material.opacity = 0.94 + a * 0.05;
    rings.update(dt, true);
  };

  const api = {
    group: root,
    setInspected: (value) => setInspected(value),
    pulse: () => pulse(),
    update: (dt, elapsed) => update(dt, elapsed),
    badges,
    labels,
    get inspected() { return state.inspected; },
    get inspectedAmount() { return state.amount; },
  };
  root.userData.propType = 'windStele';
  root.userData.sequence = badges.map((b) => ({ leaves: b.leaves, label: b.label }));
  root.userData.bounds = { height: 3.24, width: 3.4, depth: 1.3 };
  root.userData.relief = badges;
  update(0, 0);
  return api;
}

// ────────────────────────────── 6. 风铃 · 神龛枝架与共振音管 ──────────────────────────────

/** 沿 Catmull-Rom 曲线生成渐细的管：r0 为起点半径，r1 为末端半径。 */
function taperedTubeGeometry(points, r0, r1, tubular = 30, radial = 6, tension = 0.5) {
  const curve = new THREE.CatmullRomCurve3(points.map((pt) => readVec(pt)), false, 'catmullrom', tension);
  const g = new THREE.TubeGeometry(curve, tubular, 1, radial, false);
  const pos = g.getAttribute('position');
  const center = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= tubular; i += 1) {
    const t = i / tubular;
    curve.getPointAt(t, center);
    const radius = r0 + (r1 - r0) * Math.pow(t, 0.86);
    for (let j = 0; j <= radial; j += 1) {
      const k = i * (radial + 1) + j;
      v.fromBufferAttribute(pos, k).sub(center).multiplyScalar(radius).add(center);
      pos.setXYZ(k, v.x, v.y, v.z);
    }
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** 安全读取颜色：非法 accent 回退到默认暖金。 */
function readColor(value, fallback = C.gold) {
  if (value && typeof value === 'object' && value.isColor) return value.clone();
  const c = new THREE.Color(fallback);
  if (value !== undefined && value !== null) { try { c.set(value); } catch { c.set(fallback); } }
  return c;
}

/** 风铃钟罩的旋转体轮廓（底部开口的钟形），沿 Y 轴。 */
function bellBodyGeometry() {
  return sharedGeo('chime:bell-body', () => {
    const pts = [
      [0.032, 0.255], [0.062, 0.24], [0.1, 0.185], [0.132, 0.115], [0.15, 0.055], [0.182, 0.012], [0.2, 0.0],
    ].map((p) => new THREE.Vector2(p[0], p[1]));
    return new THREE.LatheGeometry(pts, 8);
  });
}

/**
 * 风铃：弯月神龛式铜枝架 + 五根长短错落的晶质/金属音管 + 中央钟罩与铃芯 + 叶纹垂饰。
 * 高度约 3.98m（含名牌），宽约 2.34m；悬挂点 y=3.32 处整组轻摆，音管各有独立微摆。
 * 状态：未唤醒冷青微光；setAwake(true) 后音管、叶饰、铃芯与光晕转为 accent 暖金并轻轻摇响；
 *       setHinted(true) 加一圈细提示光环并提亮；pulse(kind) 推出 correct / wrong / harmony 光环。
 */
export function createWindChime(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const position = readVec(opts.position, [0, 0, 0]);
  const leaves = normalizeLeafCount(opts.leaves);
  const labelText = opts.label === undefined || opts.label === null || opts.label === '' ? defaultLeafName(leaves) : String(opts.label);
  const id = opts.id === undefined || opts.id === null ? '' : String(opts.id);
  const accent = readColor(opts.accent, C.gold);
  // id 只影响极细微的相位，使一排风铃在风里不会完全同步（不改变外观）。
  let idSeed = 17;
  for (let i = 0; i < id.length; i += 1) idSeed = (idSeed * 31 + id.charCodeAt(i)) >>> 0;
  const phase = ((idSeed % 628) / 100) * 0.6;

  const root = new THREE.Group();
  root.name = 'prop-wind-chime' + (id ? '-' + id : '');
  root.position.copy(position);

  const COLD = new THREE.Color(0x86cfdd);
  const COLD_EM = new THREE.Color(0x3e9fb8);
  const WARM_EM = accent.clone().offsetHSL(0, 0.0, -0.12);

  const M = {
    stone: sharedMat('ch.stone', () => std(0x4c6278, 0x122134, 0.3, 0.86, 0.06)),
    stoneDark: sharedMat('ch.stoneDark', () => std(0x293a52, 0x0b1526, 0.31, 0.88, 0.06)),
    stoneLight: sharedMat('ch.stoneLight', () => std(0x7893a6, 0x1d3347, 0.3, 0.82, 0.07)),
    jade: sharedMat('ch.jade', () => std(0x458289, 0x153f48, 0.38, 0.55, 0.2)),
    branch: sharedMat('ch.branch', () => std(0x82664f, 0x25160c, 0.32, 0.48, 0.42)),
    branchDark: sharedMat('ch.branchDark', () => std(0x55433a, 0x180d08, 0.32, 0.52, 0.42)),
    bronze: sharedMat('ch.bronze', () => std(0xb38854, 0x472c11, 0.4, 0.38, 0.56)),
    gold: sharedMat('ch.gold', () => std(0xe3bb7e, 0x6e461c, 0.44, 0.3, 0.58)),
    iron: sharedMat('ch.iron', () => std(0x1f2b39, 0x09111c, 0.3, 0.55, 0.45)),
  };
  // 动态材质（每实例）：冷青 → accent 暖金
  const metalMat = glowStd(0x95b9c9, 0x348fa8, 0.42, 0.22, 0.72);
  metalMat.name = 'chime-crystal-tubes';
  const leafMat = glowStd(0x8fd0d9, 0x36a9bb, 0.64, 0.3, 0.32);
  leafMat.name = 'chime-leaf-charms';
  leafMat.side = THREE.DoubleSide;
  const coreMat = glowStd(0xabe1e8, 0x44bac9, 0.82, 0.18, 0.22);
  coreMat.name = 'chime-core-crystal';
  const haloMat = null; // 光晕使用 SpriteMaterial，见下

  const baseBatch = new Batch(); // 整个神龛固定部分
  const hangBatch = new Batch(); // 悬盘/帽/线/静态铜饰，跟随 swing
  const swing = new THREE.Group();
  swing.name = 'chime-swing';
  const PIVOT_Y = 3.32, PIVOT_Z = 0.06;
  swing.position.set(0, PIVOT_Y, PIVOT_Z);
  root.add(swing);

  // —— 神龛基座：六/八边冷石祭台，嵌青金与金线 ——
  baseBatch.add(gCyl(0.86, 0.96, 0.14, 8, false, -Math.PI / 8), M.stoneDark, { p: [0, 0.07, 0] });
  baseBatch.add(gCyl(0.72, 0.81, 0.14, 8, false, -Math.PI / 8), M.stone, { p: [0, 0.21, 0] });
  baseBatch.add(gCyl(0.56, 0.66, 0.16, 6, false, Math.PI / 6), M.stoneLight, { p: [0, 0.36, 0] });
  baseBatch.add(gTorus(0.875, 0.028, 4, 36), M.bronze, { p: [0, 0.142, 0], r: [HALF_PI, 0, 0] });
  baseBatch.add(gTorus(0.745, 0.025, 4, 32), M.gold, { p: [0, 0.282, 0], r: [HALF_PI, 0, 0] });
  baseBatch.add(gTorus(0.555, 0.022, 4, 28), M.gold, { p: [0, 0.44, 0], r: [HALF_PI, 0, 0] });
  // 底座前面一块青金石嵌片与金色菱饰
  baseBatch.add(gCyl(0.2, 0.2, 0.035, 6), M.jade, { p: [0, 0.21, 0.778], r: [HALF_PI, 0, 0] });
  baseBatch.add(gOcta(0.08), M.gold, { p: [0, 0.21, 0.82], s: [0.7, 1.15, 0.45] });
  // 六面放射的青金小饰钉
  for (let k = 0; k < 6; k += 1) {
    const a = k * Math.PI / 3 + Math.PI / 6;
    baseBatch.add(gOcta(0.055), M.bronze, { p: polar(a, 0.65, 0.36), r: [0, a, 0], s: [0.65, 1.0, 0.5] });
  }
  // 前面踏石（微微探向玩家）
  baseBatch.add(gBoxSized(0.46, 0.055, 0.24), M.stoneLight, { p: [0, 0.445, 0.63] });
  baseBatch.add(gBoxSized(0.32, 0.035, 0.16), M.stone, { p: [0, 0.49, 0.55] });
  // 圆台顶面的青金风眼：两圈薄环 + 中央菱晶
  baseBatch.add(gTorus(0.36, 0.022, 4, 28), M.gold, { p: [0, 0.445, 0], r: [HALF_PI, 0, 0] });
  baseBatch.add(gTorus(0.2, 0.018, 4, 24), M.bronze, { p: [0, 0.448, 0], r: [HALF_PI, 0, 0] });
  baseBatch.add(gOcta(0.095), M.jade, { p: [0, 0.5, 0], s: [1.0, 0.42, 1.0] });
  baseBatch.add(gOcta(0.062), M.gold, { p: [0, 0.505, 0.04], s: [0.7, 1.1, 0.5] });

  // —— 弯月神龛：镜像双主枝 + 一对外侧卷枝 + 根部金叶 ——
  const rightPts = [
    [0.425, 0.44, -0.06], [0.60, 0.72, -0.015], [0.81, 1.2, 0.025], [0.94, 1.78, 0.045],
    [0.925, 2.36, 0.05], [0.76, 2.84, 0.05], [0.50, 3.17, 0.05], [0.2, 3.38, 0.06], [0.0, 3.44, 0.06],
  ];
  const mainCurve = (side) => new THREE.CatmullRomCurve3(rightPts.map((pt) => new THREE.Vector3(side * pt[0], pt[1], pt[2])), false, 'catmullrom', 0.5);
  for (const side of [-1, 1]) {
    const pts = rightPts.map((pt) => [side * pt[0], pt[1], pt[2]]);
    baseBatch.add(taperedTubeGeometry(pts, 0.085, 0.032, 38, 7, 0.5), M.branch);
    // 主枝根部套筒与铜箍
    baseBatch.add(gCyl(0.13, 0.16, 0.16, 6), M.bronze, { p: [side * 0.425, 0.5, -0.06] });
    baseBatch.add(gTorus(0.13, 0.023, 4, 12), M.gold, { p: [side * 0.425, 0.58, -0.06], r: [HALF_PI, 0, 0] });
    // 根脚的两片金叶护饰（向外舒展）
    const rootLeaf = trsMatrix([side * 0.5, 0.47, 0.09], [0, side * 0.35, -side * 0.62], 1);
    rootLeaf.multiply(trsMatrix([0, 0, 0], 0, [0.24, 0.44, 0.17]));
    baseBatch.addM(leafGeometry(), M.gold, rootLeaf);
    baseBatch.add(gOcta(0.052), M.bronze, { p: [side * 0.42, 0.47, 0.15], s: [1, 1.3, 0.5] });
    // 沿主枝的点缀：三处金箍、两处小叶芽（点到为止）
    const curve = mainCurve(side);
    const lp = new THREE.Vector3(), tang = new THREE.Vector3();
    for (const t of [0.24, 0.5, 0.72]) {
      curve.getPointAt(t, lp); curve.getTangentAt(t, tang);
      const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, tang);
      const rad = 0.085 + (0.032 - 0.085) * Math.pow(t, 0.86) + 0.008;
      baseBatch.addM(gCyl(rad, rad, 0.055, 7), M.gold, new THREE.Matrix4().compose(lp, q, _one));
    }
    // 中上部的一枚铜芽叶
    const budAt = [0.76, 2.84, 0.05];
    const bud = trsMatrix([side * (budAt[0] + 0.04), budAt[1] + 0.04, budAt[2] + 0.075], [0.2, side * 0.2, -side * 0.65], 1);
    bud.multiply(trsMatrix([0, 0, 0], 0, [0.11, 0.2, 0.1]));
    baseBatch.addM(leafGeometry(), M.bronze, bud);
    // 外侧卷枝：从主枝中上段向外上卷起，末端悬一枚小滴坠
    const curlPts = [
      [side * 0.9, 2.44, 0.05], [side * 1.03, 2.58, 0.05], [side * 1.12, 2.76, 0.045],
      [side * 1.08, 2.92, 0.04], [side * 0.99, 2.96, 0.04], [side * 0.95, 2.88, 0.04],
    ];
    const curlGeo = taperedTubeGeometry(curlPts, 0.052, 0.02, 18, 6, 0.5);
    baseBatch.add(curlGeo, M.branch);
    const curlEnd = [side * 0.965, 2.88, 0.04];
    baseBatch.rod([curlEnd[0], curlEnd[1] - 0.01, curlEnd[2]], [curlEnd[0], curlEnd[1] - 0.13, curlEnd[2]], 0.009, M.gold, { seg: 4 });
    baseBatch.add(gOcta(0.045), M.bronze, { p: [curlEnd[0], curlEnd[1] - 0.18, curlEnd[2]], s: [0.72, 1.45, 0.72] });
  }
  // 拱顶汇合扣：月牙金饰 + 拱顶托座 + 吊环
  baseBatch.add(gTorus(0.078, 0.022, 5, 16), M.gold, { p: [0, 3.46, 0.06], r: [HALF_PI, 0, 0] });
  baseBatch.add(gCyl(0.095, 0.115, 0.075, 6), M.bronze, { p: [0, 3.42, 0.06] });
  // 拱顶与 swing 之间的短吊链（PIVOT_Y 到拱顶）
  baseBatch.rod([0, 3.31, 0.06], [0, 3.45, 0.06], 0.018, M.bronze, { seg: 5 });
  baseBatch.add(gOcta(0.046), M.gold, { p: [0, 3.395, 0.06], s: [1, 1.35, 1] });

  // 神龛顶部冠饰：一枚竖立金环、一双风羽、青金凰眼晶石与细尖针
  // y 从 3.46 开始；总冠饰控制在 3.74 以下，名牌贴其上方。
  {
    const gy = 3.48;
    baseBatch.add(gTorus(0.105, 0.026, 5, 20), M.gold, { p: [0, gy, 0.06] });
    baseBatch.add(gOcta(0.092), M.jade, { p: [0, gy, 0.045], s: [0.72, 1.62, 0.5] });
    baseBatch.add(gOcta(0.05), M.gold, { p: [0, gy - 0.005, 0.095], s: [0.7, 1.5, 0.45] });
    for (const side of [-1, 1]) {
      const fm = trsMatrix([side * 0.095, gy + 0.03, 0.03], [-0.12, 0, -side * 0.86], 1);
      fm.multiply(trsMatrix([0, 0, 0], 0, [0.12, 0.25, 0.13]));
      baseBatch.addM(leafGeometry(), M.gold, fm);
    }
    baseBatch.rod([0, gy + 0.085, 0.06], [0, gy + 0.235, 0.06], 0.021, M.gold, { seg: 5 });
    baseBatch.add(gOcta(0.05), M.bronze, { p: [0, gy + 0.13, 0.06], s: [0.75, 1.3, 0.75] });
    baseBatch.add(gOcta(0.036), M.gold, { p: [0, gy + 0.25, 0.06], s: [0.7, 1.5, 0.7] });
  }

  // —— 悬盘宝盖、中央钟罩与吊线（hangBatch 跟随 swing 一起轻摆）——
  const DISK_BOTTOM = -0.385;
  hangBatch.add(gOcta(0.05), M.gold, { p: [0, -0.075, 0], s: [0.82, 1.4, 0.82] });
  hangBatch.add(gCyl(0.072, 0.235, 0.075, 8), M.bronze, { p: [0, -0.295, 0] });
  hangBatch.add(gTorus(0.23, 0.026, 5, 22), M.gold, { p: [0, -0.337, 0], r: [HALF_PI, 0, 0] });
  hangBatch.add(gCyl(0.23, 0.195, 0.04, 8), M.gold, { p: [0, -0.365, 0] });
  hangBatch.add(gCyl(0.155, 0.205, 0.025, 8), M.branchDark, { p: [0, -0.398, 0] });
  // 吊链小节（悬盘上方的收束金珠）
  hangBatch.add(gOcta(0.042), M.bronze, { p: [0, -0.14, 0], s: [0.8, 1.35, 0.8] });
  // 中央钟罩：吊环 + 顶帽 + 钟体 + 钟口金环
  hangBatch.add(gCyl(0.032, 0.04, 0.085, 6), M.gold, { p: [0, -0.435, 0] });
  const bellBody = new THREE.Mesh(bellBodyGeometry(), metalMat);
  bellBody.name = 'chime-bell-body';
  bellBody.position.set(0, -0.675, 0);
  swing.add(bellBody);
  hangBatch.add(gTorus(0.188, 0.021, 5, 22), M.bronze, { p: [0, -0.675, 0], r: [HALF_PI, 0, 0] });
  hangBatch.add(gTorus(0.068, 0.017, 4, 14), M.gold, { p: [0, -0.423, 0], r: [HALF_PI, 0, 0] });
  // 钟内铃舌/中心吊线（从钟底垂向晶石）
  hangBatch.rod([0, -0.67, 0], [0, -0.82, 0.012], 0.009, M.gold, { seg: 4 });
  hangBatch.add(gOcta(0.032), M.gold, { p: [0, -0.835, 0.012], s: [0.85, 1.35, 0.85] });

  // 铃芯晶石：较大的拉长双锥水晶，独立 Mesh 以缓慢自旋（additive 与实感材质叠加）
  const coreMesh = new THREE.Mesh(gOcta(1), coreMat);
  coreMesh.name = 'chime-core-crystal';
  coreMesh.scale.set(0.078, 0.192, 0.078);
  coreMesh.position.set(0, -1.045, 0.058);
  swing.add(coreMesh);
  const coreWire = new THREE.Mesh(gOcta(1), additiveMat(0xffe5b4, 0.36));
  coreWire.name = 'chime-core-spark';
  coreWire.scale.set(0.038, 0.118, 0.038);
  coreWire.position.copy(coreMesh.position);
  coreWire.renderOrder = 6;
  swing.add(coreWire);

  // —— 五根晶质音管：沿弧线排列，外侧长、中间短；各自绕吊点轻摆 ——
  const tubeSpecs = [
    { x: -0.255, z: -0.015, r: 0.047, len: 0.92 },
    { x: -0.132, z: -0.072, r: 0.040, len: 0.77 },
    { x: 0.0, z: -0.112, r: 0.035, len: 0.64 },
    { x: 0.132, z: -0.072, r: 0.040, len: 0.73 },
    { x: 0.255, z: -0.015, r: 0.047, len: 0.86 },
  ];
  const TUBE_TOP = -0.165; // 音管顶相对各自吊点的位置
  const tubeHomes = [];
  const tubes = [];
  for (let i = 0; i < tubeSpecs.length; i += 1) {
    const spec = tubeSpecs[i];
    const pivot = new THREE.Group();
    pivot.name = 'chime-tube-group-' + i;
    pivot.position.set(spec.x, -0.388, spec.z);
    swing.add(pivot);
    // 吊线 + 管帽 + 管口金环 + 管底小滴坠（全部合并到静态金/古铜 hangBatch 的独立批次中，随 pivot 微摆）
    const trim = new Batch();
    trim.rod([0, 0.02, 0], [0, TUBE_TOP + 0.02, 0], 0.0085, M.gold, { seg: 4 });
    trim.add(gCyl(spec.r * 0.55, spec.r * 1.15, 0.05, 6), M.bronze, { p: [0, TUBE_TOP + 0.015, 0] });
    trim.add(gOcta(spec.r * 0.62), M.gold, { p: [0, TUBE_TOP + 0.055, 0], s: [1, 1.3, 1] });
    // 管口下方的金环（位于管底上方 0.055）
    const bottom = TUBE_TOP - spec.len;
    trim.add(gTorus(spec.r * 1.04, 0.0095, 4, 12), M.gold, { p: [0, bottom + 0.06, 0], r: [HALF_PI, 0, 0] });
    trim.add(gCyl(spec.r * 1.035, spec.r * 1.035, 0.022, 6), M.bronze, { p: [0, TUBE_TOP - 0.012, 0] });
    // 管底垂下一粒小金晶
    trim.rod([0, bottom - 0.004, 0], [0, bottom - 0.085, 0], 0.0065, M.gold, { seg: 4 });
    trim.add(gOcta(0.033), M.gold, { p: [0, bottom - 0.116, 0], s: [0.78, 1.5, 0.78] });
    trim.flush(pivot, 'chime-tube-trim-' + i, {});
    // 音管本体：六边晶柱，同一动态金属材质
    const tubeGeo = sharedGeo('chime:tube:' + i, () => new THREE.CylinderGeometry(spec.r * 0.95, spec.r, 1, 6, 1, false));
    const tubeMesh = new THREE.Mesh(tubeGeo, metalMat);
    tubeMesh.name = 'chime-tube-' + i;
    tubeMesh.position.set(0, TUBE_TOP - spec.len / 2, 0);
    tubeMesh.scale.set(1, spec.len, 1);
    pivot.add(tubeMesh);
    // 内腔暗口：小六边深色圆面，贴在底部（让管口看起来中空）
    const mouth = new THREE.Mesh(gCyl(spec.r * 0.72, spec.r * 0.72, 1, 6), M.iron);
    mouth.name = 'chime-tube-mouth-' + i;
    mouth.position.set(0, bottom + 0.008, 0);
    mouth.scale.set(1, 0.01, 1);
    pivot.add(mouth);
    tubes.push({ pivot, phase: i * 1.17 + 0.4, x: spec.x });
    tubeHomes.push({ x: spec.x, bottomWorld: PIVOT_Y + bottom - 0.116, z: PIVOT_Z + spec.z });
  }

  // —— 叶纹垂饰：数量严格等于 leaves，沿悬盘正前方的垂线排列（叶尖向下）——
  const leafGeo = leafGeometry();
  const leafBatch = new Batch();
  for (let i = 0; i < leaves; i += 1) {
    const cy = -0.505 - i * 0.218;
    const cx = (i % 2 === 0 ? -1 : 1) * 0.028;
    const rz = Math.PI + (i % 2 === 0 ? 0.25 : -0.25);
    const m = trsMatrix([cx, cy, 0.238], [0, 0, rz], 1);
    m.multiply(trsMatrix([0, -0.112, 0], 0, [0.25, 0.224, 0.44]));
    leafBatch.addM(leafGeo, leafMat, m);
    // 金色叶梗珠（静态）
    hangBatch.add(gOcta(0.024), M.gold, { p: [cx * 0.4, cy + 0.112, 0.232], s: [0.8, 1.25, 0.8] });
    hangBatch.rod([cx * 0.4, cy + 0.124, 0.232], [cx * 0.4, cy + 0.164, 0.216], 0.007, M.gold, { seg: 4 });
  }
  // 垂饰顶端与悬盘相连的金丝
  hangBatch.rod([0, -0.398, 0.09], [0, -0.43, 0.21], 0.009, M.gold, { seg: 4 });
  hangBatch.rod([0, -0.42, 0.23], [0, -0.398, 0.232], 0.0075, M.gold, { seg: 4 });
  // 叶片挂饰合并为一个动态 Mesh
  leafBatch.flush(swing, 'chime-leaf-charms', {});
  // 悬盘、金饰、吊线合并为静态 Mesh（同一 swing）
  hangBatch.flush(swing, 'chime-canopy-and-trim', {});

  // —— 神龛静态合并回根节点 ——
  baseBatch.flush(root, 'chime-shrine', {});

  // —— 顶端/后方柔光：青冷微光光晕；唤醒后切为 accent ——
  const halo = glowSprite(0x86dfea, 2.25, 0.24, 7);
  halo.name = 'chime-halo';
  halo.position.set(0, 2.2, 0.16);
  root.add(halo);
  const crownGlow = glowSprite(0x9de7ef, 0.95, 0.3, 7);
  crownGlow.name = 'chime-crown-glow';
  crownGlow.position.set(0, 3.48, 0.12);
  root.add(crownGlow);
  const coreGlow = glowSprite(0xa8ecf2, 0.95, 0.36, 7);
  coreGlow.name = 'chime-core-glow';
  coreGlow.position.set(0, -1.04, 0.085);
  swing.add(coreGlow);

  // 小名牌：顶部居中，深色圆角底，暖白文字；始终面向相机（Sprite）
  const label = makeLabelSprite(labelText, {
    color: '#ffe8c0', worldHeight: 0.255, serif: true, weight: 600, fontScale: 1,
    background: 'rgba(8, 19, 32, 0.9)',
  });
  label.name = 'chime-nameplate';
  label.userData.text = labelText;
  label.position.set(0, 3.865, 0.075);
  label.material.opacity = 0.96;
  root.add(label);
  // 名牌的悬挂小扣（静态金件，位于拱顶与名牌之间，Sprite 悬于其上方）

  // 提示光环：仅 setHinted(true) 时显现的细倾斜风圈
  const hintMat = additiveMat(0xaeeef5, 0);
  hintMat.name = 'chime-hint-ring';
  const hintRing = new THREE.Mesh(gTorus(0.84, 0.009, 4, 46), hintMat);
  hintRing.name = 'chime-hint-ring';
  hintRing.position.set(0, 1.8, 0.06);
  hintRing.rotation.x = HALF_PI - 0.4;
  hintRing.scale.set(1, 1, 1);
  hintRing.renderOrder = 6;
  hintRing.visible = false;
  root.add(hintRing);

  // 光尘：少量冷光点绕悬铃与叶饰缓缓盘旋（Points）
  const dustRng = seededRandom(3000 + (idSeed % 1000));
  const dustCount = 22;
  const dustPos = new Float32Array(dustCount * 3);
  const dustHome = [];
  for (let i = 0; i < dustCount; i += 1) {
    const a = dustRng() * TAU;
    const r = 0.3 + dustRng() * 0.62;
    const y = 1.7 + dustRng() * 1.45;
    dustPos[i * 3] = Math.sin(a) * r;
    dustPos[i * 3 + 1] = y;
    dustPos[i * 3 + 2] = Math.cos(a) * r;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    map: getGlowTexture(), color: 0xb8eef4, size: 0.105, transparent: true, opacity: 0.42,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false, toneMapped: false,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.name = 'chime-dust';
  dust.frustumCulled = false;
  dust.renderOrder = 6;
  dust.position.set(0, 0, 0);
  root.add(dust);

  // 脉冲环池：浮现在悬铃腰线（世界 y≈2.12、前 z≈0.25）
  const rings = makePulsePool(5);
  const ringRig = new THREE.Group();
  ringRig.name = 'chime-pulse-rings';
  ringRig.position.set(0, 2.1, 0.26);
  root.add(ringRig);
  for (const it of rings.items) ringRig.add(it.mesh);

  // —— 状态与动画 ——
  const state = {
    awakeTarget: false, awake: 0, hintTarget: false, hint: 0,
    pulseValue: 0, wrongFlash: 0, time: 0, swingKick: 0, swingVel: 0, lastPulse: 'correct',
  };
  const setAwake = (value) => {
    const next = Boolean(value);
    if (next && !state.awakeTarget) state.pulseValue = Math.max(state.pulseValue, 0.45);
    state.awakeTarget = next;
    return api;
  };
  const setHinted = (value) => { state.hintTarget = Boolean(value); return api; };
  const pulse = (kind = 'correct') => {
    const k = kind === 'wrong' || kind === 'harmony' ? kind : 'correct';
    state.lastPulse = k;
    if (k === 'wrong') {
      state.wrongFlash = 1;
      state.swingKick = 0.09;
      rings.spawn({ color: 0xff9a88, fromScale: 0.3, toScale: 1.15, life: 0.56, opacity: 0.58 });
      rings.spawn({ color: 0xffb5a0, fromScale: 0.2, toScale: 0.9, life: 0.46, delay: 0.06, opacity: 0.4 });
    } else if (k === 'harmony') {
      state.pulseValue = Math.max(state.pulseValue, 1.15);
      state.swingKick = 0.12;
      rings.spawn({ color: 0x9cebf4, fromScale: 0.3, toScale: 1.7, life: 1.0, opacity: 0.5 });
      rings.spawn({ color: accent.getHex(), fromScale: 0.28, toScale: 1.5, life: 1.08, delay: 0.12, opacity: 0.44 });
      rings.spawn({ color: 0xffe2ad, fromScale: 0.22, toScale: 1.28, life: 1.15, delay: 0.24, opacity: 0.34 });
    } else {
      state.pulseValue = Math.max(state.pulseValue, 1);
      state.swingKick = 0.08;
      rings.spawn({ color: accent.getHex(), fromScale: 0.28, toScale: 1.45, life: 0.86, opacity: 0.5 });
      rings.spawn({ color: 0xffe2ad, fromScale: 0.2, toScale: 1.12, life: 0.96, delay: 0.1, opacity: 0.36 });
    }
    return api;
  };

  const update = (dtRaw, elapsedRaw) => {
    const dt = safeDt(dtRaw);
    state.time += dt;
    const t = useElapsed(elapsedRaw, state.time);
    state.awake = clamp01(damp(state.awake, state.awakeTarget ? 1 : 0, 1.6, dt));
    state.hint = clamp01(damp(state.hint, state.hintTarget ? 1 : 0, 3.2, dt));
    state.pulseValue = Math.max(0, state.pulseValue - dt * 1.35);
    state.wrongFlash = Math.max(0, state.wrongFlash - dt * 2.6);
    const a = state.awake;
    const h = state.hint;
    const pv = state.pulseValue;
    const breath = 0.5 + 0.5 * Math.sin(t * 1.1 + phase);
    const wrong = state.wrongFlash;

    // 摆动：未唤醒只有风过的轻微摇曳；唤醒后轻快摆动；pulse 给一次短促的推力。
    state.swingVel += (-state.swingKick * 12 - state.swingVel * 2.3) * dt;
    state.swingKick += state.swingVel * dt;
    const swingAmp = (0.018 + breath * 0.004) + a * (0.036 + pv * 0.016 + h * 0.008);
    swing.rotation.x = Math.sin(t * 1.05 + phase) * swingAmp + Math.sin(t * 2.1 + phase) * swingAmp * 0.22 + state.swingKick * 0.8;
    swing.rotation.z = Math.sin(t * 0.82 + phase * 0.7) * swingAmp * 0.72 + Math.sin(t * 1.6 + phase) * swingAmp * 0.16 - state.swingKick * 0.45;

    // 颜色：冷青 → accent 暖金；wrong 时短暂向柔和玫红偏一下，不刺眼。
    _tmpColor.copy(COLD).lerp(accent, a);
    const metalIntensity = 0.4 + breath * 0.07 + a * 0.44 + h * 0.12 + pv * 0.28;
    metalMat.emissive.copy(COLD_EM).lerp(WARM_EM, a);
    if (wrong > 0.001) metalMat.emissive.lerp(new THREE.Color(0xff8d80), wrong * 0.5);
    metalMat.emissiveIntensity = metalIntensity;
    metalMat.color.setRGB(0.66 + a * 0.22, 0.77 + a * 0.04, 0.82 - a * 0.1);
    leafMat.emissive.copy(COLD_EM).lerp(accent, a * 0.86);
    if (wrong > 0.001) leafMat.emissive.lerp(new THREE.Color(0xff9a8b), wrong * 0.4);
    leafMat.emissiveIntensity = 0.64 + breath * 0.09 + a * 0.34 + h * 0.16 + pv * 0.26;
    leafMat.color.copy(COLD).lerp(new THREE.Color(0xffdfb4), a);
    coreMat.emissive.copy(COLD_EM).lerp(accent, a);
    coreMat.emissiveIntensity = 0.76 + breath * 0.12 + a * 0.34 + h * 0.14 + pv * 0.3;
    coreMat.color.copy(COLD).lerp(new THREE.Color(0xffe4ba), a);
    coreWire.material.color.copy(COLD).lerp(new THREE.Color(0xffe2b0), a);
    coreWire.material.opacity = clamp01(0.28 + a * 0.2 + pv * 0.1 + breath * 0.05);
    // 铃芯晶石独立自旋（绕 Y 轴，不偏摆过猛）
    coreMesh.rotation.y = t * (0.32 + a * 0.6) + phase;
    coreMesh.rotation.z = Math.sin(t * 0.9 + phase) * 0.1;
    coreWire.rotation.y = -coreMesh.rotation.y * 0.6;
    coreWire.rotation.z = coreMesh.rotation.z;

    // 光晕与核心柔光
    halo.material.color.copy(COLD).lerp(accent, a);
    halo.material.opacity = clamp01((0.13 + a * 0.15 + pv * 0.08 + h * 0.05) * (0.88 + breath * 0.12));
    halo.scale.setScalar(1.9 + a * 0.24 + breath * 0.08 + pv * 0.22);
    crownGlow.material.color.copy(new THREE.Color(0x9de7ef)).lerp(accent, a);
    crownGlow.material.opacity = clamp01((0.17 + a * 0.14 + h * 0.09 + pv * 0.08) * (0.9 + breath * 0.1));
    crownGlow.scale.setScalar(0.82 + a * 0.12 + breath * 0.05 + pv * 0.1);
    coreGlow.material.color.copy(COLD).lerp(accent, a);
    coreGlow.material.opacity = clamp01(0.17 + a * 0.15 + breath * 0.05 + pv * 0.1 + h * 0.04);
    coreGlow.scale.setScalar(0.72 + a * 0.14 + breath * 0.05 + pv * 0.16);

    // 提示细环
    hintMat.opacity = h * (0.3 + 0.1 * Math.sin(t * 2.2));
    hintMat.color.copy(COLD).lerp(accent, a * 0.55);
    hintRing.visible = h > 0.01;
    hintRing.rotation.z = t * 0.2;
    hintRing.rotation.y = Math.sin(t * 0.4) * 0.11;
    // 叶饰随呼吸微亮
    label.material.opacity = 0.93 + a * 0.06;

    // 每根音管独立轻摆（相位错开）
    const tubeAmp = 0.024 + a * 0.042 + pv * 0.018;
    for (const tb of tubes) {
      tb.pivot.rotation.x = Math.sin(t * 1.65 + tb.phase + phase) * tubeAmp + state.swingKick * 0.9;
      tb.pivot.rotation.z = Math.sin(t * 1.25 + tb.phase * 1.3 + phase) * tubeAmp * 0.74 - state.swingKick * 0.4 - tb.x * 0.05;
    }

    // 光尘：缓慢盘绕；提示时略快略亮
    dust.rotation.y = t * (0.09 + a * 0.08 + h * 0.12);
    dust.position.y = Math.sin(t * 0.55 + phase) * 0.05;
    dustMat.color.copy(COLD).lerp(accent, a * 0.75);
    dustMat.opacity = clamp01(0.24 + breath * 0.06 + a * 0.12 + h * 0.1 + pv * 0.06);
    dustMat.size = 0.09 + breath * 0.014 + a * 0.01;
    rings.update(dt, true);
  };

  const api = {
    group: root,
    setAwake: (value) => setAwake(value),
    pulse: (kind) => pulse(kind),
    setHinted: (value) => setHinted(value),
    update: (dt, elapsed) => update(dt, elapsed),
    id, leaves, label: labelText, accent: accent.getHex(),
    swing, coreMesh, labelSprite: label, halo,
    get awake() { return state.awakeTarget; },
    get awakeAmount() { return state.awake; },
    get hinted() { return state.hintTarget; },
    get lastPulse() { return state.lastPulse; },
  };
  root.userData.propType = 'windChime';
  root.userData.id = id;
  root.userData.leaves = leaves;
  root.userData.label = labelText;
  root.userData.bounds = { height: 3.99, width: 2.34, depth: 0.75, pivotY: PIVOT_Y };
  root.userData.tubes = tubes.map((tb) => tb.pivot);
  update(0, 0);
  return api;
}

// ────────────────────────────── 7. 望海灯塔 · 月光与暖火交替的远景焦点 ──────────────────────────────

/** 灯塔体积光束材质：近端亮、远端柔和衰减，边缘带掠射辉光与缓慢流动的光丝。 */
function makeBeamMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xffd594) },
      uOpacity: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: [
      'varying vec2 vUv;',
      'varying vec3 vNormalView;',
      'varying vec3 vViewPos;',
      'void main() {',
      '  vUv = uv;',
      '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);',
      '  vViewPos = mvPosition.xyz;',
      '  vNormalView = normalize(normalMatrix * normal);',
      '  gl_Position = projectionMatrix * mvPosition;',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform vec3 uColor;',
      'uniform float uOpacity;',
      'uniform float uTime;',
      'varying vec2 vUv;',
      'varying vec3 vNormalView;',
      'varying vec3 vViewPos;',
      'void main() {',
      '  float along = clamp(1.0 - vUv.y, 0.0, 1.0);', // 0 灯室近端，1 远端
      '  float fade = pow(1.0 - along, 1.7);',
      '  float nearFade = smoothstep(0.0, 0.055, along);',
      '  vec3 N = normalize(vNormalView);',
      '  vec3 V = normalize(-vViewPos);',
      '  float rim = pow(1.0 - abs(dot(N, V)), 1.45);',
      '  float streak = 0.78 + 0.22 * sin(along * 19.0 - uTime * 1.15 + vUv.x * 12.566);',
      '  float alpha = fade * nearFade * (0.4 + 0.6 * rim) * streak;',
      '  if (alpha * uOpacity < 0.0015) discard;',
      '  gl_FragColor = vec4(uColor * (0.72 + 0.28 * fade), alpha * uOpacity);',
      '}',
    ].join('\n'),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
}

/**
 * 望海灯塔：冷岩/冷石分段塔身 + 金色螺旋镶线与层间金环 + 环形观景廊 + 八棱玻璃灯室 + 铜青尖顶。
 * 设计高度约 16.15m（可按 height 等比缩放），塔底（含基座裙边）约 3.7m，塔身底径约 3.26m。
 * 未点亮：月光蓝低亮、缓慢呼吸；setLit(true)：灯芯转为暖金，两束对向体积光缓慢旋转，光环扩散，PointLight 增亮。
 */
export function createLighthouse(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const position = readVec(opts.position, [0, 0, 0]);
  const targetHeight = clamp(nf(opts.height, 16), 10, 28);
  const MODEL_HEIGHT = 16.15;
  const s = targetHeight / MODEL_HEIGHT;

  const root = new THREE.Group();
  root.name = 'prop-lighthouse';
  root.position.copy(position);
  const rig = new THREE.Group();
  rig.name = 'lighthouse-model';
  rig.scale.setScalar(s);
  root.add(rig);

  const M = {
    slate: sharedMat('lh.slate', () => std(0x48627f, 0x13253f, 0.34, 0.86, 0.1)),
    slateAlt: sharedMat('lh.slateAlt', () => std(0x55708a, 0x182e49, 0.33, 0.84, 0.1)),
    slateDark: sharedMat('lh.slateDark', () => std(0x283b58, 0x0b172c, 0.35, 0.86, 0.1)),
    slateLight: sharedMat('lh.slateLight', () => std(0x7f99b0, 0x1d3650, 0.3, 0.82, 0.1)),
    slateDeep: sharedMat('lh.slateDeep', () => std(0x1b2c46, 0x081324, 0.45, 0.9, 0.12)),
    roof: sharedMat('lh.roof', () => std(0x284868, 0x0b1b32, 0.33, 0.5, 0.34)),
    bronze: sharedMat('lh.bronze', () => std(0xb78f5b, 0x452d14, 0.37, 0.38, 0.56)),
    gold: sharedMat('lh.gold', () => std(0xe6c17e, 0x69471c, 0.42, 0.3, 0.6)),
    doorWood: sharedMat('lh.doorWood', () => std(0x403331, 0x160e0b, 0.35, 0.72, 0.16)),
    iron: sharedMat('lh.iron', () => std(0x1c2a3e, 0x07111f, 0.35, 0.5, 0.45)),
  };
  // 动态材质（每实例）：未点亮时偏月光蓝，点亮后转暖金。
  const windowMat = glowStd(0x29456f, 0x78aaf2, 0.75, 0.42, 0.15);
  windowMat.name = 'lh-window-glow';
  const goldLineMat = glowStd(0xb59468, 0xffc471, 0.38, 0.34, 0.5);
  goldLineMat.name = 'lh-gold-inlay';
  const coreMat = glowStd(0xbfe0ff, 0x79b4ff, 1.15, 0.16, 0.28);
  coreMat.name = 'lh-core-crystal';
  const coreInnerMat = additiveMat(0xd8ecff, 0.55);
  coreInnerMat.name = 'lh-core-inner';
  const glassMat = new THREE.MeshBasicMaterial({
    color: 0x8ab4e2, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false,
  });
  glassMat.name = 'lh-glass-additive';
  const orbitMat = additiveMat(0x8bc4ff, 0.22);
  orbitMat.name = 'lh-orbit-ring';
  const beamMat = makeBeamMaterial();

  const batch = new Batch();
  const windowBatch = new Batch(); // 所有窗光、门缝、拱窗共用动态 windowMat
  const goldBatch = new Batch(); // 随点亮而发亮的金色纹饰（螺旋、金环、纹章）

  const C12 = Math.cos(Math.PI / 12);
  const seg12 = Math.PI / 6;
  const TH12 = -Math.PI / 12;
  // 塔身四段（顶点半径；墙面内切半径为 r*cos(π/12)）。
  const L = {
    A: { y0: 0.78, y1: 3.70, rBot: 1.63, rTop: 1.47 },
    B: { y0: 3.88, y1: 6.80, rBot: 1.46, rTop: 1.26 },
    C: { y0: 6.98, y1: 9.46, rBot: 1.25, rTop: 1.03 },
    D: { y0: 9.64, y1: 10.64, rBot: 1.02, rTop: 0.90 },
  };
  const rAtV = (layer, y) => {
    const t = clamp01((y - layer.y0) / (layer.y1 - layer.y0));
    return layer.rBot + (layer.rTop - layer.rBot) * t;
  };
  const planeAt = (layer, y) => rAtV(layer, y) * C12;
  /** 墙体顶点半径：用于螺旋金线，给定 y 找出所在段。 */
  const wallRAt = (y) => {
    if (y < L.A.y1) return rAtV(L.A, y);
    if (y < L.B.y1) return rAtV(L.B, y);
    if (y < L.C.y1) return rAtV(L.C, y);
    return rAtV(L.D, y);
  };

  const addTowerRing = (mat, rt, rb, y, h = 0.045) => batch.add(gCyl(rt, rb, h, 12, true, TH12), mat, { p: [0, y, 0] });
  const put = (target, geo, mat, angle, lp, lr = [0, 0, 0], ls = 1) => {
    const m = new THREE.Matrix4().makeRotationY(angle);
    m.multiply(trsMatrix(lp, lr, ls));
    return target.addM(geo, mat, m);
  };

  // — 基岩与裙座：低矮的不规则冷岩、青石台阶、金铜束环 —
  batch.add(gCyl(1.68, 1.86, 0.36, 10), M.slateDeep, { p: [0, 0.18, 0] });
  batch.add(gCyl(1.60, 1.73, 0.22, 12, false, TH12), M.slateDark, { p: [0, 0.47, 0] });
  batch.add(gCyl(1.66, 1.68, 0.16, 12, false, TH12), M.slateLight, { p: [0, 0.66, 0] });
  // 礁石：外缘几块低多边形深岩，仿佛灯塔从海中寒礁上长起。
  for (const [x, z, r, yaw, sy] of [[-1.68, 0.5, 0.42, 0.5, 0.7], [1.58, 0.8, 0.36, 1.3, 0.6], [0.8, -1.65, 0.46, 0.2, 0.72], [-1.2, -1.25, 0.34, 0.9, 0.6], [1.72, -0.85, 0.3, 2.1, 0.58]]) {
    batch.add(gIco(r, 0), M.slateDeep, { p: [x, r * sy * 0.55, z], r: [0.3, yaw, 0.22], s: [1.25, sy, 1.0] });
  }
  batch.add(gTorus(1.735, 0.05, 5, 44), M.bronze, { p: [0, 0.355, 0], r: [HALF_PI, 0, 0] });
  batch.add(gTorus(1.665, 0.038, 4, 40), M.gold, { p: [0, 0.71, 0], r: [HALF_PI, 0, 0] });
  batch.add(gTorus(1.675, 0.06, 5, 44), M.slateDark, { p: [0, 0.755, 0], r: [HALF_PI, 0, 0] });

  // — 四段塔身：逐段收分，交替冷暖的冷石色 —
  batch.add(gCyl(L.A.rTop, L.A.rBot, L.A.y1 - L.A.y0, 12, false, TH12), M.slate, { p: [0, (L.A.y0 + L.A.y1) / 2, 0] });
  batch.add(gCyl(L.B.rTop, L.B.rBot, L.B.y1 - L.B.y0, 12, false, TH12), M.slateAlt, { p: [0, (L.B.y0 + L.B.y1) / 2, 0] });
  batch.add(gCyl(L.C.rTop, L.C.rBot, L.C.y1 - L.C.y0, 12, false, TH12), M.slate, { p: [0, (L.C.y0 + L.C.y1) / 2, 0] });
  batch.add(gCyl(L.D.rTop, L.D.rBot, L.D.y1 - L.D.y0, 12, false, TH12), M.slateAlt, { p: [0, (L.D.y0 + L.D.y1) / 2, 0] });
  // 层间压顶石箍
  batch.add(gCyl(1.54, 1.58, 0.18, 12, false, TH12), M.slateLight, { p: [0, 3.76, 0] });
  batch.add(gCyl(1.32, 1.36, 0.18, 12, false, TH12), M.slateLight, { p: [0, 6.89, 0] });
  batch.add(gCyl(1.10, 1.14, 0.18, 12, false, TH12), M.slateLight, { p: [0, 9.55, 0] });
  // 每道石箍的金铜压边（细线，不过分夺目）
  addTowerRing(M.gold, 1.585, 1.575, 3.66, 0.045);
  addTowerRing(M.bronze, 1.60, 1.59, 3.855, 0.042);
  addTowerRing(M.gold, 1.375, 1.36, 6.795, 0.04);
  addTowerRing(M.bronze, 1.375, 1.365, 6.985, 0.04);
  addTowerRing(M.gold, 1.09, 1.085, 9.465, 0.04);
  addTowerRing(M.bronze, 1.185, 1.165, 10.655, 0.045);

  // 十二道棱线竖肋（每段），强化多面冷岩的折光与“层层砌筑”的质感。
  for (let k = 0; k < 12; k += 1) {
    const a = (k + 0.5) * seg12; // 棱线角度（面中心在 k*seg12）
    for (const layer of [L.A, L.B, L.C]) {
      const pad = 0.13;
      batch.rod(polar(a, rAtV(layer, layer.y0 + pad) + 0.018, layer.y0 + pad), polar(a, rAtV(layer, layer.y1 - pad) + 0.018, layer.y1 - pad), 0.042, layer === L.B ? M.slate : M.slateDark, { seg: 4 });
    }
  }
  // 交错的砌石肌理（每段在部分面上嵌一小片略深的石板；不遮挡窗与门）
  for (const [layer, y, w, h, mat, rotOffset] of [[L.A, 2.82, 0.34, 0.22, M.slateDark, 1], [L.A, 1.4, 0.28, 0.2, M.slateAlt, 1], [L.B, 4.5, 0.3, 0.2, M.slate, 0], [L.B, 6.35, 0.24, 0.18, M.slateDark, 0], [L.C, 8.9, 0.22, 0.17, M.slateAlt, 1], [L.C, 7.55, 0.2, 0.16, M.slateDark, 1]]) {
    for (let k = 0; k < 12; k += 1) {
      if ((k + rotOffset) % 3 !== 0) continue;
      const a = k * seg12; // 面中心角度
      if (Math.abs(Math.sin(a)) < 0.05 && y < 3.1) continue; // 留出正面门廊
      const r = planeAt(layer, y) + 0.012;
      const m = new THREE.Matrix4().makeRotationY(a);
      m.multiply(trsMatrix([Math.sin(a) * r, y, Math.cos(a) * r], [0, 0, 0], 1));
      m.multiply(trsMatrix([0, 0, 0], 0, [w, h, 0.055]));
      batch.addM(gBoxSized(1, 1, 1), mat, m);
    }
  }

  // — 金色螺旋镶线：从裙座沿塔身攀到上段，点亮后成为一条流动的金线 —
  {
    const pts = [];
    const yStart = 0.92, yEnd = 10.5, N = 22;
    for (let i = 0; i <= N; i += 1) {
      const t = i / N;
      const y = yStart + (yEnd - yStart) * t;
      // 起始放在背侧，绕 1.35 圈后在灯室下方收于正面附近。
      const a = -Math.PI * 0.92 + t * TAU * 1.32;
      const r = wallRAt(y) + 0.045;
      pts.push(polar(a, r, y));
    }
    goldBatch.add(curveTube(pts, 0.026, 92, 5), goldLineMat);
    goldBatch.add(gTorus(0.105, 0.022, 5, 18), goldLineMat, { p: [0, 3.76, 1.56] }); // 门廊上方小日轮
    // 正面、上段的两道竖向金线（与螺旋一起构成“金线纹理”）
    for (const sx of [-1, 1]) {
      const yA = 9.72, yB = 10.44;
      goldBatch.add(curveTube([[sx * 0.19, yA, planeAt(L.D, yA) + 0.035], [sx * 0.19, (yA + yB) / 2, planeAt(L.D, (yA + yB) / 2) + 0.035], [sx * 0.19, yB, planeAt(L.D, yB) + 0.035]], 0.023, 8, 4), goldLineMat);
    }
    goldBatch.add(gOcta(0.105), goldLineMat, { p: [0, 10.15, planeAt(L.D, 10.15) + 0.06], s: [0.72, 1.45, 0.42] });
  }

  // — 拱顶门洞：石质门套、木门、铜钉与门缝暖光；两级踏阶迎向 +Z —
  {
    const zDoor = planeAt(L.A, 1.55) + 0.16;
    // 门前踏阶
    batch.add(gBoxSized(1.42, 0.12, 0.46), M.slateDark, { p: [0, 0.12, 1.82] });
    batch.add(gBoxSized(1.16, 0.12, 0.3), M.slate, { p: [0, 0.24, 1.68] });
    batch.add(gBoxSized(0.5, 0.035, 0.05), M.gold, { p: [-0.44, 0.185, 2.035] });
    batch.add(gBoxSized(0.5, 0.035, 0.05), M.gold, { p: [0.44, 0.185, 2.035] });
    // 门洞凸出的石框
    batch.add(gBoxSized(1.36, 1.84, 0.24), M.slateDark, { p: [0, 1.62, zDoor - 0.07] });
    for (const side of [-1, 1]) {
      batch.add(gBoxSized(0.2, 1.66, 0.26), M.slateLight, { p: [side * 0.55, 1.57, zDoor] });
      batch.add(gBoxSized(0.27, 0.2, 0.32), M.slateDark, { p: [side * 0.55, 0.9, zDoor] });
      batch.add(gBoxSized(0.25, 0.13, 0.31), M.slate, { p: [side * 0.55, 2.36, zDoor] });
      batch.add(gOcta(0.055), M.gold, { p: [side * 0.55, 2.17, zDoor + 0.14], s: [0.8, 1.5, 0.5] });
    }
    batch.add(halfRingGeo(0.46, 0.67, 18), M.slateLight, { p: [0, 2.37, zDoor + 0.055] });
    batch.add(halfDiscGeo(0.4, 0.11, 16), M.doorWood, { p: [0, 2.37, zDoor + 0.06] });
    batch.add(gBoxSized(0.78, 1.52, 0.11), M.doorWood, { p: [0, 1.61, zDoor + 0.06] });
    // 门板竖木条、铜箍与金钉
    for (const x of [-0.25, 0, 0.25]) batch.add(gBoxSized(0.032, 1.48, 0.03), M.bronze, { p: [x, 1.61, zDoor + 0.128] });
    for (const y of [1.08, 2.09]) {
      batch.add(gBoxSized(0.75, 0.055, 0.045), M.bronze, { p: [0, y, zDoor + 0.13] });
      for (const x of [-0.33, 0.33]) batch.add(gOcta(0.04), M.gold, { p: [x, y, zDoor + 0.16] });
    }
    // 门环
    batch.add(gTorus(0.072, 0.021, 5, 14), M.gold, { p: [0.19, 1.36, zDoor + 0.155] });
    batch.add(gOcta(0.045), M.gold, { p: [0.19, 1.45, zDoor + 0.155] });
    // 门缝与拱顶月光缝（发光，点亮后变暖）
    windowBatch.add(gBoxSized(0.022, 1.4, 0.022), windowMat, { p: [0, 1.6, zDoor + 0.128] });
    windowBatch.add(halfRingGeo(0.035, 0.16, 12), windowMat, { p: [0, 2.37, zDoor + 0.13] });
    batch.add(gBoxSized(0.03, 0.38, 0.035), M.bronze, { p: [0, 2.37, zDoor + 0.145] });
    // 楔形拱心石
    batch.add(gOcta(0.115), M.gold, { p: [0, 3.03, zDoor + 0.075], s: [0.75, 1.35, 0.5] });
    // 门廊挑檐与两侧牛腿
    batch.add(gBoxSized(1.62, 0.115, 0.58), M.slateDeep, { p: [0, 3.17, zDoor - 0.02] });
    batch.add(gBoxSized(1.66, 0.045, 0.055), M.gold, { p: [0, 3.235, zDoor + 0.24] });
    for (const side of [-1, 1]) {
      batch.rod([side * 0.71, 2.68, zDoor - 0.06], [side * 0.48, 3.09, zDoor + 0.1], 0.052, M.bronze, { seg: 4 });
      batch.add(gBoxSized(0.17, 0.055, 0.44), M.bronze, { p: [side * 0.71, 2.64, zDoor - 0.02] });
      batch.add(gOcta(0.05), M.gold, { p: [side * 0.77, 2.66, zDoor + 0.15] });
    }
  }

  // — 拱窗：窗框、发光窗面与窗棂；点亮后整体转为暖金 —
  const addWindows = (angle, yc, w, h, depthOff, opts = {}) => {
    const archR = w * 0.5, rectH = h - archR;
    const baseY = yc - h / 2;
    const rectCY = baseY + rectH / 2;
    const archY = baseY + rectH;
    // 外框
    put(batch, gBoxSized(w + 0.24, rectH + 0.18, 0.12), opts.frameMat || M.slateDeep, angle, [0, rectCY, depthOff]);
    put(batch, halfRingGeo(archR + 0.02, archR + 0.15, 14), opts.frameMat || M.slateDeep, angle, [0, archY, depthOff + 0.065]);
    // 发光窗面
    put(windowBatch, gBoxSized(w, rectH, 0.05), opts.glowMat || windowMat, angle, [0, rectCY, depthOff + 0.065]);
    put(windowBatch, halfDiscGeo(archR, 0.05, 12), opts.glowMat || windowMat, angle, [0, archY, depthOff + 0.065]);
    // 竖棂、横棂
    put(batch, gBoxSized(0.045, h, 0.06), M.iron, angle, [0, yc - archR * 0.2, depthOff + 0.105]);
    put(batch, gBoxSized(w + 0.02, 0.045, 0.06), M.iron, angle, [0, rectCY + rectH * 0.12, depthOff + 0.105]);
    // 窗套金边与窗台
    put(batch, gBoxSized(0.03, rectH + 0.07, 0.032), M.gold, angle, [-(w / 2 + 0.085), rectCY, depthOff + 0.1]);
    put(batch, gBoxSized(0.03, rectH + 0.07, 0.032), M.gold, angle, [w / 2 + 0.085, rectCY, depthOff + 0.1]);
    put(batch, halfRingGeo(archR + 0.012, archR + 0.05, 14), M.bronze, angle, [0, archY, depthOff + 0.125]);
    if (opts.sill !== false) {
      put(batch, gBoxSized(w + 0.44, 0.085, 0.3), M.slateLight, angle, [0, baseY - 0.055, depthOff + 0.07]);
      put(batch, gBoxSized(w + 0.48, 0.028, 0.035), M.bronze, angle, [0, baseY - 0.095, depthOff + 0.21]);
    }
  };
  // 主窗（+Z，y≈5.35）与两翼错落的小窗
  const winZ = (layer, y, pad = 0.06) => planeAt(layer, y) + pad;
  addWindows(0, 5.35, 0.5, 1.12, winZ(L.B, 5.35));
  for (const side of [-1, 1]) {
    addWindows(side * seg12, 4.42, 0.3, 0.78, winZ(L.B, 4.42));
    addWindows(side * seg12, 8.22, 0.27, 0.72, winZ(L.C, 8.22), { sill: false });
    addWindows(side * Math.PI / 2, 6.1, 0.32, 0.82, winZ(L.B, 6.1));
    addWindows(side * 5 * seg12, 7.58, 0.26, 0.68, winZ(L.C, 7.58), { sill: false });
  }
  // 主窗眉金饰
  batch.add(gOcta(0.105), M.gold, { p: [0, 6.24, planeAt(L.B, 6.24) + 0.08], s: [0.72, 1.4, 0.45] });
  // 主窗下的一道冷蓝小窗台檐
  batch.add(gBoxSized(0.96, 0.075, 0.34), M.slateDeep, { p: [0, 4.69, planeAt(L.B, 4.69) + 0.14] });
  // 在 A 层正面两侧的小型风纹符：两条竖向金线 + 小菱形
  for (const side of [-1, 1]) {
    const ax = side * 0.33, y0 = 1.62, y1 = 2.35;
    goldBatch.add(curveTube([[ax, y0, planeAt(L.A, y0) + 0.05], [ax, (y0 + y1) / 2, planeAt(L.A, (y0 + y1) / 2) + 0.05], [ax, y1, planeAt(L.A, y1) + 0.05]], 0.019, 8, 4), goldLineMat);
    goldBatch.add(gOcta(0.06), goldLineMat, { p: [ax, 2.48, planeAt(L.A, 2.48) + 0.07], s: [0.72, 1.4, 0.45] });
  }

  // — 环廊与檐台：石托、木铜挑檐、十二根栏柱与上下扶手 —
  {
    const floorY = 10.94;
    batch.add(gCyl(1.26, 0.98, 0.26, 12, false, TH12), M.slateDark, { p: [0, 10.78, 0] });
    batch.add(gCyl(1.64, 1.48, 0.14, 12, false, TH12), M.slateDeep, { p: [0, floorY, 0] });
    batch.add(gCyl(1.65, 1.64, 0.055, 12, true, TH12), M.gold, { p: [0, floorY + 0.08, 0] });
    addTowerRing(M.bronze, 1.635, 1.52, floorY - 0.08, 0.05);
    // 12 根牛腿从塔身伸向平台
    for (let k = 0; k < 12; k += 1) {
      const a = k * seg12;
      batch.rod(polar(a, 0.99, 10.48), polar(a, 1.46, 10.87), 0.052, M.bronze, { seg: 4 });
      batch.add(gOcta(0.045), M.gold, { p: polar(a, 1.0, 10.47), s: [0.8, 1.2, 0.6] });
    }
    // 栏杆：12 根略向上收的细栏柱、扶手与中栏金色细环
    const railR = 1.54, y0 = floorY + 0.08, yRail = 11.38;
    for (let k = 0; k < 12; k += 1) {
      const a = (k + 0.5) * seg12; // 放在面中心附近，不挡窗
      batch.add(gCyl(0.028, 0.048, yRail - y0 + 0.04, 6), M.bronze, { p: polar(a, railR, (y0 + yRail) / 2) });
      batch.add(gOcta(0.045), M.gold, { p: polar(a, railR, yRail + 0.055), s: [0.8, 1.25, 0.8] });
    }
    batch.add(gTorus(railR, 0.042, 5, 48), M.gold, { p: [0, yRail, 0], r: [HALF_PI, 0, 0] });
    batch.add(gTorus(railR, 0.025, 4, 44), M.bronze, { p: [0, floorY + 0.3, 0], r: [HALF_PI, 0, 0] });
    // 灯室地板：环廊内收的一圈座台
    batch.add(gCyl(1.17, 1.2, 0.16, 12, false, TH12), M.slateDark, { p: [0, 11.09, 0] });
    batch.add(gCyl(0.92, 1.04, 0.1, 12, false, TH12), M.slateLight, { p: [0, 11.16, 0] });
    addTowerRing(M.gold, 0.95, 0.97, 11.2, 0.035);
  }

  // — 灯室：八棱金铜窗棂 + 透明加法玻璃 + 内部灯芯基座 —
  const CORE_Y = 12.0;
  {
    // 玻璃壁（开边八棱台，单独的透明网格）
    const glassGeometry = sharedGeo('lh:glass-wall', () => {
      const g = new THREE.CylinderGeometry(0.73, 0.78, 1.52, 8, 1, true, -Math.PI / 8);
      // 灯室玻璃用平滑法线更通透，不使用 flatShading。
      g.computeVertexNormals();
      return g;
    });
    const glass = new THREE.Mesh(glassGeometry, glassMat);
    glass.name = 'lighthouse-glass';
    glass.position.set(0, 12.0, 0);
    glass.renderOrder = 3;
    rig.add(glass);
    // 顶底金属压圈：八边金铜环
    batch.add(gCyl(0.9, 0.92, 0.075, 8, false, -Math.PI / 8), M.bronze, { p: [0, 11.285, 0] });
    batch.add(gCyl(0.865, 0.865, 0.05, 8, true, -Math.PI / 8), M.gold, { p: [0, 11.31, 0] });
    batch.add(gCyl(0.82, 0.84, 0.085, 8, false, -Math.PI / 8), M.bronze, { p: [0, 12.76, 0] });
    batch.add(gCyl(0.83, 0.845, 0.055, 8, true, -Math.PI / 8), M.gold, { p: [0, 12.75, 0] });
    // 八根金铜竖棂，位于八棱角上
    const cornerR = 0.84;
    for (let k = 0; k < 8; k += 1) {
      const a = -Math.PI / 8 + k * Math.PI / 4;
      batch.add(gCyl(0.042, 0.05, 1.56, 6), M.bronze, { p: polar(a, cornerR, 12.02) });
      batch.add(gOcta(0.055), M.gold, { p: polar(a, cornerR + 0.005, 11.32), s: [0.9, 1.3, 0.9] });
      batch.add(gOcta(0.065), M.gold, { p: polar(a, cornerR - 0.015, 12.755), s: [0.9, 1.25, 0.9] });
    }
    // 两条极细的斜向金线（菱形窗格）：环绕八棱面，位于玻璃外侧
    for (const dir of [-1, 1]) {
      const pts = [];
      for (let k = 0; k <= 24; k += 1) {
        const t = k / 24, a = -Math.PI / 8 + t * TAU;
        const y = 12.02 + (dir < 0 ? 0.64 : -0.64) * Math.sin(t * TAU * 4 * 0.5) * 0.62;
        // 简化为在玻璃面上起伏的两道浅波浪金丝
        pts.push(polar(a, 0.845 + 0.012 * Math.sin(t * TAU * 8), y));
      }
      goldBatch.add(curveTube(pts, 0.016, 48, 4, true), goldLineMat);
    }
    // 灯芯基座（位于灯室内，透过玻璃可见）
    batch.add(gCyl(0.49, 0.58, 0.15, 8), M.slateDeep, { p: [0, 11.33, 0] });
    batch.add(gCyl(0.36, 0.46, 0.1, 8), M.bronze, { p: [0, 11.43, 0] });
    batch.add(gTorus(0.255, 0.032, 5, 20), M.gold, { p: [0, 11.48, 0], r: [HALF_PI, 0, 0] });
    for (let k = 0; k < 4; k += 1) {
      const a = k * HALF_PI + Math.PI / 4;
      batch.rod(polar(a, 0.47, 11.39), [Math.cos(a) * 0.22, 11.7, Math.sin(a) * 0.22], 0.035, M.bronze, { seg: 4 });
    }
  }
  // 灯芯组（独立动态材质；在灯室内自旋、微浮）
  const coreRig = new THREE.Group();
  coreRig.name = 'lighthouse-core-rig';
  coreRig.position.set(0, CORE_Y, 0);
  rig.add(coreRig);
  const coreCrystal = new THREE.Mesh(gOcta(1), coreMat);
  coreCrystal.name = 'lighthouse-core-crystal';
  coreCrystal.scale.set(0.31, 0.45, 0.31);
  coreRig.add(coreCrystal);
  const coreInner = new THREE.Mesh(gOcta(1), coreInnerMat);
  coreInner.name = 'lighthouse-core-inner';
  coreInner.scale.set(0.14, 0.23, 0.14);
  coreInner.renderOrder = 5;
  coreRig.add(coreInner);
  // 托住核心的金属星环（两条细环，绕核心缓慢旋转）
  const coreRings = [];
  for (const [r, tiltX, tiltZ, mat] of [[0.41, HALF_PI, 0.3, goldLineMat], [0.235, HALF_PI - 0.38, -0.24, coreMat]]) {
    const ringMesh = new THREE.Mesh(gTorus(r, 0.018, 4, 32), mat);
    ringMesh.name = 'lighthouse-core-ring';
    ringMesh.rotation.x = tiltX; ringMesh.rotation.z = tiltZ;
    if (mat === coreMat) ringMesh.renderOrder = 5;
    coreRig.add(ringMesh);
    coreRings.push(ringMesh);
  }

  // — 灯室檐口、铜青尖顶与顶端风标 —
  batch.add(gCyl(1.1, 1.0, 0.17, 12, false, TH12), M.slateDeep, { p: [0, 12.91, 0] });
  batch.add(gTorus(1.075, 0.04, 5, 40), M.gold, { p: [0, 12.955, 0], r: [HALF_PI, 0, 0] });
  {
    const roofY = 13.02, roofR = 1.17, roofH = 1.48;
    batch.add(gCone(roofR, roofH, 8, false), M.roof, { p: [0, roofY + roofH / 2, 0], r: [0, Math.PI / 8, 0] });
    batch.add(gCyl(roofR * 1.015, roofR * 1.05, 0.07, 8, true, -Math.PI / 8), M.gold, { p: [0, roofY + 0.03, 0] });
    for (let k = 0; k < 8; k += 1) {
      const a = (k + 0.5) * Math.PI / 4;
      batch.rod(polar(a, roofR * 1.005, roofY + 0.025), [0, roofY + roofH - 0.06, 0], 0.034, M.bronze, { seg: 4 });
    }
    // 细长金针尖顶：小灯笼层、上层小顶、金珠与风向标
    batch.add(gTorus(0.36, 0.035, 4, 22), M.bronze, { p: [0, 14.5, 0], r: [HALF_PI, 0, 0] });
    batch.add(gCyl(0.33, 0.43, 0.44, 8), M.roof, { p: [0, 14.7, 0] });
    for (const a of [0, Math.PI / 2]) windowBatch.add(gBoxSized(0.1, 0.2, 0.04), windowMat, { p: polar(a, 0.35, 14.7), r: [0, a, 0] });
    addTowerRingBtn: {
      goldBatch.add(gCyl(0.39, 0.39, 0.05, 8, true, -Math.PI / 8), goldLineMat, { p: [0, 14.9, 0] });
    }
    batch.add(gCone(0.6, 1.06, 8, false), M.roof, { p: [0, 15.45, 0], r: [0, Math.PI / 8, 0] });
    batch.add(gTorus(0.6, 0.033, 4, 30), M.gold, { p: [0, 14.94, 0], r: [HALF_PI, 0, 0] });
    for (let k = 0; k < 8; k += 1) {
      const a = (k + 0.5) * Math.PI / 4;
      batch.rod(polar(a, 0.585, 14.95), [0, 15.93, 0], 0.02, M.bronze, { seg: 4 });
    }
    // 顶珠、星芒与细针；总高到此约为 16.15
    batch.add(gCyl(0.155, 0.2, 0.085, 8), M.bronze, { p: [0, 15.95, 0] });
    batch.add(gOcta(0.132), M.gold, { p: [0, 16.07, 0], s: [0.95, 1.25, 0.95] });
    batch.rod([0, 15.98, 0], [0, 16.26, 0], 0.019, M.gold, { seg: 5 });
    batch.add(gOcta(0.05), M.bronze, { p: [0, 16.15, 0], s: [0.7, 1.45, 0.7] });
    batch.rod([-0.26, 16.08, 0], [0.26, 16.08, 0], 0.015, M.bronze, { seg: 4 });
    batch.addM(leafGeometry(), M.gold, trsMatrix([0.24, 16.09, 0], [0, 0, -HALF_PI], [0.13, 0.2, 0.07]));
    batch.addM(leafGeometry(), M.bronze, trsMatrix([-0.24, 16.08, 0], [0, 0, HALF_PI], [0.095, 0.15, 0.045]));
  }
  // 檐口下悬一圈小小的金色铃饰（八枚，点出望海守望的仪式感，工艺克制）
  for (let k = 0; k < 8; k += 1) {
    const a = (k + 0.5) * Math.PI / 4;
    batch.rod(polar(a, 1.03, 12.86), polar(a, 1.03, 12.73), 0.012, M.bronze, { seg: 4 });
    batch.add(gOcta(0.045), M.gold, { p: polar(a, 1.03, 12.68), s: [0.76, 1.55, 0.76] });
  }

  batch.flush(rig, 'lighthouse-stone-bronze', { castShadow: false, receiveShadow: false });
  windowBatch.flush(rig, 'lighthouse-windows', {});
  goldBatch.flush(rig, 'lighthouse-gold-inlays', {});

  // — 旋转体积光：两束对向长锥光，使用自定义软边着色器 —
  const BEAM_LEN = 13.5, BEAM_R = 1.95;
  const beamGeo = sharedGeo('lh:beam-cone', () => {
    const g = new THREE.ConeGeometry(BEAM_R, BEAM_LEN, 22, 1, true);
    g.translate(0, -BEAM_LEN / 2, 0);
    g.rotateX(-HALF_PI);
    return g;
  });
  const beamRig = new THREE.Group();
  beamRig.name = 'lighthouse-beam-rig';
  beamRig.position.set(0, CORE_Y, 0);
  rig.add(beamRig);
  for (let i = 0; i < 2; i += 1) {
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.name = 'lighthouse-beam-' + i;
    beam.rotation.y = i * Math.PI;
    beam.position.set(0, 0, i === 0 ? 0.55 : -0.55);
    beam.renderOrder = 4;
    beam.frustumCulled = false;
    beamRig.add(beam);
  }
  // 一束很淡的向上光柱（克制，只给远景一点垂直的呼吸）
  {
    const upMat = beamMat.clone();
    upMat.uniforms.uColor.value.set(0xffdca8);
    upMat.uniforms.uOpacity.value = 0;
    upMat.depthTest = false;
    const upGeo = sharedGeo('lh:up-cone', () => {
      const g = new THREE.ConeGeometry(1.5, 7.6, 16, 1, true);
      g.translate(0, 3.8, 0);
      return g;
    });
    const upBeam = new THREE.Mesh(upGeo, upMat);
    upBeam.name = 'lighthouse-updraft-glow';
    upBeam.position.set(0, 14.82, 0);
    upBeam.renderOrder = 5;
    upBeam.frustumCulled = false;
    rig.add(upBeam);
    var updraftMat = upMat; // 模块内使用，用于更新 opacity
    var updraftBeam = upBeam;
  }

  // — 柔光精灵：灯芯光晕、主窗与门缝光、环绕星环 —
  const haloBig = glowSprite(0x8fc4ff, 2.6, 0.2, 9);
  haloBig.name = 'lighthouse-core-halo-outer';
  haloBig.material.depthTest = false;
  haloBig.position.set(0, CORE_Y, 0);
  rig.add(haloBig);
  const haloInner = glowSprite(0xc4e4ff, 1.0, 0.5, 9);
  haloInner.name = 'lighthouse-core-halo-inner';
  haloInner.material.depthTest = false;
  haloInner.position.set(0, CORE_Y, 0.08);
  rig.add(haloInner);
  const windowGlow = glowSprite(0x88bfff, 1.55, 0.2, 7);
  windowGlow.name = 'lighthouse-window-glow';
  windowGlow.position.set(0, 5.38, planeAt(L.B, 5.38) + 0.32);
  rig.add(windowGlow);
  const doorGlow = glowSprite(0x86b6ff, 1.1, 0.2, 7);
  doorGlow.name = 'lighthouse-door-glow';
  doorGlow.position.set(0, 1.7, 2.16);
  rig.add(doorGlow);
  // 水平环绕灯室的常驻星环（Additive、不写深度、位于灯室之外）
  const orbitRing = new THREE.Mesh(gTorus(1.11, 0.015, 4, 48), orbitMat);
  orbitRing.name = 'lighthouse-orbit-ring';
  orbitRing.position.set(0, CORE_Y + 0.02, 0);
  orbitRing.rotation.x = HALF_PI - 0.14;
  orbitRing.rotation.y = 0.08;
  orbitRing.renderOrder = 6;
  rig.add(orbitRing);
  const orbitRing2 = new THREE.Mesh(gTorus(1.36, 0.011, 4, 48), orbitMat);
  orbitRing2.name = 'lighthouse-orbit-ring-2';
  orbitRing2.position.set(0, CORE_Y - 0.22, 0);
  orbitRing2.rotation.x = HALF_PI + 0.19;
  orbitRing2.rotation.y = -0.2;
  orbitRing2.renderOrder = 6;
  rig.add(orbitRing2);

  const light = new THREE.PointLight(0x86b8ff, 8, 16, 2);
  light.name = 'lighthouse-core-light';
  light.position.set(0, CORE_Y, 0.35);
  rig.add(light);

  // 扩散光环池：位于灯室高度的水平环（面向天空，向外扩散）
  const rings = makePulsePool(4);
  const ringRig = new THREE.Group();
  ringRig.name = 'lighthouse-pulse-rings';
  ringRig.position.set(0, CORE_Y - 0.03, 0);
  rig.add(ringRig);
  for (const it of rings.items) ringRig.add(it.mesh);

  // —— 状态与动画 ——
  const state = { litTarget: false, lit: 0, time: 0, pulse: 0, beamAngle: 0.34, spin: 0 };
  const spawnPulseRings = () => {
    const warm = state.litTarget;
    const c1 = warm ? 0xffd38c : 0x9aceff;
    const c2 = warm ? 0xffe6b8 : 0xc2e5ff;
    rings.spawn({ color: c1, fromScale: 0.48, toScale: 1.78, life: 1.15, opacity: 0.52, rotX: HALF_PI, rotZ: 0.0 });
    rings.spawn({ color: c2, fromScale: 0.42, toScale: 1.42, life: 1.28, delay: 0.2, opacity: 0.38, rotX: HALF_PI, rotZ: 0.0 });
    if (warm) rings.spawn({ color: 0xffbd6d, fromScale: 0.34, toScale: 1.2, life: 1.0, delay: 0.08, opacity: 0.42, rotX: HALF_PI, rotZ: 0.0 });
  };
  const pulse = () => { state.pulse = Math.max(state.pulse, 1); spawnPulseRings(); return api; };
  const setLit = (value) => {
    const next = Boolean(value);
    if (next && !state.litTarget) { state.pulse = Math.max(state.pulse, 0.7); spawnPulseRings(); }
    state.litTarget = next;
    return api;
  };

  const coolCore = new THREE.Color(0xbfe0ff), warmCore = new THREE.Color(0xffe4ae);
  const coolGlow = new THREE.Color(0x8fc4ff), warmGlow = new THREE.Color(C.gold);
  const coolWin = new THREE.Color(0x243f68), warmWin = new THREE.Color(0x7a512b);
  const coolWinEm = new THREE.Color(0x6fa5f2), warmWinEm = new THREE.Color(0xffa34a);
  const coolHalo = new THREE.Color(0x8fc4ff), warmHalo = new THREE.Color(0xffce85);
  const _c = new THREE.Color();

  const update = (dtRaw, elapsedRaw) => {
    const dt = safeDt(dtRaw);
    state.time += dt;
    const t = useElapsed(elapsedRaw, state.time);
    state.lit = clamp01(damp(state.lit, state.litTarget ? 1 : 0, 1.25, dt));
    state.pulse = Math.max(0, state.pulse - dt * 0.72);
    state.spin += dt;
    const l = state.lit;
    const pv = state.pulse;
    const breath = 0.5 + 0.5 * Math.sin(t * 0.85);
    const flicker = Math.sin(t * 7.3) * 0.018 + Math.sin(t * 11.9 + 1.2) * 0.012;

    // 灯芯：月光蓝水晶 → 暖金火种
    coreMat.color.copy(coolCore).lerp(warmCore, l);
    coreMat.emissive.copy(coolWinEm).lerp(warmWinEm, l);
    coreMat.emissiveIntensity = 0.82 + breath * 0.13 + l * 1.45 + pv * 0.42;
    coreInnerMat.color.copy(new THREE.Color(0xcde8ff)).lerp(new THREE.Color(0xffedc6), l);
    coreInnerMat.opacity = clamp01(0.28 + l * 0.23 + breath * 0.05 + pv * 0.1 + flicker * l);
    coreCrystal.rotation.y = t * (0.16 + l * 0.42);
    coreCrystal.rotation.z = Math.sin(t * 0.55) * 0.08;
    coreCrystal.position.y = Math.sin(t * 0.95) * 0.035;
    coreCrystal.rotation.x = Math.sin(t * 0.42) * 0.06;
    coreInner.rotation.y = -t * (0.24 + l * 0.8);
    coreInner.scale.set(0.14 + pv * 0.02, 0.23 + breath * 0.015 + l * 0.03, 0.14 + pv * 0.02);
    coreRings[0].rotation.z = t * (0.2 + l * 0.35);
    coreRings[0].rotation.y = t * (0.1 + l * 0.25);
    coreRings[1].rotation.x = t * (0.32 + l * 0.6);
    coreRings[1].rotation.z = -0.38 + Math.sin(t * 0.4) * 0.2;

    // 玻璃：极淡的加法反光，不遮核心
    glassMat.color.copy(new THREE.Color(0x8ab4e2)).lerp(new THREE.Color(0xffd49a), l);
    glassMat.opacity = 0.045 + l * 0.045 + breath * 0.014;

    // 窗光、门缝、金线纹
    windowMat.color.copy(coolWin).lerp(warmWin, l);
    windowMat.emissive.copy(coolWinEm).lerp(warmWinEm, l);
    windowMat.emissiveIntensity = 0.58 + l * 1.12 + breath * 0.08 + pv * 0.2 + flicker * (0.24 + l * 0.3);
    goldLineMat.emissiveIntensity = 0.32 + l * 0.65 + breath * 0.07 + pv * 0.25;
    goldLineMat.emissive.setRGB(1.0, 0.72 + l * 0.06, 0.36 + l * 0.14);

    // 光晕
    haloBig.material.color.copy(coolHalo).lerp(warmHalo, l);
    haloBig.material.opacity = clamp01((0.11 + l * 0.27 + pv * 0.1) * (0.88 + breath * 0.12));
    haloBig.scale.setScalar(2.15 + l * 0.72 + breath * 0.16 + pv * 0.3);
    haloInner.material.color.copy(new THREE.Color(0xc4e4ff)).lerp(new THREE.Color(0xffeac2), l);
    haloInner.material.opacity = clamp01(0.3 + l * 0.17 + pv * 0.1 + flicker * 0.18);
    haloInner.scale.setScalar(0.82 + l * 0.2 + breath * 0.06 + pv * 0.12);
    windowGlow.material.color.copy(coolWinEm).lerp(warmWinEm, l);
    windowGlow.material.opacity = clamp01((0.09 + l * 0.15 + breath * 0.03) * (0.9 + 0.1 * breath));
    windowGlow.scale.setScalar(1.28 + l * 0.24 + breath * 0.08);
    doorGlow.material.color.copy(coolWinEm).lerp(warmWinEm, l);
    doorGlow.material.opacity = clamp01(0.075 + l * 0.11 + breath * 0.03);
    orbitMat.color.copy(coolHalo).lerp(warmHalo, l);
    orbitMat.opacity = clamp01((0.08 + l * 0.18) * (0.86 + breath * 0.14));

    // 放射状体积光：未点亮完全隐藏，点亮后渐入并缓慢旋转（越亮转得越快一点，但依然克制）
    state.beamAngle += dt * (0.06 + l * 0.32);
    beamRig.rotation.y = state.beamAngle;
    beamMat.uniforms.uOpacity.value = l * (0.43 + breath * 0.045 + pv * 0.045);
    beamMat.uniforms.uTime.value = t;
    beamMat.uniforms.uColor.value.setRGB(1.0, 0.72 + l * 0.02, 0.42 + l * 0.04);
    beamMat.depthTest = l > 0.015;
    beamRig.visible = l > 0.012;
    updraftMat.uniforms.uOpacity.value = l * (0.095 + breath * 0.025 + pv * 0.025);
    updraftMat.uniforms.uTime.value = t;
    updraftMat.uniforms.uColor.value.setRGB(1.0, 0.76, 0.48);
    updraftBeam.visible = l > 0.012;

    // 点光：月光蓝的低亮 → 暖金亮核，强但克制
    const breathLight = 0.93 + 0.07 * Math.sin(t * 0.95) + flicker * 0.4;
    light.color.copy(new THREE.Color(0x79adff)).lerp(new THREE.Color(0xffc67a), l);
    light.intensity = (4.5 + l * 38 + pv * 8 + breath * (0.7 + l * 2)) * breathLight;
    // 环廊与塔身上零星升起的朝圣光尘（8 点极简小粒）
    orbitRing.rotation.z = t * 0.12;
    orbitRing2.rotation.z = -t * 0.085;
    orbitRing.material.opacity = orbitMat.opacity;
    rings.update(dt, true);
  };

  const api = {
    group: root,
    setLit: (value) => setLit(value),
    pulse: () => pulse(),
    update: (dt, elapsed) => update(dt, elapsed),
    core: coreCrystal,
    light, beamRig, orbitRing, halo: haloBig,
    get lit() { return state.litTarget; },
    get litAmount() { return state.lit; },
    height: targetHeight,
    modelHeight: MODEL_HEIGHT,
  };
  root.userData.propType = 'lighthouse';
  root.userData.height = targetHeight;
  root.userData.bounds = { modelHeight: MODEL_HEIGHT, baseWidth: 3.84 * s, towerBaseWidth: 3.26 * s, coreY: CORE_Y * s, beamLength: BEAM_LEN * s };
  update(0, 0);
  return api;
}

// ────────────────────────────── 8. 守夜人残响 · 非实体的温柔守望 ──────────────────────────────

/** 飘带/袍片几何：根部在 y=0，向下延伸 length，由宽渐尖，正面朝 +Z（双面材质）。 */
function ribbonGeometry(length, widthTop, widthBottom, segs = 5, curl = 0.08) {
  const pos = [], idx = [];
  for (let iy = 0; iy <= segs; iy += 1) {
    const t = iy / segs;
    const y = -length * t;
    const w = (widthTop + (widthBottom - widthTop) * t) * 0.5;
    const z = curl * Math.sin(Math.PI * t) * (t + 0.2);
    pos.push(-w, y, z, w, y, z * 0.7);
  }
  for (let i = 0; i < segs; i += 1) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const out = g.toNonIndexed();
  g.dispose();
  out.computeVertexNormals();
  return out;
}

/** 幽灵袍裙：不封底的低多边形钟形环带，下摆带波浪垂片。 */
function makeRobeGeometry(rTop, rBottom, yTop, yBottom, rows = 4, segs = 12, depthScale = 0.72) {
  return sharedGeo('we:robe:' + rTop + ':' + rBottom + ':' + yTop + ':' + yBottom, () => {
    const pos = [], idx = [];
    for (let iy = 0; iy <= rows; iy += 1) {
      const t = iy / rows;
      for (let ix = 0; ix <= segs; ix += 1) {
        const a = (ix / segs) * TAU;
        const fl = 1 + 0.055 * Math.sin(a * 3 + t * 1.5) + 0.035 * Math.sin(a * 5 - t * 2);
        const r = (rTop + (rBottom - rTop) * Math.pow(t, 0.82)) * fl;
        const drop = Math.pow(t, 2.1) * (0.11 * Math.sin(a * 3 + 0.5) + 0.065 * Math.sin(a * 5 - 0.8));
        pos.push(Math.sin(a) * r, yTop + (yBottom - yTop) * t + drop, Math.cos(a) * r * depthScale);
      }
    }
    for (let iy = 0; iy < rows; iy += 1) {
      for (let ix = 0; ix < segs; ix += 1) {
        const a = iy * (segs + 1) + ix, b = a + 1, c = a + segs + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const out = g.toNonIndexed();
    g.dispose();
    out.computeVertexNormals();
    return out;
  });
}

/**
 * 守夜人残响：约 2.06m 高的空灵披袍人影——兜帽内没有面庞，只有一点星火；
 * 长袍是半透明青蓝布片与内侧加法光，暖金滚边、斜向星环与环绕光尘勾出轮廓；脚底是雾与飘带。
 * 无任何武器、眼睛或实体肢体：它只是原野上留下的守望回声。
 * setPresence(0..1) 控显现程度（0 完全隐去，1 完整）；pulse() 推出一圈青白与暖金回响。
 */
export function createWardenEcho(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const position = readVec(opts.position, [0, 0, 0]);

  const root = new THREE.Group();
  root.name = 'prop-warden-echo';
  root.position.copy(position);

  const form = new THREE.Group();
  form.name = 'warden-form';
  root.add(form);

  // 半透明普通混合材质（基底可见度在小数点后随 presence 调制）。
  const robeOuterMat = new THREE.MeshBasicMaterial({
    color: 0x1b3a5b, transparent: true, opacity: 0.66, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: true,
  });
  robeOuterMat.name = 'echo-robe-outer';
  const robeInnerMat = new THREE.MeshBasicMaterial({
    color: 0x2f6287, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: true,
  });
  robeInnerMat.name = 'echo-robe-inner';
  const hoodDarkMat = new THREE.MeshBasicMaterial({
    color: 0x07101d, transparent: true, opacity: 0.86, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  hoodDarkMat.name = 'echo-hood-void';
  const ribbonMat = new THREE.MeshBasicMaterial({
    color: 0x2c5d80, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  ribbonMat.name = 'echo-ribbons';
  const ribbonGoldMat = new THREE.MeshBasicMaterial({
    color: 0xc08e56, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  ribbonGoldMat.name = 'echo-ribbons-gold';
  const trimMat = additiveMat(0xffb35e, 0.3);
  trimMat.name = 'echo-warm-trim';
  const trimCoolMat = additiveMat(0x8edcec, 0.28);
  trimCoolMat.name = 'echo-cool-trim';
  const innerGlowMat = additiveMat(0x469ab6, 0.07);
  innerGlowMat.name = 'echo-inner-aura';
  const coreMat = glowStd(0xd0edf1, 0x82d0de, 1.0, 0.2, 0.2);
  coreMat.name = 'echo-chest-core';
  const coreRingMat = additiveMat(0xffc982, 0.24);
  coreRingMat.name = 'echo-core-ring';

  // 记录受 presence 调制的材质（基底透明度）。
  const fadeMats = [
    [robeOuterMat, 0.66, 0.84], [robeInnerMat, 0.3, 0.6], [hoodDarkMat, 0.86, 0.86],
    [ribbonMat, 0.4, 0.68], [ribbonGoldMat, 0.22, 0.42], [trimMat, 0.3, 0.5], [trimCoolMat, 0.28, 0.5],
    [innerGlowMat, 0.07, 0.15], [coreMat, 1, 1],
  ];

  // — 外袍：深青蓝多边形钟形，内侧叠一层较亮的加法青蓝光，形成“半透明内部有月光的”深度 —
  const robeOuter = new THREE.Mesh(makeRobeGeometry(0.2, 0.55, 1.5, 0.14, 4, 12, 0.72), robeOuterMat);
  robeOuter.name = 'echo-robe-outer';
  robeOuter.renderOrder = 2;
  form.add(robeOuter);
  const robeInner = new THREE.Mesh(makeRobeGeometry(0.16, 0.43, 1.46, 0.24, 3, 9, 0.68), innerGlowMat);
  robeInner.name = 'echo-robe-inner-light';
  robeInner.position.set(0, 0, 0.02);
  robeInner.renderOrder = 3;
  form.add(robeInner);
  // 下摆薄雾内圈（更亮的青白细带，贴着裙底）
  const hemRing = new THREE.Mesh(sharedGeo('we:hem', () => new THREE.TorusGeometry(0.485, 0.009, 4, 30)), trimCoolMat);
  hemRing.name = 'echo-hem';
  hemRing.position.set(0, 0.17, 0);
  hemRing.rotation.x = HALF_PI;
  hemRing.scale.set(1, 0.72, 1);
  hemRing.renderOrder = 4;
  hemRing.visible = false; // 底部不再套一圈亮环；脚雾负责收住下摆
  form.add(hemRing);

  // — 肩部披肩与暖金滚边：让轮廓从“钟形”过渡到人形 —
  const mantleMat = new THREE.MeshBasicMaterial({ color: 0x223f5f, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide, fog: false });
  mantleMat.name = 'echo-mantle';
  fadeMats.push([mantleMat, 0.6, 0.8]);
  const mantle = new THREE.Mesh(gCyl(0.255, 0.47, 0.29, 10, true), mantleMat);
  mantle.name = 'echo-mantle';
  mantle.position.set(0, 1.54, 0);
  mantle.scale.set(1.08, 1, 0.72);
  mantle.renderOrder = 3;
  form.add(mantle);
  const mantleRim = new THREE.Mesh(gTorus(0.258, 0.007, 4, 28), trimMat);
  mantleRim.name = 'echo-mantle-rim-warm';
  mantleRim.position.set(0, 1.625, 0);
  mantleRim.rotation.x = HALF_PI;
  mantleRim.scale.set(1.08, 0.72, 1);
  mantleRim.renderOrder = 5;
  form.add(mantleRim);
  const mantleRimCool = new THREE.Mesh(gTorus(0.462, 0.008, 4, 30), trimCoolMat);
  mantleRimCool.name = 'echo-mantle-rim-cool';
  mantleRimCool.position.set(0, 1.385, 0);
  mantleRimCool.rotation.x = HALF_PI;
  mantleRimCool.scale.set(1.08, 0.72, 1);
  mantleRimCool.renderOrder = 5;
  mantleRimCool.visible = false; // 肩部只保留一道细暖金滚边，避免线圈堆叠
  form.add(mantleRimCool);

  // — 兜帽：圆润的空心帽罩、后掠的尖角与正面的帽沿光环；没有眼睛和面庞 —
  const hood = new THREE.Mesh(gSphere(0.275, 10, 7), robeOuterMat);
  hood.name = 'echo-hood';
  hood.position.set(0, 1.76, -0.03);
  hood.scale.set(0.93, 1.08, 1.02);
  hood.renderOrder = 3;
  form.add(hood);
  // 兜帽尖（向后上方轻掠的小尖角）
  const hoodTip = new THREE.Mesh(gCone(0.115, 0.34, 6), robeOuterMat);
  hoodTip.name = 'echo-hood-tip';
  hoodTip.position.set(0, 2.0, -0.12);
  hoodTip.rotation.x = -0.52;
  hoodTip.renderOrder = 3;
  form.add(hoodTip);
  // 帽内的深色虚空面罩（椭圆，略向前）
  const faceVoid = new THREE.Mesh(gSphere(0.195, 10, 6), hoodDarkMat);
  faceVoid.name = 'echo-hood-void';
  faceVoid.position.set(0, 1.735, 0.135);
  faceVoid.scale.set(0.8, 1.04, 0.38);
  faceVoid.renderOrder = 4;
  form.add(faceVoid);
  // 兜帽开口的暖金滚边（椭圆环）；底部微冷光
  const hoodTrim = new THREE.Mesh(gTorus(0.208, 0.0085, 5, 28), trimMat);
  hoodTrim.name = 'echo-hood-trim';
  hoodTrim.position.set(0, 1.738, 0.195);
  hoodTrim.scale.set(0.86, 1.13, 1);
  hoodTrim.rotation.x = -0.08;
  hoodTrim.renderOrder = 6;
  form.add(hoodTrim);
  // 面部星光：一点柔光 + 两颗极小的星屑（不是眼睛）
  const faceStar = new THREE.Mesh(gOcta(0.044), coreMat);
  faceStar.name = 'echo-face-star';
  faceStar.position.set(0, 1.744, 0.218);
  faceStar.scale.set(0.56, 1.28, 0.36);
  faceStar.renderOrder = 6;
  form.add(faceStar);
  const faceGlow = glowSprite(0xbfeaf5, 0.46, 0.3, 8);
  faceGlow.name = 'echo-face-glow';
  faceGlow.material.depthTest = false;
  faceGlow.position.set(0, 1.744, 0.245);
  form.add(faceGlow);
  const faceDust = new THREE.Group();
  faceDust.name = 'echo-face-stardust';
  faceDust.position.set(0, 1.744, 0.25);
  for (const [x, y, s] of [[-0.075, 0.022, 0.018], [0.062, -0.02, 0.023], [0.018, 0.07, 0.014]]) {
    const star = new THREE.Mesh(gOcta(s), trimCoolMat);
    star.position.set(x, y, 0);
    star.renderOrder = 6;
    faceDust.add(star);
  }
  form.add(faceDust);

  // — 双袖：宽袖向前下方自然收拢，像双手在腹前虚捧着一粒光；袖口只露光点，不露实体手 —
  const sleeveGeo = gCyl(0.082, 0.215, 0.62, 7, true);
  const cuffs = [];
  for (const side of [-1, 1]) {
    const sleeve = new THREE.Mesh(sleeveGeo, robeOuterMat);
    sleeve.name = 'echo-sleeve-' + side;
    sleeve.position.set(side * 0.315, 1.25, 0.155);
    sleeve.rotation.set(-0.92, side * -0.35, side * 0.28);
    sleeve.scale.set(0.95, 1, 0.84);
    sleeve.renderOrder = 3;
    form.add(sleeve);
    // 袖口加法冷光环
    const cuff = new THREE.Mesh(gTorus(0.197, 0.008, 4, 22), trimCoolMat);
    cuff.name = 'echo-cuff-' + side;
    cuff.position.set(side * 0.405, 1.075, 0.425);
    cuff.rotation.set(-0.92 + HALF_PI, side * -0.35, side * 0.28);
    cuff.scale.set(0.95, 0.84, 1);
    cuff.renderOrder = 5;
    cuff.visible = false; // 袖口不再加亮环，让袖子本身的剪影说话
    form.add(cuff);
    // 掌心的微光（悬浮在袖口前）
    const palm = new THREE.Mesh(gOcta(0.034), coreMat);
    palm.name = 'echo-palm-light-' + side;
    palm.position.set(side * 0.345, 1.06, 0.47);
    palm.scale.set(0.72, 1.15, 0.6);
    palm.renderOrder = 6;
    form.add(palm);
    cuffs.push({ cuff, palm, side });
  }
  // 双袖之间的柔光（捧着一团未熄灭的暖意）
  const palmGlow = glowSprite(0xafe2f0, 0.5, 0.2, 7);
  palmGlow.name = 'echo-palm-glow';
  palmGlow.position.set(0, 1.06, 0.49);
  form.add(palmGlow);

  // — 胸前星火核心（四芒菱晶 + 暖金细环 + 索带）—
  const coreRig = new THREE.Group();
  coreRig.name = 'echo-core-rig';
  coreRig.position.set(0, 1.42, 0.302);
  form.add(coreRig);
  const chestCore = new THREE.Mesh(gOcta(0.07), coreMat);
  chestCore.name = 'echo-chest-core';
  chestCore.scale.set(0.72, 1.32, 0.5);
  chestCore.renderOrder = 6;
  coreRig.add(chestCore);
  const coreRing = new THREE.Mesh(gTorus(0.118, 0.006, 4, 26), coreRingMat);
  coreRing.name = 'echo-core-ring';
  coreRing.position.z = -0.012;
  coreRing.renderOrder = 6;
  coreRig.add(coreRing);
  const coreHalo = glowSprite(0xb2e3ef, 0.54, 0.22, 8);
  coreHalo.name = 'echo-core-glow';
  coreHalo.material.depthTest = false;
  coreHalo.position.set(0, 1.42, 0.33);
  form.add(coreHalo);
  // 两条从肩颈垂至核心的细金索带（暖金描边的主要来源之一）
  for (const side of [-1, 1]) {
    const cord = new THREE.Mesh(curveTube([[side * 0.135, 1.62, 0.208], [side * 0.145, 1.53, 0.28], [side * 0.115, 1.45, 0.315], [side * 0.03, 1.39, 0.33]], 0.009, 14, 4), trimMat);
    cord.name = 'echo-cord-' + side;
    cord.renderOrder = 6;
    form.add(cord);
  }

  // — 飘带：五条从下腰垂落、各自轻摆的袍片（底部渐尖，像被风带走的残影）—
  const ribbons = [];
  const ribbonGeoA = ribbonGeometry(0.82, 0.19, 0.035, 5, 0.085);
  const ribbonGeoB = ribbonGeometry(0.64, 0.12, 0.02, 4, 0.06);
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * TAU + 0.34;
    const pivot = new THREE.Group();
    pivot.name = 'echo-ribbon-' + i;
    pivot.position.set(Math.sin(a) * 0.39, 0.72, Math.cos(a) * 0.285);
    pivot.rotation.y = a;
    const gold = i === 1 || i === 3;
    const mesh = new THREE.Mesh(i % 2 === 0 ? ribbonGeoA : ribbonGeoB, gold ? ribbonGoldMat : ribbonMat);
    mesh.name = 'echo-ribbon-cloth-' + i;
    mesh.position.set(0, 0.04 * (i % 3), 0.05);
    mesh.renderOrder = 2;
    pivot.add(mesh);
    form.add(pivot);
    ribbons.push({ pivot, mesh, angle: a, phase: i * 1.3, baseRx: 0.05 + (i % 3) * 0.025, baseRz: 0 });
  }

  // — 环绕的星轨光尘：两组错开倾角的 Points 环带，慢慢绕着它旋转 —
  const makeDustRing = (count, seed, color, size, rMin, rMax, yMin, yMax) => {
    const rng = seededRandom(seed);
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const a = rng() * TAU;
      const r = rMin + rng() * (rMax - rMin);
      arr[i * 3] = Math.sin(a) * r;
      arr[i * 3 + 1] = yMin + rng() * (yMax - yMin);
      arr[i * 3 + 2] = Math.cos(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const material = new THREE.PointsMaterial({
      map: getGlowTexture(), color, size, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending,
      depthWrite: false, sizeAttenuation: true, fog: false, toneMapped: false,
    });
    const points = new THREE.Points(geo, material);
    points.frustumCulled = false;
    points.renderOrder = 7;
    return points;
  };
  const dustRigA = new THREE.Group();
  dustRigA.name = 'echo-dust-orbit-a';
  dustRigA.position.set(0, 1.08, 0);
  dustRigA.rotation.set(0.26, 0, -0.32);
  const dustA = makeDustRing(26, 8801, 0xb2f0f8, 0.085, 0.52, 1.02, -0.55, 0.65);
  dustRigA.add(dustA);
  form.add(dustRigA);
  const dustRigB = new THREE.Group();
  dustRigB.name = 'echo-dust-orbit-b';
  dustRigB.position.set(0, 1.12, 0);
  dustRigB.rotation.set(-0.32, 0, 0.55);
  const dustB = makeDustRing(12, 8802, 0xffd69a, 0.075, 0.45, 0.86, -0.48, 0.48);
  dustRigB.add(dustB);
  form.add(dustRigB);

  // — 斜向残响星环（两圈细光环：青白 + 暖金）与脚底薄雾 —
  const ringRig = new THREE.Group();
  ringRig.name = 'echo-orbit-rig';
  ringRig.position.set(0, 1.12, 0);
  form.add(ringRig);
  const orbitCoolMat = additiveMat(0x8edcec, 0.26);
  orbitCoolMat.name = 'echo-orbit-cool-mat';
  fadeMats.push([orbitCoolMat, 0.26, 0.44]);
  const orbitA = new THREE.Mesh(gTorus(0.615, 0.008, 4, 46), orbitCoolMat);
  orbitA.name = 'echo-orbit-cool';
  orbitA.rotation.set(1.16, 0.22, 0.2);
  orbitA.renderOrder = 6;
  ringRig.add(orbitA);
  const orbitB = new THREE.Mesh(gTorus(0.47, 0.007, 4, 40), additiveMat(0xffd08a, 0.28));
  orbitB.name = 'echo-orbit-warm';
  orbitB.material.name = 'echo-orbit-warm-mat';
  orbitB.rotation.set(0.64, -0.55, 0.34);
  orbitB.renderOrder = 6;
  ringRig.add(orbitB);
  fadeMats.push([orbitB.material, 0.28, 0.46]);

  const fogSprites = [];
  for (const [x, y, z, size, col, op] of [[0.03, 0.15, 0.02, 1.45, 0x6ec8e0, 0.13], [-0.33, 0.1, 0.13, 0.95, 0x8edbea, 0.1], [0.35, 0.12, -0.08, 1.0, 0x6dbbdc, 0.085]]) {
    const fog = glowSprite(col, size, op, 5);
    fog.name = 'echo-foot-mist';
    fog.position.set(x, y, z);
    // 脚雾用水平压扁的光晕
    fog.scale.set(size * 1.15, size * 0.5, 1);
    form.add(fog);
    fogSprites.push({ fog, size, base: op });
  }

  // — 回响环池 —
  const rings = makePulsePool(4);
  const ringRoot = new THREE.Group();
  ringRoot.name = 'echo-pulse-rings';
  ringRoot.position.set(0, 1.15, 0.16);
  form.add(ringRoot);
  for (const it of rings.items) ringRoot.add(it.mesh);

  // —— 状态与动画 ——
  const state = { presenceTarget: 1, presence: 1, pulse: 0, time: 0 };
  const setPresence = (value) => { state.presenceTarget = clamp01(nf(value, 0)); return api; };
  const pulse = () => {
    state.pulse = 1;
    rings.spawn({ color: 0xb2f0f8, fromScale: 0.3, toScale: 1.9, life: 1.05, opacity: 0.5 });
    rings.spawn({ color: 0xffd28c, fromScale: 0.22, toScale: 1.5, life: 1.15, delay: 0.14, opacity: 0.38 });
    return api;
  };

  const update = (dtRaw, elapsedRaw) => {
    const dt = safeDt(dtRaw);
    state.time += dt;
    const t = useElapsed(elapsedRaw, state.time);
    // presence 目标为 0 时允许平滑淡出；快捷的显隐在最后统一控制 form.visible。
    state.presence = clamp01(damp(state.presence, state.presenceTarget, 2.4, dt));
    state.pulse = Math.max(0, state.pulse - dt * 0.82);
    const pr = state.presence;
    const pv = state.pulse;
    const breath = 0.5 + 0.5 * Math.sin(t * 1.05);
    const visible = pr > 0.004;
    form.visible = visible;

    // 各材质透明度随 presence 缩放；光强加上 pulse 的瞬间提亮。
    for (const [material, base, lit] of fadeMats) {
      if (material === coreMat) continue;
      if (material === trimMat || material === trimCoolMat || material === innerGlowMat || material === coreRingMat) {
        material.opacity = clamp01((base + (lit - base) * (pv * 0.35 + breath * 0.07)) * Math.pow(pr, 0.8));
      } else {
        material.opacity = clamp01((base + (lit - base) * (pv * 0.4 + breath * 0.02)) * Math.pow(pr, 0.9));
      }
    }
    coreMat.emissiveIntensity = 0.9 + breath * 0.14 + pv * 0.4;
    coreMat.opacity = pr; // 标准材质开启 transparent 以配合 presence 淡出
    coreMat.transparent = true;

    // 轻柔悬浮、微幅前倾。轮廓不做出攻击性的前扑。
    form.position.y = Math.sin(t * 0.8) * 0.045 + (1 - pr) * 0.22;
    form.rotation.y = Math.sin(t * 0.31) * 0.075;
    form.rotation.x = 0.025 + Math.sin(t * 0.53 + 0.5) * 0.018;
    form.scale.setScalar(0.94 + pr * 0.06);

    // 兜帽内的星光呼吸
    faceStar.rotation.y = t * 0.6;
    faceGlow.material.opacity = clamp01((0.24 + breath * 0.06 + pv * 0.08) * pr);
    faceGlow.scale.setScalar(0.42 + breath * 0.05 + pv * 0.08);
    faceDust.rotation.z = Math.sin(t * 0.5) * 0.22;
    faceDust.children.forEach((s, i) => { s.scale.setScalar(1 + 0.22 * Math.sin(t * 1.7 + i * 2.1)); });

    // 袖口与掌心的微光
    cuffs.forEach(({ cuff, palm, side }, i) => {
      palm.rotation.y = t * 0.5 * (i === 0 ? 1 : -1);
      palm.position.y = 1.06 + Math.sin(t * 0.9 + side) * 0.025;
      // 袖口的共享冷光线由 fadeMats 统一调制（不在此覆盖），只让掌心的星火随呼吸轻微明灭。
      palm.scale.set(0.66 + breath * 0.07, 1.1 + breath * 0.07, 0.56);
    });
    palmGlow.material.opacity = clamp01((0.13 + breath * 0.045 + pv * 0.07) * pr);
    palmGlow.scale.setScalar(0.46 + breath * 0.05 + pv * 0.07);

    // 胸口核心与太阳环
    coreRig.rotation.y = Math.sin(t * 0.45) * 0.32;
    chestCore.rotation.y = t * 0.28;
    coreRing.rotation.z = t * 0.22;
    coreRing.scale.setScalar(1 + breath * 0.04 + pv * 0.14);
    coreHalo.material.opacity = clamp01((0.16 + breath * 0.05 + pv * 0.12) * pr);
    coreHalo.scale.setScalar(0.5 + breath * 0.06 + pv * 0.14);
    coreRingMat.opacity = clamp01((0.18 + breath * 0.045 + pv * 0.08) * pr);

    // 飘带：各自在风里以不同相位轻摆，幅度随 presence 与 pulse 增大
    for (const rb of ribbons) {
      rb.pivot.rotation.x = rb.baseRx + Math.sin(t * 1.15 + rb.phase) * (0.075 + pv * 0.04);
      rb.pivot.rotation.z = rb.baseRz + Math.sin(t * 0.92 + rb.phase * 1.4) * (0.06 + pv * 0.03);
    }

    // 星轨星环与光尘
    orbitA.rotation.z = 0.2 + t * 0.2;
    orbitA.rotation.y = 0.22 + Math.sin(t * 0.37) * 0.18;
    orbitB.rotation.z = 0.34 - t * 0.16;
    orbitB.rotation.y = -0.55 + Math.sin(t * 0.3 + 1) * 0.2;
    orbitCoolMat.opacity = clamp01((0.145 + breath * 0.04 + pv * 0.06) * pr);
    orbitB.material.opacity = clamp01((0.105 + breath * 0.03 + pv * 0.055) * pr);
    dustRigA.rotation.y = t * 0.14 + 0.4;
    dustRigB.rotation.y = -t * 0.1 + 1.2;
    dustRigA.position.y = 1.08 + Math.sin(t * 0.65) * 0.055;
    dustRigB.position.y = 1.12 + Math.sin(t * 0.52 + 1.3) * 0.065;
    dustA.material.opacity = clamp01((0.3 + breath * 0.06 + pv * 0.08) * pr);
    dustB.material.opacity = clamp01((0.25 + breath * 0.05 + pv * 0.07) * pr);
    dustA.material.size = 0.075 + breath * 0.01;
    dustB.material.size = 0.065 + breath * 0.009;
    dustRigA.visible = visible;
    dustRigB.visible = visible;

    // 脚雾：随 presence 升起、随呼吸收放
    fogSprites.forEach(({ fog, size, base }, i) => {
      fog.material.opacity = clamp01((base + breath * 0.02 + pv * 0.02) * pr);
      const sx = size * (1.0 + pv * 0.2 + 0.05 * Math.sin(t * 0.6 + i));
      fog.scale.set(sx * 1.15, size * (0.44 + pv * 0.12 + 0.04 * breath), 1);
      fog.position.x += 0; // 位置保持静态；只做尺度与透明度呼吸
    });
    // 脉冲只在可见时推进（avoid 在 presence 淡出后仍残留活动环）
    if (visible) rings.update(dt, true);
    else for (const it of rings.items) { it.active = false; it.mesh.visible = false; }
  };

  const api = {
    group: root,
    setPresence: (value) => setPresence(value),
    pulse: () => pulse(),
    update: (dt, elapsed) => update(dt, elapsed),
    form, coreRig, chestCore, faceGlow,
    get presenceTarget() { return state.presenceTarget; },
    get presence() { return state.presence; },
  };
  root.userData.propType = 'wardenEcho';
  root.userData.bounds = { height: 2.1, sleeveWidth: 0.9, auraDiameter: 2.1 };
  update(0, 0);
  return api;
}

// ────────────────────────────── 9. 眠风雾障 · 可被风驱散的浓雾墙 ──────────────────────────────

// 雾的软噪声贴图用纯 DataTexture 程序化生成（不读取 DOM / 外部图片），模块级缓存，多堵雾墙共享。
const _fogTextures = new Map();
function fogValueNoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const h = (ix, iy) => { const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123; return s - Math.floor(s); };
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fogFbm(x, y, octaves = 4) {
  let val = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i += 1) { val += amp * fogValueNoise(x * freq, y * freq); norm += amp; amp *= 0.5; freq *= 2.03; }
  return val / norm;
}
/** 返回一张可平铺的冷雾云团 Alpha 贴图（128×128 RGBA，u/v 边缘渐隐以保证平铺接缝不可见）。 */
function getFogTexture(variant = 0) {
  const key = variant % 2;
  let tex = _fogTextures.get(key);
  if (tex) return tex;
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const seed = key === 0 ? 3.17 : 11.63;
  for (let y = 0; y < size; y += 1) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x += 1) {
      const u = x / (size - 1);
      // 用正弦扰动让噪声域轻微扭曲，云团不会呈规则网格感。
      // 大尺度的团云为主：低频 fbm + 较细一层 detail，避免细碎竖条和规则“刷痕”。
      const wx = u * 3.0 + 0.22 * Math.sin(v * TAU + seed) + seed;
      const wy = v * 2.5 + 0.18 * Math.sin(u * TAU + seed * 0.6) - seed * 0.4;
      const n = fogFbm(wx, wy, 4);
      const detail = fogFbm(wx * 2.0 + 5.1, wy * 1.9 - 2.4, 3);
      // 用不规则噪声侵蚀边缘，使云团轮廓自然参差，而不是圆角矩形。
      const dx = Math.min(u, 1 - u), dy = Math.min(v, 1 - v);
      const edgeNoise = fogFbm(wx * 1.45 + 11.3, wy * 1.45 + 4.7, 3);
      const edgeX = smooth(0.005, 0.25, dx + (edgeNoise - 0.5) * 0.2);
      const edgeY = smooth(0.005, 0.15, dy + (edgeNoise - 0.5) * 0.14);
      const billow = smooth(0.2, 0.6, n * (0.72 + 0.28 * detail));
      // 极淡的水平呼吸条带，只用来让云层有前后层次，不再出现规则纹理。
      const wisp = Math.pow(0.5 + 0.5 * Math.sin(v * 8 + Math.sin(u * 4.6 + seed) * 1.6 + seed * 2), 2) * smooth(0.36, 0.68, detail) * 0.08;
      const alpha = clamp01((billow * (0.86 + 0.16 * detail) + wisp) * edgeX * edgeY);
      const p = (y * size + x) * 4;
      // 冷青白，亮处略偏月光色。
      data[p] = Math.round(194 + detail * 32);
      data[p + 1] = Math.round(219 + detail * 22);
      data[p + 2] = Math.round(233 + detail * 14);
      data[p + 3] = Math.round(clamp01(alpha) * 255);
    }
  }
  tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.name = 'fog-noise-' + key;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  _fogTextures.set(key, tex);
  return tex;
}

/** 带 UV 平铺倍率的单位雾面几何（未缩放前为 1×1，位于 XY 平面、朝 +Z）。 */
function fogPlaneGeometry(repX, repY) {
  return sharedGeo('fog:plane:' + repX + ':' + repY, () => {
    const g = new THREE.PlaneGeometry(1, 1, 1, 1);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * repX, uv.getY(i) * repY);
    return g;
  });
}

/**
 * 横挡道路的浓雾墙：三层柔噪声云雾平面 + 多层冷青雾团 Sprite + 少量暖金风纹与风尘。
 * 未清除时浓密、自具体积，读成无法穿行的障碍；setCleared(true) 后约 1.8s 内平滑散开。
 * width 沿 X（±width/2），从 y=0 升到 height，雾团厚度沿 ±Z 约 depth。根 group 位于 position。
 */
export function createFogCurtain(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const position = readVec(opts.position, [0, 0, 0]);
  const width = clamp(nf(opts.width, 12), 1.5, 80);
  const height = clamp(nf(opts.height, 7), 1.2, 40);
  const depth = clamp(nf(opts.depth, 1.2), 0.1, 10);
  const seed = 5500 + Math.round(width * 17 + height * 31 + depth * 7);

  const root = new THREE.Group();
  root.name = 'prop-fog-curtain';
  root.position.copy(position);
  const content = new THREE.Group();
  content.name = 'fog-curtain-content';
  root.add(content);

  // —— 三层云雾平面（NormalBlending，提供主要遮挡体积；depthWrite:false 以防排序遮挡）——
  const repX = 1; // 整幅云纹拉伸，避免重复片段的竖直接缝；雾团 Sprite 负责打散轮廓。
  const planeGeo = fogPlaneGeometry(repX, 1);
  const makeFogPlane = (texIdx, color, opacity, z, order, repStretch = 1) => {
    const mat = new THREE.MeshBasicMaterial({
      map: getFogTexture(texIdx), color, transparent: true, opacity, depthWrite: false,
      blending: THREE.NormalBlending, side: THREE.DoubleSide, fog: false, toneMapped: true,
    });
    mat.name = 'fog-plane-' + order;
    const mesh = new THREE.Mesh(planeGeo, mat);
    mesh.name = 'fog-sheet-' + order;
    mesh.position.set(0, height * 0.5, z);
    mesh.scale.set(width * repStretch, height, 1);
    mesh.renderOrder = order;
    content.add(mesh);
    return { mesh, mat, baseOpacity: opacity, baseX: 0, drift: (texIdx === 0 ? 1 : -1) * width * 0.012, phase: order * 1.7 };
  };
  const planes = [
    makeFogPlane(0, 0x8ba9c0, 0.74, -depth * 0.32, 2.0, 1.035),
    makeFogPlane(1, 0xbfd8e3, 0.78, 0.0, 2.1, 1.0),
    makeFogPlane(0, 0xdbe8ee, 0.46, depth * 0.34, 2.2, 1.025),
  ];

  // —— 浓密雾团 Sprite：三组共享 SpriteMaterial；用冷色、亮色与少量加法发光雾叠出体积 ——
  const spriteGroups = [
    { color: 0x7fa6c0, opacity: 0.3, blending: THREE.NormalBlending, base: 0.3, count: 0, items: [] },
    { color: 0xc7e2ec, opacity: 0.26, blending: THREE.NormalBlending, base: 0.26, count: 0, items: [] },
    { color: 0xa9e1ee, opacity: 0.085, blending: THREE.AdditiveBlending, base: 0.085, count: 0, items: [] },
  ];
  for (const grp of spriteGroups) {
    grp.material = new THREE.SpriteMaterial({
      map: getGlowTexture(), color: grp.color, transparent: true, opacity: grp.opacity,
      blending: grp.blending, depthWrite: false, depthTest: true, fog: false, toneMapped: false,
    });
    grp.material.name = 'fog-sprite-group';
  }
  const rng = seededRandom(seed);
  const spriteCount = clamp(Math.round(38 + (width * height) / 3.5), 44, 78);
  const sprites = [];
  for (let i = 0; i < spriteCount; i += 1) {
    const gi = i % 3 === 2 ? 2 : (rng() > 0.45 ? 0 : 1);
    const grp = spriteGroups[gi];
    const sprite = new THREE.Sprite(grp.material);
    const sx = width * (0.2 + rng() * 0.21) * (gi === 2 ? 0.68 : 1);
    const sy = height * (0.3 + rng() * 0.24) * (gi === 2 ? 0.68 : 1);
    // 每四团就有一团专门“长”到顶部或两侧，打破平面层的矩形边界，形成蓬松云冠与参差侧缘。
    const edgePlume = i % 4 === 0;
    let baseX, baseY;
    if (edgePlume && rng() < 0.58) {
      baseX = (rng() * 2 - 1) * width * 0.41;
      baseY = height * (0.63 + rng() * 0.13);
    } else if (edgePlume) {
      baseX = (rng() < 0.5 ? -1 : 1) * width * (0.33 + rng() * 0.11);
      baseY = height * (0.24 + rng() * 0.46);
    } else {
      const low = rng() < 0.25;
      baseX = (rng() * 2 - 1) * width * 0.41;
      baseY = height * (low ? 0.1 + rng() * 0.11 : 0.14 + rng() * 0.52);
    }
    const zLayer = (rng() * 2 - 1) * depth * 0.36 + (gi === 2 ? depth * 0.28 : 0);
    sprite.position.set(baseX, baseY, zLayer);
    sprite.scale.set(sx, sy, 1);
    sprite.renderOrder = 2.35 + gi * 0.02;
    content.add(sprite);
    const item = { sprite, baseX, baseY, baseZ: zLayer, sx, sy, phase: rng() * TAU, speed: 0.16 + rng() * 0.26, driftX: (0.018 + rng() * 0.025) * width, rise: (0.045 + rng() * 0.09) * height };
    sprites.push(item);
    grp.items.push(item);
    grp.count += 1;
  }

  // —— 暖金风纹：几笔横向游丝与两枚风涡，纤细、克制地点出风向 ——
  const goldMat = additiveMat(0xffc978, 0.32);
  goldMat.name = 'fog-gold-wind-ink';
  const goldParts = [];
  const goldBase = 0.32;
  const addGoldTube = (pts, radius, tubular = 40) => {
    goldParts.push(curveTube(pts, radius, tubular, 4));
  };
  // 三笔横向游丝（在中部穿过，略带上下起伏与前后错落）
  for (let k = 0; k < 3; k += 1) {
    const pts = [];
    const base = 0.38 + k * 0.13;
    const startX = -width * (0.38 - k * 0.035), endX = width * (0.4 - k * 0.03);
    for (let j = 0; j <= 9; j += 1) {
      const t = j / 9;
      pts.push([
        startX + (endX - startX) * t,
        height * (base + 0.06 * Math.sin(t * Math.PI * (2.0 + k * 0.55) + k * 1.4)),
        depth * (0.4 + 0.04 * Math.sin(t * Math.PI * 3 + k)),
      ]);
    }
    addGoldTube(pts, 0.018 + k * 0.003, 52);
  }
  // 两枚小风涡：左侧与右上，旋臂内收
  for (const [cx, cy, scale, dir] of [[-width * 0.19, height * 0.56, 0.46, 1], [width * 0.23, height * 0.31, 0.33, -1]]) {
    const pts = [];
    const turns = TAU * 1.75;
    for (let j = 0; j <= 26; j += 1) {
      const t = j / 26;
      const a = t * turns * dir + 0.4;
      const r = scale * (1 - Math.pow(t, 0.82) * 0.92);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.66 * (height / 7), depth * 0.43 + 0.025 * Math.sin(t * Math.PI)]);
    }
    addGoldTube(pts, 0.017, 48);
  }
  const goldMesh = new THREE.Mesh(mergedGeometry(goldParts.map((g) => [g])), goldMat);
  for (const g of goldParts) g.dispose();
  goldMesh.name = 'fog-gold-wind-ink';
  goldMesh.renderOrder = 2.6;
  content.add(goldMesh);
  const goldRig = goldMesh; // 直接用 Mesh 做淡出位移

  // —— 金色风尘：少量小光点被风带着穿过雾壁 —
  const dustRng = seededRandom(seed + 91);
  const dustCount = clamp(Math.round(10 + width * 0.75), 12, 28);
  const dustPos = new Float32Array(dustCount * 3);
  const dustBase = [];
  for (let i = 0; i < dustCount; i += 1) {
    const x = (dustRng() * 2 - 1) * width * 0.45;
    const y = (0.16 + dustRng() * 0.68) * height;
    const z = depth * (0.36 + dustRng() * 0.14);
    dustPos[i * 3] = x; dustPos[i * 3 + 1] = y; dustPos[i * 3 + 2] = z;
    dustBase.push(x, y, z);
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    map: getGlowTexture(), color: 0xffd59a, size: clamp(height * 0.019, 0.07, 0.2), transparent: true, opacity: 0.4,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false, toneMapped: false,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.name = 'fog-gold-dust';
  dust.frustumCulled = false;
  dust.renderOrder = 2.7;
  content.add(dust);
  const dustBaseOpacity = 0.4;

  // —— 状态与动画 ——
  const state = { clearTarget: false, progress: 0, time: 0, opacity: 1 };
  const CLEAR_SECONDS = 1.8;

  const setCleared = (value) => {
    const next = Boolean(value);
    if (next === state.clearTarget) return api; // 幂等：重复调用不重启计时
    state.clearTarget = next;
    if (!next) {
      // 重新凝聚：下一次 update 立即让雾回场，并恢复可见性。
      state.progress = 0;
      state.opacity = 1;
      content.visible = true;
    }
    return api;
  };

  const update = (dtRaw, elapsedRaw) => {
    const dt = safeDt(dtRaw);
    state.time += dt;
    const t = useElapsed(elapsedRaw, state.time);
    // 淡出恰好用 CLEAR_SECONDS（1.8s，按累计安全 dt 推进）；恢复则用 0.55s 较快回场。
    if (state.clearTarget) state.progress = Math.min(1, state.progress + dt / CLEAR_SECONDS);
    else state.progress = Math.max(0, state.progress - dt / 0.55);
    const p = state.progress;
    const fade = 1 - smooth(0, 1, p); // 1 → 0，平滑散开
    state.opacity = clamp01(fade);
    const a = state.opacity;
    const breath = 0.5 + 0.5 * Math.sin(t * 0.9);

    // 平面雾：轻微前后/水平漂移与透明度呼吸；随消散整体向上浮升并变薄。
    for (let i = 0; i < planes.length; i += 1) {
      const pl = planes[i];
      pl.mesh.position.x = pl.baseX + Math.sin(t * 0.23 + pl.phase) * pl.drift;
      pl.mesh.position.y = height * 0.5 + p * height * (0.08 + i * 0.035);
      pl.mat.opacity = clamp01(pl.baseOpacity * fade * (0.9 + 0.1 * Math.sin(t * 0.62 + i * 1.9)));
      pl.mesh.scale.set(width * (i === 0 ? 1.035 : i === 2 ? 1.02 : 1.0) * (1 + p * 0.045), height * (1 - p * 0.035), 1);
    }
    // 雾团：各自轻飘，越到消散后段越向上、向两侧散开。
    for (const item of sprites) {
      const sway = Math.sin(t * item.speed + item.phase);
      const lift = Math.sin(t * item.speed * 0.63 + item.phase * 1.7);
      item.sprite.position.x = item.baseX + sway * item.driftX + Math.sign(item.baseX || 1) * p * width * 0.035;
      item.sprite.position.y = item.baseY + lift * height * 0.022 + p * item.rise;
      item.sprite.position.z = item.baseZ + Math.cos(t * item.speed * 0.8 + item.phase) * depth * 0.04;
      item.sprite.scale.set(item.sx * (1 + breath * 0.035 + p * 0.12), item.sy * (1 + breath * 0.045 + p * 0.1), 1);
    }
    for (let i = 0; i < spriteGroups.length; i += 1) {
      const grp = spriteGroups[i];
      grp.material.opacity = clamp01(grp.base * Math.pow(fade, 1.15) * (0.9 + 0.1 * Math.sin(t * 0.7 + i * 1.3 + 0.4)));
    }
    // 金纹与金尘：在雾中若隐若现，随雾一同淡去。
    goldMat.opacity = clamp01(goldBase * Math.pow(fade, 1.25) * (0.78 + 0.22 * Math.sin(t * 0.8)));
    goldRig.position.y = p * height * 0.13 + Math.sin(t * 0.45) * height * 0.004;
    goldRig.position.x = Math.sin(t * 0.31) * width * 0.012;
    dustMat.opacity = clamp01(dustBaseOpacity * Math.pow(fade, 1.5) * (0.8 + 0.2 * Math.sin(t * 1.0)));
    const dpos = dustGeo.getAttribute('position');
    for (let i = 0; i < dustCount; i += 1) {
      const bx = dustBase[i * 3], by = dustBase[i * 3 + 1], bz = dustBase[i * 3 + 2];
      const phase = i * 1.91;
      dpos.setXYZ(i,
        bx + Math.sin(t * 0.42 + phase) * width * 0.012 + Math.cos(t * 0.27 + phase * 1.3) * width * 0.008 + p * width * 0.015,
        by + Math.sin(t * 0.55 + phase) * height * 0.016 + p * height * 0.07 * (0.5 + (i % 5) * 0.12),
        bz + Math.sin(t * 0.48 + phase * 1.7) * depth * 0.04);
    }
    dpos.needsUpdate = true;

    // 完全消散后隐藏内部对象（保留根 group 可见与后续 setCleared(false) 恢复能力）。
    content.visible = a > 0.001;
    if (!content.visible) state.opacity = 0;
  };

  const api = {
    group: root,
    setCleared: (value) => setCleared(value),
    update: (dt, elapsed) => update(dt, elapsed),
    /** 视觉上是否已完全消散（目标已清除且进度走满）。setCleared(true) 后约 1.8s 变为 true。 */
    get cleared() { return state.clearTarget && state.progress >= 0.999; },
    /** 当前整体不透明度倍率（1 = 未清除，0 = 完全消散）。 */
    get opacity() { return state.opacity; },
    /** 目标状态是否已设为清除（用于世界逻辑在动画开始时即更新）。 */
    get clearTarget() { return state.clearTarget; },
    get progress() { return state.progress; },
    width, height, depth,
  };
  root.userData.propType = 'fogCurtain';
  root.userData.bounds = { width, height, depth };
  root.userData.opacity = 1;
  update(0, 0);
  return api;
}

// ────────────────────────────── 10. 可选：环境光尘 ──────────────────────────────

/**
 * 在给定区域内缓慢浮动的环境光尘（单个 Points，低开销）。
 * area 可为数字（半边长概略）或 [width, height, depth] 或 {width,height,depth}；粒子分布在 x/z∈[-w/2,w/2]、y∈[0,h]。
 * 返回 { group, points, update, setOpacity }；默认基座在 group.position（缺省原点）。
 */
export function createAmbientMotes(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const position = readVec(opts.position, [0, 0, 0]);
  const count = clamp(Math.round(nf(opts.count, 48)), 1, 400);
  const colorIn = readColor(opts.color, 0xffd79a);
  let aw = 12, ah = 6, ad = 12;
  const rawArea = opts.area;
  if (typeof rawArea === 'number') { const v = clamp(nf(rawArea, 6), 0.2, 400); aw = v * 2; ah = v; ad = v * 2; }
  else if (Array.isArray(rawArea) || ArrayBuffer.isView(rawArea)) {
    aw = clamp(nf(rawArea[0], 12), 0.2, 400); ah = clamp(nf(rawArea[1], 6), 0.2, 200); ad = clamp(nf(rawArea[2], aw), 0.2, 400);
  } else if (rawArea && typeof rawArea === 'object') {
    aw = clamp(nf(rawArea.width, 12), 0.2, 400); ah = clamp(nf(rawArea.height, 6), 0.2, 200); ad = clamp(nf(rawArea.depth, aw), 0.2, 400);
  }
  const baseSize = clamp(nf(opts.size, 0.12), 0.01, 2);
  const baseOpacity = clamp01(nf(opts.opacity, 0.6));
  const speed = clamp(nf(opts.speed, 1), 0.05, 8);
  const rng = seededRandom(nf(opts.seed, 9107));

  const root = new THREE.Group();
  root.name = 'prop-ambient-motes';
  root.position.copy(position);

  const base = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    base[i * 3] = (rng() - 0.5) * aw;
    base[i * 3 + 1] = rng() * ah;
    base[i * 3 + 2] = (rng() - 0.5) * ad;
    phases[i] = rng() * TAU;
    positions[i * 3] = base[i * 3];
    positions[i * 3 + 1] = base[i * 3 + 1];
    positions[i * 3 + 2] = base[i * 3 + 2];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    map: getGlowTexture(), color: colorIn, size: baseSize, transparent: true, opacity: baseOpacity,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false, toneMapped: false,
  });
  material.name = 'ambient-motes';
  const points = new THREE.Points(geo, material);
  points.name = 'ambient-motes-points';
  points.frustumCulled = false;
  points.renderOrder = 6;
  root.add(points);

  const state = { opacityTarget: baseOpacity, opacity: baseOpacity, time: 0 };
  const update = (dtRaw, elapsedRaw) => {
    const dt = safeDt(dtRaw);
    state.time += dt;
    const t = nf(elapsedRaw, state.time) * speed;
    const pos = geo.getAttribute('position');
    for (let i = 0; i < count; i += 1) {
      const ph = phases[i];
      const bx = base[i * 3], by = base[i * 3 + 1], bz = base[i * 3 + 2];
      const sway = Math.sin(t * 0.32 + ph) * Math.min(0.65, aw * 0.03);
      const lift = Math.sin(t * 0.42 + ph * 1.7) * Math.min(0.45, ah * 0.055) + Math.sin(t * 0.17 + ph * 0.6) * ah * 0.025;
      pos.setXYZ(i, bx + sway, by + lift, bz + Math.cos(t * 0.26 + ph * 1.2) * Math.min(0.55, ad * 0.03));
    }
    pos.needsUpdate = true;
    state.opacity = damp(state.opacity, state.opacityTarget, 2.2, dt);
    material.opacity = clamp01(state.opacity * (0.86 + 0.14 * Math.sin(t * 1.2)));
    material.size = baseSize * (0.94 + 0.08 * Math.sin(t * 0.9 + 0.5));
  };
  const setOpacity = (value) => { state.opacityTarget = clamp01(nf(value, 0)); return api; };
  const api = {
    group: root, points, update, setOpacity,
    get opacity() { return state.opacity; },
    get opacityTarget() { return state.opacityTarget; },
    count, get area() { return { width: aw, height: ah, depth: ad }; },
  };
  root.userData.propType = 'ambientMotes';
  update(0, 0);
  return api;
}