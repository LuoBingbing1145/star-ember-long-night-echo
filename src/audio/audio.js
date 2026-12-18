/**
 * 《星烬：长夜回响》纯程序化 Web Audio 系统
 *
 * 设计要点：
 * - 零外部资源：所有环境音乐、风声、混响脉冲与音效都在运行时由 Web Audio 节点合成。
 * - 延迟解锁：构造时不触碰 AudioContext；调用方在首次用户手势里 await start()。
 * - 全面防御：Node/无 Web Audio 环境下可安全导入与构造；所有可选能力都做存在性检查。
 * - 环境垫底：D 调五度/九度 sine+triangle 振荡器组 + 低通 + 程序化卷积混响 + 极轻星光泛音。
 * - 风：预生成粉噪循环缓冲 + bandpass + 慢速 LFO/增益，受 state.wind / state.height 调制。
 * - 音效：表驱动事件，每个事件独立创建瞬时节点，经 sfx 总线（乘 sfxVolume）输出并自动清理。
 * - 静音不销毁：muted 只把总线增益压到 0，取消静音后立即可恢复。
 */

/** 默认音量设置（可在 start 之前设置并缓存）。 */
export const DEFAULT_SETTINGS = Object.freeze({
  musicVolume: 0.55,
  sfxVolume: 0.7,
  muted: false,
});

/** 同时发声的音效数量与节点预算，避免极端情况下堆叠失控。 */
export const AUDIO_LIMITS = Object.freeze({
  maxVoices: 12,
  maxVoiceNodes: 90,
  maxTotalNodes: 220,
});

const MASTER_LEVEL = 0.85;
const REVERB_RETURN = 0.55;
const MUSIC_REVERB_SEND = 0.55;
const HEIGHT_FOR_FULL_WIND = 24;
const START_LEAD_TIME = 0.012;

/** 三只风铃的音高，D 大调五声音阶（D E F# A B）中依次上升的 A4 / B4 / D5。 */
export const BELL_FREQUENCIES = Object.freeze({
  'bell-1': 440.0,
  'bell-2': 493.88,
  'bell-3': 587.33,
});

/** 三只风铃各自的声像位置：左、中、右展开，避免挤在同一处。 */
const BELL_PANS = Object.freeze({ 'bell-1': -0.26, 'bell-2': 0.0, 'bell-3': 0.26 });

// ───────────────────────────── 纯函数工具 ─────────────────────────────

/** 判断是否为有限数值（typeof number 且非 NaN/Infinity）。 */
function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 夹紧到 [min, max]；非有限值回退为 fallback。 */
export function clamp(value, min = 0, max = 1, fallback = min) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * 归一化设置补丁：只接受有限数值音量与布尔 muted；缺省/非法字段保留旧值。
 * 返回全新普通对象，绝不修改入参，也不抛错。
 */
export function normalizeSettings(base, patch) {
  const safeBase = base && typeof base === 'object' ? base : DEFAULT_SETTINGS;
  const out = {
    musicVolume: isFiniteNumber(safeBase.musicVolume) ? clamp(safeBase.musicVolume, 0, 1, 0) : DEFAULT_SETTINGS.musicVolume,
    sfxVolume: isFiniteNumber(safeBase.sfxVolume) ? clamp(safeBase.sfxVolume, 0, 1, 0) : DEFAULT_SETTINGS.sfxVolume,
    muted: typeof safeBase.muted === 'boolean' ? safeBase.muted : DEFAULT_SETTINGS.muted,
  };
  if (!patch || typeof patch !== 'object') return out;
  if (isFiniteNumber(patch.musicVolume)) out.musicVolume = clamp(patch.musicVolume, 0, 1, out.musicVolume);
  if (isFiniteNumber(patch.sfxVolume)) out.sfxVolume = clamp(patch.sfxVolume, 0, 1, out.sfxVolume);
  if (typeof patch.muted === 'boolean') out.muted = patch.muted;
  return out;
}

/** 把未知异常转成短字符串，供 debugState 展示。 */
function errorMessage(error) {
  if (!error) return 'unknown-error';
  if (typeof error === 'string') return error;
  if (typeof error.message === 'string') return error.message;
  try { return String(error); } catch { return 'unknown-error'; }
}

/** 吃掉可能被拒绝的 Promise，避免 unhandledrejection。 */
function silencePromise(promise) {
  try {
    if (promise && typeof promise.then === 'function') promise.then(undefined, () => {});
  } catch { /* 忽略 */ }
}

/** 安全连接两个节点（参数也可以是 AudioParam）；失败静默。 */
function connectNodes(from, to) {
  if (!from || !to) return false;
  try {
    if (typeof from.connect === 'function') { from.connect(to); return true; }
  } catch { /* 忽略 */ }
  return false;
}

/** 直接写 AudioParam.value，失败静默。 */
function setRaw(param, value) {
  if (!param) return;
  try { param.value = value; } catch { /* 忽略 */ }
}

/** 在指定时刻设值（setValueAtTime），没有自动化 API 时退回直接赋值。 */
function setTimed(param, value, time) {
  if (!param) return;
  const v = isFiniteNumber(value) ? value : 0;
  const t = Math.max(0, isFiniteNumber(time) ? time : 0);
  try {
    if (typeof param.setValueAtTime === 'function') { param.setValueAtTime(v, t); return; }
  } catch { /* 回退 */ }
  setRaw(param, v);
}

/** 线性渐变到 value；不支持时退回直接赋值。 */
function linearRampTo(param, value, time) {
  if (!param) return;
  const v = isFiniteNumber(value) ? value : 0;
  const t = Math.max(0, isFiniteNumber(time) ? time : 0);
  try {
    if (typeof param.linearRampToValueAtTime === 'function') { param.linearRampToValueAtTime(v, t); return; }
  } catch { /* 回退 */ }
  setRaw(param, v);
}

/** 指数渐变到 value（必须 > 0）；不支持时退回线性/直接赋值。 */
function expRampTo(param, value, time) {
  if (!param) return;
  const v = Math.max(0.0001, isFiniteNumber(value) ? value : 0.0001);
  const t = Math.max(0, isFiniteNumber(time) ? time : 0);
  try {
    if (typeof param.exponentialRampToValueAtTime === 'function') { param.exponentialRampToValueAtTime(v, t); return; }
    if (typeof param.linearRampToValueAtTime === 'function') { param.linearRampToValueAtTime(v, t); return; }
  } catch { /* 回退 */ }
  setRaw(param, v);
}

/** 用 setTargetAtTime 平滑逼近目标；不支持时退回直接赋值（Fake 会立即写值）。 */
function smoothParam(param, value, timeConstant = 0.05, now = 0) {
  if (!param) return;
  const target = isFiniteNumber(value) ? value : 0;
  const t = isFiniteNumber(now) && now > 0 ? now : 0;
  try {
    if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(t);
    if (typeof param.setTargetAtTime === 'function') {
      param.setTargetAtTime(target, t, Math.max(0.001, timeConstant));
      return;
    }
  } catch { /* 回退为直接赋值 */ }
  setRaw(param, target);
}

/** 启动振荡器/缓冲源；兼容 start(when) 与 start(when, bufferOffset)。 */
function startSource(source, when = 0, bufferOffset = 0) {
  if (!source || typeof source.start !== 'function') return;
  const t = Math.max(0, isFiniteNumber(when) ? when : 0);
  try {
    if (isFiniteNumber(bufferOffset) && bufferOffset > 0) source.start(t, bufferOffset);
    else source.start(t);
  } catch { /* 忽略重复启动等异常 */ }
}

/** 安排停止；when 为 undefined 时立即停止。 */
function stopSource(source, when) {
  if (!source || typeof source.stop !== 'function') return;
  try {
    if (when === undefined) source.stop();
    else source.stop(Math.max(0, isFiniteNumber(when) ? when : 0));
  } catch { /* 忽略已停止/未启动等异常 */ }
}

/**
 * 生成指定时长的程序化混响脉冲（双声道噪声 + 一阶低通 + 指数衰减）。
 * 纯数据函数，不依赖任何 Audio API，便于在 Node 中直接测试。
 * 返回 [左声道 Float32Array, 右声道 Float32Array]。
 */
