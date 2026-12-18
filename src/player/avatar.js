import * as THREE from 'three';
import { makeGlowSprite } from '../world/visual-utils.js';

const TAU = Math.PI * 2;
const { clamp, lerp } = THREE.MathUtils;
const UP = new THREE.Vector3(0, 1, 0);
const WING_FOLDED = -1.32; // 光羽收拢时垂向身后的角度（弧度）
const EMBER_LIGHT_BASE = 2.4; // 胸火点光基准：柔和衰减，既照亮脚下又不把衣襟与脸照成白块

function damp(current, target, lambda, dt) {
  if (dt <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function dampAngle(current, target, lambda, dt) {
  let delta = target - current;
  delta = Math.atan2(Math.sin(delta), Math.cos(delta));
  return current + delta * (1 - Math.exp(-lambda * dt));
}

function smooth01(t) {
  const k = clamp(t, 0, 1);
  return k * k * (3 - 2 * k);
}

function easeOutCubic(k) {
  const t = 1 - clamp(k, 0, 1);
  return 1 - t * t * t;
}

// ────────────────────────────── 颜色与程序化几何工具 ──────────────────────────────
// 所有实体材质共享顶点色管线：同一材质可以画出靛青到暮紫的渐染，而不必堆更多材质。
const _rampTmp = new THREE.Color();
function ramp(stops, t, out = new THREE.Color()) {
  const k = clamp(t, 0, 1);
  if (k <= stops[0][0]) return out.set(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    if (k <= stops[i][0]) {
      const a = stops[i - 1];
      const b = stops[i];
      const f = (k - a[0]) / Math.max(1e-6, b[0] - a[0]);
      out.set(a[1]);
      _rampTmp.set(b[1]);
      return out.lerp(_rampTmp, f);
    }
  }
  return out.set(stops[stops.length - 1][1]);
}

function sampleStops(stops, t) {
  const k = clamp(t, 0, 1);
  if (k <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (k <= stops[i][0]) {
      const a = stops[i - 1];
      const b = stops[i];
      return lerp(a[1], b[1], (k - a[0]) / Math.max(1e-6, b[0] - a[0]));
    }
  }
  return stops[stops.length - 1][1];
}

function paint(geo, color) {
  const pos = geo.attributes.position;
  const arr = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    if (typeof color === 'function') {
      const c = color(pos.getX(i), pos.getY(i), pos.getZ(i), i);
      if (c && c.isColor) tmp.copy(c); else tmp.set(c ?? 0xffffff);
    } else if (color && color.isColor) tmp.copy(color); else tmp.set(color ?? 0xffffff);
    arr[i * 3] = tmp.r; arr[i * 3 + 1] = tmp.g; arr[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function paintAlpha(geo, r, g, b, a) {
  const pos = geo.attributes.position;
  const arr = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    arr[i * 4] = r; arr[i * 4 + 1] = g; arr[i * 4 + 2] = b; arr[i * 4 + 3] = a;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 4));
  return geo;
}

function paintRamp(geo, stops, axis = 'y', from = null, to = null) {
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const min = from ?? (axis === 'x' ? bb.min.x : axis === 'y' ? bb.min.y : bb.min.z);
  const max = to ?? (axis === 'x' ? bb.max.x : axis === 'y' ? bb.max.y : bb.max.z);
  const span = Math.max(1e-6, max - min);
  const tmp = new THREE.Color();
  return paint(geo, (x, y, z) => {
    const v = axis === 'x' ? x : axis === 'y' ? y : z;
    return ramp(stops, (v - min) / span, tmp);
  });
}

function taper(a, b, r0, r1, sides = 6, openEnded = false) {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(r1, r0, len, sides, 1, openEnded);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  geo.translate((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5);
  return geo;
}

function lathe(profile, segments = 10, zScale = 1, phiStart = 0, phiLength = TAU) {
  const pts = profile.map(([y, r]) => new THREE.Vector2(Math.max(0.0001, r), y));
  const geo = new THREE.LatheGeometry(pts, segments, phiStart, phiLength);
  geo.scale(1, 1, zScale);
  return geo;
}

function ellipsoid(rx, ry, rz, x, y, z, wSeg = 10, hSeg = 7) {
  const geo = new THREE.SphereGeometry(1, wSeg, hSeg);
  geo.scale(rx, ry, rz);
  geo.translate(x, y, z);
  return geo;
}

/** 立体星芒：在 XY 平面、正面朝 +Z，前后双锥的立体四芒星。 */
function starSolid(points = 4, outer = 1, inner = 0.3, depth = 0.02) {
  const outline = [];
  for (let i = 0; i < points * 2; i++) {
    const a = (i / (points * 2)) * TAU + Math.PI / 2;
    const r = i % 2 === 0 ? outer : inner;
    outline.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  const pos = [];
  const hz = depth * 0.5;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i];
    const q = outline[(i + 1) % outline.length];
    pos.push(0, 0, hz, p[0], p[1], 0, q[0], q[1], 0);
    pos.push(0, 0, -hz, q[0], q[1], 0, p[0], p[1], 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/** 参数化双面布片：u 自上而下，v 横向环绕；直接写入顶点色。 */
function makeCloth(cols, rows, point, color) {
  const positions = [];
  const colors = [];
  const indices = [];
  const tmp = new THREE.Color();
  for (let i = 0; i <= rows; i++) {
    const u = i / rows;
    for (let j = 0; j <= cols; j++) {
      const v = j / cols;
      const p = point(u, v);
      positions.push(p[0], p[1], p[2]);
      const c = color(u, v, p);
      if (c && c.isColor) tmp.copy(c); else tmp.set(c ?? 0xffffff);
      colors.push(tmp.r, tmp.g, tmp.b);
    }
  }
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** 按材质把若干带顶点色的小几何合并成一个网格，显著压低展示时的 draw call。 */
function mergeParts(parts, withAlpha = false) {
  const flat = [];
  let total = 0;
  for (let geo of parts) {
    if (geo.index) {
      const ni = geo.toNonIndexed();
      geo.dispose();
      geo = ni;
    }
    if (!geo.attributes.normal) geo.computeVertexNormals();
    flat.push(geo);
    total += geo.attributes.position.count;
  }
  const posArr = new Float32Array(total * 3);
  const norArr = new Float32Array(total * 3);
  const colArr = new Float32Array(total * (withAlpha ? 4 : 3));
  let v = 0;
  for (const geo of flat) {
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    const c = geo.attributes.color;
    const count = p.count;
    for (let i = 0; i < count; i++) {
      const o = v + i;
      posArr[o * 3] = p.getX(i); posArr[o * 3 + 1] = p.getY(i); posArr[o * 3 + 2] = p.getZ(i);
      norArr[o * 3] = n.getX(i); norArr[o * 3 + 1] = n.getY(i); norArr[o * 3 + 2] = n.getZ(i);
      if (withAlpha) {
        colArr[o * 4] = c ? c.getX(i) : 1;
        colArr[o * 4 + 1] = c ? c.getY(i) : 1;
        colArr[o * 4 + 2] = c ? c.getZ(i) : 1;
        colArr[o * 4 + 3] = c ? (c.itemSize === 4 ? c.getW(i) : 1) : 1;
      } else {
        colArr[o * 3] = c ? c.getX(i) : 1;
        colArr[o * 3 + 1] = c ? c.getY(i) : 1;
        colArr[o * 3 + 2] = c ? c.getZ(i) : 1;
      }
    }
    v += count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norArr, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colArr, withAlpha ? 4 : 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

class GeoBucket {
  constructor(material) {
    this.material = material;
    this.parts = [];
  }
  add(geo) {
    this.parts.push(geo);
    return this;
  }
  build(name) {
    if (!this.parts.length) return null;
    const mesh = new THREE.Mesh(mergeParts(this.parts), this.material);
    mesh.name = name;
    this.parts = [];
    return mesh;
  }
}

// ────────────────────────────── 斗篷 / 披肩参数 ──────────────────────────────
const CLOAK_TOP_Y = 0.965;
const CLOAK_OPEN = 0.42;
const MANTLE_OPEN = 0.30;

const CLOAK_RAMP = [[0, 0x26326e], [0.28, 0x33428c], [0.52, 0x444d9e], [0.76, 0x6252a6], [1, 0x8a66b0]];
const INNER_RAMP = [[0, 0x2e2850], [0.40, 0x46355b], [0.75, 0x6a405c], [1, 0x955a63]];
const MANTLE_RAMP = [[0, 0x28336f], [0.45, 0x3d4993], [0.82, 0x5553a7], [1, 0x7060b2]];
const HOOD_RAMP = [[0, 0x232c66], [0.45, 0x334086], [0.80, 0x42509c], [1, 0x5761ac]];

function cloakTheta0(u) { return CLOAK_OPEN + 0.09 * smooth01(u); }

function cloakHemY(front) {
  const a = smooth01((front - 0.45) / 0.95);
  const b = smooth01((front - 1.40) / 1.35);
  let y = lerp(lerp(0.635, 0.45, a), 0.292, b);
  const notch = smooth01((front - 2.50) / 0.64);
  y += 0.150 * notch; // 后中燕尾开衩
  y += 0.010 * Math.cos(front * 6.0) * (1 - notch);
  return y;
}

function cloakHemR(front) {
  const a = smooth01((front - 0.45) / 0.95);
  const b = smooth01((front - 1.40) / 1.35);
  return lerp(lerp(0.275, 0.36, a), 0.392, b);
}

function cloakPoint(u, v) {
  const th0 = cloakTheta0(u);
  const theta = th0 + v * (TAU - 2 * th0);
  const front = Math.min(theta, TAU - theta);
  const yBot = cloakHemY(front);
  const rBot = cloakHemR(front);
  const y = CLOAK_TOP_Y + (yBot - CLOAK_TOP_Y) * Math.pow(u, 1.02);
  const r = 0.232 + (rBot - 0.232) * Math.pow(u, 0.8) + 0.022 * Math.sin(Math.PI * u) + 0.010 * Math.sin(Math.PI * u) * Math.cos(theta * 6) * (1 - 0.4 * u);
  return [r * Math.sin(theta), y, r * Math.cos(theta)];
}

const INNER_HALF = 1.24;
function innerPoint(u, v) {
  const theta = Math.PI - INNER_HALF + v * 2 * INNER_HALF;
  const front = Math.min(theta, TAU - theta);
  const yBot = cloakHemY(front) - 0.072 + 0.010 * smooth01((front - 2.7) / 0.44);
  const rBot = cloakHemR(front) - 0.034;
  const y = CLOAK_TOP_Y + (yBot - CLOAK_TOP_Y) * Math.pow(u, 1.02);
  const r = 0.212 + (rBot - 0.212) * Math.pow(u, 0.8) + 0.020 * Math.sin(Math.PI * u);
  return [r * Math.sin(theta), y, r * Math.cos(theta)];
}

function mantlePoint(u, v) {
  const theta = MANTLE_OPEN + v * (TAU - 2 * MANTLE_OPEN);
  const front = Math.min(theta, TAU - theta);
  const spread = smooth01(front / 1.25);
  const petal = smooth01(front / 0.7);
  let yBot = lerp(0.952, 0.862, spread);
  yBot += 0.016 * Math.cos(theta * 5) * petal;
  yBot -= 0.016 * smooth01((front - 2.1) / 0.9);
  const rBot = lerp(0.243, 0.352, spread) + 0.012 * Math.cos(theta * 5) * petal;
  const y = 1.075 + (yBot - 1.075) * Math.pow(u, 0.95) + 0.012 * Math.sin(Math.PI * u);
  const r = 0.148 + (rBot - 0.148) * Math.pow(u, 0.78) + 0.020 * Math.sin(Math.PI * u) - 0.008 * Math.sin(Math.PI * u) * Math.cos(theta * 5);
  return [r * Math.sin(theta), y, r * Math.cos(theta)];
}

// ────────────────────────────── 光羽 / 翼膜 / 光星几何 ──────────────────────────────
const FEATHER_PALETTES = [
  { // 0 外层长飞羽：暮金 → 暖杏，下缘偏橙、更通透
    shaft: [[0, 0xffa94c], [0.45, 0xffbd62], [1, 0xffdf96]],
    upper: [[0, 0xff933c], [0.5, 0xffb255], [1, 0xffc978]],
    lower: [[0, 0xd56626], [0.5, 0xf58433], [1, 0xffaa58]],
    aShaft: [0.64, 0.88, 0.96], aUpper: [0.32, 0.54, 0.84], aLower: [0.14, 0.26, 0.56],
  },
  { // 1 中层亮金羽
    shaft: [[0, 0xffbd6a], [0.45, 0xffd187], [1, 0xffe9b8]],
    upper: [[0, 0xffa94f], [0.5, 0xffc172], [1, 0xffd999]],
    lower: [[0, 0xdf8038], [0.5, 0xff9c47], [1, 0xffc57c]],
    aShaft: [0.64, 0.88, 0.96], aUpper: [0.30, 0.54, 0.84], aLower: [0.14, 0.26, 0.54],
  },
  { // 2 内层象牙短羽：星白带淡桃
    shaft: [[0, 0xffc98c], [0.45, 0xffdeb0], [1, 0xfff0d2]],
    upper: [[0, 0xffbb77], [0.5, 0xffd396], [1, 0xffe7bd]],
    lower: [[0, 0xe89356], [0.5, 0xffae72], [1, 0xffd099]],
    aShaft: [0.68, 0.90, 0.96], aUpper: [0.36, 0.60, 0.88], aLower: [0.18, 0.32, 0.64],
  },
];

const FEATHER_PROFILE = [0.18, 0.62, 0.92, 1.0, 0.76, 0.38];

function alphaAt(a, t) {
  if (t < 0.5) return lerp(a[0], a[1], t * 2);
  return lerp(a[1], a[2], (t - 0.5) * 2);
}

/** 一根三列羽片：下缘、羽轴、上缘。羽轴最亮，下缘偏橙且通透，形成低多边形光羽的折面层次。 */
function makeFeatherGeometry(spec) {
  const { length, width, bend = 0, kind = 0 } = spec;
  const palette = FEATHER_PALETTES[kind] || FEATHER_PALETTES[0];
  const rows = FEATHER_PROFILE.length;
  const positions = [];
  const colors = [];
  const indices = [];
  const tmp = new THREE.Color();
  const addVertex = (x, y, z, layer, t) => {
    positions.push(x, y, z);
    const stops = layer === 0 ? palette.shaft : layer === 1 ? palette.upper : palette.lower;
    const al = layer === 0 ? palette.aShaft : layer === 1 ? palette.aUpper : palette.aLower;
    ramp(stops, t, tmp);
    colors.push(tmp.r, tmp.g, tmp.b, alphaAt(al, t));
    return positions.length / 3 - 1;
  };
  for (let i = 0; i < rows; i++) {
    const t = i / rows;
    const hw = width * FEATHER_PROFILE[i];
    const cx = t * length;
    const cy = bend * length * t * t;
    const cz = 0.006 * Math.sin(t * Math.PI) - 0.010 * t * t;
    addVertex(cx - 0.004, cy - hw, cz - 0.012 - 0.008 * t, 2, t);
    addVertex(cx, cy, cz + 0.008, 0, t);
    addVertex(cx - 0.008, cy + hw, cz - 0.012 - 0.006 * t, 1, t);
  }
  const tip = addVertex(length, bend * length * 1.06, -0.014, 0, 1);
  for (let i = 0; i < rows - 1; i++) {
    const a = i * 3;
    const b = (i + 1) * 3;
    indices.push(a, a + 1, b, b, a + 1, b + 1);
    indices.push(a + 1, a + 2, b + 1, b + 1, a + 2, b + 2);
  }
  const last = (rows - 1) * 3;
  indices.push(last, last + 1, tip, last + 1, last + 2, tip);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geo.setIndex(indices);
  return geo;
}

/** 翼根后方的扇形柔光膜（RGBA 顶点色，Additive）。 */
function makeWingHaloGeometry() {
  const root = [0.03, 0.02];
  const edge = [[0.02, 0.10], [0.26, 0.36], [0.62, 0.62], [0.93, 0.76], [1.03, 0.58], [0.92, 0.34], [0.76, 0.12], [0.54, -0.08], [0.30, -0.22], [0.06, -0.10]];
  const pos = [], col = [];
  const push = (x, y, a) => { pos.push(x, y, 0.018); col.push(1.0, 0.62, 0.28, a); };
  for (let i = 0; i < edge.length; i++) {
    const a = edge[i];
    const b = edge[(i + 1) % edge.length];
    push(root[0], root[1], 0.12);
    push(a[0], a[1], 0.016);
    push(b[0], b[1], 0.016);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  return geo;
}

/** 翼根的小光星（RGBA 星芒，NormalBlending 光羽材质）。 */
function makeWingStarGeometry(outer = 0.082, inner = 0.027) {
  const pos = [], col = [];
  const n = 8;
  const pt = (i) => {
    const a = (i / n) * TAU + Math.PI / 4;
    const r = i % 2 === 0 ? outer : inner;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  const push = (x, y, r, g, b, a) => { pos.push(x, y, 0); col.push(r, g, b, a); };
  for (let i = 0; i < n; i++) {
    const p = pt(i), q = pt((i + 1) % n);
    push(0, 0, 1.0, 0.90, 0.68, 0.92);
    push(p[0], p[1], 1.0, 0.72, 0.38, 0.42);
    push(q[0], q[1], 1.0, 0.72, 0.38, 0.42);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  return geo;
}

// 每侧 9 片光羽：3 片外翼长飞羽 + 3 片中翼 + 3 片内羽，从下缘到上缘形成扇形。角度单位为度。
const WING_SPECS = [
  { deg: 44, length: 1.06, width: 0.118, bend: 0.10, sweep: 0.26, tilt: 0.04, z: -0.006, delay: 0.00, kind: 0, rootX: 0.02, rootY: 0.03 },
  { deg: 32, length: 0.94, width: 0.122, bend: 0.075, sweep: 0.22, tilt: 0.02, z: -0.016, delay: 0.06, kind: 0, rootX: 0.01, rootY: 0.01 },
  { deg: 19, length: 0.81, width: 0.118, bend: 0.05, sweep: 0.18, tilt: 0.0, z: -0.026, delay: 0.12, kind: 0, rootX: 0.0, rootY: -0.01 },
  { deg: 6, length: 0.70, width: 0.112, bend: 0.03, sweep: 0.16, tilt: -0.04, z: -0.040, delay: 0.20, kind: 1, rootX: 0.03, rootY: 0.0 },
  { deg: -8, length: 0.61, width: 0.102, bend: 0.0, sweep: 0.135, tilt: -0.06, z: -0.050, delay: 0.27, kind: 1, rootX: 0.03, rootY: -0.015 },
  { deg: -22, length: 0.52, width: 0.094, bend: -0.025, sweep: 0.11, tilt: -0.08, z: -0.058, delay: 0.34, kind: 1, rootX: 0.035, rootY: -0.03 },
  { deg: -36, length: 0.43, width: 0.084, bend: -0.035, sweep: 0.10, tilt: -0.10, z: -0.066, delay: 0.42, kind: 2, rootX: 0.05, rootY: -0.035 },
  { deg: -51, length: 0.35, width: 0.074, bend: -0.045, sweep: 0.085, tilt: -0.12, z: -0.072, delay: 0.50, kind: 2, rootX: 0.055, rootY: -0.045 },
  { deg: -66, length: 0.28, width: 0.064, bend: -0.05, sweep: 0.07, tilt: -0.14, z: -0.078, delay: 0.58, kind: 2, rootX: 0.06, rootY: -0.055 },
];

const TAIL_WIDTH_STOPS = [[0, 0.58], [0.22, 0.95], [0.55, 1.0], [0.82, 0.72], [1, 0.10]];
const TAIL_SPECS = [
  {
    origin: [0.055, 1.075, -0.176], length: 0.86, width: 0.19, lateral: 0.34, rise: 0.52, fall: 0.46, phase: 0.0, waveSpeed: 3.3, seg: 7, cols: 3,
    core: [[0, 0xffb961], [0.5, 0xff9f45], [1, 0xf58430]],
    edge: [[0, 0xd97730], [0.5, 0xdc7a33], [1, 0xc76428]],
  },
  {
    origin: [-0.070, 1.060, -0.180], length: 0.66, width: 0.145, lateral: -0.26, rise: 0.34, fall: 0.40, phase: 1.8, waveSpeed: 3.8, seg: 6, cols: 3,
    core: [[0, 0xffb05c], [0.5, 0xff9342], [1, 0xe27a2e]],
    edge: [[0, 0xcc6d2b], [0.5, 0xd17130], [1, 0xb75a25]],
  },
  {
    origin: [0.004, 1.045, -0.188], length: 0.56, width: 0.07, lateral: 0.15, rise: 0.44, fall: 0.40, phase: 3.1, waveSpeed: 4.4, seg: 5, cols: 3,
    core: [[0, 0xffd58a], [0.5, 0xffc06e], [1, 0xffa953]],
    edge: [[0, 0xe6a057], [0.5, 0xe29049], [1, 0xd6843e]],
  },
];

function makeTailGeometry(spec) {
  const { seg, cols, core, edge } = spec;
  const vertexCount = (seg + 1) * cols;
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 4);
  const tmp = new THREE.Color();
  for (let i = 0; i <= seg; i++) {
    const s = i / seg;
    const prof = s < 0.2 ? lerp(0.55, 0.86, s / 0.2) : s < 0.72 ? lerp(0.86, 0.78, (s - 0.2) / 0.52) : lerp(0.78, 0.08, (s - 0.72) / 0.28);
    for (let j = 0; j < cols; j++) {
      const m = j / (cols - 1) * 2 - 1;
      const alpha = Math.abs(m) < 0.01 ? prof : prof * 0.38;
      ramp(Math.abs(m) < 0.01 ? core : edge, s, tmp);
      const o = (i * cols + j) * 4;
      colors[o] = tmp.r; colors[o + 1] = tmp.g; colors[o + 2] = tmp.b; colors[o + 3] = alpha;
    }
  }
  const indices = [];
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geo.setIndex(indices);
  return geo;
}

/**
 * 星烬的第二版外观：披分层渐染短斗篷的小旅人。
 * 负责纯表现：位置、朝向、动画、胸火亮度与相机贴近时的遮罩/淡出处理；不参与物理，也不注册任何全局监听。
 * 角色局部坐标：+Z 为正面、脚底 y=0、身高约 1.6m（含帽尖）。
 */
export class StarEmberAvatar {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'star-ember-avatar';
    this.tilt = new THREE.Group();
    this.root.add(this.tilt);
    this.facingYaw = Math.PI;
    this.targetFacingYaw = Math.PI;
    this.walkPhase = 0;
    this.wingAmount = 0;
    this.landTimer = 0;
    this.jumpTimer = 0;
    this.visibility = 1;
    this.lightFactor = 1;
    this.glowRatio = 1;
    this.fadeMaterials = [];
    this.occluders = [];
    this._emberBreath = 0;
    this._build();
    this.setFeathers(3, 3);
  }

  /** 预先启用 transparent 并记住基准透明度；floor 是相机贴近时保留剪影的最低混合比例。 */
  _registerFade(material, floor = 0) {
    material.transparent = true;
    const baseOpacity = material.opacity ?? 1;
    this.fadeMaterials.push({ material, baseOpacity, floor });
    material.needsUpdate = true;
    return material;
  }

  _occlude(...meshes) {
    for (const mesh of meshes) if (mesh) this.occluders.push(mesh);
  }

  _createMaterials() {
    this.mat = {};
    this.mat.fabric = this._registerFade(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.86, metalness: 0.03, flatShading: true, side: THREE.DoubleSide,
    }));
    this.mat.limb = this._registerFade(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.88, metalness: 0.03, flatShading: true, side: THREE.DoubleSide,
    }), 0.42);
    this.mat.leather = this._registerFade(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.70, metalness: 0.05, flatShading: true, side: THREE.DoubleSide,
    }), 0.4);
    this.mat.metal = this._registerFade(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.40, metalness: 0.50, flatShading: true, side: THREE.DoubleSide,
      emissive: 0x8a4414, emissiveIntensity: 0.18,
    }), 0.3);
    this.mat.skin = this._registerFade(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.86, metalness: 0.0, flatShading: false,
      emissive: 0x3b1c10, emissiveIntensity: 0.07,
    }));
    this.mat.hair = this._registerFade(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.74, metalness: 0.02, flatShading: true, side: THREE.DoubleSide,
      emissive: 0x4d3b28, emissiveIntensity: 0.24,
    }));
    this.mat.eye = this._registerFade(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.34, metalness: 0.0, flatShading: false,
    }));
    this.mat.shine = this._registerFade(new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 1, fog: false, toneMapped: false,
    }));
    this.mat.scarf = this._registerFade(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.58, metalness: 0.06, flatShading: true, side: THREE.DoubleSide,
      emissive: 0xb85719, emissiveIntensity: 0.26,
    }), 0.45);
    this.mat.flame = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.28, metalness: 0.10, flatShading: true,
      emissive: 0xff8a32, emissiveIntensity: 0.90,
    });
    this.mat.ribbon = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 1, side: THREE.DoubleSide,
      depthWrite: false, fog: false,
    });
    this.mat.wing = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 1, side: THREE.DoubleSide,
      depthWrite: false, fog: false,
    });
    this.mat.wingHalo = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 1, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.flameMat = this.mat.flame;
    this.ribbonMat = this.mat.ribbon;
    this.wingMat = this.mat.wing;
    this.wingHaloMat = this.mat.wingHalo;
  }

  _build() {
    this._createMaterials();
    this._buildBody();
    this._buildCloak();
    this._buildHead();
    this._buildArms();
    this._buildLegs();
    this._buildScarf();
    this._buildEmber();
    this._buildWings();
    this._updateTails(0, 0, true, false);
  }

  // ────────────────────────────── 躯干、腰带与小饰物 ──────────────────────────────
  _buildBody() {
    const tilt = this.tilt;
    const fabric = new GeoBucket(this.mat.fabric);
    const leather = new GeoBucket(this.mat.leather);
    const metal = new GeoBucket(this.mat.metal);

    // 合身内搭：从肩胸收向腰部。
    const torso = lathe([[0.56, 0.155], [0.62, 0.158], [0.70, 0.150], [0.82, 0.168], [0.92, 0.196], [0.985, 0.19], [1.025, 0.155], [1.065, 0.105]], 10, 0.74);
    paintRamp(torso, [[0, 0x161e48], [0.45, 0x28336e], [0.82, 0x334082], [1, 0x242e66]], 'y', 0.56, 1.065);
    fabric.add(torso);

    // 束腰短袍下摆：在斗篷前开襟之间露出一点暮紫层次。
    const skirt = lathe([[0.505, 0.224], [0.53, 0.215], [0.60, 0.188], [0.66, 0.164], [0.685, 0.158]], 10, 0.8);
    paintRamp(skirt, [[0, 0x4a4388], [0.35, 0x393f7c], [1, 0x222b60]], 'y', 0.505, 0.685);
    fabric.add(skirt);
    const skirtHem = new THREE.CylinderGeometry(0.229, 0.231, 0.020, 10, 1, true);
    skirtHem.scale(1, 1, 0.8);
    skirtHem.translate(0, 0.512, 0);
    paint(skirtHem, 0xc18a4f);
    metal.add(skirtHem);

    // 臀部与裤腰，被短袍与斗篷部分遮住。
    const hips = ellipsoid(0.155, 0.105, 0.112, 0, 0.575, 0, 9, 6);
    paint(hips, 0x172049);
    fabric.add(hips);

    // 腰带与菱形带扣。
    const belt = new THREE.CylinderGeometry(0.165, 0.17, 0.052, 10, 1, true);
    belt.scale(1, 1, 0.79);
    belt.translate(0, 0.665, 0);
    paint(belt, 0x4b3348);
    leather.add(belt);
    const beltTail = taper([-0.075, 0.658, 0.132], [-0.105, 0.585, 0.128], 0.022, 0.015, 4, true);
    paint(beltTail, 0x60404a);
    leather.add(beltTail);
    const buckle = new THREE.OctahedronGeometry(0.036, 0);
    buckle.scale(1.25, 1.0, 0.38);
    buckle.translate(0, 0.665, 0.140);
    paint(buckle, 0xf3c67d);
    metal.add(buckle);

    // 腰间的小星砂瓶：让正面的剪影多一点旅人气息。
    const cord = taper([0.112, 0.652, 0.118], [0.135, 0.632, 0.115], 0.0045, 0.0045, 4, true);
    paint(cord, 0x8a6846);
    leather.add(cord);
    const vial = new THREE.OctahedronGeometry(0.030, 0);
    vial.scale(0.72, 1.35, 0.72);
    vial.translate(0.136, 0.604, 0.116);
    paintRamp(vial, [[0, 0xe6a452], [0.55, 0xffd184], [1, 0xfff0c4]], 'y');
    metal.add(vial);
    const vialCap = new THREE.CylinderGeometry(0.014, 0.017, 0.018, 5, 1, false);
    vialCap.translate(0.136, 0.646, 0.116);
    paint(vialCap, 0xd8a35d);
    metal.add(vialCap);

    // 披肩前缘的两枚星扣。
    for (const sx of [-1, 1]) {
      const pin = starSolid(4, 0.032, 0.012, 0.012);
      pin.rotateY(sx * 0.55);
      pin.translate(sx * 0.158, 0.962, 0.236);
      paint(pin, 0xffd58c);
      metal.add(pin);
    }

    const torsoFabric = fabric.build('avatar-torso');
    torsoFabric.castShadow = true;
    const torsoLeather = leather.build('avatar-belt');
    const torsoMetal = metal.build('avatar-trinkets');
    tilt.add(torsoFabric, torsoLeather, torsoMetal);
    this._occlude(torsoFabric, torsoLeather, torsoMetal);
  }

  // ────────────────────────────── 三层斗篷：披肩 / 外披风 / 暖色内衬 ──────────────────────────────
  _buildCloak() {
    const tilt = this.tilt;
    const trimTmp = new THREE.Color();

    const mantle = makeCloth(20, 2, mantlePoint, (u, v) => {
      const p = mantlePoint(u, v);
      const theta = Math.atan2(p[0], p[2]);
      ramp(MANTLE_RAMP, u, trimTmp);
      return trimTmp.multiplyScalar(0.96 + 0.07 * Math.max(0, -Math.cos(theta)) * u);
    });
    const mantleMesh = new THREE.Mesh(mantle, this.mat.fabric);
    mantleMesh.name = 'avatar-mantle';
    mantleMesh.castShadow = true;

    const mantleTrimBucket = new GeoBucket(this.mat.metal);
    // 披肩下摆的金色滚边，顺着花瓣形下缘走。
    mantleTrimBucket.add(makeCloth(20, 1, (u, v) => {
      const p = mantlePoint(1, v);
      const rr = Math.hypot(p[0], p[2]) || 1;
      const k = 1 + 0.007 / rr;
      return [p[0] * k, p[1] + 0.008 - u * 0.030, p[2] * k];
    }, (u) => ramp([[0, 0xf4ca82], [1, 0xb77c43]], u, trimTmp)));
    // 披肩前襟的两条细金边。
    for (const side of [0, 1]) {
      const lane = 0.048 / (TAU - 2 * MANTLE_OPEN);
      mantleTrimBucket.add(makeCloth(1, 4, (u, v) => {
        const uu = 0.14 + 0.86 * u;
        const vv = side === 0 ? v * lane : 1 - v * lane;
        const p = mantlePoint(uu, vv);
        const rr = Math.hypot(p[0], p[2]) || 1;
        const k = 1 + 0.007 / rr;
        return [p[0] * k, p[1], p[2] * k];
      }, (u) => ramp([[0, 0xe5b56c], [1, 0xf7d390]], u, trimTmp)));
    }
    const mantleTrim = mantleTrimBucket.build('avatar-mantle-trim');
    tilt.add(mantleMesh, mantleTrim);
    this._occlude(mantleMesh, mantleTrim);

    // 主披风绕肩线轻轻摆动。
    const cloakPivot = new THREE.Group();
    cloakPivot.position.set(0, CLOAK_TOP_Y, 0);
    tilt.add(cloakPivot);
    this.cloakPivot = cloakPivot;

    const outer = makeCloth(20, 5, cloakPoint, (u, v) => {
      const p = cloakPoint(u, v);
      const theta = Math.atan2(p[0], p[2]);
      ramp(CLOAK_RAMP, u, trimTmp);
      return trimTmp.multiplyScalar(0.95 + 0.09 * u * Math.max(0, -Math.cos(theta)));
    });
    outer.translate(0, -CLOAK_TOP_Y, 0);
    const cloakOuter = new THREE.Mesh(outer, this.mat.fabric);
    cloakOuter.name = 'avatar-cloak-outer';
    cloakOuter.castShadow = true;

    const inner = makeCloth(14, 4, innerPoint, (u, v) => {
      ramp(INNER_RAMP, u, trimTmp);
      return trimTmp;
    });
    inner.translate(0, -CLOAK_TOP_Y, 0);
    const cloakInner = new THREE.Mesh(inner, this.mat.fabric);
    cloakInner.name = 'avatar-cloak-lining';
    cloakInner.castShadow = true;

    const cloakTrimBucket = new GeoBucket(this.mat.metal);
    // 外披风下摆的暖金宽滚边（沿燕尾开衩走线）。
    const hemTrim = makeCloth(20, 1, (u, v) => {
      const th0 = cloakTheta0(1);
      const theta = th0 + v * (TAU - 2 * th0);
      const front = Math.min(theta, TAU - theta);
      const r = cloakHemR(front) + 0.006 + 0.003 * u;
      return [r * Math.sin(theta), cloakHemY(front) + 0.007 - u * 0.036, r * Math.cos(theta)];
    }, (u) => ramp([[0, 0xe9b76e], [0.55, 0xf4cb88], [1, 0xb37b46]], u, trimTmp));
    hemTrim.translate(0, -CLOAK_TOP_Y, 0);
    cloakTrimBucket.add(hemTrim);
    // 前开襟两侧的金线。
    for (const side of [0, 1]) {
      const band = makeCloth(1, 6, (u, v) => {
        const uu = 0.16 + 0.84 * u;
        const th0 = cloakTheta0(uu);
        const lane = 0.052 / (TAU - 2 * th0);
        const vv = side === 0 ? v * lane : 1 - v * lane;
        const p = cloakPoint(uu, vv);
        const rr = Math.hypot(p[0], p[2]) || 1;
        const k = 1 + 0.007 / rr;
        return [p[0] * k, p[1], p[2] * k];
      }, (u) => ramp([[0, 0xe6b36a], [1, 0xf0c57f]], u, trimTmp));
      band.translate(0, -CLOAK_TOP_Y, 0);
      cloakTrimBucket.add(band);
    }
    // 背中一枚小小的四芒星织纹。
    const backStar = starSolid(4, 0.094, 0.031, 0.016);
    backStar.rotateY(Math.PI);
    backStar.rotateX(0.30); // 顺着披风向外下倾的布面，避免下尖被布纹吃掉
    backStar.translate(0, 0.705, -0.360);
    paintRamp(backStar, [[0, 0xc58a4f], [0.45, 0xf4c77c], [1, 0xffe2a6]], 'y');
    backStar.translate(0, -CLOAK_TOP_Y, 0);
    cloakTrimBucket.add(backStar);

    const cloakTrim = cloakTrimBucket.build('avatar-cloak-trim');
    cloakPivot.add(cloakOuter, cloakInner, cloakTrim);
    this._occlude(cloakOuter, cloakInner, cloakTrim);
  }

  // ────────────────────────────── 兜帽、脸、星白发束与帽饰 ──────────────────────────────
  _buildHead() {
    const tilt = this.tilt;
    const head = new THREE.Group();
    head.position.set(0, 1.09, 0);
    tilt.add(head);
    this.headPivot = head;
    const OY = 1.09;
    const tmp = new THREE.Color();

    // 兜帽壳：带前开口的椭球壳，后脑饱满，前额上缘留出帽檐与刘海的位置。
    const GAP = 1.90;
    const hoodShell = new THREE.SphereGeometry(1, 14, 9, Math.PI / 2 + GAP / 2, TAU - GAP, 0.48, 2.52);
    hoodShell.scale(0.255, 0.265, 0.28);
    hoodShell.translate(0, 1.325, -0.012);
    paint(hoodShell, (x, y, z) => {
      ramp(HOOD_RAMP, (y - 1.06) / 0.53, tmp);
      tmp.multiplyScalar(0.93 + 0.09 * smooth01((-z + 0.05) / 0.30) + 0.05 * smooth01((y - 1.35) / 0.22));
      return tmp;
    });
    hoodShell.translate(0, -OY, 0);

    // 帽内深色衬底：衬出脸的暖肤色，也让帽口有深度。
    const lining = ellipsoid(0.205, 0.222, 0.132, 0, 1.302, 0.040, 10, 7);
    paint(lining, 0x1a1738);
    lining.translate(0, -OY, 0);

    // 帽口卷边与细金线。
    const rim = new THREE.TorusGeometry(0.190, 0.024, 6, 24);
    rim.scale(1, 1.02, 0.92);
    rim.translate(0, 1.305, 0.168);
    paintRamp(rim, [[0, 0x2d367c], [0.5, 0x3c4690], [1, 0x4a539e]], 'y');
    rim.translate(0, -OY, 0);
    const rimGold = new THREE.TorusGeometry(0.211, 0.0065, 4, 24);
    rimGold.scale(1, 1.0, 1.0);
    rimGold.translate(0, 1.305, 0.184);
    paintRamp(rimGold, [[0, 0xaa7643], [0.5, 0xe1b36c], [1, 0xf7ce8a]], 'y');
    rimGold.translate(0, -OY, 0);

    // 软帽尖：顺着头顶向后弯折，末端缀金珠，让侧影一眼可辨。
    const tipSegments = [
      [[0, 1.560, -0.070], [0, 1.588, -0.150], 0.072, 0.048],
      [[0, 1.588, -0.150], [0, 1.578, -0.228], 0.048, 0.030],
      [[0, 1.578, -0.228], [0, 1.545, -0.288], 0.030, 0.017],
      [[0, 1.545, -0.288], [0, 1.510, -0.322], 0.017, 0.008],
    ];
    const hoodParts = [hoodShell, lining, rim];
    for (const [a, b, r0, r1] of tipSegments) {
      const seg = taper(a, b, r0, r1, 6, false);
      paintRamp(seg, [[0, 0x2b3676], [1, 0x46529f]], 'z', -0.33, -0.08);
      seg.translate(0, -OY, 0);
      hoodParts.push(seg);
    }
    const hoodFabric = new THREE.Mesh(mergeParts(hoodParts), this.mat.fabric);
    hoodFabric.name = 'avatar-hood';
    hoodFabric.castShadow = true;
    head.add(hoodFabric);

    // 金饰：帽口金线、右侧四芒星徽、垂坠与帽尖金珠。
    const headMetalParts = [rimGold];
    const badge = starSolid(4, 0.066, 0.024, 0.016);
    badge.rotateY(1.10);
    badge.rotateZ(0.10);
    badge.translate(0.249, 1.405, 0.045);
    paintRamp(badge, [[0, 0xc78d50], [0.5, 0xf6cd83], [1, 0xffe6b0]], 'y');
    badge.translate(0, -OY, 0);
    headMetalParts.push(badge);
    const chain = taper([0.246, 1.356, 0.043], [0.252, 1.318, 0.052], 0.0038, 0.0032, 4, true);
    paint(chain, 0xe0ad65);
    chain.translate(0, -OY, 0);
    headMetalParts.push(chain);
    const drop = new THREE.OctahedronGeometry(0.019, 0);
    drop.scale(0.7, 1.35, 0.7);
    drop.translate(0.252, 1.297, 0.054);
    paintRamp(drop, [[0, 0xd89b50], [1, 0xffe4a6]], 'y');
    drop.translate(0, -OY, 0);
    headMetalParts.push(drop);
    const capBead = new THREE.OctahedronGeometry(0.019, 0);
    capBead.translate(0, 1.500, -0.332);
    paint(capBead, 0xffd18a);
    capBead.translate(0, -OY, 0);
    headMetalParts.push(capBead);
    const headMetal = new THREE.Mesh(mergeParts(headMetalParts), this.mat.metal);
    headMetal.name = 'avatar-hood-metal';
    head.add(headMetal);

    // 脸庞：暖杏色、圆润而略带尖下巴的椭球，带一点顶部暖光。
    const faceParts = [];
    const face = ellipsoid(0.158, 0.150, 0.112, 0, 1.292, 0.088, 14, 10);
    paintRamp(face, [[0, 0xdba585], [0.45, 0xebb893], [1, 0xf4cdac]], 'y', 1.142, 1.442);
    face.translate(0, -OY, 0);
    faceParts.push(face);
    for (const sx of [-1, 1]) {
      const blush = new THREE.CircleGeometry(0.027, 8);
      blush.scale(1.2, 0.78, 1);
      blush.rotateY(sx * 0.55);
      blush.translate(sx * 0.104, 1.262, 0.172);
      paint(blush, 0xdf937e);
      blush.translate(0, -OY, 0);
      faceParts.push(blush);
    }
    const faceSkin = new THREE.Mesh(mergeParts(faceParts), this.mat.skin);
    faceSkin.name = 'avatar-face';
    head.add(faceSkin);

    // 眼睛与一张小小的嘴。
    const eyeParts = [];
    for (const sx of [-1, 1]) {
      const eye = ellipsoid(0.026, 0.036, 0.010, sx * 0.060, 1.303, 0.192, 8, 6);
      paint(eye, 0x171a3b);
      eye.translate(0, -OY, 0);
      eyeParts.push(eye);
    }
    const mouth = ellipsoid(0.016, 0.0075, 0.0045, 0, 1.237, 0.195, 6, 4);
    paint(mouth, 0x77414c);
    mouth.translate(0, -OY, 0);
    eyeParts.push(mouth);
    const eyeMesh = new THREE.Mesh(mergeParts(eyeParts), this.mat.eye);
    eyeMesh.name = 'avatar-eyes';
    head.add(eyeMesh);

    // 眼里两粒星白高光。
    const shineParts = [];
    for (const sx of [-1, 1]) {
      const glint = ellipsoid(0.0075, 0.0095, 0.004, sx * 0.060 + 0.0085, 1.316, 0.2015, 6, 4);
      paint(glint, 0xfff3d9);
      glint.translate(0, -OY, 0);
      shineParts.push(glint);
    }
    const shineMesh = new THREE.Mesh(mergeParts(shineParts), this.mat.shine);
    shineMesh.name = 'avatar-eye-shine';
    head.add(shineMesh);

    // 星白偏暖的刘海发束，从帽口上方探出，不遮眼睛。
    const hairParts = [];
    const hairSpecs = [
      [[-0.028, 1.482, 0.118], [-0.060, 1.352, 0.186], 0.034],
      [[0.032, 1.484, 0.118], [0.072, 1.362, 0.182], 0.035],
      [[0.098, 1.468, 0.092], [0.126, 1.342, 0.148], 0.030],
      [[-0.095, 1.470, 0.090], [-0.125, 1.348, 0.145], 0.030],
    ];
    for (const [a, b, r] of hairSpecs) {
      const lock = taper(a, b, r, 0.0035, 4, true);
      paintRamp(lock, [[0, 0xfbeed2], [0.55, 0xefdcb8], [1, 0xd9bf94]], 'y');
      lock.translate(0, -OY, 0);
      hairParts.push(lock);
    }
    const hair = new THREE.Mesh(mergeParts(hairParts), this.mat.hair);
    hair.name = 'avatar-hair';
    head.add(hair);

    this._occlude(hoodFabric, headMetal, faceSkin, eyeMesh, shineMesh, hair);
  }


  // ────────────────────────────── 四肢：袖口金饰、翻袖与短靴 ──────────────────────────────
  _buildArms() {
    const tilt = this.tilt;
    this.arms = [];
    for (const sx of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(sx * 0.245, 0.975, 0.005);
      shoulder.rotation.z = sx * 0.30;
      tilt.add(shoulder);
      const elbow = new THREE.Group();
      elbow.position.set(0, -0.195, 0);
      elbow.rotation.x = -0.20;
      shoulder.add(elbow);

      const upperBucket = new GeoBucket(this.mat.limb);
      const cap = ellipsoid(0.070, 0.070, 0.070, 0, 0.010, 0, 7, 5);
      paint(cap, 0x384482);
      upperBucket.add(cap);
      const upper = taper([0, 0.01, 0], [0, -0.20, 0], 0.066, 0.054, 7, false);
      paintRamp(upper, [[0, 0x3a4588], [1, 0x27316c]], 'y', -0.20, 0.01);
      upperBucket.add(upper);
      const upperArm = upperBucket.build('avatar-upper-arm');
      upperArm.castShadow = true;
      shoulder.add(upperArm);

      const lowerBucket = new GeoBucket(this.mat.leather);
      const forearm = taper([0, 0.02, 0], [0, -0.145, 0], 0.057, 0.048, 7, false);
      paintRamp(forearm, [[0, 0x313c7e], [1, 0x3f4b8e]], 'y', -0.145, 0.02);
      lowerBucket.add(forearm);
      const cuff = taper([0, -0.118, 0], [0, -0.185, 0], 0.058, 0.080, 7, true);
      paintRamp(cuff, [[0, 0x4f549a], [0.8, 0x6460a8], [1, 0x8f6758]], 'y', -0.185, -0.118);
      lowerBucket.add(cuff);
      const wrist = taper([0, -0.17, 0], [0, -0.195, 0], 0.044, 0.048, 7, false);
      paint(wrist, 0x795855);
      lowerBucket.add(wrist);
      const glove = ellipsoid(0.052, 0.064, 0.055, 0, -0.225, 0.008, 7, 5);
      paintRamp(glove, [[0, 0xb79978], [0.6, 0xd6b791], [1, 0xe2c6a0]], 'y', -0.29, -0.16);
      lowerBucket.add(glove);
      const forearmMesh = lowerBucket.build('avatar-forearm');
      forearmMesh.castShadow = true;
      elbow.add(forearmMesh);

      const cuffBucket = new GeoBucket(this.mat.metal);
      const cuffRing = new THREE.TorusGeometry(0.077, 0.010, 5, 12);
      cuffRing.rotateX(Math.PI / 2);
      cuffRing.translate(0, -0.170, 0);
      paintRamp(cuffRing, [[0, 0xb88046], [0.5, 0xf1c67e], [1, 0xffdf9f]], 'y');
      cuffBucket.add(cuffRing);
      const cuffGem = new THREE.OctahedronGeometry(0.017, 0);
      cuffGem.scale(1, 1.3, 0.6);
      cuffGem.translate(sx * 0.076, -0.170, 0.022);
      paint(cuffGem, 0xffe0a4);
      cuffBucket.add(cuffGem);
      const cuffTrim = cuffBucket.build('avatar-cuff-trim');
      elbow.add(cuffTrim);

      this.arms.push({ shoulder, elbow, sx, baseZ: sx * 0.30 });
    }
  }

  _buildLegs() {
    const tilt = this.tilt;
    this.legs = [];
    for (const sx of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(sx * 0.105, 0.585, 0.0);
      tilt.add(hip);
      const knee = new THREE.Group();
      knee.position.set(0, -0.235, 0);
      hip.add(knee);

      const thighBucket = new GeoBucket(this.mat.limb);
      const thigh = taper([0, 0.015, 0], [0, -0.235, 0], 0.088, 0.074, 7, false);
      paintRamp(thigh, [[0, 0x202b5d], [0.6, 0x2b3670], [1, 0x303b78]], 'y', -0.235, 0.015);
      thighBucket.add(thigh);
      const thighMesh = thighBucket.build('avatar-thigh');
      thighMesh.castShadow = true;
      hip.add(thighMesh);

      const lowerBucket = new GeoBucket(this.mat.leather);
      // 暖亚麻色绑腿与两道皮革缠带。
      const calf = taper([0, 0.02, 0], [0, -0.19, 0], 0.072, 0.058, 7, false);
      paintRamp(calf, [[0, 0xb4a39f], [0.5, 0xa39399], [1, 0x88788f]], 'y', -0.19, 0.02);
      lowerBucket.add(calf);
      for (const wrapY of [-0.072, -0.116]) {
        const wrap = new THREE.TorusGeometry(0.066, 0.010, 5, 10);
        wrap.rotateX(Math.PI / 2);
        wrap.translate(0, wrapY, 0);
        paint(wrap, 0x5b445a);
        lowerBucket.add(wrap);
      }
      // 短靴：靴筒、亮一点的翻口、鞋面与鞋底。
      const shaft = taper([0, -0.128, 0.004], [0, -0.246, 0.006], 0.070, 0.081, 7, false);
      paintRamp(shaft, [[0, 0x56416d], [0.55, 0x413158], [1, 0x352949]], 'y', -0.246, -0.128);
      lowerBucket.add(shaft);
      const bootCuff = new THREE.TorusGeometry(0.074, 0.015, 5, 10);
      bootCuff.rotateX(Math.PI / 2);
      bootCuff.translate(0, -0.128, 0.004);
      paintRamp(bootCuff, [[0, 0x5c466a], [1, 0x81658a]], 'y');
      lowerBucket.add(bootCuff);
      const toe = ellipsoid(0.073, 0.052, 0.128, 0, -0.292, 0.050, 9, 6);
      paintRamp(toe, [[0, 0x34284b], [0.55, 0x403055], [1, 0x594268]], 'y', -0.344, -0.24);
      lowerBucket.add(toe);
      const heel = ellipsoid(0.060, 0.060, 0.060, 0, -0.278, -0.035, 7, 5);
      paint(heel, 0x372b4f);
      lowerBucket.add(heel);
      const sole = new THREE.BoxGeometry(0.136, 0.022, 0.245);
      sole.translate(0, -0.339, 0.047);
      paint(sole, 0x1d1730);
      lowerBucket.add(sole);
      const lowerMesh = lowerBucket.build('avatar-boot');
      lowerMesh.castShadow = true;
      knee.add(lowerMesh);

      const trimBucket = new GeoBucket(this.mat.metal);
      const bootRing = new THREE.TorusGeometry(0.078, 0.009, 5, 10);
      bootRing.rotateX(Math.PI / 2);
      bootRing.translate(0, -0.148, 0.005);
      paintRamp(bootRing, [[0, 0xbd864d], [0.5, 0xf2c67d], [1, 0xffdf9f]], 'y');
      trimBucket.add(bootRing);
      const bootBuckle = new THREE.OctahedronGeometry(0.019, 0);
      bootBuckle.scale(0.8, 1.15, 0.5);
      bootBuckle.translate(sx * 0.066, -0.207, 0.036);
      paint(bootBuckle, 0xffdf9f);
      trimBucket.add(bootBuckle);
      const bootTrim = trimBucket.build('avatar-boot-trim');
      knee.add(bootTrim);

      this.legs.push({ hip, knee, sx });
    }
  }

  // ────────────────────────────── 暖金围巾与三层光影尾巴 ──────────────────────────────
  _buildScarf() {
    const tilt = this.tilt;
    const scarfBucket = new GeoBucket(this.mat.scarf);
    const tmp = new THREE.Color();

    const wrap = new THREE.TorusGeometry(0.205, 0.046, 6, 16);
    wrap.rotateX(Math.PI / 2);
    wrap.scale(1, 0.82, 1);
    wrap.rotateX(0.14);
    wrap.translate(0, 1.072, 0.012);
    paint(wrap, (x, y, z) => {
      const k = 0.5 + 0.5 * Math.cos(Math.atan2(x, z) * 1.0);
      return ramp([[0, 0xcf9347], [0.5, 0xf2ae58], [1, 0xf7b765]], 0.35 + 0.65 * k, tmp);
    });
    scarfBucket.add(wrap);

    const fold = new THREE.TorusGeometry(0.196, 0.028, 5, 14);
    fold.rotateX(Math.PI / 2);
    fold.scale(1, 0.85, 1);
    fold.rotateX(0.06);
    fold.translate(0, 1.105, 0.014);
    paintRamp(fold, [[0, 0xd58f44], [0.55, 0xf7b15c], [1, 0xfac67e]], 'y');
    scarfBucket.add(fold);

    // 左前方的围巾结与两条短垂尾。
    const knot = ellipsoid(0.058, 0.052, 0.042, -0.135, 1.042, 0.205, 7, 5);
    paintRamp(knot, [[0, 0xe99a4d], [0.55, 0xffb965], [1, 0xffd596]], 'y');
    scarfBucket.add(knot);
    const shortTail = (top, bottom, w0, w1) => makeCloth(2, 4, (u, v) => {
      const m = v * 2 - 1;
      const half = lerp(w0, w1, u) * (1 - 0.35 * m * m * u);
      const cx = lerp(top[0], bottom[0], u) + 0.010 * Math.sin(Math.PI * u) * m;
      return [cx + m * half, lerp(top[1], bottom[1], u) + 0.028 * m * m * u, top[2] + 0.022 * u + 0.014 * (1 - m * m)];
    }, (u) => ramp([[0, 0xffc374], [0.6, 0xef9a4c], [1, 0xd27c3f]], u, tmp));
    scarfBucket.add(shortTail([-0.135, 1.028, 0.210], [-0.158, 0.838, 0.240], 0.036, 0.011));
    scarfBucket.add(shortTail([-0.108, 1.022, 0.214], [-0.088, 0.885, 0.244], 0.029, 0.009));

    const scarfMesh = scarfBucket.build('avatar-scarf');
    tilt.add(scarfMesh);

    // 三条飘在身后的光尾：外尾、侧尾与一条亮金细芯。
    this.tails = [];
    for (const spec of TAIL_SPECS) {
      const geo = makeTailGeometry(spec);
      const mesh = new THREE.Mesh(geo, this.ribbonMat);
      mesh.name = 'avatar-scarf-light-tail';
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      tilt.add(mesh);
      this.tails.push({ ...spec, geo, positions: geo.attributes.position.array });
    }
    this.trailGlow = makeGlowSprite(0xffb45c, 0.80, 0.17);
    this.trailGlow.material.userData.baseOpacity = 0.17;
    this.trailGlow.position.set(0, 0.98, -0.34);
    this.trailGlow.renderOrder = 4;
    tilt.add(this.trailGlow);
  }

  // ────────────────────────────── 胸口火种：暖金外环 + 火晶 + 星轨光羽 ──────────────────────────────
  _buildEmber() {
    const tilt = this.tilt;
    const ember = new THREE.Group();
    ember.position.set(0, 0.84, 0.165);
    tilt.add(ember);
    this.emberGroup = ember;
    const tmp = new THREE.Color();

    // 火种座：暗金底环、亮金外环与四枚太阳芒金瓣。
    const ringBucket = new GeoBucket(this.mat.metal);
    const base = new THREE.TorusGeometry(0.076, 0.013, 5, 12);
    base.translate(0, 0, -0.004);
    paint(base, 0x9c6c44);
    ringBucket.add(base);
    const outer = new THREE.TorusGeometry(0.094, 0.011, 5, 16);
    outer.translate(0, 0, 0.014);
    paintRamp(outer, [[0, 0xb6804b], [0.5, 0xf4ca80], [1, 0xffe2a6]], 'y');
    ringBucket.add(outer);
    for (const [dx, dy] of [[0.080, 0.080], [-0.080, 0.080], [0.080, -0.080], [-0.080, -0.080]]) {
      const petal = new THREE.OctahedronGeometry(0.018, 0);
      petal.scale(1.0, 1.35, 0.45);
      petal.translate(dx, dy, 0.014);
      paint(petal, 0xffdf9f);
      ringBucket.add(petal);
    }
    const emberRings = ringBucket.build('avatar-ember-set');
    ember.add(emberRings);

    // 火晶：拉长的八面体，暖芯到橙脚的低多边形渐变。
    const coreGeo = new THREE.OctahedronGeometry(0.060, 0);
    coreGeo.scale(0.84, 1.28, 0.84);
    paint(coreGeo, (x, y) => ramp([[0, 0xff8636], [0.5, 0xffb257], [1, 0xffe7b0]], (y + 0.077) / 0.154, tmp));
    this.chest = new THREE.Mesh(coreGeo, this.flameMat);
    this.chest.name = 'avatar-ember-core';
    this.chest.position.set(0, 0, 0.036);
    ember.add(this.chest);

    // 倾斜的星轨金环。
    const orbitRing = new THREE.TorusGeometry(0.128, 0.0055, 4, 16);
    paint(orbitRing, 0xffd48e);
    this.emberRing = new THREE.Mesh(orbitRing, this.mat.metal);
    this.emberRing.name = 'avatar-ember-orbit';
    this.emberRing.position.set(0, 0, 0.040);
    this.emberRing.rotation.set(0.55, 0.25, 0);
    ember.add(this.emberRing);

    // 两枚绕火晶公转的小光羽。
    this.emberMotes = [];
    for (let i = 0; i < 2; i++) {
      const moteGeo = new THREE.OctahedronGeometry(i === 0 ? 0.016 : 0.011, 0);
      moteGeo.scale(0.8, 1.5, 0.8);
      paintAlpha(moteGeo, 1.0, 0.84, 0.52, i === 0 ? 0.85 : 0.62);
      const mote = new THREE.Mesh(moteGeo, this.ribbonMat);
      mote.name = 'avatar-ember-mote';
      mote.position.set(0.11, 0.0, 0.04);
      mote.renderOrder = 3;
      ember.add(mote);
      this.emberMotes.push(mote);
    }

    this.chestGlow = makeGlowSprite(0xffa44c, 0.50, 0.22);
    this.chestGlow.position.set(0, 0, 0.066);
    this.chestGlow.renderOrder = 4;
    ember.add(this.chestGlow);

    this.light = new THREE.PointLight(0xffb45e, EMBER_LIGHT_BASE, 13, 1.3);
    this.light.position.set(0, 0.88, 0.38);
    tilt.add(this.light);
  }

  // ────────────────────────────── 分层光翼：九片羽 / 侧，逐片展开 ──────────────────────────────
  _buildWings() {
    const wings = new THREE.Group();
    wings.position.set(0, 0.955, -0.30);
    wings.visible = false;
    wings.scale.setScalar(0.001);
    this.tilt.add(wings);
    this.wings = wings;
    this.wingPairs = [];
    this.wingGlowSprites = [];
    this._wingGeos = WING_SPECS.map((spec) => makeFeatherGeometry(spec));
    const haloGeo = makeWingHaloGeometry();
    const starGeo = makeWingStarGeometry(0.082, 0.027);

    for (const sx of [-1, 1]) {
      const wing = new THREE.Group();
      wing.position.set(0.035, 0.0, 0.0);
      wing.scale.x = sx;
      wing.rotation.z = -0.045;
      wings.add(wing);

      const halo = new THREE.Mesh(haloGeo, this.wingHaloMat);
      halo.name = 'avatar-wing-halo';
      halo.renderOrder = 1;
      halo.frustumCulled = false;
      wing.add(halo);

      const feathers = [];
      for (let i = 0; i < WING_SPECS.length; i++) {
        const spec = WING_SPECS[i];
        const mesh = new THREE.Mesh(this._wingGeos[i], this.wingMat);
        mesh.name = 'avatar-wing-feather-' + i;
        mesh.position.set(spec.rootX, spec.rootY, spec.z);
        mesh.rotation.set(spec.tilt * 0.3, spec.sweep * 0.35, WING_FOLDED);
        mesh.scale.set(0.22, 0.55, 1);
        mesh.renderOrder = 2;
        mesh.frustumCulled = false;
        wing.add(mesh);
        feathers.push({
          mesh, index: i, angle: THREE.MathUtils.degToRad(spec.deg), folded: WING_FOLDED,
          delay: spec.delay, sweep: spec.sweep, tiltAngle: spec.tilt, rootX: spec.rootX, rootY: spec.rootY,
        });
      }

      const rootStar = new THREE.Mesh(starGeo, this.wingMat);
      rootStar.name = 'avatar-wing-star';
      rootStar.position.set(0.075, 0.008, -0.086);
      rootStar.renderOrder = 2;
      wing.add(rootStar);

      const rootGlow = makeGlowSprite(0xffb35a, 0.62, 0.16);
      rootGlow.position.set(0.12, 0.0, -0.04);
      rootGlow.renderOrder = 4;
      wing.add(rootGlow);
      this.wingGlowSprites.push({ sprite: rootGlow, base: 0.16 });

      const tipGlow = makeGlowSprite(0xffd68c, 0.17, 0.20);
      tipGlow.position.set(0.72, 0.55, -0.06);
      tipGlow.renderOrder = 4;
      wing.add(tipGlow);
      this.wingGlowSprites.push({ sprite: tipGlow, base: 0.20 });

      this.wingPairs.push({ wing, sx, feathers, halo, rootStar, rootGlow, tipGlow, delay: sx > 0 ? 0.0 : 0.035 });
    }
  }

  // ────────────────────────────── 对外动作接口 ──────────────────────────────
  /** 通知表现层播放一次性小反馈（仅 land / jump）。 */
  notify(type) {
    if (type === 'land') this.landTimer = 0.16;
    else if (type === 'jump') this.jumpTimer = 0.13;
  }

  /** 0..1 相机可见系数：越接近 0 角色越透明，胸火、围巾、四肢保留最低剪影。大件在 f<0.4 时隐藏。 */
  setCameraVisibility(factor) {
    const f = clamp(Number.isFinite(factor) ? factor : 1, 0.16, 1);
    this.visibility = f;
    const hideLarge = f < 0.4;
    for (const mesh of this.occluders) mesh.visible = !hideLarge;
    for (const entry of this.fadeMaterials) {
      entry.material.opacity = entry.baseOpacity * (entry.floor + (1 - entry.floor) * f);
    }
    this._applyGlowOpacity();
    this._syncLight();
  }

  /** 剩余光羽数量：联动胸火亮度、照明范围与火晶自发光。 */
  setFeathers(count, max = 3) {
    const ratio = max > 0 ? clamp(count / max, 0, 1) : 1;
    this.glowRatio = ratio;
    this.lightFactor = 0.35 + 0.65 * ratio;
    this.light.distance = 7 + 5 * ratio;
    this.flameMat.emissiveIntensity = 0.72 + 0.32 * ratio;
    this._syncLight();
    this._applyGlowOpacity();
  }

  /** 立即把角色放到重生点，重置朝向与瞬时动画状态。 */
  snap(position, yaw = 0) {
    this.root.position.set(position.x, position.y, position.z);
    this.facingYaw = yaw + Math.PI;
    this.targetFacingYaw = this.facingYaw;
    this.root.rotation.y = this.facingYaw;
    this.walkPhase = 0;
    this.landTimer = 0;
    this.jumpTimer = 0;
  }

  _syncLight() {
    const breath = 1 + 0.035 * this._emberBreath;
    this.light.intensity = EMBER_LIGHT_BASE * this.lightFactor * (0.55 + 0.45 * this.visibility) * breath;
  }

  /** 所有发光辅助件（光尾、火种光晕、翼根光雾）共享同一套透明度联动；不触碰 wings.visible。 */
  _applyGlowOpacity(chestPulse = 1) {
    const f = this.visibility;
    const keep = 0.5 + 0.5 * f;
    this.ribbonMat.opacity = 0.62 + 0.38 * f;
    this.trailGlow.material.opacity = this.trailGlow.material.userData.baseOpacity * keep * (0.70 + 0.30 * this.glowRatio);
    this.chestGlow.material.opacity = (0.14 + 0.08 * this.glowRatio) * keep * chestPulse;
    const show = clamp(this.wingAmount * 4, 0, 1);
    this.wingMat.opacity = show * (0.82 + 0.18 * f);
    this.wingHaloMat.opacity = show * (0.72 + 0.28 * f);
    for (const g of this.wingGlowSprites) g.sprite.material.opacity = g.base * keep * show;
  }

  // ────────────────────────────── 围巾光尾的连续飘动 ──────────────────────────────
  _updateTails(elapsed, speed, grounded, gliding) {
    const drift = clamp(speed / 6, 0, 1);
    const glide = this.wingAmount;
    for (const tail of this.tails) {
      const { origin: o, length: L, width: W, lateral, rise, fall, phase, waveSpeed, seg, cols, positions } = tail;
      const liftRise = rise * (1 - 0.55 * glide);
      const liftFall = fall * (1 - 0.78 * glide);
      let k = 0;
      for (let i = 0; i <= seg; i++) {
        const sBase = i / seg;
        for (let j = 0; j < cols; j++) {
          const m = j / (cols - 1) * 2 - 1;
          const s = sBase * (1 - (1 - Math.abs(m)) * 0.065 * smooth01((sBase - 0.45) / 0.55));
          const wave = Math.sin(s * 4.6 - elapsed * waveSpeed + phase);
          const wave2 = Math.sin(s * 8.1 - elapsed * waveSpeed * 1.45 + phase * 1.7);
          const amp = (0.060 + 0.026 * drift) * (1 - 0.5 * glide);
          const cy = o[1] + L * (liftRise * s - liftFall * s * s) + wave * amp * s + wave2 * amp * 0.32 * s * s;
          const cz = o[2] - L * s * (0.64 + 0.26 * glide) + Math.cos(s * 4.2 - elapsed * waveSpeed * 0.8 + phase) * 0.018 * s * (1 - 0.5 * glide);
          const cx = o[0] + lateral * Math.pow(s, 1.1) + (Math.sin(s * 3.2 - elapsed * waveSpeed * 0.75 + phase) * (0.060 + 0.026 * drift) + Math.sin(s * 6.0 - elapsed * waveSpeed * 1.2 + phase * 2.0) * 0.020) * s * (1 - 0.4 * glide);
          const halfW = 0.5 * W * sampleStops(TAIL_WIDTH_STOPS, s);
          const twist = Math.sin(s * 2.8 - elapsed * 2.2 + phase) * (0.30 - 0.14 * glide) + lateral * 0.55 * s;
          const sideX = Math.cos(twist);
          const sideY = Math.sin(twist) * 0.55;
          positions[k++] = cx + sideX * m * halfW;
          positions[k++] = cy + sideY * m * halfW + (1 - m * m) * 0.012;
          positions[k++] = cz;
        }
      }
      tail.geo.attributes.position.needsUpdate = true;
    }
  }

  /**
   * 每帧表现更新。dt 可为 0；单帧步长上限 0.05s。
   * state: { position, velocity, grounded, gliding, facingYaw }
   */
  update(dt, elapsed, state) {
    const pos = state.position;
    const vel = state.velocity;
    const speed = Math.hypot(vel.x, vel.z);
    const grounded = Boolean(state.grounded);
    const gliding = Boolean(state.gliding);
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.05);
    const t = Number.isFinite(elapsed) ? elapsed : 0;

    if (Number.isFinite(state.facingYaw)) this.targetFacingYaw = state.facingYaw;
    this.facingYaw = dampAngle(this.facingYaw, this.targetFacingYaw, 15, safeDt);
    this.root.rotation.y = this.facingYaw;

    // 光翼展开量先更新，姿态、尾巴与披风都以它作为平滑的“滑翔混合量”。
    this.wingAmount = clamp(damp(this.wingAmount, gliding ? 1 : 0, gliding ? 17 : 11, safeDt), 0, 1);
    if (!gliding && this.wingAmount < 0.012) this.wingAmount = 0;
    const glide = this.wingAmount;

    // 步行动画相位；空中不推进。
    if (grounded && speed > 0.3) this.walkPhase += speed * safeDt * 2.05;
    const moveBlend = grounded ? clamp(speed / 6, 0, 1) : 0;
    const swing = Math.sin(this.walkPhase) * 0.56 * moveBlend;

    // 落地压扁与起跳轻拉伸（表现层，不影响物理）。
    const landPhase = this.landTimer > 0 ? 1 - this.landTimer / 0.16 : 0;
    this.landTimer = Math.max(0, this.landTimer - safeDt);
    const jumpPhase = this.jumpTimer > 0 ? 1 - this.jumpTimer / 0.13 : 0;
    this.jumpTimer = Math.max(0, this.jumpTimer - safeDt);
    const squash = 1 - 0.10 * Math.sin(clamp(landPhase, 0, 1) * Math.PI);
    const stretch = 1 + 0.065 * Math.sin(clamp(jumpPhase, 0, 1) * Math.PI);
    this.tilt.scale.set(1 + (1 - squash) * 0.65, squash * stretch, 1 + (1 - squash) * 0.65);

    // 腿：髋摆 + 膝屈；空中收腿，滑翔时双腿向后轻飘。
    const rise = smooth01((vel.y + 2.5) / 7.0);
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i];
      const sign = i === 0 ? 1 : -1;
      const phase = this.walkPhase + (i === 0 ? 0 : Math.PI);
      let hipX, kneeX;
      if (grounded) {
        hipX = Math.sin(phase) * 0.56 * moveBlend;
        const bend = Math.max(0, -Math.cos(phase + 0.35));
        kneeX = 0.035 + moveBlend * (0.07 + 0.52 * bend);
      } else {
        const bend0 = Math.max(0, -Math.cos(phase + 0.35));
        const idleKnee = 0.05;
        const jumpHipA = lerp(-0.14, -0.32, rise), jumpHipB = lerp(0.12, 0.24, rise);
        const jumpKneeA = lerp(0.40, 0.56, rise), jumpKneeB = lerp(0.32, 0.28, rise);
        const airHip = sign > 0 ? jumpHipA : jumpHipB;
        const airKnee = sign > 0 ? jumpKneeA : jumpKneeB;
        const glideHip = sign > 0 ? 0.235 : 0.150;
        const glideKnee = sign > 0 ? 0.30 : 0.20;
        hipX = lerp(airHip, glideHip, glide);
        kneeX = lerp(airKnee, glideKnee, glide);
        // 保留一点地面步态的余波，防止切换生硬。
        hipX += Math.sin(phase) * 0.06 * moveBlend * (1 - glide);
        kneeX += bend0 * 0.05 * (1 - glide);
      }
      leg.hip.rotation.x = hipX;
      leg.knee.rotation.x = kneeX;
    }

    // 手臂：自然反相摆动；空中舒展、滑翔时后掠，像缩小的一对翼。
    const airOut = clamp(1 - moveBlend, 0, 1);
    for (let i = 0; i < this.arms.length; i++) {
      const arm = this.arms[i];
      const sign = i === 0 ? 1 : -1;
      const phase = this.walkPhase + (i === 0 ? 0 : Math.PI);
      const armSin = Math.sin(phase);
      const groundX = -armSin * 0.48 * moveBlend;
      const airHip = lerp(-0.26, -0.40, rise);
      const glideHip = 0.50;
      const shoulderX = grounded ? groundX : lerp(airHip, glideHip, glide);
      const outZ = arm.sx * (0.30 + Math.sin(t * 1.7) * 0.010 + (grounded ? 0 : 0.20 * (1 - glide) + 0.34 * glide));
      arm.shoulder.rotation.x = shoulderX;
      arm.shoulder.rotation.z = outZ;
      const forward = Math.max(0, -armSin) * moveBlend;
      const elbowX = -(0.24 + 0.30 * forward + (grounded ? 0 : (1 - glide) * 0.14 + glide * -0.06));
      arm.elbow.rotation.x = elbowX;
    }

    // 身体前倾：走路时轻微、滑翔时明显，让速度与方向感更清楚。
    const leanTarget = grounded ? moveBlend * 0.075 : gliding ? 0.24 : clamp(vel.y * 0.008, -0.12, 0.12);
    this.tilt.rotation.x = damp(this.tilt.rotation.x, leanTarget, 10, safeDt);
    this.tilt.rotation.z = damp(this.tilt.rotation.z, 0, 8, safeDt);

    // 披风轻摆：走动时随步幅起伏，滑翔时被风托向身后。
    const cloakTarget = (grounded
      ? 0.018 * moveBlend + Math.sin(this.walkPhase * 2) * 0.012 * moveBlend
      : 0.030 + 0.095 * glide)
      + Math.sin(t * 1.55) * 0.012 + Math.sin(t * 2.6 + 0.4) * 0.006;
    this.cloakPivot.rotation.x = damp(this.cloakPivot.rotation.x, cloakTarget, 8, safeDt);
    this.cloakPivot.rotation.z = Math.sin(t * 1.15 + 0.5) * 0.015 + Math.sin(this.walkPhase) * 0.018 * moveBlend;

    // 头部：滑翔时微微抬头看前方，站立时随呼吸轻点。
    const headTarget = (grounded ? moveBlend * 0.022 : -0.055 - 0.05 * glide) + Math.sin(t * 1.7) * 0.008;
    this.headPivot.rotation.x = damp(this.headPivot.rotation.x, headTarget, 7, safeDt);
    this.headPivot.rotation.z = Math.sin(t * 1.1) * 0.010 + Math.sin(this.walkPhase) * 0.012 * moveBlend;

    // 悬浮/呼吸起伏。
    let bob = 0;
    if (grounded) bob = speed > 0.3 ? Math.abs(Math.sin(this.walkPhase)) * 0.032 : Math.sin(t * 1.7) * 0.011;
    else if (gliding) bob = Math.sin(t * 2.5) * 0.028;
    this.root.position.set(pos.x, pos.y + bob, pos.z);

    this._updateWings(t);
    this._updateTails(t, speed, grounded, gliding);
    this._updateEmber(t, safeDt);

    this._applyGlowOpacity(1 + 0.05 * Math.sin(t * 4.6));
    this._syncLight();
  }

  _updateWings(t) {
    const w = this.wingAmount;
    this.wings.visible = w > 0.008;
    this.wings.scale.setScalar(Math.max(0.001, 0.34 + 0.66 * w));
    const flutter = Math.sin(t * 3.0) * 0.050 + Math.sin(t * 4.7 + 0.8) * 0.022;
    for (const pair of this.wingPairs) {
      const wing = pair.wing;
      wing.rotation.z = -0.045 + flutter * w;
      wing.rotation.x = Math.sin(t * 2.3 + pair.sx * 1.1) * 0.022 * w;
      for (const f of pair.feathers) {
        const start = f.delay * 0.45;
        const localT = clamp((w - start) / Math.max(0.05, 1 - start), 0, 1);
        const open = easeOutCubic(localT);
        const wave = Math.sin(t * 2.9 + f.index * 0.42 + (pair.sx > 0 ? 0 : 1.2));
        f.mesh.rotation.z = lerp(f.folded, f.angle, open) + wave * 0.034 * w * (0.4 + f.index * 0.07);
        f.mesh.rotation.y = f.sweep * (0.35 + 0.65 * open) + wave * 0.024 * w;
        f.mesh.rotation.x = f.tiltAngle * open;
        f.mesh.scale.set(lerp(0.22, 1, open), lerp(0.55, 1, open), 1);
      }
      const mainOpen = easeOutCubic(clamp((w - pair.delay) / (1 - pair.delay), 0, 1));
      pair.rootGlow.position.set(0.12, 0.0, -0.04);
      pair.rootGlow.scale.setScalar(0.60 + 0.20 * mainOpen);
      pair.tipGlow.position.set(lerp(0.40, 0.82, mainOpen), lerp(0.28, 0.64, mainOpen), -0.06);
      pair.tipGlow.scale.setScalar(0.12 + 0.11 * mainOpen);
    }
  }

  _updateEmber(t, safeDt) {
    const breath = Math.sin(t * 3.2);
    this._emberBreath = Math.sin(t * 4.6 + 0.5);
    this.chest.rotation.y = t * 1.45;
    this.chest.rotation.z = Math.sin(t * 0.9) * 0.08;
    this.chest.position.y = breath * 0.008;
    const coreScale = (0.90 + 0.12 * this.glowRatio) * (1 + Math.sin(t * 4.6) * 0.032);
    this.chest.scale.setScalar(coreScale);
    this.chestGlow.scale.setScalar((0.54 + 0.16 * this.glowRatio) * (1 + Math.sin(t * 4.6) * 0.035));
    this.emberRing.rotation.x = 0.55 + Math.sin(t * 0.8) * 0.24;
    this.emberRing.rotation.y = 0.25 + Math.cos(t * 0.65) * 0.32;
    this.emberRing.rotation.z = Math.sin(t * 0.5) * 0.25;
    const a = t * 1.35;
    this.emberMotes[0].position.set(Math.cos(a) * 0.118, Math.sin(a) * 0.094, 0.040 + Math.sin(a) * 0.022);
    this.emberMotes[0].rotation.z = a * 1.4;
    this.emberMotes[1].position.set(Math.cos(a + Math.PI + 0.55) * 0.098, Math.sin(a + Math.PI + 0.55) * 0.078, 0.044 - Math.cos(a) * 0.020);
    this.emberMotes[1].rotation.z = -a * 1.8;
    this.trailGlow.position.set(0.19, 1.12 + Math.sin(t * 2.7) * 0.03, -0.36 - this.wingAmount * 0.16);
  }
}