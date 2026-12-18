import * as THREE from 'three';
import { makeGlowSprite } from '../world/visual-utils.js';

function damp(current, target, lambda, dt) {
  if (dt <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function dampAngle(current, target, lambda, dt) {
  let delta = target - current;
  delta = Math.atan2(Math.sin(delta), Math.cos(delta));
  return current + delta * (1 - Math.exp(-lambda * dt));
}

function makeWingGeometry(points, faces) {
  const positions = [];
  for (const face of faces) for (const index of face) positions.push(...points[index]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 星烬的第一版白盒外观：低多边形小旅人、短斗篷、拖尾光围巾、胸口火种与可展开的光翼。
 * 负责纯表现：位置、朝向、动画、胸火亮度与相机贴近时的半透明处理；不参与物理。
 * 角色局部坐标：+Z 为正面，脚底 y=0，身高约 1.55m。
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
    this._build();
    this.setFeathers(3, 3);
  }

  _registerFade(material) {
    // 提前启用 transparent，让相机压近时只需改 opacity 即可真正混合淡出；opacity=1 时观感与不透明一致。
    material.transparent = true;
    this.fadeMaterials.push({ material, baseOpacity: material.opacity ?? 1 });
    return material;
  }

  _build() {
    const tilt = this.tilt;

    // 斗篷：七边低多边形锥体，外加一圈暖金下摆。
    const cloakMat = this._registerFade(new THREE.MeshStandardMaterial({
      color: 0x1f2554, roughness: 0.88, metalness: 0.03, flatShading: true, side: THREE.DoubleSide,
    }));
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.41, 0.98, 7, 1, true), cloakMat);
    cloak.position.y = 0.61;
    cloak.castShadow = true;
    tilt.add(cloak);

    const hemMat = this._registerFade(new THREE.MeshStandardMaterial({
      color: 0xffc173, emissive: 0xff9850, emissiveIntensity: 0.45, roughness: 0.6, side: THREE.DoubleSide,
    }));
    const hem = new THREE.Mesh(new THREE.ConeGeometry(0.418, 0.16, 7, 1, true), hemMat);
    hem.position.y = 0.20;
    tilt.add(hem);

    const bodyMat = this._registerFade(new THREE.MeshStandardMaterial({ color: 0x1a2046, roughness: 0.9 }));
    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), bodyMat);
    torso.position.y = 0.76;
    torso.scale.set(0.9, 1.15, 0.8);
    torso.castShadow = true;
    tilt.add(torso);

    // 兜帽与脸：最简五官，保证远看也有清晰的“小旅人”剪影。
    const hoodMat = this._registerFade(new THREE.MeshStandardMaterial({ color: 0x343b7b, roughness: 0.86, flatShading: true }));
    const hood = new THREE.Mesh(new THREE.IcosahedronGeometry(0.255, 1), hoodMat);
    hood.position.set(0, 1.31, -0.015);
    hood.scale.set(1, 0.95, 1.0);
    hood.castShadow = true;
    tilt.add(hood);

    const faceMat = this._registerFade(new THREE.MeshStandardMaterial({ color: 0xf5ddbb, roughness: 0.82 }));
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), faceMat);
    face.position.set(0, 1.275, 0.125);
    face.scale.set(0.9, 0.92, 0.62);
    tilt.add(face);

    const eyeMat = this._registerFade(new THREE.MeshStandardMaterial({ color: 0x1c1b3a, roughness: 0.5 }));
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 5), eyeMat);
      eye.position.set(sx * 0.058, 1.30, 0.21);
      tilt.add(eye);
    }

    // 围巾与两条拖在身后的光带。
    const scarfMat = this._registerFade(new THREE.MeshStandardMaterial({
      color: 0xffb45a, emissive: 0xff8d38, emissiveIntensity: 0.8, roughness: 0.55,
    }));
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.255, 0.055, 6, 16), scarfMat);
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = 1.055;
    tilt.add(scarf);

    this.tails = [];
    const tailSpecs = [
      { x: 0.085, y: 1.045, z: -0.19, w: 0.17, l: 0.78, rx: 1.05, phase: 0.0, color: 0xffc676 },
      { x: -0.065, y: 1.02, z: -0.21, w: 0.13, l: 0.58, rx: 1.22, phase: 1.4, color: 0xffa94e },
    ];
    for (const spec of tailSpecs) {
      const geo = new THREE.PlaneGeometry(spec.w, spec.l, 1, 4);
      geo.translate(0, -spec.l / 2, 0);
      const mat = new THREE.MeshBasicMaterial({
        color: spec.color, transparent: true, opacity: 0.62, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      });
      const pivot = new THREE.Group();
      pivot.position.set(spec.x, spec.y, spec.z);
      pivot.rotation.x = spec.rx;
      const mesh = new THREE.Mesh(geo, mat);
      pivot.add(mesh);
      tilt.add(pivot);
      this.tails.push({ pivot, mat, baseRx: spec.rx, phase: spec.phase, baseOpacity: 0.62 });
    }
    this.trailGlow = makeGlowSprite(0xffb45c, 0.8, 0.2);
    this.trailGlow.position.set(0, 0.98, -0.34);
    tilt.add(this.trailGlow);

    // 腿与手臂：用枢轴让摆动自然。
    const legMat = this._registerFade(new THREE.MeshStandardMaterial({ color: 0x181d3f, roughness: 0.9 }));
    this.legs = [];
    for (const sx of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.13, 0.36, 0.02);
      const geo = new THREE.BoxGeometry(0.12, 0.3, 0.16);
      geo.translate(0, -0.15, 0);
      const leg = new THREE.Mesh(geo, legMat);
      leg.castShadow = true;
      pivot.add(leg);
      tilt.add(pivot);
      this.legs.push(pivot);
    }

    const armMat = this._registerFade(new THREE.MeshStandardMaterial({ color: 0x2b3170, roughness: 0.88, flatShading: true }));
    this.arms = [];
    for (const sx of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.31, 0.98, 0.02);
      pivot.rotation.z = sx * 0.38;
      const geo = new THREE.BoxGeometry(0.105, 0.34, 0.11);
      geo.translate(0, -0.17, 0);
      const arm = new THREE.Mesh(geo, armMat);
      arm.castShadow = true;
      pivot.add(arm);
      tilt.add(pivot);
      this.arms.push({ pivot, sx, baseZ: sx * 0.38 });
    }

    // 胸口火种：角色自带暖色点光源，照亮相邻的平台与走廊。
    const chestMat = new THREE.MeshStandardMaterial({
      color: 0xffecc2, emissive: 0xff9f48, emissiveIntensity: 2.1, roughness: 0.25,
    });
    this.chest = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), chestMat);
    this.chest.position.set(0, 0.84, 0.295);
    tilt.add(this.chest);
    this.chestGlow = makeGlowSprite(0xffb45a, 0.72, 0.46);
    this.chestGlow.position.set(0, 0.84, 0.33);
    tilt.add(this.chestGlow);
    this.light = new THREE.PointLight(0xffb45e, 9.5, 13, 2);
    this.light.position.set(0, 0.95, 0.28);
    tilt.add(this.light);

    // 光翼：两片低多边形半透明羽翼叠成，仅滑翔时完全展开。
    this.wings = new THREE.Group();
    this.wings.position.set(0, 0.99, -0.12);
    tilt.add(this.wings);
    const outerGeo = makeWingGeometry(
      [[0, 0, 0], [0.26, 0.32, 0], [1.16, 0.62, 0], [0.99, 0.26, 0], [0.46, 0.0, 0]],
      [[0, 1, 2], [0, 2, 3], [0, 3, 4]]
    );
    const innerGeo = makeWingGeometry(
      [[0.04, 0.06, 0.025], [0.30, 0.32, 0.025], [0.86, 0.42, 0.025], [0.58, 0.14, 0.025], [0.30, 0.05, 0.025]],
      [[0, 1, 2], [0, 2, 3], [0, 3, 4]]
    );
    this.wingOuterMat = new THREE.MeshBasicMaterial({ color: 0xffd184, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    this.wingInnerMat = new THREE.MeshBasicMaterial({ color: 0xfff1c9, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    this.wingPairs = [];
    for (const sx of [-1, 1]) {
      const wing = new THREE.Group();
      wing.scale.x = sx;
      const outer = new THREE.Mesh(outerGeo, this.wingOuterMat);
      const inner = new THREE.Mesh(innerGeo, this.wingInnerMat);
      wing.add(outer);
      wing.add(inner);
      this.wings.add(wing);
      this.wingPairs.push({ wing, sx });
    }
    this.wings.visible = false;
    this.wings.scale.setScalar(0.001);
    // 相机被障碍压到贴身时，隐藏占画面的大件（斗篷/兜帽/躯干/下摆/脸），只保留围巾、胸火与四肢。
    this.occluders = [cloak, hem, torso, hood, face];
  }

  /** 通知表现层播放一次性小反馈。 */
  notify(type) {
    if (type === 'land') this.landTimer = 0.16;
    else if (type === 'jump') this.jumpTimer = 0.13;
  }

  /** 0..1 相机可见系数：越接近 0 角色越透明，但胸火与围巾光尾仍保留最低亮度。 */
  setCameraVisibility(factor) {
    const f = THREE.MathUtils.clamp(factor, 0.16, 1);
    this.visibility = f;
    const hideLarge = f < 0.4;
    for (const mesh of this.occluders) mesh.visible = !hideLarge;
    for (const entry of this.fadeMaterials) {
      entry.material.opacity = entry.baseOpacity * f;
    }
    const keep = 0.5 + 0.5 * f;
    this.trailGlow.material.opacity = 0.2 * keep;
    for (const tail of this.tails) {
      tail.mat.opacity = tail.baseOpacity * (0.55 + 0.45 * f);
    }
    this.chestGlow.material.opacity = 0.46 * keep;
    this.light.intensity = 9.5 * this.lightFactor * (0.55 + 0.45 * f);
  }

  /** 光羽数量（M1 固定 3 格；接口为后续留光与光羽衰减预留）。 */
  setFeathers(count, max = 3) {
    const ratio = max > 0 ? THREE.MathUtils.clamp(count / max, 0, 1) : 1;
    this.glowRatio = ratio;
    this.lightFactor = 0.35 + 0.65 * ratio;
    this.light.intensity = 9.5 * this.lightFactor * (0.55 + 0.45 * this.visibility);
    this.light.distance = 7 + 5 * ratio;
  }

  /** 立即把角色放到重生点（同时重置朝向与瞬时动画状态，不保留传送前的惯性）。 */
  snap(position, yaw = 0) {
    this.root.position.set(position.x, position.y, position.z);
    this.facingYaw = yaw + Math.PI;
    this.targetFacingYaw = this.facingYaw;
    this.root.rotation.y = this.facingYaw;
    this.walkPhase = 0;
    this.landTimer = 0;
    this.jumpTimer = 0;
  }

  /**
   * 每帧表现更新。
   * state: { position, velocity, grounded, gliding, facingYaw }
   * facingYaw 是世界空间角色 group.rotation.y：模型 +Z 正面对准移动方向，静止时保持。
   */
  update(dt, elapsed, state) {
    const pos = state.position;
    const vel = state.velocity;
    const speed = Math.hypot(vel.x, vel.z);
    const grounded = Boolean(state.grounded);
    const gliding = Boolean(state.gliding);
    const safeDt = Math.min(Math.max(dt, 0), 0.05);

    if (Number.isFinite(state.facingYaw)) this.targetFacingYaw = state.facingYaw;
    this.facingYaw = dampAngle(this.facingYaw, this.targetFacingYaw, 15, safeDt);
    this.root.rotation.y = this.facingYaw;

    // 步行动画相位；空中不推进。
    if (grounded && speed > 0.3) this.walkPhase += speed * safeDt * 2.05;
    const moveBlend = grounded ? THREE.MathUtils.clamp(speed / 6, 0, 1) : 0;
    const swing = Math.sin(this.walkPhase) * 0.6 * moveBlend;
    this.legs[0].rotation.x = grounded ? swing : gliding ? 0.28 : -0.2;
    this.legs[1].rotation.x = grounded ? -swing : gliding ? 0.18 : 0.18;
    this.arms[0].pivot.rotation.x = grounded ? -swing * 0.7 : gliding ? 0.55 : -0.35;
    this.arms[1].pivot.rotation.x = grounded ? swing * 0.7 : gliding ? 0.55 : -0.35;
    this.arms[0].pivot.rotation.z = this.arms[0].baseZ - (gliding ? 0.35 : 0);
    this.arms[1].pivot.rotation.z = this.arms[1].baseZ + (gliding ? 0.35 : 0);

    // 身体前倾：走路时轻微、滑翔时明显，让速度与方向感更清楚。
    const leanTarget = grounded ? moveBlend * 0.075 : gliding ? 0.24 : THREE.MathUtils.clamp(vel.y * 0.008, -0.12, 0.12);
    this.tilt.rotation.x = damp(this.tilt.rotation.x, leanTarget, 10, safeDt);
    this.tilt.rotation.z = damp(this.tilt.rotation.z, 0, 8, safeDt);

    // 落地压扁与起跳轻拉伸（表现层，不影响物理）。
    const landPhase = this.landTimer > 0 ? 1 - this.landTimer / 0.16 : 0;
    this.landTimer = Math.max(0, this.landTimer - safeDt);
    const jumpPhase = this.jumpTimer > 0 ? 1 - this.jumpTimer / 0.13 : 0;
    this.jumpTimer = Math.max(0, this.jumpTimer - safeDt);
    const squash = 1 - 0.11 * Math.sin(Math.min(1, landPhase) * Math.PI);
    const stretch = 1 + 0.07 * Math.sin(Math.min(1, jumpPhase) * Math.PI);
    this.tilt.scale.set(1 + (1 - squash) * 0.65, squash * stretch, 1 + (1 - squash) * 0.65);

    // 悬浮/呼吸起伏。
    let bob = 0;
    if (grounded) bob = speed > 0.3 ? Math.abs(Math.sin(this.walkPhase)) * 0.035 : Math.sin(elapsed * 1.7) * 0.012;
    else if (gliding) bob = Math.sin(elapsed * 2.5) * 0.03;
    this.root.position.set(pos.x, pos.y + bob, pos.z);

    // 光翼展开/收回。
    this.wingAmount = damp(this.wingAmount, gliding ? 1 : 0, gliding ? 17 : 11, safeDt);
    if (!gliding && this.wingAmount < 0.012) this.wingAmount = 0;
    this.wings.visible = this.wingAmount > 0.008;
    this.wings.scale.setScalar(Math.max(0.001, this.wingAmount));
    const flutter = Math.sin(elapsed * 3.2) * 0.045 * this.wingAmount;
    for (const pair of this.wingPairs) {
      pair.wing.rotation.z = (pair.sx > 0 ? -0.05 : 0.05) + pair.sx * flutter;
    }
    this.wingOuterMat.opacity = this.wingAmount * 0.5;
    this.wingInnerMat.opacity = this.wingAmount * 0.64;

    // 围巾光尾摆动与胸火呼吸。
    for (const tail of this.tails) {
      tail.pivot.rotation.x = tail.baseRx + Math.sin(elapsed * 3.1 + tail.phase) * 0.12 + (gliding ? 0.25 : 0);
      tail.pivot.rotation.z = Math.sin(elapsed * 2.3 + tail.phase) * 0.28 + (grounded ? -speed * 0.02 : 0);
    }
    this.trailGlow.position.y = 0.98 + Math.sin(elapsed * 2.7) * 0.03;
    this.trailGlow.position.z = -0.34 - (gliding ? 0.12 : 0);
    this.chest.rotation.y = elapsed * 1.4;
    this.chest.position.y = 0.84 + Math.sin(elapsed * 3.2) * 0.012;
    this.chestGlow.position.y = this.chest.position.y;
    const pulse = 1 + Math.sin(elapsed * 4.6) * 0.045;
    this.chestGlow.scale.setScalar((0.68 + 0.27 * this.glowRatio) * pulse);
  }
}
