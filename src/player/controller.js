import { PLAYER } from '../core/config.js';

const EPS = 1e-4;

function approach(current, target, maxDelta) {
  if (current < target) return Math.min(current + maxDelta, target);
  if (current > target) return Math.max(current - maxDelta, target);
  return target;
}

// 以脚底中心 (x, y, z) 为基准的 AABB 与实体盒重叠检测（内联数值，避免每帧分配）。
function overlapsAt(x, y, z, halfWidth, height, box) {
  return (
    x - halfWidth < box.maxX && x + halfWidth > box.minX &&
    y < box.maxY && y + height > box.minY &&
    z - halfWidth < box.maxZ && z + halfWidth > box.minZ
  );
}

/**
 * PlayerController：纯逻辑、与渲染无关的第三人称平台跳跃角色控制器。
 *
 * - 世界空间输入：{ moveX, moveZ, jumpDown, jumpPressed }。moveX/moveZ 由主循环按镜头方向换算。
 * - world：{ boxes: AABB[] }。自写轴分离 AABB 碰撞，固定步长由调用方负责（推荐 1/120 秒）。
 * - 手感：土狼时间、跳跃缓冲、可变跳高、平台边缘支撑宽容与离边起跳助推、按住空格滑翔。
 * - step() 返回本步事件数组，供表现层与测试读取。
 */
export class PlayerController {
  constructor(params = PLAYER) {
    this.params = params;
    this.position = { x: 0, y: 0, z: 0 };
    this.velocity = { x: 0, y: 0, z: 0 };
    this.grounded = true;
    this.gliding = false;
    this.coyoteTimer = params.coyoteTime;
    this.jumpBufferTimer = 0;
    this.jumpCutArmed = false;
  }

  /** 传送到光站/出生点。默认视作站在平台上；空中传送时传 { grounded: false }。 */
  reset(spawn) {
    this.position.x = spawn.x;
    this.position.y = spawn.y;
    this.position.z = spawn.z;
    this.velocity.x = 0; this.velocity.y = 0; this.velocity.z = 0;
    this.grounded = spawn.grounded !== false;
    this.gliding = false;
    this.coyoteTimer = this.grounded ? this.params.coyoteTime : 0;
    this.jumpBufferTimer = 0;
    this.jumpCutArmed = false;
  }

  step(dt, input, world) {
    const p = this.params;
    const pos = this.position;
    const vel = this.velocity;
    const boxes = world && world.boxes ? world.boxes : [];
    const events = [];

    let jumpDown = Boolean(input && input.jumpDown);
    const jumpPressed = Boolean(input && input.jumpPressed);
    let moveX = input && Number.isFinite(input.moveX) ? input.moveX : 0;
    let moveZ = input && Number.isFinite(input.moveZ) ? input.moveZ : 0;
    let moveLen = Math.hypot(moveX, moveZ);
    if (moveLen > 1) { moveX /= moveLen; moveZ /= moveLen; moveLen = 1; }

    // 1. 计时器。站在地面时土狼计时器保持满额；离开地面后只保留一小段宽限。
    const wasGrounded = this.grounded;
    if (wasGrounded) this.coyoteTimer = p.coyoteTime;
    else this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

    if (jumpPressed) this.jumpBufferTimer = p.jumpBufferTime;
    else this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);

    // 2. 水平速度：地面加速果断，空中保留惯性，滑翔时可达到稍快的巡航速度。
    const controlGrounded = wasGrounded;
    const usingGlide = this.gliding && !controlGrounded;
    if (moveLen > 0.05) {
      const maxSpeed = usingGlide ? p.glideSpeed : p.runSpeed;
      const accel = controlGrounded ? p.groundAccel : usingGlide ? p.glideAccel : p.airAccel;
      const delta = accel * dt;
      vel.x = approach(vel.x, moveX * maxSpeed, delta);
      vel.z = approach(vel.z, moveZ * maxSpeed, delta);
    } else {
      const decel = controlGrounded ? p.groundDecel : usingGlide ? p.glideDecel : p.airDecel;
      const delta = decel * dt;
      vel.x = approach(vel.x, 0, delta);
      vel.z = approach(vel.z, 0, delta);
    }

    // 3. 起跳：缓冲与土狼窗口共同决定是否可以起跳。长按不会自动连跳（jumpPressed 只在按下沿为真）。
    if (this.jumpBufferTimer > 0 && (this.grounded || this.coyoteTimer > 0)) {
      const usedCoyote = !this.grounded;
      vel.y = p.jumpVelocity;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.jumpCutArmed = true;
      this.gliding = false;
      if (usedCoyote && moveLen > 0.1) {
        // 离边瞬间起跳的小助推：让近乎同时发生的土狼起跳更宽容。
        vel.x += (moveX / Math.max(moveLen, 0.0001)) * p.edgeBoost;
        vel.z += (moveZ / Math.max(moveLen, 0.0001)) * p.edgeBoost;
      }
      events.push({ type: 'jump', coyote: usedCoyote, y: pos.y });
    }