export function buildImpulseData(sampleRate = 48000, seconds = 2.4, decay = 2.2) {
  const sr = isFiniteNumber(sampleRate) && sampleRate >= 4000 ? Math.min(sampleRate, 192000) : 48000;
  const dur = clamp(seconds, 0.1, 6, 2.4);
  const t60 = clamp(decay, 0.2, 10, 2.2);
  const length = Math.max(1, Math.floor(sr * dur));
  const preDelay = Math.floor(sr * 0.018);
  const channels = [];
  for (let ch = 0; ch < 2; ch++) {
    const data = new Float32Array(length);
    let seed = (0x1f3a5c7d ^ Math.imul(ch + 1, 0x9e3779b1)) | 0;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      return ((seed >>> 8) & 0xffffff) / 0x800000 - 1;
    };
    let lp = 0;
    for (let i = preDelay; i < length; i++) {
      const n = rand();
      // 一阶低通让脉冲更温暗，避免混响尾音尖锐。
      lp += 0.3 * (n - lp);
      const t = (i - preDelay) / sr;
      const remain = 1 - i / length;
      data[i] = lp * Math.exp(-t * t60) * remain;
    }
    channels.push(data);
  }
  return channels;
}

/**
 * 在给定 AudioContext 上创建程序化卷积脉冲缓冲。
 * 不存在 createBuffer / getChannelData 或抛错时返回 null。
 */
export function createImpulseBuffer(ctx, seconds = 2.4, decay = 2.2) {
  try {
    if (!ctx || typeof ctx.createBuffer !== 'function') return null;
    const sr = isFiniteNumber(ctx.sampleRate) && ctx.sampleRate >= 4000 ? ctx.sampleRate : 48000;
    const length = Math.max(1, Math.floor(sr * clamp(seconds, 0.1, 6, 2.4)));
    const buffer = ctx.createBuffer(2, length, sr);
    if (!buffer || typeof buffer.getChannelData !== 'function') return null;
    const data = buildImpulseData(sr, seconds, decay);
    for (let ch = 0; ch < 2; ch++) {
      const target = buffer.getChannelData(ch);
      if (!target || typeof target.length !== 'number') return null;
      const source = data[ch];
      const n = Math.min(source.length, target.length);
      for (let i = 0; i < n; i++) target[i] = source[i];
    }
    return buffer;
  } catch { return null; }
}

// ───────────────────────────── 瞬时音效构建器 ─────────────────────────────

/**
 * 每个音效事件对应一个 VoiceBuilder：它创建的所有节点都登记在案，
 * 事件结束后统一断开并停止，避免节点泄漏。
 */
class VoiceBuilder {
  constructor(director, name, volume, panOffset = 0) {
    this.director = director;
    this.ctx = director._ctx;
    this.name = name;
    this.nodes = new Set();
    this.sources = new Set();
    this.timers = new Set();
    this.wet = 0;
    this.send = null;
    this.duration = 0.25;
    this.t0 = director._now() + START_LEAD_TIME;
    this.panOffset = panOffset;
    this.released = false;
    this.expireAt = 0;
    this.out = this.gain(volume);
    if (this.out) connectNodes(this.out, director._sfxBus);
  }

  _track(node) {
    if (!node) return null;
    this.nodes.add(node);
    if (typeof node.start === 'function' && typeof node.stop === 'function') this.sources.add(node);
    return node;
  }

  _create(method) {
    const ctx = this.ctx;
    if (!ctx || typeof ctx[method] !== 'function') return null;
    try { return ctx[method](); } catch { return null; }
  }

  gain(value = 0) {
    const node = this._track(this._create('createGain'));
    if (node && node.gain) setRaw(node.gain, value);
    return node;
  }

  osc(type = 'sine', frequency = 440) {
    const node = this._track(this._create('createOscillator'));
    if (!node) return null;
    try { node.type = type; } catch { /* 忽略不支持的波形 */ }
    if (node.frequency) setRaw(node.frequency, isFiniteNumber(frequency) ? Math.max(0, frequency) : 440);
    if (node.detune) setRaw(node.detune, 0);
    return node;
  }

  biquad(type = 'lowpass', frequency = 800, q = 0.7) {
    const node = this._track(this._create('createBiquadFilter'));
    if (!node) return null;
    try { node.type = type; } catch { /* 忽略 */ }
    if (node.frequency) setRaw(node.frequency, frequency);
    if (node.Q) setRaw(node.Q, q);
    if (node.gain) setRaw(node.gain, 0);
    return node;
  }

  panner(pan = 0) {
    const node = this._track(this._create('createStereoPanner'));
    if (!node) return null;
    if (node.pan) setRaw(node.pan, clamp(pan + this.panOffset, -1, 1, 0));
    return node;
  }

  noise(loop = true) {
    const buffer = this.director._noiseBuffer;
    if (!buffer) return null;
    const node = this._track(this._create('createBufferSource'));
    if (!node) return null;
    try { node.buffer = buffer; node.loop = !!loop; } catch { /* 忽略 */ }
    return node;
  }

  /** 顺序连接若干节点，自动跳过缺失项。 */
  chain(...items) {
    let prev = null;
    for (const item of items) {
      if (!item) continue;
      if (prev) connectNodes(prev, item);
      prev = item;
    }
    return prev;
  }

  /** 设置本事件的混响发送量（0..1）；不可用混响时仅记录数值。 */
  setWet(amount) {
    const wet = clamp(amount, 0, 1, 0);
    this.wet = wet;
    const input = this.director._reverbInput;
    if (!input || !this.out || wet <= 0) return;
    if (!this.send) {
      this.send = this.gain(wet);
      if (this.send) { connectNodes(this.out, this.send); connectNodes(this.send, input); }
    } else if (this.send.gain) {
      setRaw(this.send.gain, wet);
    }
  }

  _abs(offset = 0) {
    return this.t0 + Math.max(0, isFiniteNumber(offset) ? offset : 0);
  }

  start(source, offset = 0, bufferOffset = 0) {
    startSource(source, this._abs(offset), bufferOffset);
  }

  stop(source, offset = 0) {
    stopSource(source, this._abs(offset));
  }

  span(seconds) {
    if (isFiniteNumber(seconds) && seconds > this.duration) this.duration = seconds;
    return this;
  }

  /**
   * 类 ADSR 包络：近零起音（线性到峰值）→ 保持 → 指数衰减到 floor → 归零。
   * 所有时间参数均为相对事件起点的秒数。
   */
  env(param, { t = 0, a = 0.01, h = 0, d = 0.5, peak = 0.1, floor = 0.0001 } = {}) {
    if (!param) return this;
    const start = this._abs(t);
    const attack = Math.max(0.001, isFiniteNumber(a) ? a : 0.01);
    const hold = Math.max(0, isFiniteNumber(h) ? h : 0);
    const decay = Math.max(0.01, isFiniteNumber(d) ? d : 0.5);
    const sigma = Math.max(0.0001, isFiniteNumber(floor) ? floor : 0.0001);
    const pk = Math.max(sigma * 2, isFiniteNumber(peak) ? peak : 0.1);
    setTimed(param, sigma, start);
    linearRampTo(param, pk, start + attack);
    if (hold > 0) setTimed(param, pk, start + attack + hold);
    const end = start + attack + hold + decay;
    expRampTo(param, sigma, end);
    setTimed(param, 0, end + 0.02);
    this.span((start - this.t0) + attack + hold + decay + 0.03);
    return this;
  }

  /** 频率滑音（指数曲线，两端必须为正）；时间相对事件起点。 */
  glide(param, from, to, t = 0, duration = 0.2) {
    if (!param) return this;
    const start = this._abs(t);
    const dur = Math.max(0.01, isFiniteNumber(duration) ? duration : 0.2);
    const f0 = Math.max(0.0001, isFiniteNumber(from) ? from : 1);
    const f1 = Math.max(0.0001, isFiniteNumber(to) ? to : f0);
    setTimed(param, f0, start);
    expRampTo(param, f1, start + dur);
    return this;
  }
}

// ───────────────────────────── 通用发声积木 ─────────────────────────────

/**
 * 单个振荡器音色：波形/频率/包络/声像/可选滑音。
 * dest 指定输出目标（默认事件 out）；pan 非零时会插入一个 StereoPanner。
 */
