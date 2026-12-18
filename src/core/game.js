import * as THREE from 'three';
import { PLAYER, CAMERA, WORLD, RESPAWN, VERSION } from './config.js';
import { COURSE, getStation, getBell, serializeCourse, getOrderLabels } from '../world/course.js';
import { MoorWorld } from '../world/moorworld.js';
import { StarEmberAvatar } from '../player/avatar.js';
import { PlayerController } from '../player/controller.js';
import { CameraRig } from '../camera/rig.js';
import { InputController } from './input.js';
import { SaveStore, sanitizeLoadedSave } from './save.js';
import { ChapterState } from './chapter.js';
import { SettingsStore, normalizeSettings, scaledSensitivity } from './settings.js';
import { AudioDirector } from '../audio/audio.js';
import { PostPipeline } from './postfx.js';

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

function formatTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return mm + ':' + ss;
}

/**
 * 游戏主控：菜单 / 游玩 / 暂停 / 回站转场 / 章节完成。
 * 负责装配渲染、输入、相机、角色、世界、界面、音频、谜题状态与存档；
 * 规则与画面细节分别位于 chapter / moorworld / props / audio 等模块。
 */
export class Game {
  constructor({ canvas, ui, storage = null, settingsStorage = null, audio = null }) {
    this.canvas = canvas;
    this.ui = ui;
    this.storage = storage;
    this.state = 'menu';
    this.elapsed = 0;
    this.chapterTime = 0;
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
    this.completeIn = 0;
    this.completeTime = 0;
    this.hints = { glideShown: false, wardenMet: false };
    this.facingYaw = Math.PI;
    this.pointerLockUnavailable = false;
    this.lastEvents = [];
    this.currentPrompt = null;
    this.promptSignature = '';
    this.wasGliding = false;
    this.glideTelemetry = { active: false, used: false, maxWing: 0, start: null, landing: null };

    // 设置与音频：设置读取失败时回退默认值；音频在首次点击开始后才创建 AudioContext。
    this.settingsStore = new SettingsStore(settingsStorage);
    this.settings = this.settingsStore.load();
    this.saveFailed = false;
    this.audio = audio || new AudioDirector();
    this._applyAudioSettings();

    // 渲染器与相机。
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    // 由主循环统一清零，这样后处理管线也能统计整帧的 draw calls 与三角面。
    this.renderer.info.autoReset = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = this.settings.quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CAMERA.fov, window.innerWidth / Math.max(1, window.innerHeight), CAMERA.near, CAMERA.far);
    this.camera.position.set(0, 2, 14);

    this.world = new MoorWorld(this.scene, COURSE);
    this.avatar = new StarEmberAvatar();
    this.scene.add(this.avatar.root);
    this.controller = new PlayerController(PLAYER);
    this.rig = new CameraRig(this.camera);
    this.rig.settings.sensitivity = scaledSensitivity(CAMERA.sensitivity, this.settings);
    this.input = new InputController(canvas);
    this.input.bind();

    // 初始存档与确定性章节状态。
    this.saveStore = new SaveStore(storage);
    this.saved = sanitizeLoadedSave(this.saveStore.load(), COURSE);
    this.storageAvailable = Boolean(this.saveStore.storage);
    this.currentCheckpointId = 'dawn';
    this.visited = new Set(['dawn']);
    this.completed = false;
    if (this.saved) {
      this.currentCheckpointId = this.saved.checkpointId;
      this.visited = new Set(this.saved.visited);
      this.completed = Boolean(this.saved.completed);
    }
    this.chapter = new ChapterState(COURSE);
    this.chapter.restoreForCheckpoint(this.currentCheckpointId, { completed: this.completed });
    this.world.applyChapterState(this.chapter.snapshot(), { instant: true });
    this.world.setQuality(this.settings.quality);
    this._applyStationVisuals();

    // 画面后处理：失败时安全回退到直接渲染，不让启动失败。
    this.postfx = null;
    try {
      this.postfx = new PostPipeline(this.renderer, this.scene, this.camera, {
        width: window.innerWidth, height: window.innerHeight, quality: this.settings.quality,
      });
    } catch (error) {
      this.postfx = null;
      console.warn('[星烬] 后处理不可用，已回退到直接渲染：', error && error.message ? error.message : error);
    }

