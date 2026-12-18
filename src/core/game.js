import * as THREE from 'three';
import { PLAYER, CAMERA, WORLD, RESPAWN, SAVE_VERSION, VERSION } from './config.js';
import { COURSE, getStation, serializeCourse } from '../world/course.js';
import { GrayboxWorld } from '../world/graybox.js';
import { StarEmberAvatar } from '../player/avatar.js';
import { PlayerController } from '../player/controller.js';
import { CameraRig } from '../camera/rig.js';
import { InputController } from './input.js';
import { SaveStore, sanitizeLoadedSave } from './save.js';

const ZERO_INPUT = Object.freeze({ moveX: 0, moveZ: 0, jumpDown: false, jumpPressed: false });
const PAUSE_TEXT = {
  escape: '旅程暂歇。点击「继续游戏」重新握住这一缕星火。',
  pointer: '鼠标锁定已释放。点击「继续游戏」重新环视。',
  focus: '窗口失去焦点，已为你自动暂停。',
  hidden: '页面暂时离开前台，已为你自动暂停。',
};

function smoothstep(k) {
  const t = Math.max(0, Math.min(1, k));
  return t * t * (3 - 2 * t);
}

/**
 * 游戏主控：状态机（menu / playing / paused / respawning）、固定步长物理、检查点与恢复流程、
 * 输入/相机/角色/场景/界面/存档的装配。渲染与核心规则不在这里实现，分别位于各子模块。
 */
export class Game {
  constructor({ canvas, ui, storage = null }) {
    this.canvas = canvas;
    this.ui = ui;
    this.storage = storage;
    this.state = 'menu';
    this.stateBefore = null;
    this.elapsed = 0;
    this.frameCount = 0;
    this.menuTime = 0;
    this.accumulator = 0;
    this.respawnCount = 0;
    this.fallCount = 0;
    this.loopRunning = false;
    this.frameHandle = 0;
    this.lastTime = 0;
    this.fps = 0;
    this.fpsAccum = 0;
    this.fpsFrames = 0;
    this.focusSuspended = false;
    this.pendingPause = null;
    this.respawn = null;
    this.hints = { glideShown: false };
    this.facingYaw = Math.PI;
    this.pointerLockUnavailable = false;
    this.lastEvents = [];

    // 渲染器与相机。WebGL2 检测由入口完成；这里假定上下文可用。
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CAMERA.fov, window.innerWidth / Math.max(1, window.innerHeight), CAMERA.near, CAMERA.far);
    this.camera.position.set(0, 2, 14);

    this.world = new GrayboxWorld(this.scene, COURSE);
    this.avatar = new StarEmberAvatar();
    this.scene.add(this.avatar.root);
    this.controller = new PlayerController(PLAYER);
    this.rig = new CameraRig(this.camera);
    this.courseBoxes = this.world.boxes;
    this.input = new InputController(canvas);
    this.input.bind();
    this.saveStore = new SaveStore(storage);
    this.saved = sanitizeLoadedSave(this.saveStore.load(), COURSE);
    this.storageAvailable = Boolean(this.saveStore.storage);
    this.saveFailed = false;

    this.currentCheckpointId = 'ember';
    this.visited = new Set(['ember']);
    this.completed = false;
    this.stationInside = new Set();

    if (this.saved) {
      this.currentCheckpointId = this.saved.checkpointId;
      this.visited = new Set(this.saved.visited);
      this.completed = this.saved.completed;
    }
    this._applyStationVisuals();
    this._placeAtStation(this.currentCheckpointId, { snapCameraYaw: 0.1, pitch: 0.24 });
    this.menuStationId = this.currentCheckpointId;
    this.ui.setFeathers(3, 3);
    this.ui.setStation(getStation(COURSE, this.currentCheckpointId).name);
    this.ui.setGoal(COURSE.goals[this.currentCheckpointId]?.text || '');
    this.ui.setPointerLocked(false);