function addTone(b, {
  type = 'sine', f = 440, t = 0, a = 0.01, h = 0, d = 0.5, peak = 0.1,
  pan = 0, detune = 0, dest = null, fEnd = null, fTime = null,
} = {}) {
  const osc = b.osc(type, f);
  if (!osc) return null;
  if (detune && osc.detune) setRaw(osc.detune, detune);
  const g = b.gain(0);
  if (!g) return null;
  let tail = g;
  if (pan) {
    const p = b.panner(pan);
    if (p) { connectNodes(g, p); tail = p; }
  }
  connectNodes(tail, dest || b.out);
  b.env(g.gain, { t, a, h, d, peak });
  const life = Math.max(0.001, a) + Math.max(0, h) + Math.max(0.01, d);
  if (fEnd != null) {
    const glideFor = isFiniteNumber(fTime) ? fTime : life;
    b.glide(osc.frequency, f, fEnd, t, glideFor);
  }
  b.start(osc, t);
  b.stop(osc, t + life + 0.06);
  return { osc, gain: g };
}

/** 噪声风/气声积木：循环噪声缓冲 → 滤波（可选）→ 包络增益 → 可选声像。 */
function addNoise(b, {
  t = 0, a = 0.04, h = 0, d = 0.8, peak = 0.1, type = 'bandpass', f = 600,
  fEnd = null, q = 0.8, pan = 0, dest = null, bufferOffset = 0, loop = true,
} = {}) {
  const src = b.noise(loop);
  if (!src) return null;
  const filt = b.biquad(type, f, q);
  const g = b.gain(0);
  if (!g) return null;
  if (filt) connectNodes(src, filt); else connectNodes(src, g);
  let tail = g;
  if (pan) {
    const p = b.panner(pan);
    if (p) { connectNodes(g, p); tail = p; }
  }
  connectNodes(tail, dest || b.out);
  b.env(g.gain, { t, a, h, d, peak });
  const life = Math.max(0.001, a) + Math.max(0, h) + Math.max(0.01, d);
  if (fEnd != null && filt) b.glide(filt.frequency, f, fEnd, t, life);
  b.start(src, t, bufferOffset);
  b.stop(src, t + life + 0.06);
  return { src, filt, gain: g };
}

/**
 * 风铃音色：基音 + 低八度 hum + 八度 + 非整数钟泛音 + 极轻四倍频亮音。
 * 柔缓起音、长指数衰减；多个音色共享一个铃组声像，节省节点。
 */
function addBell(b, f0, { t = 0, level = 1, pan = 0, long = 1 } = {}) {
  let panNode = null;
  if (pan) {
    panNode = b.panner(pan);
    if (panNode) connectNodes(panNode, b.out);
  }
  const dest = panNode || b.out;
  const lv = Math.max(0.05, isFiniteNumber(level) ? level : 1);
  const sl = Math.max(0.2, isFiniteNumber(long) ? long : 1);
  // 基音：铃的主体，长衰减
  addTone(b, { type: 'sine', f: f0, t, a: 0.008, d: 1.5 * sl, peak: 0.15 * lv, dest });
  // 低八度 hum，三角形更温暖
  addTone(b, { type: 'triangle', f: f0 * 0.5, t, a: 0.02, d: 1.1 * sl, peak: 0.035 * lv, dest });
  // 八度泛音
  addTone(b, { type: 'sine', f: f0 * 2, t, a: 0.005, d: 0.85 * sl, peak: 0.042 * lv, dest });
  // 钟类非整数泛音（约 2.76 倍），轻且更快消失
  addTone(b, { type: 'sine', f: f0 * 2.76, t, a: 0.004, d: 0.5 * sl, peak: 0.018 * lv, dest });
  // 四倍频的金属亮音，极轻
  addTone(b, { type: 'sine', f: f0 * 4, t, a: 0.002, d: 0.22 * sl, peak: 0.007 * lv, dest });
  b.span(t + 2.2);
}

// ───────────────────────────── 音效事件 ─────────────────────────────

function buildUi(b) {
  // 按钮轻响：短促三角波 + 极轻高频气韵，几乎不占混响。
  b.setWet(0.08);
  addTone(b, { type: 'triangle', f: 932.33, t: 0, a: 0.003, d: 0.075, peak: 0.085 });
  addTone(b, { type: 'sine', f: 1864.66, t: 0, a: 0.002, d: 0.035, peak: 0.02 });
  b.span(0.2);
}

function buildHint(b) {
  // 解读风纹：两缕向上滑动的柔和风音 + 空灵底色 + 一丝带通风噪。
  b.setWet(0.55);
  addTone(b, { type: 'sine', f: 587.33, fEnd: 783.99, fTime: 0.78, t: 0, a: 0.04, h: 0.05, d: 0.75, peak: 0.07, pan: -0.22 });
  addTone(b, { type: 'triangle', f: 880.0, fEnd: 1174.66, fTime: 0.62, t: 0.09, a: 0.03, d: 0.62, peak: 0.035, pan: 0.24 });
  addTone(b, { type: 'sine', f: 293.66, t: 0, a: 0.05, h: 0.05, d: 0.8, peak: 0.055 });
  addNoise(b, { t: 0.02, a: 0.12, d: 0.75, peak: 0.055, type: 'bandpass', f: 900, fEnd: 1700, q: 2.4, pan: 0.15, bufferOffset: 0.31 });
  b.span(1.1);
}

function buildEcho(b) {
  // 守夜人残响：A 调低音 + 逐层进入的五度/八度泛音，长混响。
  b.setWet(0.8);
  const lp = b.biquad('lowpass', 1100, 0.5);
  if (lp) connectNodes(lp, b.out);
  const dest = lp || b.out;
  addTone(b, { type: 'sine', f: 110.0, t: 0.0, a: 0.14, h: 0.12, d: 1.9, peak: 0.2, pan: -0.12, dest });
  addTone(b, { type: 'sine', f: 220.0, t: 0.06, a: 0.12, h: 0.08, d: 1.5, peak: 0.075, pan: 0.18, detune: -5, dest });
  addTone(b, { type: 'sine', f: 329.63, t: 0.2, a: 0.1, d: 1.2, peak: 0.045, detune: 4, dest });
  addTone(b, { type: 'triangle', f: 440.0, t: 0.36, a: 0.12, d: 0.9, peak: 0.02, pan: 0.3, dest });
  addTone(b, { type: 'sine', f: 659.25, t: 0.5, a: 0.1, d: 0.7, peak: 0.012, pan: -0.3, dest });
  b.span(2.6);
}

function buildJump(b) {
  // 起跳：轻快的上滑三角波 + 八度泛音 + 一小口气。
  b.setWet(0.16);
  addTone(b, { type: 'triangle', f: 310, fEnd: 540, fTime: 0.13, t: 0, a: 0.006, d: 0.16, peak: 0.095 });
  addTone(b, { type: 'sine', f: 620, fEnd: 1080, fTime: 0.13, t: 0.005, a: 0.006, d: 0.11, peak: 0.028 });
  addNoise(b, { t: 0, a: 0.012, d: 0.14, peak: 0.035, type: 'bandpass', f: 700, fEnd: 1300, q: 1.1, bufferOffset: 0.42 });
  b.span(0.35);
}

function buildLand(b) {
  // 落地：下滑低音 + 低通噪声闷响，短促但不炸耳。
  b.setWet(0.12);
  const lp = b.biquad('lowpass', 320, 0.7);
  if (lp) connectNodes(lp, b.out);
  const dest = lp || b.out;
  addTone(b, { type: 'sine', f: 120, fEnd: 52, fTime: 0.12, t: 0, a: 0.004, h: 0.01, d: 0.2, peak: 0.22, dest });
  addTone(b, { type: 'triangle', f: 80, fEnd: 45, fTime: 0.1, t: 0.01, a: 0.006, d: 0.14, peak: 0.08, dest });
  addNoise(b, { t: 0, a: 0.004, d: 0.09, peak: 0.05, type: 'lowpass', f: 380, q: 0.6, dest, bufferOffset: 0.05 });
  b.span(0.42);
}

function buildGlideOpen(b) {
  // 展开滑翔翼：风噪带通上扫“呼”地打开 + 柔和双音上行。
  b.setWet(0.34);
  addNoise(b, { t: 0, a: 0.1, h: 0.1, d: 0.75, peak: 0.12, type: 'bandpass', f: 320, fEnd: 980, q: 0.9, pan: 0.1, bufferOffset: 0.35 });
  addTone(b, { type: 'sine', f: 440, fEnd: 659.25, fTime: 0.35, t: 0.03, a: 0.06, d: 0.62, peak: 0.045, pan: -0.15 });
  addTone(b, { type: 'triangle', f: 659.25, fEnd: 880, fTime: 0.35, t: 0.09, a: 0.07, d: 0.55, peak: 0.022, pan: 0.2 });
  b.span(1.05);
}

