import * as THREE from 'three';
import { COURSE, buildSolidSpecs, buildCourseAABBs } from './course.js';
import { getGlowTexture, makeGlowSprite } from './visual-utils.js';
import * as Props from './props.js';

const createWindmill = Props.createWindmill;
const createWindStele = Props.createWindStele;
const createWindChime = Props.createWindChime;
const createLighthouse = Props.createLighthouse;
const createWardenEcho = Props.createWardenEcho;

const COLD = new THREE.Color(0x7fd1e4);
const WARM = new THREE.Color(0xffc77a);

/** 眠风原的色板：暖金草浪、青绿高地、冷靛岩石与晨昏柔光。 */
const TONES = {
  meadow: { top: '#587f5d', light: '#83a36d', dark: '#3c6158', soil: 0x4b3e52, rock: [0x474a6b, 0x343b5c], grass: [0x5d8b60, 0x86a568, 0xb4ad70, 0x447364] },
  gold: { top: '#8c8455', light: '#b5a66b', dark: '#5f6a50', soil: 0x4e4252, rock: [0x4c4b6a, 0x373a5b], grass: [0x9a9257, 0xc2a969, 0x7e8a52, 0xd0b274] },
  teal: { top: '#3e746c', light: '#72a69a', dark: '#2d565c', soil: 0x354751, rock: [0x3d506b, 0x2b3e5b], grass: [0x4b8a7f, 0x78a795, 0x366b6d, 0x8ab39a] },
  stone: { top: '#64758c', light: '#8999af', dark: '#45536e', soil: 0x39455e, rock: [0x39465f, 0x2c3854], grass: [0x7c8c79, 0x657a70] },
  temple: { top: '#6b7a85', light: '#96a29a', dark: '#4a5964', soil: 0x414b5c, rock: [0x414d66, 0x303b55], grass: [0x7e927f, 0x9b9e78, 0x647e73] },
};

const SKY_BASE = {
  top: new THREE.Color(0x08162f),
  warm: new THREE.Color(0xf3a166),
  cool: new THREE.Color(0x284964),
  bottom: new THREE.Color(0x18324a),
  sun: new THREE.Color(0xffd08d),
};
const SKY_LIT = {
  top: new THREE.Color(0x152c46),
  warm: new THREE.Color(0xffcb8e),
  cool: new THREE.Color(0x4d6d78),
  bottom: new THREE.Color(0x315964),
  sun: new THREE.Color(0xffe3ae),
};
const FOG_BASE = new THREE.Color(0x3c556d);
const FOG_LIT = new THREE.Color(0x7a817f);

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

function roundedRectShape(w, d, r) {
  const hw = w / 2, hd = d / 2;
  const rr = Math.max(0.02, Math.min(r, hw - 0.01, hd - 0.01));
  const shape = new THREE.Shape();
  shape.moveTo(-hw + rr, -hd);
  shape.lineTo(hw - rr, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + rr);
  shape.lineTo(hw, hd - rr);
  shape.quadraticCurveTo(hw, hd, hw - rr, hd);
  shape.lineTo(-hw + rr, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - rr);
  shape.lineTo(-hw, -hd + rr);
  shape.quadraticCurveTo(-hw, -hd, -hw + rr, -hd);
  return shape;
}

function insideRoundedRect(x, z, w, d, r, margin = 0) {
  const hw = w / 2 - margin;
  const hd = d / 2 - margin;
  const rr = Math.min(r, hw, hd);
  if (Math.abs(x) > hw || Math.abs(z) > hd) return false;
  const cx = hw - rr, cz = hd - rr;
  const dx = Math.max(Math.abs(x) - cx, 0);
  const dz = Math.max(Math.abs(z) - cz, 0);
  return dx * dx + dz * dz <= rr * rr;
}