    // 初始界面内容。
    this.ui.setSettings?.(this.settings);
    this.ui.setFeathers(3, 3);
    this.stationInside = new Set();
    this._placeAtStation(this.currentCheckpointId, { snapCameraYaw: 0.12, pitch: 0.22 });
    this._syncChapterUi();
    this.ui.setPointerLocked(false);
    this.ui.setPrompt?.(null);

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
    this.ui.onSettingsChanged?.((next) => this.applySettings(next));
    this.ui.onCompleteContinue?.(() => this.dismissComplete());
    this.ui.onCompleteMenu?.(() => this._returnToMenu());
    this.ui.onPauseMenu?.(() => this._returnToMenu());
  }

  _wireInput() {
    const input = this.input;
    input.callbacks.onPointerLockChange = (locked) => this._onPointerLockChange(locked);
    input.callbacks.onPointerLockError = () => this._onPointerLockError();
    input.callbacks.onCanvasClick = () => {
      if (this.state === 'playing' && !input.pointerLocked) {
        this._ensureAudioStarted();
        input.requestPointerLock();
      }
    };
    input.callbacks.onBlur = () => this._onFocusLost('focus');
    input.callbacks.onVisibilityHidden = () => this._onFocusLost('hidden');
    input.callbacks.onFocus = () => this._onFocusReturned();
    input.callbacks.onVisibilityVisible = () => this._onFocusReturned();
  }

  // ────────────────────────────── 设置与音频 ──────────────────────────────
  applySettings(next) {
    const normalized = normalizeSettings(next);
    this.settings = normalized;
    this.settingsStore.save(normalized);
    this._applyAudioSettings();
    this.rig.settings.sensitivity = scaledSensitivity(CAMERA.sensitivity, normalized);
    const shadows = normalized.quality !== 'low';
    if (this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.world.setQuality(normalized.quality);
    this.postfx?.setQuality(normalized.quality);
    this.resize();
    return normalized;
  }

  _applyAudioSettings() {
    try {
      this.audio.setSettings({
        musicVolume: this.settings.musicVolume,
        sfxVolume: this.settings.sfxVolume,
        muted: this.settings.muted,
      });
    } catch { /* 音频不可用时不影响游戏 */ }
  }

  _ensureAudioStarted() {
    try {
      const result = this.audio.start();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch { /* 自动播放限制或环境不支持时静默忽略 */ }
  }

  _resumeAudioSafely() {
    try {
      const result = this.audio.resume?.();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch { /* 忽略 */ }
  }

  _suspendAudioSafely() {
    try {
      const result = this.audio.suspend?.();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch { /* 忽略 */ }
  }

  _updateAudio(dt) {
    try {
      this.audio.update?.(dt, {
        wind: this.chapter.windmillAwake ? 1 : 0.38,
        height: this.controller.position.y,
        solved: this.chapter.bellsSolved,
        lit: this.chapter.lighthouseLit,
        quality: this.settings.quality,
      });
    } catch { /* 忽略音频更新异常 */ }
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
      this.renderer.info.reset();
      this._update(dt);
      if (this.postfx) this.postfx.render(dt);
      else this.renderer.render(this.scene, this.camera);
    } catch (error) {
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
    if (this.state === 'paused') return;
    this._updateAudio(dt);
    if (this.state === 'menu') { this._updateMenu(dt); return; }
    if (this.state === 'complete') { this._updateComplete(dt); return; }
    if (this.state === 'respawning') { this._updateRespawning(dt); return; }
    if (this.state === 'playing') this._updatePlaying(dt);
  }

  _collisionBoxes() {
    return this.chapter.fogCleared ? this.world.solidBoxes : this.world.allBoxes;
  }

  _updateMenu(dt) {
    this.menuTime += dt;
    const pos = this.controller.position;
    const yaw = 0.16 + Math.sin(this.menuTime * 0.15) * 0.3;
    const pitch = 0.17 + Math.sin(this.menuTime * 0.1) * 0.02;
    this.rig.setAngles(yaw, pitch);
    this.rig.update(dt, pos, this._collisionBoxes());
    this.avatar.update(dt, this.elapsed, {
      position: pos, velocity: { x: 0, y: 0, z: 0 }, grounded: true, gliding: false, facingYaw: this.facingYaw,
    });
    this.avatar.setCameraVisibility(this.rig.getVisibilityFactor());
    this.world.setWardenPresence(0.28);
    this.world.update(dt, this.elapsed, pos, this.camera);
  }

  _updateComplete(dt) {
    const pos = this.controller.position;
    this.completeTime += dt;
    // 收束镜头：退到望海台之外，面向整座点亮的灯塔并留出右侧画面给完成面板。
    const lh = COURSE.lighthouse;
    const drift = Math.sin(this.completeTime * 0.2);
    this.camera.position.set(
      lh.x + 0.7 + drift * 0.45,
      lh.y + 8.4 + Math.sin(this.completeTime * 0.15) * 0.22,
      lh.z + 24.0 + Math.cos(this.completeTime * 0.11) * 0.45
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(lh.x - 2.6, lh.y + 7.0, lh.z + 0.2);
    this.avatar.update(dt, this.elapsed, {
      position: pos, velocity: { x: 0, y: 0, z: 0 }, grounded: true, gliding: false, facingYaw: this.facingYaw,
    });
    this.avatar.setCameraVisibility(this.rig.getVisibilityFactor());
    this.world.setWardenPresence(0);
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
    this.chapterTime += dt;

    if (this.completeIn > 0) {
      this.completeIn -= dt;
      if (this.completeIn <= 0) {
        this._enterComplete();
        return;
      }
    }

    // 暂停与自救快捷键（指针锁定模式下 Esc 由 pointerlockchange 负责暂停）。
    if (input.consumePressed('Escape')) { this.pause('escape'); return; }
    if (input.consumePressed('KeyR')) { this._beginRespawn('manual'); return; }
    const ePressed = input.consumePressed('KeyE');
    if (ePressed) {
      const interaction = this._findInteraction();
      if (interaction) {
        this._interact(interaction);
        // 交互可能触发完成提示；本帧仍继续正常更新画面。
      }
    }

    const mouse = input.consumeMouseDelta();
    this.rig.handleMouse(mouse.dx, mouse.dy);

    const move = this._moveVectorFromKeys();
    this.accumulator += dt;
    const stepDt = WORLD.fixedStep;
    let steps = 0;
    const events = [];
    let jumpPressedPending = input.pressed.has('Space');
    const boxes = this._collisionBoxes();
    while (this.accumulator >= stepDt && steps < WORLD.maxSubSteps) {
      let jumpPressed = false;
      if (jumpPressedPending) { jumpPressed = input.consumePressed('Space'); jumpPressedPending = false; }
      const stepEvents = this.controller.step(stepDt, {
        moveX: move.x, moveZ: move.z,
        jumpDown: input.isDown('Space'),
        jumpPressed,
      }, { boxes });
      if (stepEvents.length) for (const event of stepEvents) events.push(event);
      this.accumulator -= stepDt;
      steps += 1;
    }
    if (steps === WORLD.maxSubSteps) this.accumulator = Math.min(this.accumulator, stepDt);
    this.lastEvents = events;

    if (events.length) {
      for (const event of events) {
        if (event.type === 'jump') { this.avatar.notify('jump'); this.audio.play?.('jump'); }
        else if (event.type === 'land') { this.avatar.notify('land'); this.audio.play?.('land'); }
      }
    }
    if (this.controller.gliding && !this.wasGliding) this.audio.play?.('glide-open');
    this.wasGliding = this.controller.gliding;

    const pos = this.controller.position;
    const vel = this.controller.velocity;

    // 虚空坠落：淡出并回到最近光站。
    if (pos.y < WORLD.voidY) {
      this.fallCount += 1;
      this._beginRespawn('fall');
      return;
    }

    const speed = Math.hypot(vel.x, vel.z);
    if (speed > 0.45) this.facingYaw = Math.atan2(vel.x, vel.z);

    this._checkStations();
    this._checkContextualHints();

    this.avatar.update(dt, this.elapsed, {
      position: pos, velocity: vel, grounded: this.controller.grounded, gliding: this.controller.gliding, facingYaw: this.facingYaw,
    });
    // 滑翔遥测：记录一次腾空中是否展开过光翼、最大展开量与落地位置，供调试与端到端验收使用。
    if (this.controller.gliding) {
      const g = this.glideTelemetry;
      if (!g.used || g.landing) {
        g.used = true; g.maxWing = 0; g.landing = null;
        g.start = { x: pos.x, y: pos.y, z: pos.z };
      }
      g.active = true;
      g.maxWing = Math.max(g.maxWing, this.avatar.wingAmount);
    } else if (this.controller.grounded && this.glideTelemetry.used && !this.glideTelemetry.landing) {
      this.glideTelemetry.active = false;
      this.glideTelemetry.landing = { x: pos.x, y: pos.y, z: pos.z };
    }
    this.rig.update(dt, pos, this._collisionBoxes());
    this.avatar.setCameraVisibility(this.rig.getVisibilityFactor());
    this._updateWardenPresence(pos);
    this.world.update(dt, this.elapsed, pos, this.camera);
    this._updatePrompt();
  }

  _updateWardenPresence(pos) {
    const w = this.courseWarden();
    const dx = pos.x - w.x, dz = pos.z - w.z;
    const near = Math.hypot(dx, dz) < 5.2 && Math.abs(pos.y - w.y) < 2.4;
    this.world.setWardenPresence(near ? 0.72 : 0);
  }

  courseWarden() { return COURSE.warden; }

  // ────────────────────────────── 交互 ──────────────────────────────
  _interactionCandidate() {
    const pos = this.controller.position;
    const candidates = [];
    const consider = (type, id, label, x, z, y, radius) => {
      const dist = Math.hypot(pos.x - x, pos.z - z);
      const dy = pos.y - y;
      if (dist <= radius && dy > -2.2 && dy < 3.2) candidates.push({ type, id, label, distance: dist });
    };

    const wd = COURSE.warden;
    consider('warden', wd.id, this.hints.wardenMet ? '低语 · 守夜人残响' : '倾听 · 守夜人残响', wd.x, wd.z, wd.y, wd.triggerRadius);

    const st = COURSE.hint;
    consider('hint', st.id, this.chapter.hintRead ? '重温 · 风纹碑' : '解读 · 风纹碑', st.x, st.z, st.y, st.triggerRadius);

    for (const bell of COURSE.bells) {
      const awake = this.chapter.isAwake(bell.id);
      consider('bell', bell.id, (awake ? '已应和 · ' : '共鸣 · ') + bell.name, bell.x, bell.z, bell.y, bell.triggerRadius);
    }

    const wm = COURSE.windmill;
    const wmPoint = wm.interactionPoint || wm;
    consider('windmill', wm.id, this.chapter.windmillAwake ? '风车已醒 · 眠风风车' : '唤醒 · 眠风风车', wmPoint.x, wmPoint.z, wmPoint.y, wm.triggerRadius);

    const lh = COURSE.lighthouse;
    const lhPoint = lh.interactionPoint || lh;
    consider('lighthouse', lh.id, this.chapter.lighthouseLit ? '灯塔长明 · 望海灯塔' : '共鸣 · 望海灯塔', lhPoint.x, lhPoint.z, lhPoint.y, lh.triggerRadius);

    candidates.sort((a, b) => a.distance - b.distance);
    return candidates[0] || null;
  }

  _findInteraction() {
    return this._interactionCandidate();
  }

  _updatePrompt() {
    if (this.state !== 'playing') {
      if (this.currentPrompt) {
        this.currentPrompt = null;
        this.promptSignature = '';
        this.ui.setPrompt?.(null);
      }
      return;
    }
    const candidate = this._interactionCandidate();
    const signature = candidate ? candidate.type + ':' + candidate.id + ':' + candidate.label : '';
    if (signature === this.promptSignature) return;
    this.promptSignature = signature;
    this.currentPrompt = candidate ? { key: 'E', label: candidate.label, type: candidate.type, id: candidate.id } : null;
    this.ui.setPrompt?.(this.currentPrompt);
  }

  _hidePrompt() {
    this.currentPrompt = null;
    this.promptSignature = '';
    this.ui.setPrompt?.(null);
  }

  _interact(interaction) {
    if (!interaction) return;
    if (interaction.type === 'warden') { this._interactWarden(); return; }
    if (interaction.type === 'hint') { this._interactHint(); return; }
    if (interaction.type === 'bell') { this._interactBell(interaction.id); return; }
    if (interaction.type === 'windmill') { this._interactWindmill(); return; }
    if (interaction.type === 'lighthouse') { this._interactLighthouse(); return; }
  }

  _interactWarden() {
    const wd = COURSE.warden;
    if (!this.hints.wardenMet) {
      this.hints.wardenMet = true;
      this.ui.showSubtitleQueue?.(wd.lines);
      this.audio.play?.('echo');
      this.world.warden.pulse?.();
    } else {
      const line = wd.lines[0];
      this.ui.showSubtitle?.(line.speaker, line.text, { duration: 3000 });
      this.audio.play?.('echo');
    }
  }

  _interactHint() {
    const result = this.chapter.readHint();
    this.world.applyChapterState(this.chapter.snapshot());
    this.world.pulseStele?.();
    this.audio.play?.('hint');
    this.ui.showToast(
      '风纹已解读 · ' + COURSE.hint.text + ' · 按叶序共鸣',
      { duration: 4200, tone: 'warm' }
    );
    this._syncChapterUi();
    if (result.first) this.ui.showSubtitle?.('风纹碑', '叶数为引，风自应声而来。', { duration: 3000 });
  }

  _interactBell(id) {
    const bell = getBell(COURSE, id);
    if (!bell) return;
    const result = this.chapter.ringBell(id);
    this.world.applyChapterState(this.chapter.snapshot());
    if (result.type === 'correct' || result.type === 'complete') {
      this.world.pulseBell(id, result.type === 'complete' ? 'harmony' : 'correct');
      this.audio.play?.('bell-' + result.progress);
      if (result.type === 'correct') {
        const next = getBell(COURSE, result.nextBellId);
        this.ui.showToast(
          '风铃已应 · ' + bell.name + '（' + result.progress + ' / ' + this.chapter.total + '）· 下一声：' + (next ? next.name : ''),
          { duration: 3000, tone: 'warm' }
        );
      } else {
        this.audio.play?.('bell-all');
        this.world.setWardenPresence(1);
        this.ui.showToast('三铃齐鸣 · 起跳后按住空格滑翔，落到风车台', { duration: 4400, tone: 'warm' });
        this.ui.showSubtitle?.('守夜人残响', '三铃已应，风便有了方向。滑翔到风车台，唤醒它。', { duration: 4400 });
      }
    } else if (result.type === 'wrong') {
      for (const resetId of result.resetIds || []) this.world.pulseBell(resetId, 'wrong');
      this.world.pulseBell(id, 'wrong');
      this.audio.play?.('bell-wrong');
      const expected = getBell(COURSE, result.expectedId);
      this.ui.showToast(
        '叶序错落 · 风铃沉寂，第一声应是「' + (expected ? expected.name : '双叶铃') + '」',
        { duration: 3800, tone: 'notice' }
      );
    } else if (result.type === 'already') {
      this.ui.showToast('这座风铃已应和过 · 循着下一座风铃的微光前行', { duration: 2400 });
    } else if (result.type === 'finished') {
      this.ui.showToast('三铃已齐鸣 · 风车与灯塔的长夜已经醒来', { duration: 2400 });
    }
    this._syncChapterUi();
  }

  _interactWindmill() {
    const result = this.chapter.awakenWindmill();
    if (result.ok) {
      this.world.applyChapterState(this.chapter.snapshot());
      this.audio.play?.('windmill');
      this.audio.play?.('fog-clear');
      this.ui.showToast('眠风风车已醒 · 雾障散去，沿光桥前往望海灯塔', { duration: 4600, tone: 'warm' });
      this.ui.showSubtitle?.('守夜人残响', '风车醒了。雾一散，望海灯塔就在光桥尽头。', { duration: 4400 });
      this._syncChapterUi();
    } else if (result.type === 'locked') {
      const remaining = this.chapter.total - this.chapter.progress;
      this.audio.play?.('bell-wrong');
      this.ui.showToast('风车仍在沉睡 · 还缺 ' + remaining + ' 座风铃的共鸣', { duration: 3000, tone: 'notice' });
    } else {
      this.ui.showToast('眠风风车已经苏醒 · 去望海灯塔吧', { duration: 2600 });
    }
  }

  _interactLighthouse() {
    const result = this.chapter.lightLighthouse();
    if (result.ok) {
      this._completeChapter();
    } else if (result.type === 'locked') {
      this.audio.play?.('bell-wrong');
      this.ui.showToast('灯塔尚未回应 · 先唤醒眠风风车，驱散雾障', { duration: 3400, tone: 'notice' });
    } else {
      this.ui.showToast('望海灯塔长明 · 第一章「眠风原」已完成', { duration: 3000, tone: 'warm' });
    }
  }

  /** 调试/测试用：绕过近距离直接按交互类型触发；正常游玩由 E 键调用 _interact。 */
  debugInteract(type, id) {
    if (this.state !== 'playing') return false;
    this._interact({ type, id });
    return true;
  }

  // ────────────────────────────── 检查点 / 谜题表现 ──────────────────────────────
  _isStationActive(station) {
    if (!station) return false;
    if (station.id === 'gale') return this.chapter.bellsSolved;
    if (station.requiresLighthouse) return this.chapter.lighthouseLit;
    return true;
  }

  _checkStations() {
    const pos = this.controller.position;
    for (const station of COURSE.stations) {
      const active = this._isStationActive(station);
      const dx = pos.x - station.x;
      const dz = pos.z - station.z;
      const dy = pos.y - station.y;
      const inside = active && Math.hypot(dx, dz) <= station.triggerRadius && dy > -1.4 && dy < 2.2;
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
    if (station.id === COURSE.finishStationId) this.completed = true;

    this._applyStationVisuals();
    this.world.pulseStation(station.id);
    this._persistProgress();
    this._syncChapterUi();

    if (firstActivation) {
      this.audio.play?.('respawn');
      this.ui.showToast('光站已点亮 · ' + station.name + ' · 已记下此刻', { duration: 3000, tone: 'warm' });
    } else if (previousId !== station.id) {
      this.ui.showToast('已回到光站 · ' + station.name, { duration: 2200 });
    }
  }

  _checkContextualHints() {
    if (this.hints.glideShown) return;
    const p = this.controller.position;
    const plateau = COURSE.platforms.find((platform) => platform.id === 'bellTriple');
    if (!plateau) return;
    const onPlateau = this.controller.grounded
      && Math.abs(p.y - plateau.top) < 0.06
      && Math.abs(p.x - plateau.x) <= plateau.w / 2
      && Math.abs(p.z - plateau.z) <= plateau.d / 2;
    if (onPlateau && this.chapter.bellsSolved && !this.chapter.windmillAwake) {
      this.hints.glideShown = true;
      this.ui.showToast('三铃齐鸣 · 起跳后按住空格展开光翼，滑翔到风车台', { duration: 4400, tone: 'warm' });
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

  _syncChapterUi() {
    const station = getStation(COURSE, this.currentCheckpointId) || COURSE.stations[0];
    const snap = this.chapter.snapshot();
    this.ui.setStation(station.name);
    this.ui.setGoal(this.chapter.objectiveText());
    this.ui.setPuzzle?.({
      inspected: snap.hintRead,
      order: getOrderLabels(COURSE),
      awakened: snap.awakened,
      solved: snap.bellsSolved,
    });
    this.ui.setFeathers(3, 3);
  }

  // ────────────────────────────── 开始 / 继续 / 完成 ──────────────────────────────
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
    this._ensureAudioStarted();
    this.saved = null;
    this.completed = false;
    this.visited = new Set(['dawn']);
    this.currentCheckpointId = 'dawn';
    this.hints.glideShown = false;
    this.hints.wardenMet = false;
    this.fallCount = 0;
    this.respawnCount = 0;
    this.chapterTime = 0;
    this.pendingPause = null;
    this.respawn = null;
    this.completeIn = 0;
    this.chapter.restoreForCheckpoint('dawn', { completed: false });
    this.world.applyChapterState(this.chapter.snapshot(), { instant: true });
    this._applyStationVisuals();
    this._persistProgress();
    this._beginPlayingAt('dawn', { startMessage: '', showCard: true });
    return true;
  }

  continueGame() {
    if (this.state !== 'menu') return false;
    this._ensureAudioStarted();
    const loaded = sanitizeLoadedSave(this.saveStore.load(), COURSE) || this.saved;
    if (!loaded) return false;
    this.saved = loaded;
    this.currentCheckpointId = loaded.checkpointId;
    this.visited = new Set(loaded.visited);
    this.completed = Boolean(loaded.completed);
    this.hints.glideShown = false;
    this.hints.wardenMet = false;
    this.fallCount = 0;
    this.respawnCount = 0;
    this.chapterTime = 0;
    this.pendingPause = null;
    this.respawn = null;
    this.completeIn = 0;
    this.chapter.restoreForCheckpoint(this.currentCheckpointId, { completed: this.completed });
    this.world.applyChapterState(this.chapter.snapshot(), { instant: true });
    this._applyStationVisuals();
    this._beginPlayingAt(this.currentCheckpointId, {
      startMessage: '继续旅程 · ' + (getStation(COURSE, this.currentCheckpointId)?.name || '眠风原'), showCard: false,
    });
    return true;
  }

  _beginPlayingAt(stationId, { startMessage = '', showCard = false } = {}) {
    const station = getStation(COURSE, stationId) || COURSE.stations[0];
    this._placeAtStation(station.id, { snapCameraYaw: station.respawn.yaw || 0, pitch: CAMERA.pitchStart });
    this.accumulator = 0;
    this.input.clear();
    this.pendingPause = null;
    this.state = 'playing';
    this.lastTime = performance.now();
    this._hidePrompt();
    this.ui.showPlaying();
    this._syncChapterUi();
    this.ui.setFade(0);
    this.ui.setPointerLocked(this.input.pointerLocked);
    if (startMessage) this.ui.showToast(startMessage, { duration: 2600, tone: 'warm' });
    if (showCard) {
      this.ui.showChapterCard?.({ eyebrow: '第一章', title: COURSE.title, subtitle: COURSE.tagline });
      this.audio.play?.('chapter-open');
    }
    this.canvas.focus({ preventScroll: true });
    this.input.requestPointerLock();
    this._ensureLoop();
  }

  _placeAtStation(stationId, { snapCameraYaw = 0, pitch = CAMERA.pitchStart } = {}) {
    const station = getStation(COURSE, stationId) || COURSE.stations[0];
    const r = station.respawn;
    this.controller.reset({ x: r.x, y: r.y, z: r.z, grounded: true });
    this.rig.snap(this.controller.position, snapCameraYaw, pitch);
    this.rig.update(0, this.controller.position, this._collisionBoxes());
    this.avatar.snap(this.controller.position, snapCameraYaw);
    this.avatar.setCameraVisibility(this.rig.getVisibilityFactor());
    this.facingYaw = snapCameraYaw + Math.PI;
    this.accumulator = 0;
    this.stationInside.clear();
    this.wasGliding = false;
    this.glideTelemetry = { active: false, used: false, maxWing: 0, start: null, landing: null };
  }

  _persistProgress() {
    const payload = {
      version: 2,
      chapterId: COURSE.id,
      checkpointId: this.currentCheckpointId,
      visited: [...this.visited],
      completed: this.completed,
      lighthouseLit: this.completed,
    };
    const ok = this.saveStore.save(payload);
    this.saveFailed = !ok;
    if (ok) {
      const reloaded = this.saveStore.load();
      this.saved = reloaded || { ...payload, savedAt: Date.now() };
    }
    return ok;
  }

  _completeChapter() {
    this.completed = true;
    this.visited.add('tidewatch');
    this.currentCheckpointId = COURSE.finishStationId;
    this.world.applyChapterState(this.chapter.snapshot());
    this._applyStationVisuals();
    this.world.pulseStation('tidewatch');
    this._persistProgress();
    this._syncChapterUi();
    this.audio.play?.('lighthouse');
    this.ui.showToast('望海灯塔已点亮 · 第一章「眠风原」完成', { duration: 3600, tone: 'warm' });
    this.completeIn = 2.1;
  }

  _enterComplete() {
    if (this.state !== 'playing' || !this.chapter.lighthouseLit) return;
    this.state = 'complete';
    this.completeIn = 0;
    this.completeTime = 0;
    this.input.clear();
    this._hidePrompt();
    this.input.exitPointerLock();
    this.ui.setPointerLocked(false);
    this.ui.showComplete?.({
      stats: [
        { label: '用时', value: formatTime(this.chapterTime) },
        { label: '风铃', value: this.chapter.total + ' / ' + this.chapter.total },
        { label: '归处', value: '望海台' },
      ],
      line: '第一盏灯已经亮起。长夜第一次有了回头的方向。',
    });
    this.audio.play?.('complete');
    this._ensureLoop();
  }

  dismissComplete() {
    if (this.state !== 'complete') return false;
    this._ensureAudioStarted();
    this.state = 'playing';
    this.input.clear();
    this.accumulator = 0;
    this.lastTime = performance.now();
    this._hidePrompt();
    this._placeAtStation(this.currentCheckpointId, { snapCameraYaw: 0, pitch: 0.16 });
    this.ui.showPlaying();
    this._syncChapterUi();
    this.ui.setPointerLocked(this.input.pointerLocked);
    this.canvas.focus({ preventScroll: true });
    this.input.requestPointerLock();
    this._ensureLoop();
    return true;
  }

  /** 从暂停/完成面板返回主菜单：按最后存档重建世界，菜单背景展示该状态。 */
  _returnToMenu() {
    if (this.state !== 'paused' && this.state !== 'complete') return false;
    this._resumeAudioSafely();
    this.input.clear();
    this.input.exitPointerLock();
    this.ui.setPointerLocked(false);
    this._hidePrompt();
    this.pendingPause = null;
    this.respawn = null;
    this.completeIn = 0;
    const saved = sanitizeLoadedSave(this.saveStore.load(), COURSE) || this.saved;
    if (saved) {
      this.saved = saved;
      this.currentCheckpointId = saved.checkpointId;
      this.visited = new Set(saved.visited);
      this.completed = Boolean(saved.completed);
    } else {
      this.saved = null;
      this.currentCheckpointId = 'dawn';
      this.visited = new Set(['dawn']);
      this.completed = false;
    }
    this.chapter.restoreForCheckpoint(this.currentCheckpointId, { completed: this.completed });
    this.world.applyChapterState(this.chapter.snapshot(), { instant: true });
    this._applyStationVisuals();
    this._placeAtStation(this.currentCheckpointId, { snapCameraYaw: 0.15, pitch: 0.22 });
    this._syncChapterUi();
    this._enterMenu();
    this._ensureLoop();
    return true;
  }

  // ────────────────────────────── 暂停 / 恢复 / 失焦 ──────────────────────────────
  pause(reason = 'escape') {
    if (this.state !== 'playing') return false;
    this.state = 'paused';
    this.pauseReason = reason;
    this.input.clear();
    this._hidePrompt();
    this.input.exitPointerLock();
    this.ui.setPointerLocked(false);
    const station = getStation(COURSE, this.currentCheckpointId);
    this.ui.showPause(PAUSE_TEXT[reason] || PAUSE_TEXT.escape, { checkpointName: station ? station.name : '' });
    this._suspendAudioSafely();
    this._stopLoop();
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    this._ensureAudioStarted();
    this._resumeAudioSafely();
    this.state = 'playing';
    this.input.clear();
    this.accumulator = 0;
    this.lastTime = performance.now();
    this.ui.showPlaying();
    this._syncChapterUi();
    this.ui.setPointerLocked(this.input.pointerLocked);
    this.canvas.focus({ preventScroll: true });
    this.input.requestPointerLock();
    this._ensureLoop();
    return true;
  }

  returnToStationFromPause() {
    if (this.state !== 'paused') return false;
    this._ensureAudioStarted();
    this._resumeAudioSafely();
    this.pauseReason = null;
    this.state = 'playing';
    this.input.clear();
    this.accumulator = 0;
    this.lastTime = performance.now();
    this.ui.showPlaying();
    this._syncChapterUi();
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
    this._hidePrompt();
    const vel = this.controller.velocity;
    vel.x = 0; vel.y = 0; vel.z = 0;
    this.controller.gliding = false;
    this.wasGliding = false;
    this.input.clear();
    this.ui.setFade(0);
    return true;
  }

  _resetChapterForRespawn() {
    this.chapter.restoreForCheckpoint(this.currentCheckpointId, { completed: this.completed });
    this.world.applyChapterState(this.chapter.snapshot(), { instant: true });
    this._applyStationVisuals();
    this._syncChapterUi();
  }

  _updateRespawning(dt) {
    const r = this.respawn;
    if (!r) return;
    r.t += dt;
    if (!r.teleported) {
      const k = Math.min(1, r.t / RESPAWN.fadeOut);
      this.ui.setFade(smoothstep(k));
      if (k >= 1) {
        this._resetChapterForRespawn();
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

    this.rig.update(dt, this.controller.position, this._collisionBoxes());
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
    this.audio.play?.('respawn');
    this.ui.showToast(
      reason === 'fall' ? '落入云海 · 星火回到「' + station.name + '」' : '已回到最近光站 · ' + station.name,
      { duration: 2400 }
    );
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
    const dpr = window.devicePixelRatio || 1;
    const cap = this.settings.quality === 'high' ? 2 : this.settings.quality === 'medium' ? 1.5 : 1;
    const pixelRatio = Math.min(dpr, cap);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.postfx?.setSize(width, height, pixelRatio);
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
    this.wasGliding = false;
    this.glideTelemetry = { active: false, used: false, maxWing: 0, start: null, landing: null };
    this.rig.update(0, this.controller.position, this._collisionBoxes());
    this._hidePrompt();
    return true;
  }

  /** 测试/调试用：设置镜头 yaw/pitch。 */
  setCameraAngles(yaw, pitch) {
    this.rig.setAngles(yaw, pitch);
    this.rig.update(0, this.controller.position, this._collisionBoxes());
  }

  snapshot() {
    const c = this.controller;
    const pos = c.position;
    const station = getStation(COURSE, this.currentCheckpointId);
    const cam = this.camera.position;
    const puzzle = this.chapter.snapshot();
    return {
      version: VERSION,
      state: this.state,
      screen: typeof this.ui.getVisibleScreen === 'function' ? this.ui.getVisibleScreen() : null,
      chapterId: COURSE.id,
      chapterTitle: COURSE.title,
      checkpointId: this.currentCheckpointId,
      checkpointName: station ? station.name : null,
      visited: [...this.visited],
      completed: this.completed,
      respawnCount: this.respawnCount,
      fallCount: this.fallCount,
      chapterTime: this.chapterTime,
      puzzle,
      bells: puzzle,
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
        insideSolid: this.rig.isCameraInsideSolid(this._collisionBoxes(), 0.0001),
        visibility: this.rig.getVisibilityFactor(),
        sensitivity: this.rig.settings.sensitivity,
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
        quality: this.settings.quality,
        postfx: Boolean(this.postfx),
        shadows: this.renderer.shadowMap.enabled,
        grassCount: this.world.grass ? this.world.grass.count : 0,
      },
      input: {
        pointerLocked: this.input.pointerLocked,
        pointerLockElement: document.pointerLockElement === this.canvas,
      },
      focus: { focusSuspended: this.focusSuspended },
      save: { available: this.storageAvailable, failed: this.saveFailed, hasSaved: Boolean(this.saved), savedAt: this.saved ? this.saved.savedAt : null },
      respawn: this.respawn ? { reason: this.respawn.reason, teleported: this.respawn.teleported, t: this.respawn.t } : null,
      hints: { ...this.hints },
      glide: {
        active: this.glideTelemetry.active, used: this.glideTelemetry.used, maxWing: Math.round(this.glideTelemetry.maxWing * 1000) / 1000,
        start: this.glideTelemetry.start ? { ...this.glideTelemetry.start } : null,
        landing: this.glideTelemetry.landing ? { ...this.glideTelemetry.landing } : null,
      },
      prompt: this.currentPrompt ? { key: this.currentPrompt.key, label: this.currentPrompt.label, type: this.currentPrompt.type, id: this.currentPrompt.id } : null,
      settings: { ...this.settings },
      audio: this.audio?.debugState ? this.audio.debugState() : null,
      completeIn: this.completeIn,
      fogBarrierActive: !this.chapter.fogCleared,
      litLevel: this.world.litLevel,
      wardenPresence: this.world.wardenPresence ?? 0,
    };
  }

  /** 测试/调试用：获取碰撞盒与关卡静态数据。 */
  getWorldInfo() {
    return {
      boxes: this.world.allBoxes.map((b) => ({ ...b })),
      activeBoxes: this._collisionBoxes().map((b) => ({ ...b })),
      solidBoxes: this.world.solidBoxes.map((b) => ({ ...b })),
      course: serializeCourse(COURSE),
    };
  }

  dispose() {
    this._stopLoop();
    window.removeEventListener('resize', this._onResize);
    this.input.destroy();
    try { this.audio.dispose?.(); } catch { /* 忽略 */ }
    this.postfx?.dispose();
    this.renderer.dispose();
  }
}