function buildRespawn(b) {
  // 重生：先下坠后回暖，低频风声 + 上行泛音，带回响但不过分空。
  b.setWet(0.55);
  addTone(b, { type: 'sine', f: 659.25, fEnd: 220, fTime: 0.45, t: 0, a: 0.02, d: 0.5, peak: 0.06, pan: 0.15 });
  addNoise(b, { t: 0, a: 0.08, d: 0.55, peak: 0.065, type: 'bandpass', f: 1400, fEnd: 360, q: 1.0, pan: -0.2, bufferOffset: 0.55 });
  addTone(b, { type: 'sine', f: 329.63, fEnd: 493.88, fTime: 0.55, t: 0.25, a: 0.2, h: 0.08, d: 0.95, peak: 0.085 });
  addTone(b, { type: 'triangle', f: 440, fEnd: 659.25, fTime: 0.55, t: 0.32, a: 0.2, d: 0.85, peak: 0.035, pan: -0.2 });
  addTone(b, { type: 'sine', f: 880, t: 0.55, a: 0.16, d: 0.75, peak: 0.018, pan: 0.25 });
  b.span(1.8);
}

function makeBellBuilder(key) {
  const freq = BELL_FREQUENCIES[key];
  const pan = BELL_PANS[key];
  return function buildBellEvent(b) {
    b.setWet(0.42);
    addBell(b, freq, { t: 0, pan, level: 1 });
    b.span(2.2);
  };
}

function buildBellWrong(b) {
  // 低沉错音：D3 与轻微不协和的小二度叠加，经低通后只留下闷而不尖的“嗯？”。
  b.setWet(0.25);
  const lp = b.biquad('lowpass', 520, 0.6);
  if (lp) connectNodes(lp, b.out);
  const dest = lp || b.out;
  addTone(b, { type: 'sine', f: 146.83, t: 0, a: 0.02, h: 0.03, d: 0.42, peak: 0.16, dest });
  addTone(b, { type: 'sine', f: 155.56, t: 0, a: 0.025, h: 0.03, d: 0.38, peak: 0.1, dest });
  addTone(b, { type: 'triangle', f: 110.0, t: 0, a: 0.02, h: 0.02, d: 0.32, peak: 0.08, dest });
  addNoise(b, { t: 0, a: 0.005, d: 0.12, peak: 0.05, type: 'lowpass', f: 300, q: 0.5, dest, bufferOffset: 0.12 });
  b.span(0.8);
}

function buildBellAll(b) {
  // 三铃齐鸣：A4 → B4 → D5 的小上行琶音，加上温柔的 D3 托底。
  b.setWet(0.48);
  addBell(b, BELL_FREQUENCIES['bell-1'], { t: 0.0, level: 0.85, pan: -0.28 });
  addBell(b, BELL_FREQUENCIES['bell-2'], { t: 0.1, level: 0.85, pan: 0.02 });
  addBell(b, BELL_FREQUENCIES['bell-3'], { t: 0.2, level: 0.95, pan: 0.28 });
  addTone(b, { type: 'sine', f: 146.83, t: 0.04, a: 0.1, h: 0.25, d: 1.5, peak: 0.075 });
  b.span(2.8);
}

function buildWindmill(b) {
  // 风轮启动：三下木构棘轮 + 低频涌动 + 带通噪声空气呼啸。
  b.setWet(0.3);
  const lp = b.biquad('lowpass', 420, 0.7);
  if (lp) connectNodes(lp, b.out);
  const lowDest = lp || b.out;
  addTone(b, { type: 'sine', f: 48, fEnd: 74, fTime: 1.1, t: 0, a: 0.3, h: 0.25, d: 0.85, peak: 0.2, dest: lowDest });
  addTone(b, { type: 'triangle', f: 96, fEnd: 148, fTime: 1.1, t: 0.05, a: 0.3, h: 0.15, d: 0.8, peak: 0.06, dest: lowDest });
  for (let i = 0; i < 3; i++) {
    const tt = 0.04 + i * 0.17;
    addTone(b, { type: 'triangle', f: 180 + i * 22, fEnd: 120 + i * 16, fTime: 0.07, t: tt, a: 0.004, d: 0.075, peak: 0.055 + i * 0.02, dest: lowDest });
    addNoise(b, { t: tt, a: 0.003, d: 0.05, peak: 0.035, type: 'bandpass', f: 700 + i * 120, q: 1.1, bufferOffset: 0.13 + i * 0.11 });
  }
  addNoise(b, { t: 0.12, a: 0.5, h: 0.2, d: 1.15, peak: 0.11, type: 'bandpass', f: 340, fEnd: 1050, q: 1.25, pan: 0.18, bufferOffset: 0.2 });
  b.span(2.1);
}

function buildFogClear(b) {
  // 雾散：浑浊的带通噪声逐渐“打开”到通透高频 + 两支上行柔音表示视线放晴。
  b.setWet(0.6);
  addNoise(b, { t: 0, a: 0.55, h: 0.15, d: 1.25, peak: 0.13, type: 'bandpass', f: 380, fEnd: 1500, q: 0.85, pan: -0.25, bufferOffset: 0.0 });
  addNoise(b, { t: 0.25, a: 0.5, h: 0.1, d: 1.2, peak: 0.055, type: 'bandpass', f: 900, fEnd: 2600, q: 1.1, pan: 0.3, bufferOffset: 0.7 });
  addTone(b, { type: 'sine', f: 587.33, fEnd: 880, fTime: 0.9, t: 0.15, a: 0.25, h: 0.1, d: 1.1, peak: 0.045, pan: -0.15 });
  addTone(b, { type: 'triangle', f: 440, fEnd: 659.25, fTime: 0.9, t: 0.3, a: 0.25, h: 0.08, d: 1.0, peak: 0.03, pan: 0.2 });
  b.span(2.4);
}

function buildLighthouse(b) {
  // 灯塔点亮：D 大调和声音浪，约 1.9s 渐强、短暂停留再淡出，总长约 3.9s。
  b.setWet(0.62);
  const lp = b.biquad('lowpass', 900, 0.55);
  if (lp) { connectNodes(lp, b.out); b.glide(lp.frequency, 900, 2300, 0.0, 2.1); }
  const dest = lp || b.out;
  const voices = [
    ['sine', 73.42, 0.15, -0.1, -3],
    ['triangle', 110.0, 0.095, 0.12, 4],
    ['sine', 146.83, 0.075, -0.18, -3],
    ['triangle', 185.0, 0.05, 0.2, 4],
    ['sine', 220.0, 0.05, -0.08, -3],
    ['sine', 293.66, 0.038, 0.14, 4],
    ['triangle', 369.99, 0.024, -0.2, -3],
    ['sine', 440.0, 0.016, 0.1, 4],
    ['sine', 659.25, 0.009, 0.25, -3],
  ];
  for (let i = 0; i < voices.length; i++) {
    const [type, f, peak, pan, detune] = voices[i];
    addTone(b, { type, f, t: i * 0.035, a: 1.9, h: 0.55, d: 1.35, peak, pan, detune, dest });
  }
  // 后段加入的极轻星光与一道缓缓上行的“光升”滑音。
  addTone(b, { type: 'sine', f: 880.0, t: 1.1, a: 0.8, h: 0.4, d: 1.2, peak: 0.016, pan: 0.3 });
  addTone(b, { type: 'sine', f: 1174.66, t: 1.3, a: 0.9, h: 0.3, d: 1.1, peak: 0.012, pan: -0.3 });
  addTone(b, { type: 'sine', f: 220, fEnd: 440, fTime: 2.0, t: 0.1, a: 1.6, h: 0.2, d: 1.2, peak: 0.035, pan: -0.25 });
  b.span(3.9);
}