let cloudTexture = null;
function getCloudTexture() {
  if (cloudTexture) return cloudTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const rng = mulberry32(90417);
  for (let i = 0; i < 24; i++) {
    const x = 42 + rng() * 172;
    const y = 62 + rng() * 34;
    const r = 22 + rng() * 38;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const a = 0.16 + rng() * 0.22;
    g.addColorStop(0, 'rgba(255,255,255,' + a.toFixed(3) + ')');
    g.addColorStop(0.55, 'rgba(255,255,255,' + (a * 0.42).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  cloudTexture = new THREE.CanvasTexture(canvas);
  cloudTexture.colorSpace = THREE.SRGBColorSpace;
  cloudTexture.needsUpdate = true;
  return cloudTexture;
}

/** props 尚未提供雾障工厂时的轻量后备：软雾团墙，同样支持驱散动画与重置。 */
function createFallbackFogCurtain({ position = [0, 0, 0], width = 12, height = 7, depth = 1.5 } = {}) {
  const group = new THREE.Group();
  group.name = 'fallback-fog-curtain';
  group.position.set(position[0] || 0, position[1] || 0, position[2] || 0);
  const rng = mulberry32(7319);
  const tex = getCloudTexture();
  const puffs = [];
  for (let i = 0; i < 22; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex, color: i % 4 === 0 ? 0xffe1b4 : (i % 3 === 0 ? 0x9bc6da : 0xc8d9e6),
      transparent: true, opacity: 0.2, depthWrite: false, fog: false, blending: THREE.NormalBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set((rng() - 0.5) * width * 0.95, 0.4 + rng() * (height - 1.2), (rng() - 0.5) * depth);
    const s = 2.6 + rng() * 2.8;
    sprite.scale.set(s * 1.25, s, 1);
    sprite.renderOrder = 5;
    sprite.userData = { baseX: sprite.position.x, baseY: sprite.position.y, phase: rng() * 6.28, opacity: 0.16 + rng() * 0.17, speed: 0.22 + rng() * 0.3 };
    group.add(sprite);
    puffs.push(sprite);
  }
  let cleared = false;
  let clear = 0;
  return {
    group,
    get cleared() { return cleared; },
    get opacity() { return 1 - clear; },
    setCleared(value) {
      cleared = Boolean(value);
      if (!cleared) clear = Math.min(clear, 0.2);
    },
    update(dt, elapsed) {
      const safeDt = Math.min(Math.max(dt, 0), 0.05);
      clear = damp(clear, cleared ? 1 : 0, 2.3, safeDt);
      group.visible = clear < 0.985;
      for (const p of puffs) {
        const d = p.userData;
        p.position.x = d.baseX + Math.sin(elapsed * d.speed + d.phase) * 0.38;
        p.position.y = d.baseY + Math.cos(elapsed * d.speed * 0.7 + d.phase) * 0.22;
        p.material.opacity = d.opacity * (1 - clear);
      }
      group.scale.y = 1 + clear * 0.2;
    },
  };
}

/** 用于草地草丛的低面数叶片簇：三片带弯曲的细叶，单位高度约 0.6m。 */
function makeGrassTuftGeometry() {
  const positions = [];
  const blades = [
    { angle: -0.55, height: 0.58, width: 0.034, lean: 0.08 },
    { angle: 0.72, height: 0.48, width: 0.03, lean: -0.06 },
    { angle: 2.1, height: 0.4, width: 0.028, lean: 0.05 },
  ];
  for (const b of blades) {
    const ax = Math.cos(b.angle), az = Math.sin(b.angle);
    const px = -az, pz = ax;
    const w0 = b.width, w1 = b.width * 0.62;
    const midY = b.height * 0.55;
    const leanX = ax * b.lean, leanZ = az * b.lean;
    const p = (x, y, z) => positions.push(x, y, z);
    // 基部的两片三角 + 顶部尖端，构成略弯的叶形。
    p(-px * w0, 0, -pz * w0); p(px * w0, 0, pz * w0); p(px * w1 + leanX * 0.35, midY, pz * w1 + leanZ * 0.35);
    p(-px * w0, 0, -pz * w0); p(px * w1 + leanX * 0.35, midY, pz * w1 + leanZ * 0.35); p(-px * w1 + leanX * 0.35, midY, -pz * w1 + leanZ * 0.35);
    p(-px * w1 + leanX * 0.35, midY, -pz * w1 + leanZ * 0.35); p(px * w1 + leanX * 0.35, midY, pz * w1 + leanZ * 0.35); p(leanX, b.height, leanZ);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * 眠风原世界：程序化天空、浮空草甸、草木花海、风铃/风车/灯塔、粒子与光站。
 * 仅负责视觉与状态表现；碰撞、谜题与存档分别由 course/chapter/game 处理。
 */
export class MoorWorld {
  constructor(scene, course = COURSE) {
    this.scene = scene;
    this.course = course;
    this.root = new THREE.Group();
    this.root.name = 'moor-of-winds';
    this.solidSpecs = buildSolidSpecs(course);
    this.allBoxes = buildCourseAABBs(course, { includeBarrier: true });
    this.solidBoxes = buildCourseAABBs(course, { includeBarrier: false });
    this.boxes = this.allBoxes;
    this.barrierBox = this.allBoxes.find((b) => b.role === 'barrier') || null;
    this.stationVisuals = new Map();
    this.bells = new Map();
    this.platformVisuals = new Map();
    this.exclusions = [];
    this.clouds = [];
    this.islands = [];
    this.floaters = [];
    this.guideOrbs = [];
    this._labelPos = new THREE.Vector3();
    this.rng = mulberry32(2026121802);
    this.groundMaterials = new Map();
    this.windmillAwake = false;
    this.fogCleared = false;
    this.lighthouseLit = false;
    this.hintInspected = false;
    this.litLevel = 0;
    this.windPower = 1;
    this.windUniform = { value: 0 };
    this.windPowerUniform = { value: 1 };
    this.quality = 'high';
    this.grassMaxCount = 0;
    this.flowerMaxCount = 0;
    this.materials = this._createStaticMaterials();

    this._buildSky();
    this._buildLights();
    this._buildPlatforms();
    this._collectExclusions();
    this._buildStations();
    this._buildStructures();
    this._buildGrassAndFlowers();
    this._buildGuides();
    this._buildMotes();
    this._buildCloudsAndFarland();

    scene.add(this.root);
    scene.add(this.sky);
  }

  _createStaticMaterials() {
    return {
      soil: new THREE.MeshStandardMaterial({ color: 0x493d50, roughness: 0.96, metalness: 0.02, flatShading: true }),
      orangeSoil: new THREE.MeshStandardMaterial({ color: 0x5b4749, roughness: 0.96, metalness: 0.02, flatShading: true }),
      rockA: new THREE.MeshStandardMaterial({ color: 0x474a6a, roughness: 0.95, metalness: 0.02, flatShading: true }),
      rockB: new THREE.MeshStandardMaterial({ color: 0x343b5c, roughness: 0.96, metalness: 0.02, flatShading: true }),
      rockC: new THREE.MeshStandardMaterial({ color: 0x555278, roughness: 0.94, metalness: 0.02, flatShading: true }),
      farRock: new THREE.MeshStandardMaterial({ color: 0x3d4f73, roughness: 0.97, metalness: 0.02, flatShading: true }),
      farRock2: new THREE.MeshStandardMaterial({ color: 0x334669, roughness: 0.97, metalness: 0.02, flatShading: true }),
      farGrass: new THREE.MeshStandardMaterial({ color: 0x5b7b70, roughness: 0.95, metalness: 0.01, flatShading: true }),
      farGrassWarm: new THREE.MeshStandardMaterial({ color: 0x85805d, roughness: 0.95, metalness: 0.01, flatShading: true }),
      plaza: new THREE.MeshStandardMaterial({ color: 0x68738a, roughness: 0.86, metalness: 0.04 }),
      plazaEdge: new THREE.MeshStandardMaterial({ color: 0x424c67, roughness: 0.9, metalness: 0.05 }),
      plazaLine: new THREE.MeshBasicMaterial({ color: 0xf1c986, transparent: true, opacity: 0.36, depthWrite: false }),
      plazaLineSoft: new THREE.MeshBasicMaterial({ color: 0xc9d6e6, transparent: true, opacity: 0.16, depthWrite: false }),
      trunk: new THREE.MeshStandardMaterial({ color: 0x3e3746, roughness: 0.92, flatShading: true }),
      pine: new THREE.MeshStandardMaterial({ color: 0x2b5660, roughness: 0.94, flatShading: true }),
      pineWarm: new THREE.MeshStandardMaterial({ color: 0x6e7754, roughness: 0.94, flatShading: true }),
    };
  }

  // ────────────────────────────── 天空与光照 ──────────────────────────────
  _buildSky() {
    this.scene.fog = new THREE.FogExp2(FOG_BASE.getHex(), 0.0080);
    this.scene.background = new THREE.Color(0x08162f);
    this.sunDir = new THREE.Vector3(-0.32, 0.115, -0.94).normalize();
    this.skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      uniforms: {
        uTop: { value: SKY_BASE.top.clone() },
        uHorizonWarm: { value: SKY_BASE.warm.clone() },
        uHorizonCool: { value: SKY_BASE.cool.clone() },
        uBottom: { value: SKY_BASE.bottom.clone() },
        uSunColor: { value: SKY_BASE.sun.clone() },
        uSunDir: { value: this.sunDir.clone() },
        uTime: { value: 0 },
        uLit: { value: 0 },
      },
      vertexShader: [
        'varying vec3 vDir;',
        'void main() {',
        '  vDir = position;',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}',
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uTop; uniform vec3 uHorizonWarm; uniform vec3 uHorizonCool; uniform vec3 uBottom; uniform vec3 uSunColor; uniform vec3 uSunDir; uniform float uTime; uniform float uLit;',
        'varying vec3 vDir;',
        'float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }',
        'float noise21(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y); }',
        'float fbm21(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise21(p); p = p * 2.03 + vec2(12.7, 5.3); a *= 0.5; } return v; }',
        'void main() {',
        '  vec3 dir = normalize(vDir);',
        '  float h = dir.y;',
        '  vec2 hdir = normalize(dir.xz + vec2(0.00001));',
        '  vec2 hs = normalize(uSunDir.xz);',
        '  float sunH = pow(max(dot(hdir, hs), 0.0), 2.6);',
        '  vec3 horizon = mix(uHorizonCool, uHorizonWarm, smoothstep(0.04, 0.94, sunH));',
        '  vec3 col = mix(horizon, uTop, smoothstep(-0.02, 0.64, h));',
        '  col = mix(uBottom, col, smoothstep(-0.34, 0.025, h));',
        '  float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);',
        '  float halo = pow(sunDot, 20.0);',
        '  col += uSunColor * halo * (0.17 + 0.04 * uLit);',
        '  col += uSunColor * pow(sunDot, 90.0) * 0.08;',
        '  float disc = smoothstep(0.99952, 0.99976, sunDot);',
        '  col = mix(col, mix(uSunColor, vec3(1.0, 0.95, 0.82), 0.55), disc * 0.96);',
        '  float streakZone = smoothstep(-0.04, 0.12, h) * (1.0 - smoothstep(0.32, 0.62, h));',
        '  vec2 cp = dir.xz / max(dir.y + 0.36, 0.15);',
        '  float c1 = fbm21(cp * vec2(1.15, 1.9) + vec2(uTime * 0.0045, 0.0));',
        '  float c2 = fbm21(cp * vec2(0.75, 1.15) + vec2(5.3, uTime * 0.002));',
        '  float clouds = smoothstep(0.54, 0.74, c1) * 0.72 + smoothstep(0.56, 0.8, c2) * 0.28;',
        '  float band = streakZone * clouds;',
        '  vec3 cloudCol = mix(vec3(0.28, 0.38, 0.53), vec3(0.99, 0.7, 0.54), smoothstep(0.12, 0.88, sunH));',
        '  cloudCol = mix(cloudCol, vec3(0.96, 0.79, 0.72), uLit * 0.35);',
        '  col = mix(col, cloudCol, band * 0.44);',
        '  float grain = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;',
        '  col += grain * 0.009;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(260, 48, 24), this.skyMaterial);
    this.sky.scale.setScalar(1);
    this.sky.renderOrder = -100;
    this.sky.frustumCulled = false;
    this.skyMaterial.uniforms.uSunDir.value.copy(this.sunDir);
    this.scene.add(this.sky);

    // 落日柔光（位于地平线、被前景自然遮挡）。
    this.sunSprite = makeGlowSprite(0xffc78d, 42, 0.2);
    this.sunSprite.position.copy(this.sunDir).multiplyScalar(190);
    this.sunSprite.material.depthWrite = false;
    this.sunSprite.renderOrder = -60;
    this.root.add(this.sunSprite);

    // 高空残星：不高调，只在远离落日的深色天幕上点缀。
    this.starCount = 250;
    const positions = new Float32Array(this.starCount * 3);
    const colors = new Float32Array(this.starCount * 3);
    const rng = mulberry32(77123);
    for (let i = 0; i < this.starCount; i++) {
      const az = rng() * Math.PI * 2;
      const y = 0.28 + rng() * 0.7;
      const hr = Math.sqrt(1 - y * y);
      const r = 212 + rng() * 12;
      positions[i * 3] = Math.cos(az) * hr * r;
      positions[i * 3 + 1] = y * r;
      positions[i * 3 + 2] = Math.sin(az) * hr * r;
      const bright = 0.45 + rng() * 0.5;
      const warm = rng() < 0.25;
      colors[i * 3] = bright;
      colors[i * 3 + 1] = bright * (warm ? 0.82 : 0.92);
      colors[i * 3 + 2] = bright * (warm ? 0.64 : 1.0);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.starMaterial = new THREE.PointsMaterial({
      size: 1.45, sizeAttenuation: true, map: getGlowTexture(), vertexColors: true,
      transparent: true, opacity: 0.62, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    this.stars = new THREE.Points(starGeo, this.starMaterial);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -70;
    this.root.add(this.stars);
  }

  _buildLights() {
    this.sunLight = new THREE.DirectionalLight(0xffc58b, 2.1);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.left = -18;
    this.sunLight.shadow.camera.right = 18;
    this.sunLight.shadow.camera.top = 18;
    this.sunLight.shadow.camera.bottom = -18;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 90;
    this.sunLight.shadow.bias = -0.0006;
    this.sunLight.shadow.normalBias = 0.07;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemi = new THREE.HemisphereLight(0x8eb8e2, 0x4a3945, 0.95);
    this.scene.add(this.hemi);

    this.fillLight = new THREE.DirectionalLight(0x84b4ff, 0.62);
    this.fillLight.position.set(14, 10, 20);
    this.scene.add(this.fillLight);
    this.scene.add(this.fillLight.target);
  }

  // ────────────────────────────── 浮空草甸 ──────────────────────────────
  _getGroundMaterial(tone) {
    if (this.groundMaterials.has(tone)) return this.groundMaterials.get(tone);
    const pal = TONES[tone] || TONES.meadow;
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d');
    const rng = mulberry32(1000 + tone.length * 131 + tone.charCodeAt(0) * 17);
    ctx.fillStyle = pal.top;
    ctx.fillRect(0, 0, 256, 256);
    if (pal.grass.length && tone !== 'stone' && tone !== 'temple') {
      // 柔和的色斑，让草面不是一块死板的纯色。
      for (let i = 0; i < 28; i++) {
        const x = rng() * 256, y = rng() * 256, r = 26 + rng() * 52;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        const light = rng() > 0.5;
        g.addColorStop(0, (light ? pal.light : pal.dark) + (light ? '2b' : '33'));
        g.addColorStop(1, (light ? pal.light : pal.dark) + '00');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      for (let i = 0; i < 680; i++) {
        const x = rng() * 256, y = rng() * 256;
        ctx.strokeStyle = i % 2 ? pal.light : pal.dark;
        ctx.globalAlpha = 0.08 + rng() * 0.22;
        ctx.lineWidth = 0.6 + rng() * 0.8;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (rng() - 0.5) * 4, y - 2 - rng() * 6);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    } else {
      // 石板/遗迹地面的拼缝与风化纹。
      for (let i = 0; i < 72; i++) {
        const x = rng() * 256, y = rng() * 256;
        const w = 24 + rng() * 46, h = 16 + rng() * 32;
        ctx.globalAlpha = 0.06 + rng() * 0.12;
        ctx.fillStyle = i % 2 ? pal.light : pal.dark;
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = pal.dark;
        ctx.globalAlpha = 0.18 + rng() * 0.2;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      }
      for (let i = 0; i < 240; i++) {
        ctx.globalAlpha = 0.06 + rng() * 0.12;
        ctx.fillStyle = i % 2 ? pal.light : pal.dark;
        ctx.beginPath();
        ctx.arc(rng() * 256, rng() * 256, 1 + rng() * 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshStandardMaterial({ map: texture, color: 0xffffff, roughness: 0.92, metalness: 0.02 });
    this.groundMaterials.set(tone, material);
    return material;
  }

  _buildPlatforms() {
    const rockMats = [this.materials.rockA, this.materials.rockB, this.materials.rockC];
    for (const p of this.solidSpecs) {
      if (p.kind !== 'platform') continue;
      const pal = TONES[p.tone] || TONES.meadow;
      const group = new THREE.Group();
      group.name = 'island-' + p.id;
      group.position.set(p.x, p.top, p.z);
      this.platformVisuals.set(p.id, group);
      this.root.add(group);

      const r = Math.min(1.05, Math.min(p.w, p.d) * 0.24);
      const capGeo = new THREE.ExtrudeGeometry(roundedRectShape(p.w + 0.08, p.d + 0.08, r), { depth: 0.26, bevelEnabled: false, curveSegments: 5 });
      capGeo.rotateX(-Math.PI / 2);
      const cap = new THREE.Mesh(capGeo, this._getGroundMaterial(p.tone));
      cap.position.y = -0.26;
      cap.receiveShadow = true;
      group.add(cap);

      const rimGeo = new THREE.ExtrudeGeometry(roundedRectShape(p.w + 0.2, p.d + 0.2, r + 0.04), { depth: 0.46, bevelEnabled: false, curveSegments: 5 });
      rimGeo.rotateX(-Math.PI / 2);
      const rim = new THREE.Mesh(rimGeo, p.tone === 'gold' ? this.materials.orangeSoil : this.materials.soil);
      rim.position.y = -0.72;
      rim.castShadow = true;
      rim.receiveShadow = true;
      group.add(rim);

      // 主倒锥岩体 + 两到三块垂落的碎岩，形成浮空岛的自然剪影。
      const h = Math.max(1.9, p.thickness * 1.12 + 0.7);
      const mainGeo = new THREE.ConeGeometry(1, h, 7, 2);
      mainGeo.rotateX(Math.PI);
      mainGeo.rotateY(this.rng() * Math.PI);
      const main = new THREE.Mesh(mainGeo, rockMats[Math.floor(this.rng() * rockMats.length)]);
      main.scale.set(p.w * 0.415, 1, p.d * 0.4);
      main.position.set((this.rng() - 0.5) * 0.45, -0.70 - h / 2 + 0.08, (this.rng() - 0.5) * 0.45);
      main.receiveShadow = true;
      group.add(main);

      const shardCount = 2 + (p.w * p.d > 55 ? 1 : 0);
      for (let i = 0; i < shardCount; i++) {
        const sh = 1.2 + this.rng() * (p.thickness * 0.55 + 1.0);
        const rad = 0.55 + this.rng() * 0.9;
        const geo = new THREE.ConeGeometry(rad, sh, 5, 1);
        geo.rotateX(Math.PI);
        geo.rotateY(this.rng() * Math.PI);
        const shard = new THREE.Mesh(geo, rockMats[(i + 1) % rockMats.length]);
        shard.position.set(
          (this.rng() - 0.5) * p.w * 0.62,
          -0.74 - sh / 2,
          (this.rng() - 0.5) * p.d * 0.56
        );
        shard.scale.set(1, 1, 0.75 + this.rng() * 0.5);
        shard.receiveShadow = true;
        group.add(shard);
      }

      if (p.role === 'hub') this._addPlaza(p, group);
    }
  }

  _addPlaza(p, group) {
    const configs = {
      dawn: { x: 0, z: 17.0, r: 2.85 },
      mill: { x: -0.8, z: -23.4, r: 4.15 },
      lighthouseIsle: { x: 0, z: -50.1, r: 4.65 },
    };
    const cfg = configs[p.id];
    if (!cfg) return;
    const lx = cfg.x - p.x, lz = cfg.z - p.z;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(cfg.r, cfg.r + 0.12, 0.08, 40), this.materials.plazaEdge);
    base.position.set(lx, 0.02, lz);
    base.receiveShadow = true;
    group.add(base);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(cfg.r - 0.08, 44), this.materials.plaza);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(lx, 0.068, lz);
    disc.receiveShadow = true;
    group.add(disc);
    for (const [ratio, width, mat] of [[0.92, 0.035, this.materials.plazaLine], [0.66, 0.022, this.materials.plazaLineSoft], [0.36, 0.022, this.materials.plazaLineSoft]]) {
      const radius = cfg.r * ratio;
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius - width, radius + width, 64), mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(lx, 0.075, lz);
      ring.renderOrder = 1;
      group.add(ring);
    }
    this.exclusions.push({ top: p.top, x: cfg.x, z: cfg.z, r: cfg.r + 0.15 });
  }

  _collectExclusions() {
    for (const station of this.course.stations) this.exclusions.push({ top: station.y, x: station.x, z: station.z, r: 1.05 });
    for (const bell of this.course.bells) this.exclusions.push({ top: bell.y, x: bell.x, z: bell.z, r: 1.2 });
    this.exclusions.push({ top: this.course.hint.y, x: this.course.hint.x, z: this.course.hint.z, r: 1.05 });
    this.exclusions.push({ top: this.course.windmill.y, x: this.course.windmill.x, z: this.course.windmill.z, r: 2.15 });
    this.exclusions.push({ top: this.course.lighthouse.y, x: this.course.lighthouse.x, z: this.course.lighthouse.z, r: 2.2 });
    this.exclusions.push({ top: this.course.warden.y, x: this.course.warden.x, z: this.course.warden.z, r: 0.95 });
  }

  _isExcluded(p, x, z) {
    for (const ex of this.exclusions) {
      if (Math.abs(ex.top - p.top) > 0.25) continue;
      const dx = x - ex.x, dz = z - ex.z;
      if (dx * dx + dz * dz < ex.r * ex.r) return true;
    }
    return false;
  }

  _buildGrassAndFlowers() {
    const rng = mulberry32(847213);
    const items = [];
    const flowers = [];
    const geometry = makeGrassTuftGeometry();
    for (const p of this.course.platforms) {
      const tone = TONES[p.tone] ? p.tone : 'meadow';
      const pal = TONES[tone];
      const d = p.d, w = p.w;
      const area = w * d;
      const density = tone === 'stone' ? 1.5 : tone === 'temple' ? 1.85 : tone === 'gold' ? 7.2 : 8.0;
      const target = Math.round(area * density);
      const rr = Math.min(1.05, Math.min(w, d) * 0.24);
      let placed = 0;
      let attempts = 0;
      while (placed < target && attempts < target * 8) {
        attempts += 1;
        const lx = (rng() - 0.5) * (w - 0.34);
        const lz = (rng() - 0.5) * (d - 0.34);
        if (!insideRoundedRect(lx, lz, w - 0.34, d - 0.34, Math.max(0.05, rr - 0.14))) continue;
        const wx = p.x + lx, wz = p.z + lz;
        if (this._isExcluded(p, wx, wz)) continue;
        const low = tone === 'stone' || tone === 'temple';
        const scale = low ? 0.55 + rng() * 0.42 : 0.72 + rng() * 0.72;
        const colorA = new THREE.Color(pal.grass[Math.floor(rng() * pal.grass.length)]);
        const colorB = new THREE.Color(pal.grass[Math.floor(rng() * pal.grass.length)]);
        const color = colorA.lerp(colorB, rng() * 0.55);
        // 稍微加深根部，给草甸一点体积感。
        color.multiplyScalar(0.86 + rng() * 0.26);
        const rot = rng() * Math.PI * 2;
        items.push({ x: wx, y: p.top + 0.02, z: wz, scale, rot, color, tall: !low });
        if (!low && rng() < 0.05) {
          const palette = [0xe9cf9a, 0xe8d8b4, 0xdaaf8a, 0xa8c0dc, 0xe0b79f];
          flowers.push({
            x: wx + (rng() - 0.5) * 0.24, y: p.top + 0.34 + rng() * 0.26, z: wz + (rng() - 0.5) * 0.24,
            scale: 0.65 + rng() * 0.5, color: new THREE.Color(palette[Math.floor(rng() * palette.length)]).multiplyScalar(0.86),
          });
        }
        placed += 1;
      }
    }

    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.88, metalness: 0.01, side: THREE.DoubleSide, flatShading: true,
    });
    const windTime = this.windUniform;
    const windPower = this.windPowerUniform;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = windTime;
      shader.uniforms.uWindPower = windPower;
      shader.vertexShader = 'uniform float uWindTime;\nuniform float uWindPower;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>',
        [
          'vec3 transformed = vec3(position);',
          '#ifdef USE_INSTANCING',
          '  float phase = instanceMatrix[3].x * 0.63 + instanceMatrix[3].z * 0.47;',
          '  float bend = sin(uWindTime * 1.35 + phase) * 0.22 + sin(uWindTime * 2.7 + phase * 1.81) * 0.07;',
          '  float heightUp = max(position.y, 0.0);',
          '  transformed.x += bend * uWindPower * heightUp * heightUp;',
          '  transformed.z += bend * 0.32 * uWindPower * heightUp * heightUp;',
          '#endif',
        ].join('\n')
      );
    };
    material.customProgramCacheKey = () => 'star-ember-wind-grass-v1';

    this.grass = new THREE.InstancedMesh(geometry, material, items.length);
    this.grass.name = 'meadow-grass';
    const dummy = new THREE.Object3D();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.rot, 0);
      dummy.scale.set(0.9 + (it.tall ? 0.2 : 0.1) * ((i * 37) % 10) / 10, it.scale, 0.9);
      dummy.updateMatrix();
      this.grass.setMatrixAt(i, dummy.matrix);
      this.grass.setColorAt(i, it.color);
    }
    this.grass.instanceMatrix.needsUpdate = true;
    if (this.grass.instanceColor) this.grass.instanceColor.needsUpdate = true;
    this.grass.receiveShadow = true;
    this.grass.castShadow = false;
    this.grass.frustumCulled = false;
    this.grassMaxCount = items.length;
    this.root.add(this.grass);

    if (flowers.length) {
      const flowerMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      this.flowers = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.036, 0), flowerMat, flowers.length);
      this.flowers.name = 'meadow-flowers';
      for (let i = 0; i < flowers.length; i++) {
        const f = flowers[i];
        dummy.position.set(f.x, f.y, f.z);
        dummy.rotation.set(i * 0.3, i * 0.7, 0);
        dummy.scale.setScalar(f.scale);
        dummy.updateMatrix();
        this.flowers.setMatrixAt(i, dummy.matrix);
        this.flowers.setColorAt(i, f.color);
      }
      this.flowers.instanceMatrix.needsUpdate = true;
      if (this.flowers.instanceColor) this.flowers.instanceColor.needsUpdate = true;
      this.flowers.frustumCulled = false;
      this.flowerMaxCount = flowers.length;
      this.root.add(this.flowers);
    }
  }

  // ────────────────────────────── 光站 ──────────────────────────────
  _buildStations() {
    for (const station of this.course.stations) {
      const group = new THREE.Group();
      group.name = 'station-' + station.id;
      group.position.set(station.x, station.y, station.z);

      const baseMat = new THREE.MeshStandardMaterial({ color: 0x3d4b66, roughness: 0.82, metalness: 0.18 });
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.75, 0.18, 8), baseMat);
      base.position.y = 0.09;
      base.castShadow = true;
      base.receiveShadow = true;
      group.add(base);
      const trim = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.06, 16), this.materials.plaza);
      trim.position.y = 0.2;
      group.add(trim);

      const ringMat = new THREE.MeshStandardMaterial({ color: 0x8ed4e7, emissive: 0x4da7cf, emissiveIntensity: 0.9, roughness: 0.35, metalness: 0.35 });
      const ringA = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.03, 6, 30), ringMat);
      ringA.rotation.x = Math.PI / 2;
      ringA.position.y = 0.31;
      group.add(ringA);
      const ringB = new THREE.Mesh(new THREE.TorusGeometry(0.41, 0.017, 6, 26), ringMat);
      ringB.rotation.x = Math.PI / 2;
      ringB.position.y = 0.72;
      group.add(ringB);

      const coreMat = new THREE.MeshStandardMaterial({ color: 0xe4f6ff, emissive: 0x55b1e0, emissiveIntensity: 1.6, roughness: 0.25, metalness: 0.05 });
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.23, 0), coreMat);
      core.position.y = 1.28;
      group.add(core);
      const halo = makeGlowSprite(0x8ed4e7, 1.35, 0.17);
      halo.position.y = 1.28;
      group.add(halo);

      const beamMat = new THREE.MeshBasicMaterial({ color: 0x8ed4e7, transparent: true, opacity: 0.045, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.2, 5.4, 10, 1, true), beamMat);
      beam.position.y = 3.0;
      beam.renderOrder = 2;
      group.add(beam);

      const orbit = new THREE.Group();
      orbit.position.y = 0.88;
      const shardMat = new THREE.MeshBasicMaterial({ color: 0xc5e8ff, transparent: true, opacity: 0.76 });
      for (let i = 0; i < 5; i++) {
        const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.038, 0), shardMat);
        const a = (i / 5) * Math.PI * 2;
        shard.position.set(Math.cos(a) * 0.58, i * 0.08 - 0.1, Math.sin(a) * 0.58);
        orbit.add(shard);
      }
      group.add(orbit);

      const flashMat = new THREE.MeshBasicMaterial({ color: 0xffd698, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
      const flashRing = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 40), flashMat);
      flashRing.rotation.x = -Math.PI / 2;
      flashRing.position.y = 0.33;
      flashRing.renderOrder = 3;
      group.add(flashRing);

      const light = new THREE.PointLight(0x8ed4e7, 3.6, 8.5, 2);
      light.position.y = 1.36;
      group.add(light);

      this.root.add(group);
      this.stationVisuals.set(station.id, {
        id: station.id, group, core, coreMat, ringA, ringB, ringMat, halo, beam, beamMat, orbit, shardMat,
        flashRing, flashMat, light, activated: false, current: false, activation: 0, presence: 0, flash: 0,
        phase: this.rng() * 6.28,
      });
    }
  }

  // ────────────────────────────── 风铃、风车、雾障、灯塔与残响 ──────────────────────────────
  _buildStructures() {
    const hint = this.course.hint;
    this.stele = createWindStele({ position: [hint.x, hint.y, hint.z], sequence: hint.sequence });
    this.root.add(this.stele.group);
    this.stele.setInspected(false);

    for (const bell of this.course.bells) {
      const instance = createWindChime({
        id: bell.id, position: [bell.x, bell.y, bell.z], leaves: bell.leaves, label: bell.name, accent: bell.accent,
      });
      this.root.add(instance.group);
      instance.setAwake(false);
      instance.setHinted(false);
      this.bells.set(bell.id, { id: bell.id, instance, awake: false, hinted: false });
    }

    const wm = this.course.windmill;
    this.windmill = createWindmill({ position: [wm.x, wm.y, wm.z] });
    this.root.add(this.windmill.group);
    this.windmill.setAwake(false);

    const fg = this.course.fogBarrier;
    const createFogCurtain = typeof Props.createFogCurtain === 'function' ? Props.createFogCurtain : createFallbackFogCurtain;
    this.fogCurtain = createFogCurtain({
      position: [fg.x, fg.y, fg.z], width: fg.visual.width, height: fg.visual.height, depth: fg.visual.depth,
    });
    this.root.add(this.fogCurtain.group);
    this.fogCurtain.setCleared(false);

    const lh = this.course.lighthouse;
    this.lighthouse = createLighthouse({ position: [lh.x, lh.y, lh.z], height: lh.height });
    this.root.add(this.lighthouse.group);
    this.lighthouse.setLit(false);

    const wd = this.course.warden;
    this.warden = createWardenEcho({ position: [wd.x, wd.y, wd.z] });
    this.root.add(this.warden.group);
    this.warden.setPresence(0);
  }

  _buildGuides() {
    for (const path of this.course.guidePaths) {
      const [ax, ay, az] = path.from;
      const [bx, by, bz] = path.to;
      const dist = Math.hypot(bx - ax, by - ay, bz - az);
      const n = path.glide ? 7 : Math.max(1, Math.min(4, Math.round(dist / 2.5)));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const baseY = ay + (by - ay) * t + (path.glide ? Math.sin(t * Math.PI) * 0.34 : 0);
        const color = path.tone === 'teal' ? 0x94e0da : 0xffd18a;
        const size = path.glide ? 0.34 + Math.sin(t * Math.PI) * 0.06 : 0.22;
        const orb = makeGlowSprite(color, size, path.glide ? 0.52 : 0.34);
        orb.position.set(ax + (bx - ax) * t, baseY, az + (bz - az) * t);
        orb.userData = {
          baseY, phase: this.rng() * Math.PI * 2, baseOpacity: path.glide ? 0.5 : 0.32,
          glide: Boolean(path.glide), lighthouseZone: (az + (bz - az) * t) < -28.4 && t > 0.2,
        };
        this.root.add(orb);
        this.guideOrbs.push(orb);
      }
    }
  }

  _buildMotes() {
    const makeMotes = (count, color, size, seed, ySpan) => {
      const rng = mulberry32(seed);
      const base = [];
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const item = {
          x: (rng() - 0.5) * 18, y: 0.35 + rng() * ySpan, z: 22 - rng() * 82,
          phase: rng() * Math.PI * 2, speed: 0.24 + rng() * 0.45, amp: 0.14 + rng() * 0.26,
        };
        base.push(item);
        positions[i * 3] = item.x; positions[i * 3 + 1] = item.y; positions[i * 3 + 2] = item.z;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.PointsMaterial({
        size, sizeAttenuation: true, map: getGlowTexture(), color,
        transparent: true, opacity: color === 0xa9d4ff ? 0.4 : 0.52,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      this.root.add(pts);
      return { pts, base };
    };
    this.warmMotes = makeMotes(105, 0xffd39a, 0.12, 5512, 7.5);
    this.coolMotes = makeMotes(58, 0xa9d4ff, 0.095, 8188, 8.5);
  }

  _buildCloudsAndFarland() {
    const rng = mulberry32(290117);
    const cloudTex = getCloudTexture();
    const cloudColors = [0xa9c2dd, 0x7c9dc2, 0xe6b29c, 0x9eb9be];
    // 低空云海：在浮空岛下方形成柔软的云层与纵深。
    for (let i = 0; i < 16; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const scale = 17 + rng() * 25;
      const mat = new THREE.SpriteMaterial({
        map: cloudTex, color: cloudColors[Math.floor(rng() * cloudColors.length)],
        transparent: true, opacity: 0.12 + rng() * 0.12, depthWrite: false, fog: false,
      });
      const cloud = new THREE.Sprite(mat);
      cloud.position.set(side * (15 + rng() * 48), -5.6 + rng() * 5.6, 20 - rng() * 104);
      cloud.scale.set(scale, scale * (0.36 + rng() * 0.12), 1);
      cloud.renderOrder = -20;
      cloud.userData = { baseX: cloud.position.x, baseY: cloud.position.y, phase: rng() * 6.28, speed: 0.035 + rng() * 0.045, drift: (rng() - 0.5) * 0.12 };
      this.root.add(cloud);
      this.clouds.push(cloud);
    }
    // 高处几抹薄云，靠近落日一侧被染成淡金。
    for (let i = 0; i < 5; i++) {
      const mat = new THREE.SpriteMaterial({
        map: cloudTex, color: i % 2 ? 0xf1b895 : 0x839fbe,
        transparent: true, opacity: 0.065 + rng() * 0.055, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
      });
      const cloud = new THREE.Sprite(mat);
      cloud.position.set((rng() - 0.5) * 100, 10 + rng() * 16, -66 - rng() * 28);
      cloud.scale.set(24 + rng() * 22, 5 + rng() * 5, 1);
      cloud.renderOrder = -18;
      cloud.userData = { baseX: cloud.position.x, baseY: cloud.position.y, phase: rng() * 6.28, speed: 0.025 + rng() * 0.02, drift: 0.04 + rng() * 0.06 };
      this.root.add(cloud);
      this.clouds.push(cloud);
    }

    // 远处浮岛：只作纵深，不参与碰撞。
    for (let i = 0; i < 10; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const s = 1.15 + rng() * 2.05;
      const group = new THREE.Group();
      const rock = new THREE.Mesh(new THREE.ConeGeometry(1, 2.8, 7, 1), i % 3 === 0 ? this.materials.farRock2 : this.materials.farRock);
      rock.rotation.x = Math.PI;
      rock.rotation.y = rng() * Math.PI;
      rock.scale.set(s, s, s * 0.86);
      rock.position.y = -1.4 * s;
      group.add(rock);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.02 * s, 0.96 * s, 0.22 * s, 7), i % 4 === 0 ? this.materials.farGrassWarm : this.materials.farGrass);
      cap.position.y = 0.05 * s;
      group.add(cap);
      if (i % 3 === 0) {
        for (let t = 0; t < 1; t++) {
          const tree = new THREE.Mesh(new THREE.ConeGeometry(0.25 * s, 0.95 * s, 5, 1), this.materials.pine);
          tree.position.set((rng() - 0.5) * s * 0.9, 0.42 * s, (rng() - 0.5) * s * 0.8);
          group.add(tree);
          const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.055 * s, 0.08 * s, 0.36 * s, 5), this.materials.trunk);
          trunk.position.copy(tree.position); trunk.position.y = 0.17 * s;
          group.add(trunk);
        }
      }
      if (i % 4 === 0) {
        const glow = makeGlowSprite(0xffca87, 0.6 + rng() * 0.5, 0.32);
        glow.position.set((rng() - 0.5) * s, 0.55 * s, 0.38 * s);
        group.add(glow);
      }
      const x = side * (28 + rng() * 34);
      const y = -0.6 + rng() * 11.5;
      const z = 10 - rng() * 88;
      group.position.set(x, y, z);
      group.userData = { baseY: y, phase: rng() * 6.28, speed: 0.12 + rng() * 0.16, rot: (rng() - 0.5) * 0.025, amp: 0.22 + rng() * 0.25 };
      this.root.add(group);
      this.islands.push(group);
    }

    // 路线附近的零星浮石，让空间更有呼吸感。
    for (let i = 0; i < 9; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const s = 0.16 + rng() * 0.36;
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), this.materials.rockB);
      rock.position.set(side * (8 + rng() * 6), -2 + rng() * 7, 12 - rng() * 58);
      rock.rotation.set(rng() * 2, rng() * 2, rng() * 2);
      rock.userData = { baseY: rock.position.y, phase: rng() * 6.28, speed: 0.25 + rng() * 0.2, rot: (rng() - 0.5) * 0.08 };
      this.root.add(rock);
      this.floaters.push(rock);
    }
  }

  // ────────────────────────────── 状态同步 ──────────────────────────────
  /**
   * 把 ChapterState.snapshot() 同步到视觉与灯光；不负责音效、界面或存档。
   * 状态由假变真且 instant=false 时触发对应的一次性脉冲（风车/灯塔）。
   */
  applyChapterState(state, { instant = false } = {}) {
    if (!state) return;
    for (const bell of this.course.bells) {
      const awake = Boolean(state.awakened && state.awakened.includes(bell.id));
      const hinted = Boolean(state.hintRead && !state.windmillAwake && state.nextBellId === bell.id);
      this.setBellState(bell.id, { awake, hinted });
    }
    const hintRead = Boolean(state.hintRead);
    if (hintRead !== this.hintInspected) {
      this.hintInspected = hintRead;
      this.stele.setInspected(hintRead);
    }
    const wmAwake = Boolean(state.windmillAwake);
    if (wmAwake !== this.windmillAwake) {
      this.windmillAwake = wmAwake;
      this.windmill.setAwake(wmAwake);
      if (wmAwake && !instant) this.windmill.pulse?.();
    }
    const fog = Boolean(state.fogCleared);
    if (fog !== this.fogCleared) {
      this.fogCleared = fog;
      this.fogCurtain.setCleared(fog);
    }
    const lit = Boolean(state.lighthouseLit);
    if (lit !== this.lighthouseLit) {
      this.lighthouseLit = lit;
      this.lighthouse.setLit(lit);
      if (lit && !instant) this.lighthouse.pulse?.();
    }
  }

  setBellState(id, { awake, hinted } = {}) {
    const b = this.bells.get(id);
    if (!b) return;
    if (typeof awake === 'boolean' && awake !== b.awake) {
      b.awake = awake;
      b.instance.setAwake(awake);
    }
    if (typeof hinted === 'boolean' && hinted !== b.hinted) {
      b.hinted = hinted;
      b.instance.setHinted(hinted);
    }
  }

  pulseBell(id, kind = 'correct') {
    const b = this.bells.get(id);
    if (b) b.instance.pulse(kind);
  }

  pulseStele() {
    this.stele.pulse?.();
  }

  setWardenPresence(value) {
    const v = Math.max(0, Math.min(1, Number(value) || 0));
    this.wardenPresence = v;
    this.warden.setPresence(v);
  }

  setStationState(id, { activated, current } = {}) {
    const s = this.stationVisuals.get(id);
    if (!s) return;
    if (typeof activated === 'boolean') s.activated = activated;
    if (typeof current === 'boolean') s.current = current;
  }

  pulseStation(id) {
    const s = this.stationVisuals.get(id);
    if (s) s.flash = 1;
  }

  setQuality(quality) {
    this.quality = quality;
    const f = quality === 'high' ? 1 : quality === 'medium' ? 0.72 : 0.48;
    if (this.grass) this.grass.count = Math.max(1, Math.floor(this.grassMaxCount * f));
    if (this.flowers) this.flowers.count = Math.max(1, Math.floor(this.flowerMaxCount * f));
    if (this.warmMotes?.pts) this.warmMotes.pts.visible = quality !== 'low';
    if (this.coolMotes?.pts) this.coolMotes.pts.visible = quality !== 'low';
  }

  // ────────────────────────────── 每帧更新 ──────────────────────────────
  update(dt, elapsed, focus, camera) {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    if (!focus) focus = { x: 0, y: 0, z: 0 };
    if (camera) this.sky.position.copy(camera.position);

    // 落日光：主光从落日方向斜照，冷色补光从相机后上方托住暗部。
    this.sunLight.position.set(focus.x + this.sunDir.x * 30, focus.y + 25, focus.z + this.sunDir.z * 30);
    this.sunLight.target.position.set(focus.x, focus.y, focus.z);
    this.sunLight.target.updateMatrixWorld();
    this.fillLight.position.set(focus.x + 14, focus.y + 11, focus.z + 20);
    this.fillLight.target.position.set(focus.x, focus.y, focus.z);
    this.fillLight.target.updateMatrixWorld();

    this.litLevel = damp(this.litLevel, this.lighthouseLit ? 1 : 0, 0.9, safeDt);
    const lit = this.litLevel;
    this.windPower = damp(this.windPower, this.windmillAwake ? 1.55 : 1.0, 0.75, safeDt);
    this.windUniform.value = elapsed;
    this.windPowerUniform.value = this.windPower;

    const u = this.skyMaterial.uniforms;
    u.uTime.value = elapsed;
    u.uLit.value = lit;
    u.uTop.value.copy(SKY_BASE.top).lerp(SKY_LIT.top, lit * 0.72);
    u.uHorizonWarm.value.copy(SKY_BASE.warm).lerp(SKY_LIT.warm, lit * 0.72);
    u.uHorizonCool.value.copy(SKY_BASE.cool).lerp(SKY_LIT.cool, lit * 0.72);
    u.uBottom.value.copy(SKY_BASE.bottom).lerp(SKY_LIT.bottom, lit * 0.72);
    u.uSunColor.value.copy(SKY_BASE.sun).lerp(SKY_LIT.sun, lit * 0.72);

    if (this.scene.fog) {
      this.scene.fog.color.copy(FOG_BASE).lerp(FOG_LIT, lit * 0.45);
      this.scene.fog.density = 0.0080 - 0.0013 * lit;
    }
    this.hemi.intensity = 0.95 + 0.22 * lit;
    this.sunLight.intensity = 2.1 + 0.18 * lit;
    this.fillLight.intensity = 0.62 + 0.1 * lit;
    this.starMaterial.opacity = 0.62 - 0.2 * lit;
    this.sunSprite.material.opacity = 0.18 + 0.05 * lit;

    for (const s of this.stationVisuals.values()) {
      s.activation = damp(s.activation, s.activated ? 1 : 0, 4.5, safeDt);
      s.presence = damp(s.presence, s.current ? 1 : 0, 4.5, safeDt);
      s.flash = Math.max(0, s.flash - safeDt / 0.9);
      const a = s.activation, p = s.presence, t = elapsed;
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.1 + s.phase);
      s.coreMat.emissive.copy(COLD).lerp(WARM, a);
      s.coreMat.emissiveIntensity = 1.1 + 1.5 * a + 0.5 * p + s.flash * 2.3;
      s.core.rotation.y += safeDt * (0.55 + 1.1 * a);
      s.core.position.y = 1.28 + Math.sin(t * 1.7 + s.phase) * (0.07 + 0.03 * p);
      s.ringMat.color.copy(COLD).lerp(WARM, a);
      s.ringMat.emissive.copy(COLD).lerp(WARM, a);
      s.ringMat.emissiveIntensity = 0.5 + 0.8 * a + 0.35 * p;
      s.ringA.rotation.z += safeDt * (0.25 + 0.4 * p);
      s.ringB.rotation.z -= safeDt * (0.4 + 0.5 * a);
      s.ringB.position.y = 0.72 + Math.sin(t * 1.3 + s.phase) * 0.04;
      s.orbit.rotation.y += safeDt * (0.45 + 0.5 * a);
      s.orbit.rotation.z = Math.sin(t * 0.7 + s.phase) * 0.12;
      s.shardMat.color.copy(COLD).lerp(WARM, a);
      s.shardMat.opacity = 0.55 + 0.25 * a;
      s.halo.material.color.copy(COLD).lerp(WARM, a);
      s.halo.material.opacity = 0.13 + 0.18 * a + 0.04 * p + 0.02 * pulse;
      s.halo.scale.setScalar(1.25 + 0.45 * a + 0.15 * p + 0.04 * pulse);
      s.halo.position.y = s.core.position.y;
      s.beamMat.color.copy(COLD).lerp(WARM, a);
      s.beamMat.opacity = 0.028 + 0.035 * a + 0.015 * p + 0.006 * pulse;
      s.beam.scale.x = 1 + 0.08 * pulse;
      s.beam.scale.z = s.beam.scale.x;
      s.light.color.copy(COLD).lerp(WARM, a);
      s.light.intensity = 2.8 + 6.2 * a + 2 * p + s.flash * 4;
      const fs = 0.6 + (1 - s.flash) * 3.2;
      s.flashRing.scale.setScalar(fs);
      s.flashMat.opacity = s.flash * 0.72;
      s.flashRing.visible = s.flash > 0.005;
    }

    this.stele.update(safeDt, elapsed);
    for (const b of this.bells.values()) b.instance.update(safeDt, elapsed);
    // 相机贴近风铃/风纹碑时收起世界空间名牌，避免大字 Sprite 突然贴满镜头。
    if (camera) {
      for (const b of this.bells.values()) {
        const sprite = b.instance.labelSprite;
        if (!sprite) continue;
        this._labelPos.copy(b.instance.group.position);
        this._labelPos.y += 3.7;
        sprite.visible = camera.position.distanceTo(this._labelPos) > 4.8;
      }
      if (this.stele && this.stele.group) {
        this._labelPos.copy(this.stele.group.position);
        this._labelPos.y += 2.7;
        const hideSteleLabels = camera.position.distanceTo(this._labelPos) < 2.35;
        for (const label of this.stele.labels || []) {
          if (label && typeof label === 'object' && 'visible' in label) label.visible = !hideSteleLabels;
        }
      }
    }
    this.windmill.update(safeDt, elapsed);
    this.fogCurtain.update(safeDt, elapsed);
    this.lighthouse.update(safeDt, elapsed);
    this.warden.update(safeDt, elapsed);

    for (const orb of this.guideOrbs) {
      const d = orb.userData;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 1.75 + d.phase);
      const zoneFade = d.lighthouseZone ? (this.fogCleared ? 1 : 0.2) : 1;
      orb.position.y = d.baseY + Math.sin(elapsed * 0.9 + d.phase) * 0.07;
      orb.material.opacity = d.baseOpacity * zoneFade * (0.62 + 0.38 * pulse);
    }

    // 云与水汽缓慢漂移。
    for (const cloud of this.clouds) {
      const d = cloud.userData;
      cloud.position.x = d.baseX + Math.sin(elapsed * d.speed + d.phase) * 4.0;
      cloud.position.y = d.baseY + Math.sin(elapsed * d.speed * 0.7 + d.phase * 1.3) * 0.28;
    }
    for (const island of this.islands) {
      const d = island.userData;
      island.position.y = d.baseY + Math.sin(elapsed * d.speed + d.phase) * d.amp;
      island.rotation.y += d.rot * safeDt;
    }
    for (const floater of this.floaters) {
      const d = floater.userData;
      floater.position.y = d.baseY + Math.sin(elapsed * d.speed + d.phase) * 0.25;
      floater.rotation.y += d.rot * safeDt;
      floater.rotation.x += d.rot * 0.45 * safeDt;
    }

    // 光尘与风信子：在风车醒来后稍微活跃一些。
    if (this.warmMotes?.pts) {
      const pos = this.warmMotes.pts.geometry.attributes.position;
      const base = this.warmMotes.base;
      for (let i = 0; i < base.length; i++) {
        const b = base[i];
        pos.array[i * 3] = b.x + Math.sin(elapsed * b.speed + b.phase) * (0.3 + 0.12 * this.windPower);
        pos.array[i * 3 + 1] = b.y + Math.sin(elapsed * b.speed * 0.8 + b.phase * 1.7) * b.amp;
        pos.array[i * 3 + 2] = b.z + Math.cos(elapsed * b.speed * 0.6 + b.phase) * (0.28 + 0.1 * this.windPower);
      }
      pos.needsUpdate = true;
    }
    if (this.coolMotes?.pts) {
      const pos = this.coolMotes.pts.geometry.attributes.position;
      const base = this.coolMotes.base;
      for (let i = 0; i < base.length; i++) {
        const b = base[i];
        pos.array[i * 3] = b.x + Math.sin(elapsed * b.speed + b.phase) * 0.24;
        pos.array[i * 3 + 1] = b.y + Math.cos(elapsed * b.speed * 0.8 + b.phase) * b.amp;
        pos.array[i * 3 + 2] = b.z;
      }
      pos.needsUpdate = true;
    }
  }
}
