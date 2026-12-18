import * as THREE from 'three';
import { CAMERA } from '../core/config.js';
import { raycastAABBs } from '../core/collision.js';

function damp(current, target, lambda, dt) {
  if (dt <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function wrapAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/**
 * 第三人称轨道相机。
 * - 鼠标控制 yaw / pitch，目标点位于角色胸口上方。
 * - 从平滑目标点向期望相机位置做“扩张 AABB 射线”近似球体扫描；
 *   命中时立即收近，绝不把相机留在实体障碍内部；障碍离开后平滑拉回。
 * - yaw=0 时相机在角色 +Z 后方，看向 -Z；W 永远沿相机朝向移动。
 */
export class CameraRig {
  constructor(camera, options = {}) {
    this.camera = camera;
    this.settings = { ...CAMERA, ...options };
    this.yaw = 0;
    this.pitch = this.settings.pitchStart;
    this.currentDistance = this.settings.distance;
    this.target = new THREE.Vector3();
    this.direction = new THREE.Vector3(0, 0, 1);
    this.lastHit = null;
    this.lastPos = new THREE.Vector3(NaN, NaN, NaN);
    this.occluded = false;
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
  }

  setAngles(yaw, pitch) {
    this.yaw = wrapAngle(yaw);
    this.pitch = THREE.MathUtils.clamp(pitch, this.settings.pitchMin, this.settings.pitchMax);
  }

  handleMouse(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.setAngles(this.yaw - dx * this.settings.sensitivity, this.pitch + dy * this.settings.sensitivity);
  }

  /** 传送 / 重生后调用：直接把相机放到角色身后，不保留旧位置的平滑惯性。 */
  snap(playerPosition, yaw = this.yaw, pitch = this.pitch) {
    this.setAngles(yaw, pitch);
    this.target.set(playerPosition.x, playerPosition.y + this.settings.targetHeight, playerPosition.z);
    this.lastPos.set(playerPosition.x, playerPosition.y, playerPosition.z);
    this.currentDistance = this.settings.distance;
    this.lastHit = null;
  }

  /** 单位前向（相机观察方向在水平面的投影）。 */
  getForward() {
    return { x: -Math.sin(this.yaw), z: -Math.cos(this.yaw) };
  }

  /** 单位右向。 */
  getRight() {
    return { x: Math.cos(this.yaw), z: -Math.sin(this.yaw) };
  }

  update(dt, playerPosition, boxes) {
    const s = this.settings;
    // 大位移（传送、意外改变位置）直接吸附，避免相机飞过整个世界。
    const jumped = !Number.isFinite(this.lastPos.x) ||
      Math.abs(playerPosition.x - this.lastPos.x) > 6 ||
      Math.abs(playerPosition.y - this.lastPos.y) > 4 ||
      Math.abs(playerPosition.z - this.lastPos.z) > 6;
    if (jumped) this.snap(playerPosition);
    this.lastPos.set(playerPosition.x, playerPosition.y, playerPosition.z);

    const desiredTargetY = playerPosition.y + s.targetHeight;
    this.target.x = playerPosition.x;
    this.target.z = playerPosition.z;
    this.target.y = jumped ? desiredTargetY : damp(this.target.y, desiredTargetY, 22, dt);

    const cp = Math.cos(this.pitch);
    this.direction.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);

    // 球体扫描近似：把世界盒向外扩张相机半径，再取视线上的最近命中。
    const hit = raycastAABBs(
      { x: this.target.x, y: this.target.y, z: this.target.z },
      { x: this.direction.x, y: this.direction.y, z: this.direction.z },
      s.distance + s.collisionPadding,
      boxes,
      s.collisionRadius
    );
    this.lastHit = hit;
    this.occluded = Boolean(hit);

    let allowed = s.distance;
    if (hit) {
      if (hit.inside || hit.distance <= 1e-4) {
        // 扩张半径以内的起点（例如角色极限贴墙）：把相机缩到角色目标点上，仍不让它进入实体。
        allowed = 0.001;
      } else {
        allowed = hit.distance > s.collisionPadding
          ? hit.distance - s.collisionPadding
          : hit.distance * 0.5;
      }
      allowed = Math.max(0.001, Math.min(allowed, s.distance));
    }

    if (allowed < this.currentDistance) {
      this.currentDistance = allowed; // 收近必须立即完成
    } else {
      this.currentDistance = Math.min(allowed, damp(this.currentDistance, allowed, s.recoverSpeed, dt));
    }
    this.currentDistance = THREE.MathUtils.clamp(this.currentDistance, 0.001, s.distance);

    this.camera.position.copy(this.target).addScaledVector(this.direction, this.currentDistance);
    if (this.currentDistance > 0.002) {
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.target);
    } else {
      // 近乎重合时 lookAt 不可靠，改用 yaw/pitch 设置朝向。
      this._euler.set(-this.pitch, this.yaw + Math.PI, 0, 'YXZ');
      this.camera.quaternion.setFromEuler(this._euler);
    }
  }

  /** 0..1：相机被压近的程度，1 表示完全无遮挡。角色材质据此淡出。 */
  getVisibilityFactor() {
    const fadeStart = this.settings.fadeStart;
    const fadeEnd = this.settings.fadeEnd;
    if (this.currentDistance >= fadeStart) return 1;
    if (this.currentDistance <= fadeEnd) return 0.16;
    const t = (this.currentDistance - fadeEnd) / (fadeStart - fadeEnd);
    return 0.16 + 0.84 * t;
  }

  /** 用于测试/调试：相机是否位于任何实体盒内（含极小容差），以及线段是否被挡。 */
  isCameraInsideSolid(boxes, tolerance = 0) {
    const p = this.camera.position;
    for (const b of boxes) {
      if (
        p.x > b.minX + tolerance && p.x < b.maxX - tolerance &&
        p.y > b.minY + tolerance && p.y < b.maxY - tolerance &&
        p.z > b.minZ + tolerance && p.z < b.maxZ - tolerance
      ) return true;
    }
    return false;
  }
}