function buildChapterOpen(b) {
  // 章节开启：D 大调空五/三度和弦柔和渐入，带一点高音微光。
  b.setWet(0.58);
  const lp = b.biquad('lowpass', 1300, 0.5);
  if (lp) connectNodes(lp, b.out);
  const dest = lp || b.out;
  const chord = [
    ['sine', 146.83, 0.12, 0],
    ['triangle', 220.0, 0.06, -0.2],
    ['sine', 293.66, 0.055, 0.2],
    ['triangle', 369.99, 0.04, -0.12],
  ];
  for (let i = 0; i < chord.length; i++) {
    const [type, f, peak, pan] = chord[i];
    addTone(b, { type, f, t: i * 0.08, a: 0.3, h: 0.25, d: 1.7, peak, pan, dest });
  }
  addTone(b, { type: 'sine', f: 587.33, t: 0.25, a: 0.35, d: 1.3, peak: 0.018, pan: 0.25 });
  addTone(b, { type: 'sine', f: 880.0, t: 0.45, a: 0.3, d: 1.0, peak: 0.012, pan: -0.25 });
  b.span(2.7);
}

function buildComplete(b) {
  // 通关：温暖和弦打底，A4→B4→D5→E5→A5 五声风铃上行，最后拖出长尾。
  b.setWet(0.62);
  const lp = b.biquad('lowpass', 1700, 0.55);
  if (lp) connectNodes(lp, b.out);
  const dest = lp || b.out;
  addTone(b, { type: 'sine', f: 146.83, t: 0, a: 0.35, h: 0.5, d: 2.0, peak: 0.11, dest });
  addTone(b, { type: 'triangle', f: 220.0, t: 0.1, a: 0.35, h: 0.4, d: 1.9, peak: 0.055, pan: 0.15, dest });
  addTone(b, { type: 'sine', f: 293.66, t: 0.2, a: 0.35, h: 0.3, d: 1.8, peak: 0.045, pan: -0.15, dest });
  const notes = [440.0, 493.88, 587.33, 659.25, 880.0];
  const pans = [-0.3, -0.12, 0.05, 0.2, 0.32];
  for (let i = 0; i < notes.length; i++) {
    const last = i === notes.length - 1;
    addBell(b, notes[i], { t: 0.12 + i * 0.17, level: last ? 0.55 : 0.7, pan: pans[i], long: last ? 1.4 : 1.0 });
  }
  b.span(3.8);
}

/** 音效表：键即 play(name) 接受的事件名。 */
const SOUND_BUILDERS = Object.freeze({
  ui: buildUi,
  hint: buildHint,
  echo: buildEcho,
  jump: buildJump,
  land: buildLand,
  'glide-open': buildGlideOpen,
  respawn: buildRespawn,
  'bell-1': makeBellBuilder('bell-1'),
  'bell-2': makeBellBuilder('bell-2'),
  'bell-3': makeBellBuilder('bell-3'),
  'bell-wrong': buildBellWrong,
  'bell-all': buildBellAll,
  windmill: buildWindmill,
  'fog-clear': buildFogClear,
  lighthouse: buildLighthouse,
  'chapter-open': buildChapterOpen,
  complete: buildComplete,
});

/** 支持的音效名列表（只读）。 */
export const SOUND_NAMES = Object.freeze(Object.keys(SOUND_BUILDERS));

// ───────────────────────────── 环境混音目标 ─────────────────────────────

/** 由平滑参数计算各环境层目标值；纯函数便于调参和测试。 */
function mixTargets(sm) {
  const wind = sm.wind;
  const height = sm.height;
  const solved = sm.solved;
  const lit = sm.lit;
  return {
    base: 0.88 - 0.08 * wind,
    hope: 0.22 + 0.78 * lit,
    shimmer: 0.07 + 0.55 * solved + 0.12 * lit,
    cutoff: 1100 + 550 * lit + 450 * solved + 120 * wind + 180 * height,
    wind: 0.095 * (0.35 + 0.65 * wind + 0.28 * height),
    windCutoff: 400 + 170 * wind + 160 * height + 90 * lit,
  };
}

// ───────────────────────────── 音频总控 ─────────────────────────────

export class AudioDirector {
  /**
   * @param {{ AudioContextCtor?: typeof AudioContext }} [options]
   * 构造期间绝不创建 AudioContext 或任何节点。
   */
  constructor(options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    this._options = { AudioContextCtor: typeof opts.AudioContextCtor === 'function' ? opts.AudioContextCtor : (opts.AudioContextCtor ?? null) };
    this._settings = normalizeSettings(DEFAULT_SETTINGS, {});
    this._ctx = null;
    this._started = false;
    this._disposed = false;
    this._startPromise = null;
    this._quality = 'uninitialised';
    this._lastEvent = null;
    this._lastVoice = null;
    this._lastError = null;
    this._eventCount = 0;
    this._voicesDropped = 0;
    this._voices = new Set();
    this._persistentNodes = new Set();
    this._persistentSources = new Set();
    this._masterGain = null;
    this._musicBus = null;
    this._sfxBus = null;
    this._compressor = null;
    this._reverbInput = null;
    this._reverbReturn = null;
    this._noiseBuffer = null;
    this._ambient = null;
    this._mix = null;
    this._wasPaused = false;
    this._pausedByUpdate = false;
    // 环境平滑状态与目标（初始即带一点轻风与微光，避免一片死寂）。
    this._smooth = { wind: 0.22, height: 0, solved: 0, lit: 0 };
    this._targets = { wind: 0.22, height: 0, solved: 0, lit: 0 };
  }

  // ─────────────────────────── 生命周期 ───────────────────────────

  _resolveAudioContext() {
    const injected = this._options && this._options.AudioContextCtor;
    if (typeof injected === 'function') return injected;
    try { if (typeof globalThis.AudioContext === 'function') return globalThis.AudioContext; } catch { /* 忽略 */ }
    try { if (typeof globalThis.webkitAudioContext === 'function') return globalThis.webkitAudioContext; } catch { /* 忽略 */ }
    return null;
  }

  _now() {
    const ctx = this._ctx;
    if (!ctx) return 0;
    const t = ctx.currentTime;
    return isFiniteNumber(t) && t > 0 ? t : 0;
  }

  _create(method) {
    const ctx = this._ctx;
    if (!ctx || typeof ctx[method] !== 'function') return null;
    try { return ctx[method](); } catch { return null; }
  }

  /**
   * 创建或恢复 AudioContext 并构建程序化音频图。幂等，永不抛出异常。
   * 必须由用户手势触发（或由已持有用户激活的调用方触发）；失败返回 false。
   */
  async start() {
    if (this._disposed) return false;
    if (this._startPromise) return this._startPromise;
    if (this._started && this._ctx) {
      const state = this._ctx.state;
      if (state === 'closed') return false;
      if (state === 'running') return true;
      return await this.resume();
    }
    const run = this._startInternal();
    this._startPromise = run;
    try {
      return await run;
    } catch (error) {
      this._lastError = 'start: ' + errorMessage(error);
      return false;
    } finally {
      if (this._startPromise === run) this._startPromise = null;
    }
  }

  async _startInternal() {
    if (this._disposed) return false;
    this._lastError = null;
    const Ctor = this._resolveAudioContext();
    if (!Ctor) {
      this._lastError = 'AudioContext unavailable';
      return false;
    }
    let ctx = null;
    try {
      ctx = new Ctor();
    } catch (error) {
      this._lastError = 'AudioContext construction failed: ' + errorMessage(error);
      return false;
    }
    if (!ctx || typeof ctx.createGain !== 'function' || typeof ctx.createOscillator !== 'function') {
      this._lastError = 'AudioContext lacks required factory methods';
      try { if (ctx && typeof ctx.close === 'function') silencePromise(ctx.close()); } catch { /* 忽略 */ }
      return false;
    }
    this._ctx = ctx;
    try {
      this._buildGraph();
    } catch (error) {
      this._lastError = 'graph build failed: ' + errorMessage(error);
      try { this._cleanupGraph(true); } catch { /* 忽略 */ }
      return false;
    }
    this._started = true;
    // 初始混音值直接写入，避免起音前从默认增益滑落。
    try { this._applyMix(true); } catch { /* 忽略 */ }
    if (ctx.state === 'closed') {
      this._lastError = 'AudioContext closed during start';
      try { this._cleanupGraph(false); } catch { /* 忽略 */ }
      return false;
    }
    if (ctx.state === 'suspended') {
      // 首次 start 即视为用户手势入口：尝试恢复；仍被浏览器挂起时返回 false。
      await this.resume();
    }
    return this.isRunning();
  }