    // 4. 可变跳高：上升途中松开空格会削减上升速度，仅生效一次。
    if (this.jumpCutArmed && !jumpDown && vel.y > 0) {
      vel.y *= p.jumpCutMultiplier;
      this.jumpCutArmed = false;
    }

    // 5. 重力与滑翔：从跳跃顶点开始（或走出边缘后）按住空格即可展开光翼。
    // 跳跃缓冲待生效期间不展开滑翔：落地前按下的跳优先用于缓冲起跳，若未落地则缓冲过期后自然转为滑翔。
    const canGlide = !this.grounded && jumpDown && vel.y <= p.glideMinTriggerVy && this.jumpBufferTimer <= 0;
    if (canGlide) {
      if (!this.gliding) {
        this.gliding = true;
        events.push({ type: 'glideStart' });
      }
      vel.y -= p.gravity * p.glideGravityScale * dt;
      if (vel.y < -p.glideFallSpeed) vel.y = -p.glideFallSpeed;
    } else {
      if (this.gliding) {
        this.gliding = false;
        events.push({ type: 'glideEnd' });
      }
      vel.y -= p.gravity * dt;
      if (vel.y < -p.maxFallSpeed) vel.y = -p.maxFallSpeed;
    }

    const half = p.halfWidth;
    const height = p.height;

    // 6. 水平碰撞：先 X 后 Z，碰到实体就贴边停住并清掉该轴速度。
    if (vel.x !== 0) {
      pos.x += vel.x * dt;
      let blocked = false;
      let limit = vel.x > 0 ? Infinity : -Infinity;
      for (const box of boxes) {
        if (!overlapsAt(pos.x, pos.y, pos.z, half, height, box)) continue;
        blocked = true;
        if (vel.x > 0) limit = Math.min(limit, box.minX - half);
        else limit = Math.max(limit, box.maxX + half);
      }
      if (blocked) {
        const speed = Math.abs(vel.x);
        pos.x = vel.x > 0 ? limit - EPS : limit + EPS;
        vel.x = 0;
        if (speed > 0.8) events.push({ type: 'hitWall', axis: 'x', speed });
      }
    }

    if (vel.z !== 0) {
      pos.z += vel.z * dt;
      let blocked = false;
      let limit = vel.z > 0 ? Infinity : -Infinity;
      for (const box of boxes) {
        if (!overlapsAt(pos.x, pos.y, pos.z, half, height, box)) continue;
        blocked = true;
        if (vel.z > 0) limit = Math.min(limit, box.minZ - half);
        else limit = Math.max(limit, box.maxZ + half);
      }
      if (blocked) {
        const speed = Math.abs(vel.z);
        pos.z = vel.z > 0 ? limit - EPS : limit + EPS;
        vel.z = 0;
        if (speed > 0.8) events.push({ type: 'hitWall', axis: 'z', speed });
      }
    }

    // 7. 垂直碰撞。向上只看天花板；向下时检查“从上表面穿过”的支撑，并应用边缘支撑宽容。
    if (vel.y > 0) {
      pos.y += vel.y * dt;
      let ceiling = Infinity;
      for (const box of boxes) {
        if (!overlapsAt(pos.x, pos.y, pos.z, half, height, box)) continue;
        ceiling = Math.min(ceiling, box.minY);
      }
      if (ceiling < Infinity) {
        pos.y = ceiling - height - EPS;
        vel.y = 0;
        this.jumpCutArmed = false;
        events.push({ type: 'hitCeiling' });
      }
    } else if (vel.y < 0) {
      const prevFootY = pos.y;
      const nextFootY = pos.y + vel.y * dt;
      let support = -Infinity;
      const supportHalf = half + p.edgeForgiveness;
      for (const box of boxes) {
        const top = box.maxY;
        if (prevFootY < top - p.landingTolerance) continue;
        if (nextFootY > top + 0.0005) continue;
        if (pos.x + supportHalf <= box.minX || pos.x - supportHalf >= box.maxX) continue;
        if (pos.z + supportHalf <= box.minZ || pos.z - supportHalf >= box.maxZ) continue;
        if (top > support) support = top;
      }
      if (support > -Infinity) {
        pos.y = support;
        vel.y = 0;
        if (!this.grounded) {
          this.grounded = true;
          events.push({ type: 'land', y: support });
        }
        if (this.gliding) {
          this.gliding = false;
          events.push({ type: 'glideEnd' });
        }
        this.jumpCutArmed = false;
      } else {
        pos.y = nextFootY;
        if (this.grounded) {
          this.grounded = false;
          this.coyoteTimer = p.coyoteTime;
          events.push({ type: 'leftGround' });
        }
      }
    }

    return events;
  }
}