    this._wireUi();
    this._wireInput();
    this.resize();
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);

    this._enterMenu();
    this._startLoop();
  }

  _wireUi() {
    this.ui.onStartNew(() => this.startNew());
    this.ui.onContinue(() => this.continueGame());
    this.ui.onResume(() => this.resume());
    this.ui.onReturn(() => this.returnToStationFromPause());
  }

  _wireInput() {
    const input = this.input;
    input.callbacks.onPointerLockChange = (locked) => this._onPointerLockChange(locked);
    input.callbacks.onPointerLockError = () => this._onPointerLockError();
    input.callbacks.onCanvasClick = () => { if (this.state === 'playing' && !input.pointerLocked) input.requestPointerLock(); };
    input.callbacks.onBlur = () => this._onFocusLost('focus');
    input.callbacks.onVisibilityHidden = () => this._onFocusLost('hidden');
    input.callbacks.onFocus = () => this._onFocusReturned();
    input.callbacks.onVisibilityVisible = () => this._onFocusReturned();
  }

  // ────────────────────────────── 主循环 ──────────────────────────────
  _startLoop() {
    if (this.loopRunning) return;
    this.loopRunning = true;
    this.lastTime = performance.now();
    this.frameHandle = requestAnimationFrame(this._frame);
  }

  _stopLoop() {
    if (!this.loopRunning) return;
    this.loopRunning = false;
    if (this.frameHandle) cancelAnimationFrame(this.frameHandle);
    this.frameHandle = 0;
  }

  _frame = (now) => {
    if (!this.loopRunning) return;
    this.frameHandle = requestAnimationFrame(this._frame);
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    dt = Math.min(dt, 0.05);
    this.elapsed += dt;
    this.frameCount += 1;
    this._updateFps(dt);
    try {
      this._update(dt);
      this.renderer.render(this.scene, this.camera);
    } catch (error) {
      // 单帧异常不应把浏览器变成白屏或冻结：停表并给出可恢复的提示。
      this._stopLoop();
      console.error('[星烬] 帧更新异常：', error);
      this.ui.showBootError?.('运行时出现异常，已暂停游戏循环。刷新页面后可继续征程。');
      window.__STAR_EMBER_LAST_ERROR__ = String(error && error.stack ? error.stack : error);
    }
  };

  _updateFps(dt) {
    if (dt <= 0) return;
    this.fpsAccum += dt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.5) {
      this.fps = this.fpsFrames / this.fpsAccum;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }
  }

  _update(dt) {
    if (this.state === 'menu') { this._updateMenu(dt); return; }
    if (this.state === 'paused') return;
    if (this.state === 'respawning') { this._updateRespawning(dt); return; }
    if (this.state === 'playing') this._updatePlaying(dt);
  }

  _updateMenu(dt) {
    this.menuTime += dt;
    const pos = this.controller.position;
    const yaw = 0.10 + Math.sin(this.menuTime * 0.16) * 0.42;
    const pitch = 0.24 + Math.sin(this.menuTime * 0.10) * 0.025;
    this.rig.setAngles(yaw, pitch);
    this.rig.update(dt, pos, this.courseBoxes);
    this.avatar.update(dt, this.elapsed, { position: pos, velocity: { x: 0, y: 0, z: 0 }, grounded: true, gliding: false, facingYaw: this.facingYaw });
    this.avatar.setCameraVisibility(this.rig.getVisibilityFactor());
    this.world.update(dt, this.elapsed, pos, this.camera);
  }

  // ────────────────────────────── 游玩更新 ──────────────────────────────
  _moveVectorFromKeys() {
    const input = this.input;
    const forward = (input.isDown('KeyW') || input.isDown('ArrowUp') ? 1 : 0) - (input.isDown('KeyS') || input.isDown('ArrowDown') ? 1 : 0);
    const strafe = (input.isDown('KeyD') || input.isDown('ArrowRight') ? 1 : 0) - (input.isDown('KeyA') || input.isDown('ArrowLeft') ? 1 : 0);
    const fwd = this.rig.getForward();
    const right = this.rig.getRight();
    let mx = fwd.x * forward + right.x * strafe;
    let mz = fwd.z * forward + right.z * strafe;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    return { x: mx, z: mz, len: Math.min(len, 1), forward, strafe };
  }

  _updatePlaying(dt) {
    const input = this.input;

    // 暂停与自救快捷键（指针锁定模式下 Esc 由 pointerlockchange 负责暂停）。
    if (input.consumePressed('Escape')) { this.pause('escape'); return; }
    if (input.consumePressed('KeyR')) { this._beginRespawn('manual'); return; }

    const mouse = input.consumeMouseDelta();
    this.rig.handleMouse(mouse.dx, mouse.dy);

    const move = this._moveVectorFromKeys();
    this.accumulator += dt;
    const stepDt = WORLD.fixedStep;
    let steps = 0;
    const events = [];
    let jumpPressedPending = input.pressed.has('Space');
    while (this.accumulator >= stepDt && steps < WORLD.maxSubSteps) {
      let jumpPressed = false;
      if (jumpPressedPending) { jumpPressed = input.consumePressed('Space'); jumpPressedPending = false; }
      const stepEvents = this.controller.step(stepDt, {
        moveX: move.x, moveZ: move.z,
        jumpDown: input.isDown('Space'),
        jumpPressed,
      }, { boxes: this.courseBoxes });
      if (stepEvents.length) for (const event of stepEvents) events.push(event);
      this.accumulator -= stepDt;
      steps += 1;
    }
    if (steps === WORLD.maxSubSteps) this.accumulator = Math.min(this.accumulator, stepDt);
    this.lastEvents = events;

    if (events.length) {
      for (const event of events) {
        if (event.type === 'jump') this.avatar.notify('jump');
        else if (event.type === 'land') this.avatar.notify('land');
      }
    }

    const pos = this.controller.position;
    const vel = this.controller.velocity;

    // 虚空坠落：淡出并回到最近光站。
    if (pos.y < WORLD.voidY) {
      this.fallCount += 1;
      this._beginRespawn('fall');
      return;
    }

    // 指向：有水平速度时面朝移动方向；静止时保持上一朝向。
    const speed = Math.hypot(vel.x, vel.z);
    if (speed > 0.45) this.facingYaw = Math.atan2(vel.x, vel.z);

    // 光站检查点。
    this._checkStations();

    // 角色、相机与场景动画。
    this.avatar.update(dt, this.elapsed, {
      position: pos, velocity: vel, grounded: this.controller.grounded, gliding: this.controller.gliding, facingYaw: this.facingYaw,
    });
    this.rig.update(dt, pos, this.courseBoxes);
    this.avatar.setCameraVisibility(this.rig.getVisibilityFactor());
    this.world.update(dt, this.elapsed, pos, this.camera);

    this._checkContextualHints();
  }

  _checkStations() {
    const pos = this.controller.position;
    for (const station of COURSE.stations) {
      const dx = pos.x - station.x;
      const dz = pos.z - station.z;
      const dy = pos.y - station.y;
      const inside = Math.hypot(dx, dz) <= station.triggerRadius && dy > -1.4 && dy < 2.2;
      const wasInside = this.stationInside.has(station.id);
      if (inside && !wasInside) {
        this.stationInside.add(station.id);
        this._onStationEntered(station);
      } else if (!inside && wasInside) {
        this.stationInside.delete(station.id);
      }
    }
  }

  _onStationEntered(station) {
    const firstActivation = !this.visited.has(station.id);
    const previousId = this.currentCheckpointId;
    this.currentCheckpointId = station.id;
    this.visited.add(station.id);
    const firstCompletion = station.id === COURSE.finishStationId && !this.completed;
    if (station.id === COURSE.finishStationId) this.completed = true;

    this._applyStationVisuals();
    this.world.pulseStation(station.id);
    this.ui.setStation(station.name);
    this.ui.setGoal(COURSE.goals[station.id]?.text || '');
    this.ui.setFeathers(3, 3);
    this._persistProgress();

    if (firstCompletion) {
      this.ui.showToast('光站已点亮 · 望风台 —— 白盒路线走通！', { duration: 4600, tone: 'warm' });
    } else if (firstActivation) {
      this.ui.showToast(`光站已点亮 · ${station.name}`, { duration: 2800, tone: 'warm' });
    } else if (previousId !== station.id) {
      this.ui.showToast(`回到光站 · ${station.name}`, { duration: 2200 });
    }
  }

  _checkContextualHints() {
    if (this.hints.glideShown) return;
    const p = this.controller.position;
    const hop2 = COURSE.platforms.find((platform) => platform.id === 'hop2');
    if (!hop2) return;
    const onHop2 = this.controller.grounded
      && Math.abs(p.y - hop2.top) < 0.06
      && Math.abs(p.x - hop2.x) <= hop2.w / 2
      && Math.abs(p.z - hop2.z) <= hop2.d / 2;
    if (onHop2) {
      this.hints.glideShown = true;
      this.ui.showToast('起跳后按住空格 · 展开光翼滑翔', { duration: 4200, tone: 'warm' });
    }
  }

  _applyStationVisuals() {
    for (const station of COURSE.stations) {
      this.world.setStationState(station.id, {
        activated: this.visited.has(station.id),
        current: station.id === this.currentCheckpointId,
      });
    }
  }

  // ────────────────────────────── 开始 / 继续 ──────────────────────────────
  _enterMenu() {
    this.state = 'menu';
    this.menuTime = 0;
    this.ui.setPointerLocked(false);
    const station = getStation(COURSE, this.currentCheckpointId) || COURSE.stations[0];
    this.ui.showMenu({
      hasSave: Boolean(this.saved),
      checkpointName: station.name,
      completed: Boolean(this.saved && this.saved.completed),
    });
  }

  startNew() {
    if (this.state !== 'menu') return false;
    this.saved = null;
    this.completed = false;
    this.visited = new Set(['ember']);
    this.currentCheckpointId = 'ember';
    this.hints.glideShown = false;
    this.fallCount = 0;
    this.respawnCount = 0;
    this._persistProgress();
    this._applyStationVisuals();
    this._beginPlayingAt('ember', { startMessage: '白盒试炼开始 · 目标：抵达回风台' });
    return true;
  }

  continueGame() {
    if (this.state !== 'menu') return false;
    const loaded = sanitizeLoadedSave(this.saveStore.load(), COURSE) || this.saved;
    if (!loaded) return false;
    this.saved = loaded;
    this.currentCheckpointId = loaded.checkpointId;
    this.visited = new Set(loaded.visited);
    this.completed = Boolean(loaded.completed);
    this.hints.glideShown = false;
    this.fallCount = 0;
    this.respawnCount = 0;
    this._applyStationVisuals();
    this._beginPlayingAt(this.currentCheckpointId, { startMessage: `继续旅程 · ${getStation(COURSE, this.currentCheckpointId).name}` });
    return true;
  }

  _beginPlayingAt(stationId, { startMessage = '' } = {}) {
    const station = getStation(COURSE, stationId) || COURSE.stations[0];
    this._placeAtStation(station.id, { snapCameraYaw: station.respawn.yaw || 0, pitch: CAMERA.pitchStart });
    this.accumulator = 0;
    this.input.clear();
    this.pendingPause = null;
    this.state = 'playing';
    this.hints.glideShown = false;
    this.lastTime = performance.now();
    this.ui.setStation(station.name);
    this.ui.setGoal(COURSE.goals[station.id]?.text || '');
    this.ui.setFeathers(3, 3);
    this.ui.showPlaying();
    this.ui.setFade(0);
    this.ui.setPointerLocked(this.input.pointerLocked);
    if (startMessage) this.ui.showToast(startMessage, { duration: 2600, tone: 'warm' });
    this.canvas.focus({ preventScroll: true });
    this.input.requestPointerLock();
    this._ensureLoop();
  }

  _placeAtStation(stationId, { snapCameraYaw = 0, pitch = CAMERA.pitchStart } = {}) {
    const station = getStation(COURSE, stationId) || COURSE.stations[0];
    const r = station.respawn;
    this.controller.reset({ x: r.x, y: r.y, z: r.z, grounded: true });
    this.rig.snap(this.controller.position, snapCameraYaw, pitch);
    this.rig.update(0, this.controller.position, this.courseBoxes);
    this.avatar.snap(this.controller.position, snapCameraYaw);
    this.avatar.setCameraVisibility(this.rig.getVisibilityFactor());
    this.facingYaw = snapCameraYaw + Math.PI;
    this.accumulator = 0;
    this.stationInside.clear();
  }

  _persistProgress() {
    const payload = {
      version: SAVE_VERSION,
      checkpointId: this.currentCheckpointId,
      visited: [...this.visited],
      completed: this.completed,
    };
    const ok = this.saveStore.save(payload);
    this.saveFailed = !ok;
    if (ok) {
      const reloaded = this.saveStore.load();
      this.saved = reloaded || { ...payload, savedAt: Date.now() };
    }
    return ok;
  }

  // ────────────────────────────── 暂停 / 恢复 / 失焦 ──────────────────────────────
  pause(reason = 'escape') {
    if (this.state !== 'playing') return false;
    this.state = 'paused';
    this.pauseReason = reason;
    this.input.clear();
    this.input.exitPointerLock();
    this.ui.setPointerLocked(false);
    const station = getStation(COURSE, this.currentCheckpointId);
    this.ui.showPause(PAUSE_TEXT[reason] || PAUSE_TEXT.escape, { checkpointName: station ? station.name : '' });
    this._stopLoop();
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    this.state = 'playing';
    this.input.clear();
    this.accumulator = 0;
    this.lastTime = performance.now();
    this.ui.showPlaying();
    this.ui.setStation(getStation(COURSE, this.currentCheckpointId).name);
    this.ui.setGoal(COURSE.goals[this.currentCheckpointId]?.text || '');
    this.ui.setPointerLocked(this.input.pointerLocked);
    this.canvas.focus({ preventScroll: true });
    this.input.requestPointerLock();
    this._ensureLoop();
    return true;
  }

  returnToStationFromPause() {
    if (this.state !== 'paused') return false;
    this.pauseReason = null;
    this.state = 'playing';
    this.input.clear();
    this.accumulator = 0;
    this.lastTime = performance.now();
    this.ui.showPlaying();
    this.ui.setPointerLocked(this.input.pointerLocked);
    this.canvas.focus({ preventScroll: true });
    this.input.requestPointerLock();
    this._ensureLoop();
    this._beginRespawn('manual');
    return true;
  }

  _onFocusLost(reason) {
    if (this.state === 'playing') {
      this.pause(reason === 'hidden' ? 'hidden' : 'focus');
    } else if (this.state === 'respawning') {
      this.pendingPause = this.pendingPause || (reason === 'hidden' ? 'hidden' : 'focus');
    } else if (this.state === 'menu') {
      if (!this.focusSuspended) {
        this.focusSuspended = true;
        this._stopLoop();
      }
    }
  }

  _onFocusReturned() {
    if (this.state === 'menu' && this.focusSuspended) {
      this.focusSuspended = false;
      if (!this.loopRunning) this._startLoop();
    }
  }

  _onPointerLockChange(locked) {
    this.ui.setPointerLocked(locked);
    if (!locked) {
      if (this.state === 'playing') this.pause('pointer');
      else if (this.state === 'respawning') this.pendingPause = this.pendingPause || 'pointer';
    } else {
      this.pointerLockUnavailable = false;
    }
  }

  _onPointerLockError() {
    this.pointerLockUnavailable = true;
    this.ui.setPointerLocked(false);
    if (this.state === 'playing') {
      this.ui.showToast('鼠标锁定未开启 · 可按住右键拖动环视', { duration: 3600 });
    }
  }

  // ────────────────────────────── 重生与恢复 ──────────────────────────────
  _beginRespawn(reason = 'manual') {
    if (this.state !== 'playing') return false;
    this.state = 'respawning';
    this.respawn = { reason, t: 0, teleported: false, holdEnd: 0 };
    this.accumulator = 0;
    const vel = this.controller.velocity;
    vel.x = 0; vel.y = 0; vel.z = 0;
    this.controller.gliding = false;
    this.input.clear();
    this.ui.setFade(0);
    return true;
  }

  _updateRespawning(dt) {
    const r = this.respawn;
    if (!r) return;
    r.t += dt;
    if (!r.teleported) {
      const k = Math.min(1, r.t / RESPAWN.fadeOut);
      this.ui.setFade(smoothstep(k));
      if (k >= 1) {
        const station = getStation(COURSE, this.currentCheckpointId) || COURSE.stations[0];
        this._placeAtStation(station.id, { snapCameraYaw: station.respawn.yaw || 0, pitch: CAMERA.pitchStart });
        r.teleported = true;
        r.holdEnd = r.t + RESPAWN.hold;
        this.ui.setFade(1);
      }
    } else if (r.t < r.holdEnd) {
      this.ui.setFade(1);
    } else {
      const k = Math.min(1, (r.t - r.holdEnd) / RESPAWN.fadeIn);
      this.ui.setFade(1 - smoothstep(k));
      if (k >= 1) {
        this._finishRespawn();
        return;
      }
    }

    // 淡入淡出期间世界仍保持呼吸，但不推进物理与玩家输入。
    this.rig.update(dt, this.controller.position, this.courseBoxes);
    this.avatar.update(dt, this.elapsed, {
      position: this.controller.position, velocity: { x: 0, y: 0, z: 0 },
      grounded: true, gliding: false, facingYaw: this.facingYaw,
    });
    this.avatar.setCameraVisibility(this.rig.getVisibilityFactor());
    this.world.update(dt, this.elapsed, this.controller.position, this.camera);
  }

  _finishRespawn() {
    const r = this.respawn;
    const reason = r ? r.reason : 'manual';
    this.respawn = null;
    this.state = 'playing';
    this.accumulator = 0;
    this.input.clear();
    this.lastTime = performance.now();
    this.respawnCount += 1;
    this.ui.setFade(0);
    this.ui.setPointerLocked(this.input.pointerLocked);
    const station = getStation(COURSE, this.currentCheckpointId) || COURSE.stations[0];
    this.ui.showToast(reason === 'fall' ? `落入云海 · 星火回到「${station.name}」` : `已回到最近光站 · ${station.name}`, { duration: 2400 });
    if (this.pendingPause) {
      const why = this.pendingPause;
      this.pendingPause = null;
      this.pause(why);
    }
  }

  _ensureLoop() {
    if (!this.loopRunning) this._startLoop();
  }

  // ────────────────────────────── 视口与外部控制 ──────────────────────────────
  resize() {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** 测试/调试用：传送到指定脚底坐标。正常游玩不调用。 */
  teleport(x, y, z, { yaw = this.rig.yaw, pitch = this.rig.pitch, grounded = false } = {}) {
    if (this.state !== 'playing') return false;
    this.controller.reset({ x, y, z, grounded });
    this.rig.snap(this.controller.position, yaw, pitch);
    this.avatar.snap(this.controller.position, yaw);
    this.facingYaw = yaw + Math.PI;
    this.accumulator = 0;
    this.stationInside.clear();
    this.rig.update(0, this.controller.position, this.courseBoxes);
    return true;
  }

  /** 测试/调试用：设置镜头 yaw/pitch。 */
  setCameraAngles(yaw, pitch) {
    this.rig.setAngles(yaw, pitch);
    this.rig.update(0, this.controller.position, this.courseBoxes);
  }

  snapshot() {
    const c = this.controller;
    const pos = c.position;
    const station = getStation(COURSE, this.currentCheckpointId);
    const cam = this.camera.position;
    return {
      version: VERSION,
      state: this.state,
      screen: typeof this.ui.getVisibleScreen === 'function' ? this.ui.getVisibleScreen() : null,
      checkpointId: this.currentCheckpointId,
      checkpointName: station ? station.name : null,
      visited: [...this.visited],
      completed: this.completed,
      respawnCount: this.respawnCount,
      fallCount: this.fallCount,
      player: {
        position: { x: pos.x, y: pos.y, z: pos.z },
        velocity: { x: c.velocity.x, y: c.velocity.y, z: c.velocity.z },
        grounded: c.grounded,
        gliding: c.gliding,
        coyoteTimer: c.coyoteTimer,
        jumpBufferTimer: c.jumpBufferTimer,
      },
      camera: {
        yaw: this.rig.yaw, pitch: this.rig.pitch,
        distance: this.rig.currentDistance, desired: this.rig.settings.distance,
        occluded: this.rig.occluded, paddingHit: this.rig.lastHit ? this.rig.lastHit.distance : null,
        position: { x: cam.x, y: cam.y, z: cam.z },
        target: { x: this.rig.target.x, y: this.rig.target.y, z: this.rig.target.z },
        insideSolid: this.rig.isCameraInsideSolid(this.courseBoxes, 0.0001),
        visibility: this.rig.getVisibilityFactor(),
      },
      avatar: {
        position: { x: this.avatar.root.position.x, y: this.avatar.root.position.y, z: this.avatar.root.position.z },
        wingAmount: this.avatar.wingAmount,
        wingsVisible: this.avatar.wings.visible,
        visibility: this.avatar.visibility,
        occludersHidden: this.avatar.occluders.some((mesh) => !mesh.visible),
        lightIntensity: this.avatar.light.intensity,
      },
      render: {
        loopRunning: this.loopRunning,
        frames: this.frameCount,
        fps: Math.round(this.fps * 10) / 10,
        width: this.canvas.width, height: this.canvas.height,
        cssWidth: this.canvas.clientWidth, cssHeight: this.canvas.clientHeight,
        pixelRatio: this.renderer.getPixelRatio(),
        triangles: this.renderer.info.render.triangles,
        drawCalls: this.renderer.info.render.calls,
      },
      input: {
        pointerLocked: this.input.pointerLocked,
        pointerLockElement: document.pointerLockElement === this.canvas,
      },
      focus: { focusSuspended: this.focusSuspended },
      save: { available: this.storageAvailable, failed: this.saveFailed, hasSaved: Boolean(this.saved), savedAt: this.saved ? this.saved.savedAt : null },
      respawn: this.respawn ? { reason: this.respawn.reason, teleported: this.respawn.teleported, t: this.respawn.t } : null,
      hints: { ...this.hints },
    };
  }

  /** 测试/调试用：获取碰撞盒与关卡静态数据。 */
  getWorldInfo() {
    return {
      boxes: this.courseBoxes.map((b) => ({ ...b })),
      course: serializeCourse(COURSE),
    };
  }

  dispose() {
    this._stopLoop();
    window.removeEventListener('resize', this._onResize);
    this.input.destroy();
    this.renderer.dispose();
  }
}