  /** 当前是否处于可发声状态（context 处于 running 且未销毁）。 */
  isRunning() {
    if (!this._started || !this._ctx || this._disposed) return false;
    const state = this._ctx.state;
    return state !== 'suspended' && state !== 'closed';
  }

  /** 构建总线、混响、环境音乐与风声；核心增益创建失败会抛出交由 start 捕获。 */
  _buildGraph() {
    const ctx = this._ctx;
    const settings = this._settings;
    this._persistentNodes = new Set();
    this._persistentSources = new Set();
    this._ambient = null;
    this._reverbInput = null;
    this._reverbReturn = null;
    this._compressor = null;
    this._mix = null;
    const add = (node) => {
      if (!node) return null;
      this._persistentNodes.add(node);
      if (typeof node.start === 'function' && typeof node.stop === 'function') this._persistentSources.add(node);
      return node;
    };

    // 主增益：静音时归零；master → 压缩器（可选）→ destination。
    const master = add(this._create('createGain'));
    if (!master || !master.gain) throw new Error('master gain unavailable');
    setRaw(master.gain, settings.muted ? 0 : MASTER_LEVEL);
    this._masterGain = master;

    let comp = null;
    if (typeof ctx.createDynamicsCompressor === 'function') comp = add(this._create('createDynamicsCompressor'));
    if (comp) {
      if (comp.threshold) setRaw(comp.threshold, -18);
      if (comp.knee) setRaw(comp.knee, 24);
      if (comp.ratio) setRaw(comp.ratio, 3);
      if (comp.attack) setRaw(comp.attack, 0.008);
      if (comp.release) setRaw(comp.release, 0.3);
    }
    this._compressor = comp;
    if (comp) { connectNodes(master, comp); connectNodes(comp, ctx.destination); }
    else connectNodes(master, ctx.destination);

    // music / sfx 子总线：增益直接等于各自音量，muted 时全部为 0。
    const musicBus = add(this._create('createGain'));
    if (!musicBus || !musicBus.gain) throw new Error('music bus unavailable');
    setRaw(musicBus.gain, settings.muted ? 0 : settings.musicVolume);
    this._musicBus = musicBus;
    connectNodes(musicBus, master);

    const sfxBus = add(this._create('createGain'));
    if (!sfxBus || !sfxBus.gain) throw new Error('sfx bus unavailable');
    setRaw(sfxBus.gain, settings.muted ? 0 : settings.sfxVolume);
    this._sfxBus = sfxBus;
    connectNodes(sfxBus, master);

    // 预生成噪声缓冲（风 + 气声类音效共用）与程序化卷积混响。
    this._noiseBuffer = this._createNoiseBuffer();
    if (typeof ctx.createConvolver === 'function') {
      const impulse = createImpulseBuffer(ctx, 2.4, 2.2);
      if (impulse) {
        const conv = add(this._create('createConvolver'));
        if (conv) {
          try { conv.buffer = impulse; } catch { /* 忽略 */ }
          const wet = add(this._create('createGain'));
          if (wet) {
            setRaw(wet.gain, REVERB_RETURN);
            connectNodes(conv, wet);
            connectNodes(wet, master);
            this._reverbInput = conv;
            this._reverbReturn = wet;
          }
        }
      }
    }

    // 环境层各自容错：即使缺少滤波/噪声/声像能力，音乐仍可成立。
    try { this._buildAmbient(); } catch (error) { this._lastError = 'ambient: ' + errorMessage(error); }

    const hasReverb = !!this._reverbInput;
    const hasWind = !!(this._ambient && this._ambient.windGain);
    const hasPan = typeof ctx.createStereoPanner === 'function';
    const hasComp = !!comp;
    if (hasReverb && hasWind && hasPan && hasComp) this._quality = 'high';
    else if (this._ambient) this._quality = 'lite';
    else this._quality = 'minimal';
  }

