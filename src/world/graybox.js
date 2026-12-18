import * as THREE from 'three';
import { COURSE, buildSolidSpecs, buildCourseAABBs } from './course.js';
import { getGlowTexture, makeGlowSprite, makeLabelSprite } from './visual-utils.js';

const TONES = {
  ember: { top: 0x968673, side: 0x40394b, edge: 0xf6bd74, accent: 0xffc27a, under: 0x2b2740 },
  slate: { top: 0x74819c, side: 0x25334f, edge: 0xa6c8ff, accent: 0x9bc7ff, under: 0x1b2942 },
  dusk: { top: 0x7879a6, side: 0x2a2c57, edge: 0xcfc6ff, accent: 0xffc57a, under: 0x1d1e42 },
  aether: { top: 0x978bc2, side: 0x362c62, edge: 0xe4d0ff, accent: 0xffd8a0, under: 0x26204c },
};

const LABEL_COLORS = {
  ember: '#ffe0b0',
  dusk: '#d9e5ff',
  aether: '#f2ddff',
  warm: '#ffe2a6',
};

const COLD = new THREE.Color(0x8fc8ff);
const WARM = new THREE.Color(0xffcb7a);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function damp(current, target, lambda, dt) {
  if (dt <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

/**
 * 风蚀回廊灰盒场景：所有地形、光站、远景与天空均由 Three.js 几何体和 canvas 贴图程序化生成。
 * 平台与残柱的碰撞盒由 course.js 生成；本类只负责视觉、动画与光站状态显示。
 */
export class GrayboxWorld {
  constructor(scene, course = COURSE) {
    this.scene = scene;
    this.course = course;
    this.root = new THREE.Group();
    this.root.name = 'graybox-world';
    this.solids = buildSolidSpecs(course);
    this.boxes = buildCourseAABBs(course);
    this.stationVisuals = new Map();
    this.floaters = [];
    this.rng = mulberry32(20261218);
    this.materials = this._createMaterials();
    this._buildEnvironment();
    this._buildSolids();
    this._buildGuides();
    this._buildStations();
    this._buildLabels();
    this._buildDressing();
    scene.add(this.root);
    scene.add(this.sky);
  }

  _createMaterials() {
    const side = {}, top = {}, edge = {}, edgeBright = {}, accent = {}, under = {}, guide = {};
    for (const [tone, c] of Object.entries(TONES)) {
      side[tone] = new THREE.MeshStandardMaterial({ color: c.side, roughness: 0.88, metalness: 0.05 });
      top[tone] = new THREE.MeshStandardMaterial({ color: c.top, roughness: 0.8, metalness: 0.04 });
      edge[tone] = new THREE.LineBasicMaterial({ color: c.edge, transparent: true, opacity: 0.34 });
      edgeBright[tone] = new THREE.LineBasicMaterial({ color: c.edge, transparent: true, opacity: 0.62 });
      accent[tone] = new THREE.MeshStandardMaterial({ color: c.edge, emissive: c.accent, emissiveIntensity: 0.8, roughness: 0.35 });
      under[tone] = new THREE.MeshStandardMaterial({ color: c.under, roughness: 0.95, metalness: 0.02, flatShading: true });
      guide[tone] = new THREE.MeshBasicMaterial({ color: c.accent, transparent: true, opacity: 0.72 });
    }
    return { side, top, edge, edgeBright, accent, under, guide };
  }

  // ────────────────────────────── 环境：天空、星点、云海、远岛 ──────────────────────────────
  _buildEnvironment() {
    const scene = this.scene;
    scene.fog = new THREE.FogExp2(0x0c1830, 0.0105);

    // 渐变暮色天空穹顶（跟随相机，永远处于最远处）。
    const skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      uniforms: {
        uTop: { value: new THREE.Color(0x070f22) },
        uHorizon: { value: new THREE.Color(0x344673) },
        uBottom: { value: new THREE.Color(0x0a1227) },
        uGlow: { value: new THREE.Color(0xffb36a) },
        uSunDir: { value: new THREE.Vector3(-0.55, 0.0, -0.83).normalize() },
      },
      vertexShader: [
        'varying vec3 vDir;',
        'void main() {',
        '  vDir = position;',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}',
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBottom; uniform vec3 uGlow; uniform vec3 uSunDir;',
        'varying vec3 vDir;',
        'void main() {',
        '  vec3 dir = normalize(vDir);',
        '  float h = dir.y;',
        '  vec3 col = mix(uHorizon, uTop, smoothstep(0.0, 0.72, h));',
        '  col = mix(uBottom, col, smoothstep(-0.28, 0.04, h));',
        '  float sun = max(dot(normalize(vec3(dir.x, 0.0, dir.z)), normalize(uSunDir)), 0.0);',
        '  float halo = pow(sun, 5.0) * (1.0 - smoothstep(0.0, 0.46, abs(h)));',
        '  col += uGlow * halo * 0.42;',
        '  col += uGlow * pow(sun, 28.0) * 0.24;',
        '  float grain = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;',
        '  col += grain * 0.012;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 18), skyMaterial);
    this.sky.scale.setScalar(200);
    this.sky.renderOrder = -100;
    this.sky.frustumCulled = false;
    this.skyMaterial = skyMaterial;

    // 星点：冷白为主，少量暖金；两层尺寸形成层次。
    const starLayers = [
      { count: 460, size: 1.0, maxWarm: 0.18, minRadius: 170, maxRadius: 192 },
      { count: 80, size: 1.9, maxWarm: 0.45, minRadius: 150, maxRadius: 180 },
    ];
    for (const layer of starLayers) {
      const positions = new Float32Array(layer.count * 3);
      const colors = new Float32Array(layer.count * 3);
      for (let i = 0; i < layer.count; i++) {
        const az = this.rng() * Math.PI * 2;
        const y = 0.06 + this.rng() * 0.94;
        const hr = Math.sqrt(Math.max(0, 1 - y * y));
        const r = layer.minRadius + this.rng() * (layer.maxRadius - layer.minRadius);
        positions[i * 3] = Math.cos(az) * hr * r;
        positions[i * 3 + 1] = y * r;
        positions[i * 3 + 2] = Math.sin(az) * hr * r;
        const warm = this.rng() < layer.maxWarm;
        const bright = 0.55 + this.rng() * 0.45;
        colors[i * 3] = bright;
        colors[i * 3 + 1] = bright * (warm ? 0.82 : 0.92);
        colors[i * 3 + 2] = bright * (warm ? 0.62 : 1.0);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const material = new THREE.PointsMaterial({
        size: layer.size,
        sizeAttenuation: true,
        map: this._glowTexture(),
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const stars = new THREE.Points(geometry, material);
      stars.frustumCulled = false;
      stars.renderOrder = -50;
      this.root.add(stars);
      this.starPoints = stars;
    }

    // 云海：低处的深色底海 + 若干半透明云团，只作氛围，不参与碰撞。
    const seaMaterial = new THREE.MeshBasicMaterial({ color: 0x10213f, transparent: true, opacity: 0.78, depthWrite: false });
    const sea = new THREE.Mesh(new THREE.CircleGeometry(110, 40), seaMaterial);
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(0, -10.5, -18);
    this.root.add(sea);
    this.clouds = [];
    for (let i = 0; i < 9; i++) {
      const radius = 9 + this.rng() * 16;
      const tint = i % 2 === 0 ? 0x6a7fbf : 0x4b5c98;
      const material = new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: 0.055 + this.rng() * 0.055, depthWrite: false });
      const cloud = new THREE.Mesh(new THREE.CircleGeometry(radius, 28), material);
      cloud.rotation.x = -Math.PI / 2;
      cloud.scale.set(1.5 + this.rng() * 0.7, 0.65 + this.rng() * 0.4, 1);
      cloud.position.set((this.rng() - 0.5) * 70, -8.4 - this.rng() * 1.5, -15 + (this.rng() - 0.5) * 70);
      cloud.userData.drift = (this.rng() - 0.5) * 0.05;
      cloud.userData.phase = this.rng() * Math.PI * 2;
      this.root.add(cloud);
      this.clouds.push(cloud);
    }

    // 远景浮岛：在赛道两侧形成纵深与参照，不阻挡主路线。
    this.islands = [];
    const islandColors = [0x2f375e, 0x343865, 0x29345a, 0x3a3766];
    for (let i = 0; i < 12; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const radius = 1.4 + this.rng() * 2.2;
      const group = new THREE.Group();
      const rockMaterial = new THREE.MeshStandardMaterial({ color: islandColors[i % islandColors.length], roughness: 0.96, flatShading: true });
      const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 0), rockMaterial);
      rock.scale.set(1.25, 0.52, 0.95);
      rock.rotation.y = this.rng() * Math.PI;
      group.add(rock);
      if (i % 3 === 0) {
        // 远岛上的微光晶簇，为世界添一点“有遗迹在沉眠”的暗示。
        const crystalMat = new THREE.MeshStandardMaterial({ color: 0xffdba9, emissive: 0xffb45e, emissiveIntensity: 1.6, roughness: 0.3 });
        const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.16 + this.rng() * 0.1, 0), crystalMat);
        crystal.position.set(0.1, radius * 0.3, 0);
        group.add(crystal);
        const glow = makeGlowSprite(0xffc37f, 1.7, 0.36);
        glow.position.copy(crystal.position);
        group.add(glow);
      }
      group.position.set(
        side * (23 + this.rng() * 20),
        -2.0 + this.rng() * 10.5,
        5 - this.rng() * 68
      );
      group.userData = { baseY: group.position.y, phase: this.rng() * Math.PI * 2, speed: 0.15 + this.rng() * 0.2, rot: (this.rng() - 0.5) * 0.035 };
      this.root.add(group);
      this.islands.push(group);
    }
  }

  _glowTexture() {
    return getGlowTexture();
  }

  // ────────────────────────────── 平台与残柱 ──────────────────────────────
  _buildSolids() {
    for (const solid of this.solids) {
      if (solid.kind === 'platform') this._buildPlatform(solid);
      else this._buildPillar(solid);
    }
    this.sun = new THREE.DirectionalLight(0xffd3a2, 1.65);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -15;
    this.sun.shadow.camera.right = 15;
    this.sun.shadow.camera.top = 15;
    this.sun.shadow.camera.bottom = -15;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 64;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.06;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0x91a8ff, 0x2a2040, 1.05);
    this.scene.add(this.hemi);
    this.fill = new THREE.DirectionalLight(0x7fa8ff, 0.36);
    this.fill.position.set(-14, 8, -18);
    this.scene.add(this.fill);
  }

  _buildPlatform(p) {
    const tone = TONES[p.tone] ? p.tone : 'slate';
    // 侧体停在顶板下方，避免两个共面的顶面产生深度冲突（z-fighting 条纹）。
    const bodyH = Math.max(0.12, p.thickness - 0.07);
    const bodyGeo = new THREE.BoxGeometry(p.w, bodyH, p.d);
    const body = new THREE.Mesh(bodyGeo, this.materials.side[tone]);
    body.position.set(p.x, p.top - 0.07 - bodyH / 2, p.z);
    body.castShadow = true;
    body.receiveShadow = true;
    this.root.add(body);

    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(bodyGeo), this.materials.edge[tone]);
    edges.position.copy(body.position);
    this.root.add(edges);

    // 顶板：顶面与碰撞面严格齐平（p.top），只向四周多出 2.5cm 的勾边。
    const plateH = 0.07;
    const plateGeo = new THREE.BoxGeometry(p.w + 0.05, plateH, p.d + 0.05);
    const plate = new THREE.Mesh(plateGeo, this.materials.top[tone]);
    plate.position.set(p.x, p.top - plateH / 2, p.z);
    plate.receiveShadow = true;
    this.root.add(plate);
    const plateEdges = new THREE.LineSegments(new THREE.EdgesGeometry(plateGeo), this.materials.edgeBright[tone]);
    plateEdges.position.copy(plate.position);
    this.root.add(plateEdges);

    // 浮空倒锥：纯装饰，让白盒平台读起来像被托起的遗迹。
    const coneR = Math.min(p.w, p.d) * 0.36;
    const coneH = Math.min(2.5, 0.85 + coneR * 0.72);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(coneR, coneH, 4, 1), this.materials.under[tone]);
    cone.rotation.y = Math.PI / 4;
    cone.rotation.x = Math.PI;
    cone.position.set(p.x, p.top - p.thickness - coneH / 2 + 0.04, p.z);
    cone.castShadow = false;
    this.root.add(cone);

    // 平台后部与侧缘的低矮“灯钉”：在暗处标出可站立的范围，不参与碰撞。
    const halfW = p.w / 2 - 0.28;
    const halfD = p.d / 2 - 0.28;
    for (const [sx, sz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
      const pin = new THREE.Mesh(new THREE.OctahedronGeometry(0.06, 0), this.materials.accent[tone]);
      pin.position.set(p.x + sx * halfW, p.top + 0.05, p.z + sz * halfD);
      pin.scale.set(1, 0.55, 1);
      this.root.add(pin);
    }
  }

  _buildPillar(p) {
    const tone = TONES[p.tone] ? p.tone : 'slate';
    const cx = p.x, cz = p.z, cy = p.base + p.h / 2;
    const geo = new THREE.BoxGeometry(p.w, p.h, p.d);
    const body = new THREE.Mesh(geo, this.materials.side[tone]);
    body.position.set(cx, cy, cz);
    body.castShadow = true;
    body.receiveShadow = true;
    this.root.add(body);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), this.materials.edgeBright[tone]);
    edges.position.copy(body.position);
    this.root.add(edges);
    const capGeo = new THREE.BoxGeometry(p.w + 0.1, 0.12, p.d + 0.1);
    const cap = new THREE.Mesh(capGeo, this.materials.top[tone]);
    cap.position.set(cx, p.base + p.h + 0.02, cz);
    cap.castShadow = true;
    cap.receiveShadow = true;
    this.root.add(cap);
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.1, 0), this.materials.accent[tone]);
    gem.position.set(cx, p.base + p.h + 0.36, cz);
    this.root.add(gem);
    const glow = makeGlowSprite(TONES[tone].accent, 1.1, 0.32);
    glow.position.copy(gem.position);
    this.root.add(glow);
    const top = p.base + p.h;
    this.floaters.push({ object: gem, baseY: gem.position.y, amplitude: 0.05, speed: 1.3 + this.rng(), phase: this.rng() * 6.28 });
    return top;
  }

  // ────────────────────────────── 路线引导光带与滑翔光点 ──────────────────────────────
  _addGuideSegment(from, to, tone) {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const dz = to[2] - from[2];
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.01) return;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.022, length), this.materials.guide[tone] || this.materials.guide.slate);
    mesh.position.set((from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + 0.026, (from[2] + to[2]) / 2);
    mesh.rotation.y = Math.atan2(dx, dz);
    mesh.rotation.x = -Math.atan2(dy, Math.hypot(dx, dz));
    mesh.renderOrder = 1;
    this.root.add(mesh);
  }

  _buildGuides() {
    const g = (from, to, tone) => this._addGuideSegment(from, to, tone);
    g([0, 0, 6.8], [0, 0, 2.65], 'ember');
    g([0, 0.9, -0.35], [0, 0.9, -2.45], 'ember');
    g([-1.6, 1.1, -4.2], [-1.6, 1.1, -7.25], 'slate');
    g([0.6, 1.3, -9.85], [0.6, 1.3, -13.05], 'slate');
    g([0, 1.3, -15.45], [-2.05, 1.3, -18.85], 'dusk');
    g([-2.35, 2.0, -20.25], [-0.35, 2.0, -22.6], 'dusk');
    g([0.8, 3.0, -23.45], [0.8, 3.0, -25.2], 'dusk');
    g([0, 1.6, -35.0], [0, 1.6, -38.9], 'aether');

    // hop2 前缘的起跳横线。
    const takeoff = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.022, 0.09), this.materials.guide.dusk);
    takeoff.position.set(0.8, 3.026, -25.28);
    this.root.add(takeoff);

    // 滑翔弧线的光点：从起跳台前方向望风台连成一条柔光虚线。
    this.glideOrbs = [];
    const orbCount = 6;
    for (let i = 0; i < orbCount; i++) {
      const t = (i + 0.6) / orbCount;
      const orb = makeGlowSprite(0xffd69a, 0.42 + 0.1 * Math.sin(t * Math.PI), 0.62);
      orb.position.set(0.8 * (1 - t) + 0.0 * t, 4.45 * (1 - t) + 2.72 * t + Math.sin(t * Math.PI) * 0.35, -26.35 * (1 - t) + -32.2 * t);
      orb.userData = { baseY: orb.position.y, phase: i * 0.9, baseOpacity: 0.5 };
      this.root.add(orb);
      this.glideOrbs.push(orb);
    }
  }

  // ────────────────────────────── 光站 ──────────────────────────────
  _buildStations() {
    for (const station of this.course.stations) {
      const group = new THREE.Group();
      group.name = `station-${station.id}`;
      group.position.set(station.x, station.y, station.z);

      const baseMat = new THREE.MeshStandardMaterial({ color: 0x232a4a, roughness: 0.8, metalness: 0.15 });
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.72, 0.16, 8), baseMat);
      base.position.y = 0.08;
      base.castShadow = true;
      base.receiveShadow = true;
      group.add(base);

      const ringMat = new THREE.MeshStandardMaterial({ color: 0x8fc8ff, emissive: 0x6eabff, emissiveIntensity: 1.0, roughness: 0.35, metalness: 0.3 });
      const ringA = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.032, 6, 28), ringMat);
      ringA.rotation.x = Math.PI / 2;
      ringA.position.y = 0.24;
      group.add(ringA);
      const ringB = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.018, 6, 24), ringMat);
      ringB.rotation.x = Math.PI / 2;
      ringB.position.y = 0.66;
      group.add(ringB);

      const coreMat = new THREE.MeshStandardMaterial({ color: 0xfff0d0, emissive: 0x6eabff, emissiveIntensity: 1.8, roughness: 0.25, metalness: 0.05 });
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), coreMat);
      core.position.y = 1.25;
      group.add(core);

      const halo = makeGlowSprite(0x8fc8ff, 1.45, 0.18);
      halo.position.y = 1.25;
      group.add(halo);

      const beamMat = new THREE.MeshBasicMaterial({ color: 0x8fc8ff, transparent: true, opacity: 0.06, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.19, 5.2, 10, 1, true), beamMat);
      beam.position.y = 2.9;
      beam.renderOrder = 2;
      group.add(beam);

      const orbit = new THREE.Group();
      orbit.position.y = 0.86;
      const shardMat = new THREE.MeshBasicMaterial({ color: 0xbfe3ff, transparent: true, opacity: 0.75 });
      for (let i = 0; i < 3; i++) {
        const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.04, 0), shardMat);
        const a = (i / 3) * Math.PI * 2;
        shard.position.set(Math.cos(a) * 0.58, i * 0.11 - 0.08, Math.sin(a) * 0.58);
        orbit.add(shard);
      }
      group.add(orbit);

      const flashMat = new THREE.MeshBasicMaterial({ color: 0xffd598, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
      const flashRing = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 40), flashMat);
      flashRing.rotation.x = -Math.PI / 2;
      flashRing.position.y = 0.28;
      flashRing.renderOrder = 3;
      group.add(flashRing);

      const light = new THREE.PointLight(0x8fc8ff, 5, 9, 2);
      light.position.y = 1.35;
      group.add(light);

      this.root.add(group);
      const visual = {
        id: station.id, group, core, coreMat, ringA, ringB, ringMat, halo, beam, beamMat, orbit, shardMat,
        flashRing, flashMat, light, activated: false, current: false, activation: 0, presence: 0, flash: 0,
        phase: this.rng() * 6.28,
      };
      this.stationVisuals.set(station.id, visual);
    }
  }

  _buildLabels() {
    for (const label of this.course.labels) {
      const sprite = makeLabelSprite(label.text, {
        color: LABEL_COLORS[label.tone] || '#ffe6bd',
        worldHeight: label.size || 0.8,
        serif: !label.guide,
        weight: label.guide ? 600 : 700,
        background: label.guide ? 'rgba(9, 15, 36, 0.66)' : null,
        fontScale: label.guide ? 0.86 : 1,
      });
      sprite.position.set(label.x, label.y, label.z);
      this.root.add(sprite);
      if (label.guide) {
        this.floaters.push({ object: sprite, baseY: label.y, amplitude: 0.09, speed: 1.25, phase: 0.4 });
      }
    }
  }

  _buildDressing() {
    // 路线两旁漂浮的光尘：缓慢上下、左右漂移，增加微光冒险的空气感。
    const count = 110;
    const base = [];
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const x = (this.rng() - 0.5) * 13;
      const z = 9 - this.rng() * 52;
      const y = 0.6 + this.rng() * 6.2;
      base.push({ x, y, z, phase: this.rng() * Math.PI * 2, speed: 0.35 + this.rng() * 0.5, amp: 0.18 + this.rng() * 0.3 });
      positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      size: 0.11,
      sizeAttenuation: true,
      map: this._glowTexture(),
      color: 0xffd49a,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.dust = new THREE.Points(geometry, material);
    this.dust.frustumCulled = false;
    this.dustBase = base;
    this.root.add(this.dust);

    // 更细一层冷色星屑，与暖色光尘交错。
    const coolCount = 55;
    const coolPositions = new Float32Array(coolCount * 3);
    this.coolDustBase = [];
    for (let i = 0; i < coolCount; i++) {
      const item = { x: (this.rng() - 0.5) * 16, y: 0.4 + this.rng() * 7.5, z: 9 - this.rng() * 54, phase: this.rng() * 6.28, speed: 0.25 + this.rng() * 0.4, amp: 0.15 + this.rng() * 0.25 };
      this.coolDustBase.push(item);
      coolPositions[i * 3] = item.x; coolPositions[i * 3 + 1] = item.y; coolPositions[i * 3 + 2] = item.z;
    }
    const coolGeo = new THREE.BufferGeometry();
    coolGeo.setAttribute('position', new THREE.BufferAttribute(coolPositions, 3));
    const coolMat = new THREE.PointsMaterial({
      size: 0.085, sizeAttenuation: true, map: this._glowTexture(), color: 0xa9ceff,
      transparent: true, opacity: 0.46, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.coolDust = new THREE.Points(coolGeo, coolMat);
    this.coolDust.frustumCulled = false;
    this.root.add(this.coolDust);
  }

  // ────────────────────────────── 状态与动画 ──────────────────────────────
  setStationState(id, { activated, current } = {}) {
    const visual = this.stationVisuals.get(id);
    if (!visual) return;
    if (typeof activated === 'boolean') visual.activated = activated;
    if (typeof current === 'boolean') visual.current = current;
  }

  pulseStation(id) {
    const visual = this.stationVisuals.get(id);
    if (visual) visual.flash = 1;
  }

  update(dt, elapsed, focus, camera) {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    // 天空与太阳光跟随焦点，保证阴影贴图分辨率始终用在角色周围。
    if (camera) this.sky.position.copy(camera.position);
    this.sun.position.set(focus.x + 10, focus.y + 30, focus.z + 8);
    this.sun.target.position.set(focus.x, focus.y, focus.z);
    this.sun.target.updateMatrixWorld();

    for (const s of this.stationVisuals.values()) {
      s.activation = damp(s.activation, s.activated ? 1 : 0, 4.5, safeDt);
      s.presence = damp(s.presence, s.current ? 1 : 0, 4.5, safeDt);
      s.flash = Math.max(0, s.flash - safeDt / 0.9);
      const a = s.activation;
      const p = s.presence;
      const t = elapsed;
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.1 + s.phase);
      s.coreMat.emissive.copy(COLD).lerp(WARM, a);
      s.coreMat.emissiveIntensity = 1.15 + 1.6 * a + 0.55 * p + s.flash * 2.6;
      s.core.rotation.y += safeDt * (0.55 + 1.1 * a);
      s.core.position.y = 1.25 + Math.sin(t * 1.7 + s.phase) * (0.07 + 0.03 * p);
      s.ringMat.color.copy(COLD).lerp(WARM, a);
      s.ringMat.emissive.copy(COLD).lerp(WARM, a);
      s.ringMat.emissiveIntensity = 0.55 + 0.9 * a + 0.4 * p;
      s.ringA.rotation.z += safeDt * (0.25 + 0.45 * p);
      s.ringB.rotation.z -= safeDt * (0.4 + 0.5 * a);
      s.ringB.position.y = 0.66 + Math.sin(t * 1.3 + s.phase) * 0.04;
      s.orbit.rotation.y += safeDt * (0.45 + 0.5 * a);
      s.orbit.rotation.z = Math.sin(t * 0.7 + s.phase) * 0.12;
      s.shardMat.color.copy(COLD).lerp(WARM, a);
      s.shardMat.opacity = 0.55 + 0.3 * a;
      s.halo.material.color.copy(COLD).lerp(WARM, a);
      s.halo.material.opacity = 0.13 + 0.2 * a + 0.05 * p + 0.025 * pulse;
      s.halo.scale.setScalar(1.35 + 0.55 * a + 0.18 * p + 0.05 * pulse);
      s.halo.position.y = s.core.position.y;
      s.beamMat.color.copy(COLD).lerp(WARM, a);
      s.beamMat.opacity = 0.03 + 0.045 * a + 0.02 * p + 0.008 * pulse;
      s.beam.scale.x = 1 + 0.1 * pulse;
      s.beam.scale.z = s.beam.scale.x;
      s.light.color.copy(COLD).lerp(WARM, a);
      s.light.intensity = 4 + 9 * a + 3 * p + s.flash * 5;
      const fs = 0.6 + (1 - s.flash) * 3.4;
      s.flashRing.scale.setScalar(fs);
      s.flashMat.opacity = s.flash * 0.8;
      s.flashRing.visible = s.flash > 0.005;
    }

    for (const cloud of this.clouds) {
      cloud.rotation.z += cloud.userData.drift * safeDt;
      cloud.position.y += Math.sin(elapsed * 0.1 + cloud.userData.phase) * 0.0015;
    }
    for (const island of this.islands) {
      const d = island.userData;
      island.position.y = d.baseY + Math.sin(elapsed * d.speed + d.phase) * 0.35;
      island.rotation.y += d.rot * safeDt;
    }
    for (const floater of this.floaters) {
      floater.object.position.y = floater.baseY + Math.sin(elapsed * floater.speed + floater.phase) * floater.amplitude;
    }
    for (const orb of this.glideOrbs) {
      const d = orb.userData;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 1.8 + d.phase);
      orb.position.y = d.baseY + Math.sin(elapsed * 0.9 + d.phase) * 0.08;
      orb.material.opacity = 0.34 + 0.28 * pulse;
    }

    // 光尘漂移：只在数据层做小幅更新，开销可忽略。
    if (this.dust) {
      const pos = this.dust.geometry.attributes.position;
      for (let i = 0; i < this.dustBase.length; i++) {
        const b = this.dustBase[i];
        pos.array[i * 3] = b.x + Math.sin(elapsed * b.speed + b.phase) * 0.25;
        pos.array[i * 3 + 1] = b.y + Math.sin(elapsed * b.speed * 0.8 + b.phase * 1.7) * b.amp;
        pos.array[i * 3 + 2] = b.z + Math.cos(elapsed * b.speed * 0.6 + b.phase) * 0.2;
      }
      pos.needsUpdate = true;
    }
    if (this.coolDust) {
      const pos = this.coolDust.geometry.attributes.position;
      for (let i = 0; i < this.coolDustBase.length; i++) {
        const b = this.coolDustBase[i];
        pos.array[i * 3] = b.x + Math.sin(elapsed * b.speed + b.phase) * 0.2;
        pos.array[i * 3 + 1] = b.y + Math.cos(elapsed * b.speed * 0.8 + b.phase) * b.amp;
        pos.array[i * 3 + 2] = b.z;
      }
      pos.needsUpdate = true;
    }
  }
}