  /** 预生成 2.5 秒无缝循环的粉红噪声缓冲。 */
  _createNoiseBuffer() {
    try {
      const ctx = this._ctx;
      if (!ctx || typeof ctx.createBuffer !== 'function') return null;
      const sr = isFiniteNumber(ctx.sampleRate) && ctx.sampleRate > 0 ? ctx.sampleRate : 48000;
      const fade = Math.max(1, Math.floor(sr * 0.12));
      const bodyLength = Math.max(fade * 2, Math.floor(sr * 2.5));
      const rawLength = bodyLength + fade;
      const buffer = ctx.createBuffer(1, bodyLength, sr);
      if (!buffer || typeof buffer.getChannelData !== 'function') return null;
      const data = buffer.getChannelData(0);
      if (!data || typeof data.length !== 'number') return null;
      const raw = new Float32Array(rawLength);
      let seed = 0x1234abcd;
      const rand = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        return ((seed >>> 8) & 0xffffff) / 0x800000 - 1;
      };
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < rawLength; i++) {
        const white = rand();
        // Paul Kellet 粉红噪声近似的经济型系数，低频更厚而不轰。
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.963 * b1 + white * 0.2965164;
        b2 = 0.57 * b2 + white * 1.0526913;
        raw[i] = (b0 + b1 + b2 + white * 0.1848) * 0.12;
      }
      // 把尾部等功率交叉混合进开头，循环点连续无爆音。
      for (let i = 0; i < fade; i++) {
        const t = i / fade;
        raw[i] = raw[i] * Math.sin(t * Math.PI * 0.5) + raw[bodyLength + i] * Math.cos(t * Math.PI * 0.5);
      }
      let peak = 0;
      for (let i = 0; i < bodyLength; i++) peak = Math.max(peak, Math.abs(raw[i]));
      const scale = peak > 0 ? 0.72 / peak : 1;
      const count = Math.min(bodyLength, data.length);
      for (let i = 0; i < count; i++) data[i] = raw[i] * scale;
      return buffer;
    } catch { return null; }
  }

  /** 构建持续环境音乐（垫底 + 微光层 + LFO）与风声层。 */
  _buildAmbient() {
    const ctx = this._ctx;
    const layer = {};
    const add = (node) => {
      if (!node) return null;
      this._persistentNodes.add(node);
      if (typeof node.start === 'function' && typeof node.stop === 'function') this._persistentSources.add(node);
      return node;
    };
    const mkGain = (value) => {
      const n = add(this._create('createGain'));
      if (n && n.gain) setRaw(n.gain, value);
      return n;
    };
    const mkOsc = (type, freq) => {
      const n = add(this._create('createOscillator'));
      if (!n) return null;
      try { n.type = type; } catch { /* 忽略 */ }
      if (n.frequency) setRaw(n.frequency, freq);
      if (n.detune) setRaw(n.detune, 0);
      return n;
    };
    const mkFilter = (type, freq, q) => {
      const n = add(this._create('createBiquadFilter'));
      if (!n) return null;
      try { n.type = type; } catch { /* 忽略 */ }
      if (n.frequency) setRaw(n.frequency, freq);
      if (n.Q) setRaw(n.Q, q);
      return n;
    };
    const lfo = (freq, depth, param) => {
      if (!param) return;
      const o = mkOsc('sine', freq);
      const g = mkGain(depth);
      if (!o || !g) return;
      connectNodes(o, g);
      connectNodes(g, param);
      startSource(o, this._now());
    };
    const now = this._now();

    // ── 音乐：各振荡器 → 每音静态增益 → 层增益（动态）→ 低通 → musicBus ──
    try {
      const filter = mkFilter('lowpass', 1250, 0.5);
      if (filter && this._musicBus) {
        connectNodes(filter, this._musicBus);
        if (this._reverbInput) {
          const musicSend = mkGain(MUSIC_REVERB_SEND);
          if (musicSend) { connectNodes(filter, musicSend); connectNodes(musicSend, this._reverbInput); }
        }
        const baseLayer = mkGain(0.86);
        const hopeLayer = mkGain(0.22);
        const shimmerLayer = mkGain(0.07);
        connectNodes(baseLayer, filter);
        connectNodes(hopeLayer, filter);
        connectNodes(shimmerLayer, filter);
        // [层, 波形, 频率 Hz, 单音幅度, 微分音 detune]
        const pads = [
          [baseLayer, 'sine', 73.42, 0.11, 0],
          [baseLayer, 'sine', 110.0, 0.085, 3],
          [baseLayer, 'triangle', 146.83, 0.055, -3],
          [baseLayer, 'sine', 164.81, 0.045, 2],
          [hopeLayer, 'triangle', 220.0, 0.035, 0],
          [hopeLayer, 'sine', 293.66, 0.035, 4],
          [hopeLayer, 'sine', 369.99, 0.022, 2],
          [shimmerLayer, 'sine', 587.33, 0.01, 0],
          [shimmerLayer, 'sine', 880.0, 0.006, 5],
        ];
        for (const [layerGain, type, freq, amp, cents] of pads) {
          if (!layerGain) continue;
          const o = mkOsc(type, freq);
          if (!o) continue;
          if (cents && o.detune) setRaw(o.detune, cents);
          const g = mkGain(amp);
          if (!g) continue;
          connectNodes(o, g);
          connectNodes(g, layerGain);
          startSource(o, now);
        }
        // 缓慢呼吸：底部音量 ±0.05、低通截止 ±200Hz；不再额外叠加高频颤音。
        if (baseLayer && baseLayer.gain) lfo(0.07, 0.05, baseLayer.gain);
        if (filter.frequency) lfo(0.045, 200, filter.frequency);
        layer.musicFilter = filter;
        layer.baseLayer = baseLayer;
        layer.hopeLayer = hopeLayer;
        layer.shimmerLayer = shimmerLayer;
      }
    } catch (error) { this._lastError = 'ambient-music: ' + errorMessage(error); }

    // ── 风：循环噪声 → bandpass → 动态增益 → musicBus（同样乘 musicVolume）──
    try {
      if (this._noiseBuffer && typeof ctx.createBufferSource === 'function' && this._musicBus) {
        const windFilter = mkFilter('bandpass', 430, 0.8);
        const windGain = mkGain(0.047);
        const src = add(this._create('createBufferSource'));
        if (windFilter && windGain && src) {
          try { src.buffer = this._noiseBuffer; src.loop = true; } catch { /* 忽略 */ }
          connectNodes(src, windFilter);
          connectNodes(windFilter, windGain);
          connectNodes(windGain, this._musicBus);
          startSource(src, now, 0.3);
          // 慢 LFO 轻推滤波中心频率，叠加慢速涨落让风声有呼吸。
          lfo(0.09, 160, windFilter.frequency);
          if (windGain.gain) lfo(0.055, 0.018, windGain.gain);
          layer.windFilter = windFilter;
          layer.windGain = windGain;
        }
      }
    } catch (error) { this._lastError = 'ambient-wind: ' + errorMessage(error); }

    this._ambient = Object.keys(layer).length ? layer : null;
  }

  /** 把当前平滑值写入音频参数；immediate 时直接赋值（初始化用）。 */
  _applyMix(immediate = false) {
    const a = this._ambient;
    const targets = mixTargets(this._smooth);
    this._mix = targets;
    if (!a) return;
    const now = this._now();
    const set = (param, value) => {
      if (!param) return;
      if (immediate) setRaw(param, value);
      else smoothParam(param, value, 0.32, now);
    };
    if (a.musicFilter && a.musicFilter.frequency) set(a.musicFilter.frequency, targets.cutoff);
    if (a.hopeLayer && a.hopeLayer.gain) set(a.hopeLayer.gain, targets.hope);
    if (a.shimmerLayer && a.shimmerLayer.gain) set(a.shimmerLayer.gain, targets.shimmer);
    if (a.baseLayer && a.baseLayer.gain) set(a.baseLayer.gain, targets.base);
    if (a.windGain && a.windGain.gain) set(a.windGain.gain, targets.wind);
    if (a.windFilter && a.windFilter.frequency) set(a.windFilter.frequency, targets.windCutoff);
  }

  /** 把总线增益同步为当前设置；muted 时全部压到 0，但节点不销毁。 */
  _applyBusGains(immediate = false) {
    const s = this._settings;
    const now = this._now();
    const set = (param, value) => {
      if (!param) return;
      if (immediate) setRaw(param, value);
      else smoothParam(param, value, 0.04, now);
    };
    if (this._masterGain && this._masterGain.gain) set(this._masterGain.gain, s.muted ? 0 : MASTER_LEVEL);
    if (this._musicBus && this._musicBus.gain) set(this._musicBus.gain, s.muted ? 0 : s.musicVolume);
    if (this._sfxBus && this._sfxBus.gain) set(this._sfxBus.gain, s.muted ? 0 : s.sfxVolume);
  }

  // ─────────────────────────── 设置 ───────────────────────────

  /**
   * 更新设置（musicVolume / sfxVolume：0..1 clamp；muted：布尔）。
   * 缺省或非法字段保留旧值；start 前调用会缓存，start 时生效。返回当前设置副本。
   */
  setSettings(patch) {
    this._settings = normalizeSettings(this._settings, patch);
    if (this._started && this._ctx && !this._disposed) {
      try { this._applyBusGains(false); } catch (error) { this._lastError = 'settings: ' + errorMessage(error); }
    }
    return { ...this._settings };
  }

  /** setSettings 的别名。 */
  setVolumes(patch = {}) {
    return this.setSettings(patch);
  }

  // ─────────────────────────── 音效播放 ───────────────────────────

  /** 统计当前所有音效 voice 持有的节点总数（含已 clear 前的临时状态）。 */
  _countVoiceNodes() {
    let total = 0;
    for (const voice of this._voices) total += voice.nodes.size;
    return total;
  }

  /** 清理已到期的音效 voice（计时器之外的双保险，也让测试可用假时钟推进）。 */
  _pruneVoices() {
    if (this._voices.size === 0) return;
    const now = this._now();
    for (const voice of [...this._voices]) {
      if (now >= voice.expireAt) this._releaseVoice(voice);
    }
  }

  /** 释放一个音效 voice：清计时器、停止声源、断开所有节点。幂等且不抛错。 */
  _releaseVoice(voice) {
    if (!voice || voice.released) return;
    voice.released = true;
    this._voices.delete(voice);
    if (voice.timers) {
      for (const timer of voice.timers) {
        try { clearTimeout(timer); } catch { /* 忽略 */ }
      }
      voice.timers.clear();
    }
    if (voice.sources) {
      for (const source of voice.sources) {
        try { if (typeof source.stop === 'function') source.stop(); } catch { /* 忽略 */ }
      }
      voice.sources.clear();
    }
    if (voice.nodes) {
      for (const node of voice.nodes) {
        try { if (typeof node.disconnect === 'function') node.disconnect(); } catch { /* 忽略 */ }
      }
      voice.nodes.clear();
    }
  }

  /**
   * 播放一个音效事件。未启动、静音、context 挂起、未知事件或预算已满时安全返回 false。
   * options 支持 { volume?: 0..1.5, pan?: -1..1 }，其余忽略。
   */
  play(name, options = {}) {
    let voice = null;
    try {
      if (!this._started || !this._ctx || this._disposed) return false;
      if (this._settings.muted) return false;
      if (typeof name !== 'string') return false;
      const builder = SOUND_BUILDERS[name];
      if (!builder) return false;
      const state = this._ctx.state;
      if (state === 'suspended' || state === 'closed') return false;

      this._pruneVoices();
      if (this._voices.size >= AUDIO_LIMITS.maxVoices) {
        this._voicesDropped++;
        return false;
      }
      const liveBefore = this._persistentNodes.size + this._countVoiceNodes();
      if (liveBefore + 4 > AUDIO_LIMITS.maxTotalNodes) {
        this._voicesDropped++;
        return false;
      }

      const opts = options && typeof options === 'object' ? options : {};
      const volume = clamp(opts.volume, 0, 1.5, 1);
      const pan = clamp(opts.pan, -1, 1, 0);
      voice = new VoiceBuilder(this, name, volume, pan);
      if (!voice.out) return false;
      builder(voice);

      // 实例化后按真实节点数再次校验预算，超限则回收整个 voice。
      if (voice.nodes.size > AUDIO_LIMITS.maxVoiceNodes) {
        this._releaseVoice(voice);
        this._voicesDropped++;
        return false;
      }
      const liveAfter = this._persistentNodes.size + this._countVoiceNodes() + voice.nodes.size;
      if (liveAfter > AUDIO_LIMITS.maxTotalNodes) {
        this._releaseVoice(voice);
        this._voicesDropped++;
        return false;
      }

      const now = this._now();
      voice.expireAt = voice.t0 + Math.max(0.2, voice.duration) + 0.25;
      this._voices.add(voice);
      const delayMs = Math.max(150, Math.round((voice.expireAt - now + 0.15) * 1000));
      let timer = null;
      try {
        timer = setTimeout(() => { this._releaseVoice(voice); }, delayMs);
      } catch { timer = null; }
      if (timer !== null && timer !== undefined) {
        voice.timers.add(timer);
        // Node 下长计时器不阻止测试/脚本进程退出；浏览器没有 unref。
        if (typeof timer.unref === 'function') timer.unref();
      }

      this._eventCount++;
      this._lastEvent = name;
      this._lastVoice = {
        name,
        duration: Math.round(voice.duration * 1000) / 1000,
        nodes: voice.nodes.size,
        wet: voice.wet,
      };
      return true;
    } catch (error) {
      this._lastError = 'play(' + String(name) + '): ' + errorMessage(error);
      if (voice) { try { this._releaseVoice(voice); } catch { /* 忽略 */ } }
      return false;
    }
  }

  // ─────────────────────────── 帧更新 ───────────────────────────

  /**
   * 每帧调用：平滑调制风声与音乐层。
   * state 可含 { wind: 0..1, height: 离地高度/米, solved: 布尔, lit: 布尔, paused: 布尔 }；
   * 未提供的字段沿用上一次目标。paused=true 时挂起 context 并停止调制，解除后再尝试恢复。
   */
  update(dt, state = {}) {
    if (this._disposed) return;
    try {
      const s = state && typeof state === 'object' ? state : {};
      if (s.paused === true) {
        if (!this._wasPaused) {
          this._wasPaused = true;
          this._pausedByUpdate = true;
          if (this._started && this._ctx && !this._disposed) this.suspend();
        }
        return;
      }
      if (this._wasPaused) {
        this._wasPaused = false;
        const shouldResume = this._pausedByUpdate;
        this._pausedByUpdate = false;
        if (shouldResume && this._started && this._ctx && !this._disposed && this._ctx.state === 'suspended') {
          this.resume();
        }
      }

      const tg = this._targets;
      const prevWind = tg.wind;
      const nextWind = isFiniteNumber(s.wind) ? clamp(s.wind, 0, 1, prevWind) : prevWind;
      const nextHeight = isFiniteNumber(s.height) ? clamp(s.height / HEIGHT_FOR_FULL_WIND, 0, 1, tg.height) : tg.height;
      const nextSolved = readAmount(s.solved, tg.solved);
      const nextLit = readAmount(s.lit, tg.lit);
      tg.wind = nextWind;
      tg.height = nextHeight;
      tg.solved = nextSolved;
      tg.lit = nextLit;

      if (isFiniteNumber(dt) && dt > 0) {
        const step = Math.min(dt, 0.25);
        const sm = this._smooth;
        const kw = 1 - Math.exp(-step * 2.2);
        const kb = 1 - Math.exp(-step * 1.0);
        sm.wind += (nextWind - sm.wind) * kw;
        sm.height += (nextHeight - sm.height) * kw * 0.7;
        sm.solved += (nextSolved - sm.solved) * kb;
        sm.lit += (nextLit - sm.lit) * kb;
      }

      if (!this._started || !this._ctx) return;
      this._pruneVoices();
      this._applyMix(false);
    } catch (error) {
      this._lastError = 'update: ' + errorMessage(error);
    }
  }

  // ─────────────────────────── 挂起 / 恢复 ───────────────────────────

  /** 尝试挂起 AudioContext（Promise 容错）；未启动时返回 false，不抛错。 */
  async suspend() {
    const ctx = this._ctx;
    if (!ctx || !this._started || this._disposed) return false;
    if (ctx.state === 'closed') return false;
    if (ctx.state === 'suspended') return true;
    if (typeof ctx.suspend !== 'function') return false;
    try {
      await ctx.suspend();
    } catch (error) {
      this._lastError = 'suspend: ' + errorMessage(error);
      return false;
    }
    return ctx.state !== 'running';
  }

  /**
   * 尝试恢复已存在的 AudioContext（Promise 容错）。不会创建 context、不注册手势监听；
   * 若浏览器因缺少用户激活而拒绝，只会返回 false，调用方应在用户手势里再调用 start()。
   */
  async resume() {
    const ctx = this._ctx;
    if (!ctx || !this._started || this._disposed) return false;
    if (ctx.state === 'closed') return false;
    if (ctx.state === 'running') return true;
    if (typeof ctx.resume !== 'function') return false;
    try {
      await ctx.resume();
    } catch (error) {
      this._lastError = 'resume: ' + errorMessage(error);
      return false;
    }
    return this._started && !this._disposed && this._ctx === ctx && ctx.state !== 'suspended' && ctx.state !== 'closed';
  }

  // ─────────────────────────── 调试 / 销毁 ───────────────────────────

  /** 返回无循环引用的纯数据状态，供快照、调试浮层与单测使用。 */
  debugState() {
    const safe = (value) => (isFiniteNumber(value) ? Math.round(value * 10000) / 10000 : null);
    const gainValue = (node) => (node && node.gain ? safe(node.gain.value) : null);
    const ctx = this._ctx;
    let contextState = 'none';
    if (ctx) contextState = typeof ctx.state === 'string' ? ctx.state : 'unknown';
    const liveSfx = this._countVoiceNodes();
    const activeVoices = this._voices.size;
    return {
      started: this._started,
      running: this.isRunning(),
      musicVolume: this._settings.musicVolume,
      sfxVolume: this._settings.sfxVolume,
      muted: this._settings.muted,
      quality: this._quality,
      lastEvent: this._lastEvent,
      contextState,
      paused: this._wasPaused,
      disposed: this._disposed,
      activeVoices,
      activeSfxNodes: liveSfx,
      liveNodes: this._persistentNodes.size + liveSfx,
      eventCount: this._eventCount,
      voicesDropped: this._voicesDropped,
      busGains: {
        master: gainValue(this._masterGain),
        music: gainValue(this._musicBus),
        sfx: gainValue(this._sfxBus),
      },
      mix: this._mix ? { ...this._mix } : null,
      modulation: {
        wind: safe(this._smooth.wind),
        height: safe(this._smooth.height),
        solved: safe(this._smooth.solved),
        lit: safe(this._smooth.lit),
      },
      lastVoice: this._lastVoice ? { ...this._lastVoice } : null,
      lastError: this._lastError || null,
    };
  }

  /** 停止并断开所有持续节点/音效 voice，然后关闭 context；幂等且不抛错。 */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    try {
      this._cleanupGraph(true);
    } catch (error) {
      this._lastError = 'dispose: ' + errorMessage(error);
    }
    this._ctx = null;
    this._started = false;
    this._startPromise = null;
    this._wasPaused = false;
    this._pausedByUpdate = false;
  }

  /** 回收所有图节点；closeContext 为 true 时尝试 close()。 */
  _cleanupGraph(closeContext) {
    for (const voice of [...this._voices]) this._releaseVoice(voice);
    if (this._persistentSources) {
      for (const source of [...this._persistentSources]) stopSource(source);
      this._persistentSources.clear();
    }
    if (this._persistentNodes) {
      for (const node of [...this._persistentNodes]) {
        try { if (typeof node.disconnect === 'function') node.disconnect(); } catch { /* 忽略 */ }
      }
      this._persistentNodes.clear();
    }
    this._ambient = null;
    this._masterGain = null;
    this._musicBus = null;
    this._sfxBus = null;
    this._compressor = null;
    this._reverbInput = null;
    this._reverbReturn = null;
    this._noiseBuffer = null;
    this._mix = null;
    const ctx = this._ctx;
    if (closeContext && ctx) {
      try {
        if (ctx.state !== 'closed' && typeof ctx.close === 'function') silencePromise(ctx.close());
      } catch { /* 忽略 */ }
    }
    this._ctx = null;
    this._started = false;
  }
}

/** 把 state 中的 solved/lit 读成 0..1（布尔、数值或 undefined 保留旧值）。 */
function readAmount(value, fallback) {
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (isFiniteNumber(value)) return clamp(value, 0, 1, fallback);
  return fallback;
}

export default AudioDirector;
