import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AudioDirector,
  DEFAULT_SETTINGS,
  AUDIO_LIMITS,
  SOUND_NAMES,
  BELL_FREQUENCIES,
  clamp,
  normalizeSettings,
  buildImpulseData,
  createImpulseBuffer,
} from '../../src/audio/audio.js';

// ───────────────────────────── 轻量 Web Audio 伪实现 ─────────────────────────────
// 只模拟被测代码用到的能力：参数、节点连接、启停与 context 状态。
// 不依赖 OfflineAudioContext、浏览器或任何外部音频资源。

let nextNodeId = 0;

class FakeParam {
  constructor(value = 0) {
    this.value = value;
    this.calls = [];
    this.inputs = [];
  }
  _checkTime(t) {
    assert.ok(Number.isFinite(t) && t >= 0, '自动化时间必须是非负有限数，实际 ' + t);
  }
  setValueAtTime(value, time) {
    this._checkTime(time);
    assert.ok(Number.isFinite(value), 'setValueAtTime 的值必须是有限数');
    this.calls.push(['set', value, time]);
    this.value = value;
    return this;
  }
  linearRampToValueAtTime(value, time) {
    this._checkTime(time);
    assert.ok(Number.isFinite(value), 'linearRamp 的值必须是有限数');
    this.calls.push(['linear', value, time]);
    this.value = value;
    return this;
  }
  exponentialRampToValueAtTime(value, time) {
    this._checkTime(time);
    assert.ok(value > 0, '指数渐变的目标必须大于 0，实际 ' + value);
    this.calls.push(['exp', value, time]);
    this.value = value;
    return this;
  }
  setTargetAtTime(value, time, timeConstant) {
    this._checkTime(time);
    assert.ok(Number.isFinite(value), 'setTargetAtTime 的值必须是有限数');
    assert.ok(timeConstant >= 0, '时间常数不能为负');
    this.calls.push(['target', value, time, timeConstant]);
    this.value = value;
    return this;
  }
  cancelScheduledValues(time) {
    this._checkTime(time);
    this.calls.push(['cancel', time]);
    return this;
  }
}

class FakeNode {
  constructor(ctx, kind) {
    this.id = ++nextNodeId;
    this.ctx = ctx;
    this.kind = kind;
    this.connections = [];
    this.disconnectCalls = 0;
    this.disconnected = false;
    if (ctx && Array.isArray(ctx.created)) ctx.created.push(this);
  }
  connect(dest) {
    if (this.disconnected) throw new Error('节点已断开，不能再次 connect');
    if (!dest) throw new Error('connect 目标为空');
    this.connections.push(dest);
    if (Array.isArray(dest.inputs)) dest.inputs.push(this);
    if (dest && dest.ctx && Array.isArray(dest.ctx.connections)) dest.ctx.connections.push([this, dest]);
    return dest;
  }
  disconnect() {
    this.disconnectCalls++;
    this.disconnected = true;
    this.connections.length = 0;
  }
}

class FakeSourceNode extends FakeNode {
  constructor(ctx, kind) {
    super(ctx, kind);
    this.started = false;
    this.stopped = false;
    this.startCalls = 0;
    this.stopCalls = 0;
    this.startTime = null;
    this.startOffset = 0;
    this.stopTime = null;
  }
  start(when = 0, offset = 0) {
    if (this.started) throw new Error('source 已经启动过');
    if (!Number.isFinite(when) || when < 0) throw new Error('start 时间非法：' + when);
    this.started = true;
    this.startCalls++;
    this.startTime = when;
    this.startOffset = offset;
    this.ctx.sourceStarts.push(this);
    return undefined;
  }
  stop(when) {
    if (!this.started) throw new Error('source 尚未启动就 stop');
    this.stopped = true;
    this.stopCalls++;
    this.stopTime = when === undefined ? this.ctx.currentTime : when;
    this.ctx.sourceStops.push(this);
  }
}

class FakeOscillatorNode extends FakeSourceNode {
  constructor(ctx) {
    super(ctx, 'oscillator');
    this.type = 'sine';
    this.frequency = new FakeParam(440);
    this.detune = new FakeParam(0);
  }
  start(when = 0, offset = 0) {
    super.start(when, offset);
    this.ctx.oscillatorStarts.push({
      node: this, type: this.type, frequency: this.frequency.value, detune: this.detune.value, at: when,
    });
  }
}

class FakeBufferSourceNode extends FakeSourceNode {
  constructor(ctx) {
    super(ctx, 'bufferSource');
    this.buffer = null;
    this.loop = false;
    this.playbackRate = new FakeParam(1);
  }
}

class FakeGainNode extends FakeNode {
  constructor(ctx) {
    super(ctx, 'gain');
    this.gain = new FakeParam(1);
  }
}

class FakeBiquadFilterNode extends FakeNode {
  constructor(ctx) {
    super(ctx, 'biquad');
    this.type = 'lowpass';
    this.frequency = new FakeParam(350);
    this.Q = new FakeParam(1);
    this.gain = new FakeParam(0);
  }
}

class FakeStereoPannerNode extends FakeNode {
  constructor(ctx) {
    super(ctx, 'panner');
    this.pan = new FakeParam(0);
  }
}

class FakeConvolverNode extends FakeNode {
  constructor(ctx) {
    super(ctx, 'convolver');
    this.buffer = null;
    this.normalize = true;
  }
}

class FakeDynamicsCompressorNode extends FakeNode {
  constructor(ctx) {
    super(ctx, 'compressor');
    this.threshold = new FakeParam(-24);
    this.knee = new FakeParam(30);
    this.ratio = new FakeParam(12);
    this.attack = new FakeParam(0.003);
    this.release = new FakeParam(0.25);
  }
}

class FakeAudioBuffer {
  constructor(channels, length, sampleRate) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this._channels = Array.from({ length: channels }, () => new Float32Array(length));
  }
  getChannelData(channel) {
    if (!this._channels[channel]) throw new Error('无效的声道索引：' + channel);
    return this._channels[channel];
  }
}

/** options 可模拟初始状态、构造失败、resume/suspend/close 异常以及缺失的能力。 */
class FakeAudioContext {
  constructor(options = {}) {
    this.options = options;
    this.state = options.initialState || 'suspended';
    this.sampleRate = options.sampleRate || 8000;
    this.currentTime = 0;
    this.created = [];
    this.connections = [];
    this.sourceStarts = [];
    this.sourceStops = [];
    this.oscillatorStarts = [];
    this.resumeCalls = 0;
    this.suspendCalls = 0;
    this.closeCalls = 0;
    this.destination = new FakeNode(this, 'destination');
    const omitted = new Set(options.omit || []);
    const factories = {
      createGain: () => new FakeGainNode(this),
      createOscillator: () => new FakeOscillatorNode(this),
      createBiquadFilter: () => new FakeBiquadFilterNode(this),
      createStereoPanner: () => new FakeStereoPannerNode(this),
      createConvolver: () => new FakeConvolverNode(this),
      createDynamicsCompressor: () => new FakeDynamicsCompressorNode(this),
      createBufferSource: () => new FakeBufferSourceNode(this),
      createBuffer: (channels, length, sampleRate) => new FakeAudioBuffer(channels, length, sampleRate),
    };
    for (const method of Object.keys(factories)) {
      if (!omitted.has(method)) this[method] = factories[method];
    }
  }
  ofKind(kind) {
    return this.created.filter((node) => node.kind === kind);
  }
  advance(seconds) {
    this.currentTime += seconds;
  }
  resume() {
    this.resumeCalls++;
    if (this.options.resumeThrows) throw new Error('resume throws');
    if (this.options.resumeRejects) return Promise.reject(new Error('resume rejected'));
    if (!this.options.resumeNoop) this.state = 'running';
    return Promise.resolve();
  }
  suspend() {
    this.suspendCalls++;
    if (this.options.suspendThrows) throw new Error('suspend throws');
    if (this.options.suspendRejects) return Promise.reject(new Error('suspend rejected'));
    if (!this.options.suspendNoop) this.state = 'suspended';
    return Promise.resolve();
  }
  close() {
    this.closeCalls++;
    if (this.options.closeThrows) throw new Error('close throws');
    if (this.options.closeRejects) return Promise.reject(new Error('close rejected'));
    this.state = 'closed';
    return Promise.resolve();
  }
}

function makeFakeCtor(options = {}) {
  const instances = [];
  class TestAudioContext extends FakeAudioContext {
    constructor() {
      if (options.throwOnConstruct) throw new Error('AudioContext 构造失败（测试）');
      super(options);
      instances.push(this);
    }
  }
  TestAudioContext.instances = instances;
  return TestAudioContext;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function boot(options = {}, t = null) {
  const Ctor = makeFakeCtor(options);
  const director = new AudioDirector({ AudioContextCtor: Ctor });
  if (t && typeof t.after === 'function') t.after(() => director.dispose());
  const ok = await director.start();
  return { director, ok, Ctor, ctx: Ctor.instances[0] || null };
}

function approx(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance, (label || '数值') + ' 期望 ' + expected + ' ± ' + tolerance + '，实际 ' + actual);
}

const PENTATONIC_D_MAJOR = new Set([2, 4, 6, 9, 11]); // D E F# A B 的音级

function pitchClass(freq) {
  const midi = 69 + 12 * Math.log2(freq / 440);
  return ((Math.round(midi) % 12) + 12) % 12;
}

// ───────────────────────────── 纯函数与程序化素材 ─────────────────────────────

test('纯函数：clamp 与 normalizeSettings 容错、不修改默认设置或入参', () => {
  assert.equal(clamp(2, 0, 1), 1);
  assert.equal(clamp(-1, 0, 1), 0);
  assert.equal(clamp(0.5, 0, 1), 0.5);
  assert.equal(clamp(NaN, 0, 1, 0.25), 0.25);
  assert.equal(clamp('0.5', 0, 1, 0.25), 0.25);
  assert.equal(clamp(Infinity, 0, 1), 0);

  const base = { musicVolume: 0.5, sfxVolume: 0.6, muted: false };
  const next = normalizeSettings(base, { musicVolume: 2, sfxVolume: -0.4, muted: 'yes' });
  assert.deepEqual(next, { musicVolume: 1, sfxVolume: 0, muted: false });
  assert.deepEqual(base, { musicVolume: 0.5, sfxVolume: 0.6, muted: false }, 'normalizeSettings 不应修改入参');

  const kept = normalizeSettings(next, { musicVolume: NaN, sfxVolume: '0.3', muted: 0 });
  assert.deepEqual(kept, next, '非法类型应被忽略并保留旧值');
  assert.deepEqual(normalizeSettings(next, null), next);
  assert.deepEqual(normalizeSettings(null, undefined), { ...DEFAULT_SETTINGS });
  assert.equal(DEFAULT_SETTINGS.musicVolume, 0.55);
  assert.equal(DEFAULT_SETTINGS.sfxVolume, 0.7);
  assert.equal(DEFAULT_SETTINGS.muted, false);
  assert.ok(Object.isFrozen(DEFAULT_SETTINGS));
});

test('音效清单完整，三铃为 D 大调五声音阶上行的 A4/B4/D5', () => {
  const required = [
    'ui', 'hint', 'echo', 'bell-1', 'bell-2', 'bell-3', 'bell-wrong', 'bell-all',
    'windmill', 'fog-clear', 'lighthouse', 'jump', 'land', 'glide-open', 'respawn',
    'chapter-open', 'complete',
  ];
  for (const name of required) assert.ok(SOUND_NAMES.includes(name), '缺少音效事件 ' + name);
  assert.equal(new Set(SOUND_NAMES).size, SOUND_NAMES.length);
  const freqs = ['bell-1', 'bell-2', 'bell-3'].map((name) => BELL_FREQUENCIES[name]);
  assert.deepEqual(freqs, [440, 493.88, 587.33]);
  assert.ok(freqs[0] < freqs[1] && freqs[1] < freqs[2], '三铃音高应依次上升');
  for (const f of freqs) assert.ok(PENTATONIC_D_MAJOR.has(pitchClass(f)), f + 'Hz 应属于 D 大调五声音阶');
});

test('程序化混响脉冲：双声道指数衰减的有限噪声，不依赖 OfflineAudioContext', () => {
  assert.equal(typeof globalThis.OfflineAudioContext, 'undefined', 'Node 测试环境本来就没有 OfflineAudioContext');
  const channels = buildImpulseData(8000, 0.4, 2.2);
  assert.equal(channels.length, 2);
  for (const data of channels) {
    assert.equal(data.length, 3200);
    assert.equal(data instanceof Float32Array, true);
    for (const sample of data) assert.ok(Number.isFinite(sample) && Math.abs(sample) <= 1, '样本必须是有限且受控的数值');
    // 起始 18ms 是预延迟，之后开始有信号，尾部能量应明显衰减。
    assert.ok(data.slice(0, 100).every((v) => v === 0), '预延迟内应为静音');
    const rms = (from, to) => {
      let sum = 0;
      for (let i = from; i < to; i++) sum += data[i] * data[i];
      return Math.sqrt(sum / (to - from));
    };
    const early = rms(200, 700);
    const late = rms(2400, 2900);
    assert.ok(early > 0.001, '早期应有可测的混响能量，实际 ' + early);
    assert.ok(late < early * 0.35, '尾部应明显衰减：早期 ' + early + '，晚期 ' + late);
  }
  assert.notDeepEqual(channels[0], channels[1], '左右声道应使用不同的噪声种子');

  assert.equal(createImpulseBuffer(null), null);
  assert.equal(createImpulseBuffer({}), null);
  const ctx = new FakeAudioContext();
  const buffer = createImpulseBuffer(ctx, 0.5, 2.0);
  assert.ok(buffer);
  assert.equal(buffer.numberOfChannels, 2);
  assert.equal(buffer.length, 4000);
  assert.equal(buffer.sampleRate, 8000);
  assert.ok(buffer.getChannelData(0).some((v) => v !== 0));
  const noBufferCtx = new FakeAudioContext({ omit: ['createBuffer'] });
  assert.equal(createImpulseBuffer(noBufferCtx, 0.5, 2.0), null);
});

// ───────────────────────────── 延迟启动与生命周期 ─────────────────────────────

test('无 AudioContext 的 Node 环境下：导入、构造、start、play、update、挂起、销毁全部不抛错', async (t) => {
  const savedAC = globalThis.AudioContext;
  const savedWC = globalThis.webkitAudioContext;
  const hadAC = Object.prototype.hasOwnProperty.call(globalThis, 'AudioContext');
  const hadWC = Object.prototype.hasOwnProperty.call(globalThis, 'webkitAudioContext');
  delete globalThis.AudioContext;
  delete globalThis.webkitAudioContext;
  t.after(() => {
    if (hadAC) globalThis.AudioContext = savedAC; else delete globalThis.AudioContext;
    if (hadWC) globalThis.webkitAudioContext = savedWC; else delete globalThis.webkitAudioContext;
  });

  const dir = new AudioDirector();
  const initial = dir.debugState();
  assert.equal(initial.started, false);
  assert.equal(initial.running, false);
  assert.equal(initial.musicVolume, DEFAULT_SETTINGS.musicVolume);
  assert.equal(initial.sfxVolume, DEFAULT_SETTINGS.sfxVolume);
  assert.equal(initial.muted, false);
  assert.equal(initial.contextState, 'none');
  assert.equal(initial.activeVoices, 0);
  assert.equal(initial.liveNodes, 0);
  assert.doesNotThrow(() => JSON.stringify(initial));

  assert.deepEqual(dir.setSettings({ musicVolume: 0.3, muted: true }), { musicVolume: 0.3, sfxVolume: DEFAULT_SETTINGS.sfxVolume, muted: true });
  assert.equal(await dir.start(), false);
  assert.equal(dir.isRunning(), false);
  for (const name of SOUND_NAMES) assert.equal(dir.play(name), false, name + ' 未启动时应为 no-op');
  assert.equal(dir.play('unknown'), false);
  assert.equal(dir.play(null), false);
  assert.equal(dir.debugState().eventCount, 0);
  dir.update(0.016, { wind: 0.8, height: 12, solved: true, lit: true, paused: false });
  dir.update(NaN, null);
  assert.equal(dir.debugState().modulation.wind > 0.22, true, '未启动时 update 也应安全地更新平滑状态');
  assert.equal(await dir.suspend(), false);
  assert.equal(await dir.resume(), false);
  dir.dispose();
  assert.equal(dir.debugState().disposed, true);
  assert.equal(await dir.start(), false, '销毁后不可重新启动');
  assert.equal(dir.play('ui'), false);
  assert.doesNotThrow(() => dir.dispose());
  assert.equal(dir.debugState().eventCount, 0);

  const nullArg = new AudioDirector(null);
  assert.equal(await nullArg.start(), false);
  nullArg.dispose();
  const badCtor = new AudioDirector({ AudioContextCtor: 'not-a-constructor' });
  assert.equal(await badCtor.start(), false);
  badCtor.dispose();
  const nullCtor = new AudioDirector({ AudioContextCtor: null });
  assert.equal(await nullCtor.start(), false);
  nullCtor.dispose();
  const badOptions = { AudioContextCtor: 42 };
  const weird = new AudioDirector(badOptions);
  assert.equal(await weird.start(), false);
  weird.dispose();
});

test('构造不创建 AudioContext；并发 start 幂等且只创建一个 context，节点不重复构建', async (t) => {
  const Ctor = makeFakeCtor();
  const dir = new AudioDirector({ AudioContextCtor: Ctor });
  t.after(() => dir.dispose());
  assert.equal(Ctor.instances.length, 0, '构造时绝不能创建 AudioContext');
  assert.equal(dir.debugState().started, false);
  assert.equal(dir.debugState().quality, 'uninitialised');
  assert.equal(JSON.stringify(dir.debugState()).includes('started'), true);

  const p1 = dir.start();
  const p2 = dir.start();
  const results = await Promise.all([p1, p2]);
  assert.deepEqual(results, [true, true]);
  assert.equal(Ctor.instances.length, 1, '并发 start 应共享同一个 context');
  const ctx = Ctor.instances[0];
  assert.equal(ctx.state, 'running');
  assert.equal(dir.isRunning(), true);

  const createdAfterFirst = ctx.created.length;
  const startedAfterFirst = ctx.sourceStarts.length;
  assert.equal(await dir.start(), true);
  assert.equal(await dir.start(), true);
  assert.equal(Ctor.instances.length, 1, '重复 start 不应重建 context');
  assert.equal(ctx.created.length, createdAfterFirst, '重复 start 不应重复创建节点');
  assert.equal(ctx.sourceStarts.length, startedAfterFirst, '重复 start 不应重复启动振荡器');
  assert.equal(ctx.resumeCalls, 1, '只应在初始 suspended 时恢复一次');

  const state = dir.debugState();
  assert.equal(state.started, true);
  assert.equal(state.running, true);
  assert.equal(state.contextState, 'running');
  assert.equal(state.quality, 'high');
  assert.equal(state.liveNodes, createdAfterFirst - 1, '除 Fake destination 外的持续节点都应被统计');
  assert.ok(state.liveNodes > 20 && state.liveNodes < 90, '持续节点应克制在合理数量，实际 ' + state.liveNodes);
  assert.doesNotThrow(() => JSON.stringify(state));
  assert.equal(JSON.stringify(state).includes('connections'), false, 'debugState 不应泄漏内部节点引用');
});

test('start 后建立 master/music/sfx 总线、持续音乐、风声与程序化混响', async (t) => {
  const { director, ok, ctx } = await boot({}, t);
  assert.equal(ok, true);
  assert.ok(ctx);

  // 主链路：master -> compressor -> destination；music / sfx 汇入 master。
  const master = ctx.ofKind('gain').find((node) => node.connections.some((c) => c.kind === 'compressor'));
  assert.ok(master, '应存在连接压缩器的 master 增益');
  approx(master.gain.value, 0.85, 1e-9, 'master 默认增益');
  const compressor = ctx.ofKind('compressor')[0];
  assert.ok(compressor.connections.includes(ctx.destination));
  const musicCandidates = ctx.ofKind('gain').filter((node) => node.connections.includes(master));
  assert.ok(musicCandidates.length >= 2, 'music/sfx 总线都应连接到 master');
  const busLevels = director.debugState().busGains;
  assert.equal(busLevels.master, 0.85);
  assert.equal(busLevels.music, DEFAULT_SETTINGS.musicVolume);
  assert.equal(busLevels.sfx, DEFAULT_SETTINGS.sfxVolume);
  assert.equal(musicCandidates.some((node) => Math.abs(node.gain.value - DEFAULT_SETTINGS.musicVolume) < 1e-9), true);
  assert.equal(musicCandidates.some((node) => Math.abs(node.gain.value - DEFAULT_SETTINGS.sfxVolume) < 1e-9), true);

  // 持续振荡器组：9 个音乐 pad + 4 个慢 LFO；只有 sine/triangle + 极低频 LFO。
  const oscillators = ctx.ofKind('oscillator');
  const starts = ctx.oscillatorStarts;
  assert.equal(oscillators.length, starts.length);
  assert.ok(starts.every((s) => s.type === 'sine' || s.type === 'triangle'), '不应使用刺耳的锯齿/方波作持续音');
  const padFreqs = [73.42, 110.0, 146.83, 164.81, 220.0, 293.66, 369.99, 587.33, 880.0];
  for (const f of padFreqs) {
    assert.equal(starts.filter((s) => Math.abs(s.frequency - f) < 0.01).length >= 1, true, '缺少持续音符 ' + f + 'Hz');
  }
  const lfoStarts = starts.filter((s) => s.frequency > 0 && s.frequency < 1);
  assert.ok(lfoStarts.length >= 2 && lfoStarts.length <= 5, '慢速 LFO 数量应克制，实际 ' + lfoStarts.length);
  // LFO 应连接到 AudioParam 上，而不是悬空节点。
  const modulatedParams = ctx.created
    .flatMap((node) => [node.gain, node.frequency, node.detune, node.Q, node.pan])
    .filter((param) => param && Array.isArray(param.inputs) && param.inputs.length > 0);
  assert.ok(modulatedParams.length >= 2, '应存在 LFO 对增益/滤波频率的调制连接');
  // 高八度星光只占极轻的静态增益（小于 0.02）。
  const quietGains = ctx.ofKind('gain').filter((node) => node.gain.value > 0 && node.gain.value <= 0.02);
  assert.ok(quietGains.length >= 2, '应有极轻的高频星光/风声层');

  // 混响：convolver 接程序化脉冲，并有返回增益连到 master。
  const convolvers = ctx.ofKind('convolver');
  assert.equal(convolvers.length, 1);
  assert.ok(convolvers[0].buffer, 'convolver 应载入程序化脉冲缓冲');
  assert.equal(convolvers[0].buffer.numberOfChannels, 2);
  assert.equal(convolvers[0].buffer.sampleRate, ctx.sampleRate);
  assert.equal(convolvers[0].buffer.duration, 2.4);
  const reverbReturn = convolvers[0].connections[0];
  assert.ok(reverbReturn && reverbReturn.kind === 'gain' && reverbReturn.connections.includes(master));

  // 风声：循环噪声缓冲 + bandpass + 前置增益。
  const sources = ctx.ofKind('bufferSource');
  assert.ok(sources.length >= 1, '应创建循环噪声源');
  const windSource = sources.find((node) => node.loop === true && node.buffer && node.buffer.numberOfChannels === 1);
  assert.ok(windSource, '风声应使用循环单声道噪声缓冲');
  const windFilters = ctx.ofKind('biquad').filter((node) => node.type === 'bandpass');
  assert.ok(windFilters.length >= 1, '风声应经 bandpass 滤波');
  assert.equal(windSource.connections[0], windFilters[0]);
  const windGain = windFilters[0].connections[0];
  assert.equal(windGain.kind, 'gain');
  assert.ok(windGain.gain.value > 0 && windGain.gain.value < 0.1, '默认风声增益应轻柔，实际 ' + windGain.gain.value);
  assert.ok(musicCandidates.includes(windGain.connections[0]), '风声应汇入 music 总线（乘 musicVolume）');
  assert.equal(sources.every((node) => node.started), true, '所有持续声源应已启动');

  // dispose：停止所有声源、断开所有节点、close 一次；重复 dispose 安全。
  director.dispose();
  assert.equal(ctx.closeCalls, 1);
  assert.equal(ctx.state, 'closed');
  assert.equal(ctx.sourceStarts.every((node) => node.stopped === true), true, '销毁时所有声源都应停止');
  assert.equal(ctx.created.every((node) => node.kind === 'destination' || node.disconnected === true), true, '销毁时所有已创建节点都应断开');
  assert.equal(ctx.sourceStarts.some((node) => node.stopCalls !== 1), false, '每个声源只应在销毁时停止一次');
  const after = director.debugState();
  assert.equal(after.started, false);
  assert.equal(after.running, false);
  assert.equal(after.disposed, true);
  assert.equal(after.activeVoices, 0);
  assert.equal(after.liveNodes, 0);
  assert.equal(await director.start(), false, 'dispose 后 start 应返回 false');
  assert.equal(director.play('ui'), false, 'dispose 后 play 应返回 false');
  director.dispose();
  assert.equal(ctx.closeCalls, 1, '重复 dispose 不应重复 close');
});

test('注入的 AudioContextCtor 优先；缺省时回退到全局 AudioContext / webkitAudioContext', async (t) => {
  const hadAC = Object.prototype.hasOwnProperty.call(globalThis, 'AudioContext');
  const savedAC = globalThis.AudioContext;
  const hadWC = Object.prototype.hasOwnProperty.call(globalThis, 'webkitAudioContext');
  const savedWC = globalThis.webkitAudioContext;
  t.after(() => {
    if (hadAC) globalThis.AudioContext = savedAC; else delete globalThis.AudioContext;
    if (hadWC) globalThis.webkitAudioContext = savedWC; else delete globalThis.webkitAudioContext;
  });

  const GlobalFake = makeFakeCtor({ initialState: 'running' });
  const InjectedFake = makeFakeCtor({ initialState: 'running' });
  globalThis.AudioContext = GlobalFake;
  const injected = new AudioDirector({ AudioContextCtor: InjectedFake });
  assert.equal(await injected.start(), true);
  assert.equal(InjectedFake.instances.length, 1);
  assert.equal(GlobalFake.instances.length, 0, '注入构造器时不应触碰全局 AudioContext');
  injected.dispose();

  const fromGlobal = new AudioDirector();
  assert.equal(await fromGlobal.start(), true);
  assert.equal(GlobalFake.instances.length, 1);
  fromGlobal.dispose();

  // 仅存在 webkitAudioContext 时也能工作。
  delete globalThis.AudioContext;
  delete globalThis.webkitAudioContext;
  const LegacyFake = makeFakeCtor({ initialState: 'running' });
  globalThis.webkitAudioContext = LegacyFake;
  const legacy = new AudioDirector();
  assert.equal(await legacy.start(), true);
  assert.equal(LegacyFake.instances.length, 1);
  legacy.dispose();
});

// ───────────────────────────── 失败容错 ─────────────────────────────

test('start 失败返回 false 且不抛错：构造抛错、缺少关键能力、恢复被拒绝', async () => {
  const brokenCtor = makeFakeCtor({ throwOnConstruct: true });
  const d1 = new AudioDirector({ AudioContextCtor: brokenCtor });
  assert.equal(await d1.start(), false);
  assert.equal(d1.isRunning(), false);
  assert.equal(d1.debugState().started, false);
  assert.equal(typeof d1.debugState().lastError, 'string');
  assert.equal(await d1.start(), false, '构造失败后重试仍安全返回 false');
  assert.equal(d1.play('ui'), false);
  d1.update(0.016, { wind: 0.4 });
  d1.dispose();

  for (const missing of ['createGain', 'createOscillator']) {
    const Ctor = makeFakeCtor({ omit: [missing] });
    const dir = new AudioDirector({ AudioContextCtor: Ctor });
    assert.equal(await dir.start(), false, '缺少 ' + missing + ' 时 start 应返回 false');
    assert.equal(dir.isRunning(), false);
    assert.equal(dir.debugState().started, false);
    assert.equal(Ctor.instances.length, 1);
    assert.equal(Ctor.instances[0].closeCalls, 1, '失败后应尝试关闭半成品 context');
    assert.equal(dir.play('ui'), false);
    dir.dispose();
    assert.equal(Ctor.instances[0].closeCalls, 1, 'dispose 不应重复关闭已经关闭的 context');
  }

  // resume 被拒绝：不抛出；图已建但 running=false，play 为 false；排除原因后再次 start 可恢复。
  const rejected = await boot({ resumeRejects: true });
  const dir = rejected.director;
  assert.equal(rejected.ok, false);
  assert.equal(dir.isRunning(), false);
  assert.equal(rejected.ctx.state, 'suspended');
  assert.equal(dir.debugState().contextState, 'suspended');
  assert.equal(dir.play('ui'), false);
  rejected.ctx.options.resumeRejects = false;
  assert.equal(await dir.start(), true, '再次手势调用 start 应能恢复已有 context');
  assert.equal(rejected.Ctor.instances.length, 1, '恢复不应重建 context');
  assert.equal(dir.isRunning(), true);
  assert.equal(dir.play('ui'), true);
  assert.ok(dir.debugState().lastError === null || typeof dir.debugState().lastError === 'string');

  // resume 永不改变状态（模拟无用户激活）：start 返回 false，但对象仍可安全使用。
  const noop = await boot({ resumeNoop: true });
  assert.equal(noop.ok, false);
  assert.equal(noop.ctx.resumeCalls, 1);
  assert.equal(noop.director.isRunning(), false);
  assert.equal(noop.director.play('ui'), false);
  noop.director.update(0.016, { wind: 0.2 });
  noop.ctx.options.resumeNoop = false;
  assert.equal(await noop.director.resume(), true);
  assert.equal(noop.director.isRunning(), true);
});

test('AudioContext 初始已为 running 时 start 直接复用，不调用 resume', async (t) => {
  const { director, ok, ctx } = await boot({ initialState: 'running' }, t);
  assert.equal(ok, true);
  assert.equal(ctx.resumeCalls, 0);
  assert.equal(ctx.suspendCalls, 0);
  assert.equal(director.isRunning(), true);
});

// ───────────────────────────── 设置 / 静音 / 总线增益 ─────────────────────────────

test('setSettings/setVolumes：启动前缓存、clamp、忽略非法值并返回副本', async (t) => {
  const Ctor = makeFakeCtor();
  const dir = new AudioDirector({ AudioContextCtor: Ctor });
  t.after(() => dir.dispose());
  let s = dir.setSettings({ musicVolume: 2, sfxVolume: -1, muted: 'yes' });
  assert.deepEqual(s, { musicVolume: 1, sfxVolume: 0, muted: false });
  assert.equal(Ctor.instances.length, 0, '设置不应创建 context');
  assert.notEqual(s, dir.setSettings(), '应返回新的普通对象');
  s.musicVolume = 0.01;
  assert.equal(dir.debugState().musicVolume, 1, '修改返回值不应影响内部状态');

  s = dir.setVolumes({ musicVolume: NaN, sfxVolume: '0.4', muted: 1 });
  assert.deepEqual(s, { musicVolume: 1, sfxVolume: 0, muted: false });
  s = dir.setSettings({ musicVolume: -0.25, sfxVolume: 0.35 });
  assert.deepEqual(s, { musicVolume: 0, sfxVolume: 0.35, muted: false });
  s = dir.setVolumes();
  assert.deepEqual(s, { musicVolume: 0, sfxVolume: 0.35, muted: false });
  assert.doesNotThrow(() => dir.setSettings(undefined));
  assert.doesNotThrow(() => dir.setSettings(null));
  assert.doesNotThrow(() => dir.setSettings(7));
  assert.deepEqual(dir.setSettings({ musicVolume: 0.4, muted: true }), { musicVolume: 0.4, sfxVolume: 0.35, muted: true });
  assert.deepEqual(dir.setSettings({ musicVolume: 0.4, sfxVolume: 0.55, muted: false }), { musicVolume: 0.4, sfxVolume: 0.55, muted: false });
});

test('setSettings 影响 master/music/sfx 总线增益；静音归零但保持可恢复', async (t) => {
  const { director, ok, ctx } = await boot({ initialState: 'running' }, t);
  assert.equal(ok, true);
  const initial = director.debugState();
  assert.deepEqual(initial.busGains, { master: 0.85, music: 0.55, sfx: 0.7 });
  const gainNodes = ctx.ofKind('gain');
  const musicBus = gainNodes.find((node) => Math.abs(node.gain.value - 0.55) < 1e-9);
  const sfxBus = gainNodes.find((node) => Math.abs(node.gain.value - 0.7) < 1e-9);
  assert.ok(musicBus && sfxBus);

  director.setSettings({ musicVolume: 0.31, sfxVolume: 0.47 });
  assert.deepEqual(director.debugState().busGains, { master: 0.85, music: 0.31, sfx: 0.47 });
  approx(musicBus.gain.value, 0.31, 1e-9, 'music 总线增益');
  approx(sfxBus.gain.value, 0.47, 1e-9, 'sfx 总线增益');
  assert.equal(musicBus.gain.calls.some((call) => call[0] === 'target' || call[0] === 'set'), true, '应通过 AudioParam 自动化更新增益');

  // 极值 clamp 后写回总线。
  director.setVolumes({ musicVolume: 9, sfxVolume: -9 });
  assert.deepEqual(director.debugState().busGains, { master: 0.85, music: 1, sfx: 0 });
  director.setSettings({ musicVolume: 0.44, sfxVolume: 0.66 });

  // 静音：play 为 no-op、不创建节点，三条总线都被压到 0；节点与 context 不销毁。
  const createdBeforeMute = ctx.created.length;
  director.setSettings({ muted: true });
  assert.deepEqual(director.debugState().busGains, { master: 0, music: 0, sfx: 0 });
  assert.equal(musicBus.gain.value, 0);
  assert.equal(sfxBus.gain.value, 0);
  assert.equal(ctx.created.every((node) => node.kind !== 'gain' || node.gain.value === 0 || !musicBus.connections.includes(node)), true);
  for (const name of SOUND_NAMES) assert.equal(director.play(name), false, '静音时 ' + name + ' 应返回 false');
  assert.equal(ctx.created.length, createdBeforeMute, '静音时 play 不应创建任何节点');
  assert.equal(director.debugState().activeVoices, 0);
  assert.equal(director.isRunning(), true, '静音不应关闭或挂起 context');
  assert.equal(ctx.state, 'running');
  assert.equal(ctx.closeCalls, 0);

  // 取消静音：原有总线与持续节点仍在，音量恢复，可以继续播放。
  director.setSettings({ muted: false });
  assert.deepEqual(director.debugState().busGains, { master: 0.85, music: 0.44, sfx: 0.66 });
  assert.equal(ctx.created.includes(musicBus), true);
  assert.equal(ctx.created.length, createdBeforeMute, '取消静音不应重建节点');
  assert.equal(director.play('ui'), true);
  assert.ok(ctx.created.length > createdBeforeMute, '取消静音后应能创建音效节点');
  assert.equal(director.debugState().activeVoices, 1);

  // 静音时正在播放的音效也不再输出（总线为 0），取消静音后 voice 仍在。
  director.setSettings({ muted: true });
  assert.equal(director.debugState().busGains.sfx, 0);
  director.update(0.016, {});
  director.setSettings({ muted: false });
  assert.equal(director.debugState().busGains.sfx, 0.66);
});

test('未启动时 play 全部安全 no-op：返回 false、不创建 context 或节点、不记录事件', () => {
  const Ctor = makeFakeCtor();
  const dir = new AudioDirector({ AudioContextCtor: Ctor });
  for (const name of [...SOUND_NAMES, 'unknown', '', null, undefined, 42]) {
    assert.equal(dir.play(name), false, String(name) + ' 未启动时应返回 false');
    assert.equal(dir.play(name, { volume: 2, pan: 9 }), false);
  }
  assert.equal(Ctor.instances.length, 0);
  assert.equal(dir.debugState().eventCount, 0);
  assert.equal(dir.debugState().lastEvent, null);
  assert.equal(dir.debugState().activeVoices, 0);
  dir.dispose();
});

// ───────────────────────────── 音效事件 ─────────────────────────────

test('启动后所有支持事件均可播放：有节点/事件统计、不同时长与混响量、结束后可清理', async (t) => {
  const profiles = new Map();
  for (const name of SOUND_NAMES) {
    const { director, ok, ctx } = await boot({ initialState: 'running' }, t);
    assert.equal(ok, true, name + ' 的启动应成功');
    const before = director.debugState();
    assert.equal(before.liveNodes, ctx.created.length - 1);
    const createdBefore = ctx.created.length;
    const startsBefore = ctx.oscillatorStarts.length;

    const played = director.play(name);
    assert.equal(played, true, name + ' 应能播放');
    const state = director.debugState();
    assert.equal(state.lastEvent, name);
    assert.equal(state.eventCount, 1);
    assert.equal(state.activeVoices, 1);
    assert.equal(state.running, true);
    assert.ok(state.lastVoice, name + ' 应记录 lastVoice');
    assert.equal(state.lastVoice.name, name);
    assert.ok(state.lastVoice.nodes > 2, name + ' 应创建多个节点');
    assert.ok(state.lastVoice.duration > 0.1, name + ' 应有时长');
    assert.ok(state.lastVoice.wet >= 0 && state.lastVoice.wet <= 1, name + ' 混响发送量应在 0..1');
    assert.ok(ctx.created.length > createdBefore, name + ' 应创建新节点');
    const newOscillators = ctx.oscillatorStarts.length - startsBefore;
    assert.ok(newOscillators >= 1, name + ' 应创建并启动至少一个振荡器');
    assert.equal(state.liveNodes, ctx.created.length - 1);
    assert.ok(state.liveNodes <= AUDIO_LIMITS.maxTotalNodes);
    assert.doesNotThrow(() => JSON.stringify(state), name + ' 的 debugState 应可序列化');

    const newNodes = ctx.created.slice(createdBefore);
    // 所有新建节点应该属于这个 context，且每个声部要么已启动、要么作为中间节点被连接。
    assert.equal(newNodes.every((node) => node.ctx === ctx), true);
    const newSources = newNodes.filter((node) => typeof node.start === 'function');
    assert.equal(newSources.every((node) => node.started === true), true, name + ' 的所有声源都应启动');
    assert.ok(newSources.some((node) => node.stopped === true), name + ' 的声源应安排停止时间');

    // 快速推进假时钟并通过 update 清理（真实场景由 unref 计时器回收）。
    const persistentNodes = before.liveNodes;
    ctx.advance(10);
    director.update(0.016, {});
    const cleaned = director.debugState();
    assert.equal(cleaned.activeVoices, 0, name + ' 事件到期后应自动清理 voice');
    assert.equal(cleaned.activeSfxNodes, 0);
    assert.equal(cleaned.liveNodes, persistentNodes, name + ' 清理后应只剩持续节点');
    assert.equal(newSources.every((node) => node.stopped === true), true);
    assert.equal(newNodes.every((node) => node.disconnected === true), true, name + ' 清理后应断开事件节点');
    assert.equal(cleaned.eventCount, 1, '清理不应清除事件计数');
    assert.equal(cleaned.lastEvent, name);
    // 清理后可再次播放同一事件。
    assert.equal(director.play(name), true, name + ' 清理后应可再次播放');
    profiles.set(name, state.lastVoice);
    director.dispose();
  }
  assert.equal(profiles.size, SOUND_NAMES.length);

  // 事件间应有音色/时长/混响差异。
  assert.ok(profiles.get('lighthouse').duration >= 3 && profiles.get('lighthouse').duration <= 4.5, '灯塔应约 3.9s');
  assert.ok(profiles.get('ui').duration < 0.5, 'ui 应短促');
  assert.ok(profiles.get('jump').duration < 0.5 && profiles.get('land').duration < 0.6, '跳跃/落地应短促');
  assert.ok(profiles.get('echo').duration >= 2 && profiles.get('echo').duration <= 3, '残响应有长尾');
  assert.ok(profiles.get('bell-all').duration > profiles.get('bell-1').duration, '三铃齐鸣应比单铃更长');
  assert.ok(profiles.get('complete').duration >= 3, 'complete 应有完整尾音');
  assert.ok(profiles.get('lighthouse').wet >= 0.5, '灯塔应使用较多混响');
  assert.ok(profiles.get('ui').wet <= 0.1, 'ui 应几乎不带混响');
  assert.ok(profiles.get('echo').wet >= 0.7, '残响应有最空灵的混响');
  assert.ok(profiles.get('bell-wrong').wet < profiles.get('echo').wet, '错音混响应比残响克制');
  assert.ok(profiles.get('bell-all').nodes > profiles.get('bell-1').nodes, '三铃齐鸣应堆叠更多瞬时节点');
  assert.ok(profiles.get('lighthouse').nodes <= AUDIO_LIMITS.maxVoiceNodes);
  assert.ok(profiles.get('complete').nodes <= AUDIO_LIMITS.maxVoiceNodes);
});

test('事件内部差异化：混响类含滤波/带通噪声，铃类含多泛音，错音为低通低沉音', async (t) => {
  const { director, ctx } = await boot({ initialState: 'running' }, t);

  // bell: 三个不同音高，各带多组泛音。
  const bellReport = [];
  for (const name of ['bell-1', 'bell-2', 'bell-3']) {
    const before = ctx.oscillatorStarts.length;
    assert.equal(director.play(name), true);
    const starts = ctx.oscillatorStarts.slice(before);
    const f0 = BELL_FREQUENCIES[name];
    const base = starts.find((s) => Math.abs(s.frequency - f0) < 0.02);
    assert.ok(base, name + ' 应有基频 ' + f0 + 'Hz 的振荡器');
    assert.equal(starts.some((s) => Math.abs(s.frequency - f0 * 0.5) < 0.05), true, name + ' 应含低八度 hum');
    assert.equal(starts.some((s) => Math.abs(s.frequency - f0 * 2) < 0.05), true, name + ' 应含八度泛音');
    assert.equal(starts.some((s) => Math.abs(s.frequency - f0 * 2.76) < 0.05), true, name + ' 应含非整数钟泛音');
    assert.equal(starts.some((s) => Math.abs(s.frequency - f0 * 4) < 0.05), true, name + ' 应含极轻的四倍频亮音');
    assert.ok(starts.length >= 5, name + ' 应有多个泛音声部');
    assert.ok(ctx.ofKind('gain').some((node) => Math.abs(node.gain.value - 0.006) < 0.002), '亮音泛音应极轻');
    bellReport.push({ name, f0, oscCount: starts.length, types: [...new Set(starts.map((s) => s.type))].sort() });
  }
  assert.deepEqual(bellReport.map((b) => b.f0), [440, 493.88, 587.33]);
  assert.ok(bellReport[0].f0 < bellReport[1].f0 && bellReport[1].f0 < bellReport[2].f0);
  for (const b of bellReport) assert.ok(b.types.includes('triangle') && b.types.includes('sine'), '铃音应混合 triangle 与 sine');

  // bell-all: 三只铃按 440 → 493.88 → 587.33 依次进入（小上行琶音）。
  ctx.advance(10);
  director.update(0.016, {});
  const beforeAll = ctx.oscillatorStarts.length;
  assert.equal(director.play('bell-all'), true);
  const allStarts = ctx.oscillatorStarts.slice(beforeAll);
  const tAt = (freq) => {
    const hits = allStarts.filter((s) => Math.abs(s.frequency - freq) < 0.02);
    assert.ok(hits.length >= 1, 'bell-all 应包含 ' + freq + 'Hz');
    return Math.min(...hits.map((s) => s.at));
  };
  const t1 = tAt(440);
  const t2 = tAt(493.88);
  const t3 = tAt(587.33);
  assert.ok(t1 < t2 && t2 < t3, '三铃应依次上行进入：' + [t1, t2, t3].join(', '));
  assert.ok(t2 - t1 > 0.04 && t2 - t1 < 0.3, '铃音间隔应短促可辨');

  // bell-wrong: 低沉、不协和但经过低通；主能量在 200Hz 以下，且无高频基音。
  ctx.advance(10);
  director.update(0.016, {});
  const beforeWrongOsc = ctx.oscillatorStarts.length;
  const beforeWrongFilters = ctx.ofKind('biquad').length;
  assert.equal(director.play('bell-wrong'), true);
  const wrongStarts = ctx.oscillatorStarts.slice(beforeWrongOsc);
  const wrongFilters = ctx.ofKind('biquad').slice(beforeWrongFilters);
  assert.ok(wrongStarts.every((s) => s.frequency <= 160), '错音应是低频，实际频率 ' + wrongStarts.map((s) => s.frequency).join('/'));
  assert.ok(wrongStarts.some((s) => Math.abs(s.frequency - 146.83) < 0.02) && wrongStarts.some((s) => Math.abs(s.frequency - 155.56) < 0.02), '错音应由小二度不协和音组成');
  assert.ok(wrongFilters.some((f) => f.type === 'lowpass' && f.frequency.value <= 600), '错音应经低通削减尖锐感');
  assert.ok(wrongStarts.some((s) => s.type === 'sine'), '错音应包含 sine 基音');

  // echo: 空灵低音 A2(110Hz) + 泛音，经过 lowpass + 高混响发送。
  ctx.advance(10);
  director.update(0.016, {});
  const beforeEchoOsc = ctx.oscillatorStarts.length;
  const beforeEchoFilters = ctx.ofKind('biquad').length;
  assert.equal(director.play('echo'), true);
  const echoStarts = ctx.oscillatorStarts.slice(beforeEchoOsc);
  assert.ok(echoStarts.some((s) => Math.abs(s.frequency - 110) < 0.02), 'echo 应以 110Hz 低音起底');
  assert.ok(echoStarts.filter((s) => s.frequency > 110).length >= 2, 'echo 应有逐层进入的泛音');
  const echoLp = ctx.ofKind('biquad').slice(beforeEchoFilters).find((f) => f.type === 'lowpass');
  assert.ok(echoLp && echoLp.frequency.value <= 1200, 'echo 应经低通使音色空灵柔和');
  assert.ok(director.debugState().lastVoice.wet >= 0.7);

  // 空气类事件使用噪声缓冲源；lighthouse 的滤波器随时间上扫渐亮。
  ctx.advance(10);
  director.update(0.016, {});
  const noiseSourcesBefore = ctx.ofKind('bufferSource').length;
  assert.equal(director.play('fog-clear'), true);
  assert.ok(ctx.ofKind('bufferSource').length >= noiseSourcesBefore + 2, 'fog-clear 应使用两层带通噪声');
  const fogFilters = ctx.ofKind('biquad').filter((f) => f.type === 'bandpass' && f.frequency.calls.some((c) => c[0] === 'exp'));
  assert.ok(fogFilters.length >= 2, 'fog-clear 的带通滤波应有上扫自动化');

  ctx.advance(10);
  director.update(0.016, {});
  assert.equal(director.play('windmill'), true);
  const windmillVoice = director.debugState().lastVoice;
  assert.equal(windmillVoice.name, 'windmill');
  assert.ok(windmillVoice.wet >= 0.2 && windmillVoice.wet <= 0.4, 'windmill 应带适量混响');
  const lightStarts = ctx.oscillatorStarts.length;
  assert.equal(director.play('lighthouse'), true);
  const lhStarts = ctx.oscillatorStarts.slice(lightStarts);
  assert.ok(lhStarts.length >= 9, 'lighthouse 应是多层和声');
  assert.ok(lhStarts.some((s) => s.type === 'triangle') && lhStarts.some((s) => s.type === 'sine'));
  assert.ok(lhStarts.some((s) => Math.abs(s.frequency - 73.42) < 0.02), 'lighthouse 含 D2 暖底');
  const lhFilter = ctx.ofKind('biquad').filter((f) => f.type === 'lowpass' && f.frequency.calls.some((c) => c[0] === 'exp')).pop();
  assert.ok(lhFilter, 'lighthouse 的低通应渐亮上扫');
  const lhExp = lhFilter.frequency.calls.find((c) => c[0] === 'exp');
  assert.equal(lhExp[1], 2300, 'lighthouse 低通应上扫到 2300Hz');
  assert.ok(lhExp[2] > 1.9, 'lighthouse 渐亮应持续约两秒');

  // 播放选项容错：null/非对象/越界选项都不抛错。
  ctx.advance(10);
  director.update(0.016, {});
  assert.equal(director.play('ui', null), true);
  assert.equal(director.play('ui', 'bad-options'), true);
  assert.equal(director.play('ui', { volume: 99, pan: -99 }), true);
  assert.equal(director.play('ui', { volume: NaN, pan: 'x' }), true);
  assert.equal(director.play('no-such-sound'), false);
  assert.equal(director.play(undefined), false);
  assert.equal(ctx.ofKind('panner').every((p) => p.pan.value >= -1 && p.pan.value <= 1), true);
});

// ───────────────────────────── 上限与自动清理 ─────────────────────────────

test('同时发声数量与节点预算受限：超限返回 false，推进时间后可再次播放', async (t) => {
  const { director, ctx } = await boot({ initialState: 'running' }, t);
  const persistent = director.debugState().liveNodes;
  let accepted = 0;
  for (let i = 0; i < 40; i++) {
    if (director.play('ui')) accepted++;
    else break;
  }
  assert.equal(accepted, AUDIO_LIMITS.maxVoices, '短音效应在达到 maxVoices 后拒绝新声部');
  const full = director.debugState();
  assert.equal(full.activeVoices, AUDIO_LIMITS.maxVoices);
  assert.equal(full.eventCount, AUDIO_LIMITS.maxVoices);
  assert.equal(full.voicesDropped, 1);
  assert.equal(director.play('ui'), false);
  assert.equal(director.debugState().voicesDropped, 2);
  assert.ok(full.liveNodes <= AUDIO_LIMITS.maxTotalNodes);
  assert.equal(ctx.ofKind('oscillator').length, ctx.oscillatorStarts.length);
  assert.ok(full.activeSfxNodes <= AUDIO_LIMITS.maxVoices * 12, '同时活跃的瞬时节点应有上界');

  // 假时钟推进到全部过期，update 触发清理后恢复可播放。
  ctx.advance(10);
  director.update(0.016, {});
  assert.equal(director.debugState().activeVoices, 0);
  assert.equal(director.debugState().activeSfxNodes, 0);
  assert.equal(director.debugState().liveNodes, persistent);
  assert.equal(director.play('ui'), true);
  assert.equal(director.debugState().activeVoices, 1);
  ctx.advance(10);
  director.update(0.016, {});

  // 大型事件受总节点预算约束：不会无限循环叠加 lighthouse。
  let bigAccepted = 0;
  for (let i = 0; i < 20; i++) {
    if (director.play('lighthouse')) bigAccepted++;
    else break;
  }
  assert.ok(bigAccepted >= 1, '至少应能播放一次 lighthouse');
  assert.ok(bigAccepted < AUDIO_LIMITS.maxVoices, '大型事件不应无视总节点预算');
  const bigState = director.debugState();
  assert.ok(bigState.liveNodes <= AUDIO_LIMITS.maxTotalNodes, '活跃节点总数应受上限约束，实际 ' + bigState.liveNodes);
  assert.ok(bigState.voicesDropped > 0);
  ctx.advance(12);
  director.update(0.016, {});
  assert.equal(director.debugState().activeVoices, 0);
  assert.equal(director.debugState().liveNodes, persistent);
});

// ───────────────────────────── update 调制 / 暂停 ─────────────────────────────

test('update：wind/height/solved/lit 平滑调制风声与音乐层，并写入实际音频参数', async (t) => {
  const { director, ctx } = await boot({ initialState: 'running' }, t);
  const initial = director.debugState();
  approx(initial.modulation.wind, 0.22, 1e-6, '初始 wind');
  assert.ok(initial.mix && initial.mix.wind > 0 && initial.mix.wind < 0.1, '默认风对应很轻的增益');
  assert.ok(initial.mix.cutoff > 1000 && initial.mix.cutoff < 1300, '默认低通截止应在温暖区间');
  assert.ok(initial.mix.hope > 0 && initial.mix.hope < 0.4);
  assert.ok(initial.mix.shimmer > 0 && initial.mix.shimmer < 0.2);

  // 无参 / 非法参数都不得抛错，且不应产生 NaN。
  assert.doesNotThrow(() => director.update());
  assert.doesNotThrow(() => director.update(NaN, null));
  assert.doesNotThrow(() => director.update(-1, { wind: 'bad', height: null, solved: 'x', lit: {} }));
  assert.doesNotThrow(() => director.update(Infinity, 123));
  assert.doesNotThrow(() => director.update(0.016, { wind: Infinity, height: -Infinity, solved: NaN, lit: undefined }));
  const afterBad = director.debugState();
  assert.ok(Number.isFinite(afterBad.modulation.wind) && afterBad.modulation.wind >= 0 && afterBad.modulation.wind <= 1);
  assert.ok(afterBad.mix && Object.values(afterBad.mix).every((v) => Number.isFinite(v)), 'mix 不应出现 NaN');
  assert.deepEqual(afterBad.busGains, initial.busGains, 'update 不应改动用户音量');

  // 高风、高处、已解谜、已点亮：平滑逼近目标，且各层被抬高。
  for (let i = 0; i < 80; i++) director.update(0.1, { wind: 1, height: 24, solved: true, lit: true });
  const high = director.debugState();
  assert.ok(high.modulation.wind > 0.98, 'wind 应平滑逼近 1，实际 ' + high.modulation.wind);
  assert.ok(high.modulation.height > 0.95, 'height 应归一化逼近 1，实际 ' + high.modulation.height);
  assert.ok(high.modulation.solved > 0.99 && high.modulation.lit > 0.99);
  assert.ok(high.mix.wind > initial.mix.wind * 2, '风大时风声增益应明显升高');
  assert.ok(high.mix.cutoff > initial.mix.cutoff + 700, '解谜/点亮应打开音乐低通');
  assert.ok(high.mix.hope > initial.mix.hope + 0.5, '点亮应抬高希望和声层');
  assert.ok(high.mix.shimmer > initial.mix.shimmer + 0.4, '解谜应抬高星光泛音层');
  assert.ok(high.mix.cutoff <= 1100 + 550 + 450 + 120 + 180 + 1e-6, '截止频率应保持在温和范围');
  assert.ok(high.mix.wind <= 0.14, '风声最大增益应克制（<0.14），实际 ' + high.mix.wind);

  // 写入实际参数：低通节点频率、风增益节点的值应与 mix 同步。
  const biquads = ctx.ofKind('biquad');
  const gains = ctx.ofKind('gain');
  assert.ok(biquads.some((f) => Math.abs(f.frequency.value - high.mix.cutoff) < 0.01), '音乐低通截止应写入滤波器');
  assert.ok(gains.some((g) => Math.abs(g.gain.value - high.mix.wind) < 0.0001), '风声增益应写入环境增益节点');
  assert.ok(gains.some((g) => Math.abs(g.gain.value - high.mix.hope) < 0.0001), '希望层增益应写入层增益节点');
  assert.ok(gains.some((g) => Math.abs(g.gain.value - high.mix.shimmer) < 0.0001), '星光层增益应写入层增益节点');

  // 低沉状态：平滑回落到较低水平。
  for (let i = 0; i < 120; i++) director.update(0.1, { wind: 0, height: 0, solved: false, lit: false });
  const low = director.debugState();
  assert.ok(low.modulation.wind < 0.03, 'wind 应平滑回落');
  assert.ok(low.mix.wind < initial.mix.wind * 0.8, '无风时风声应比默认的轻风更轻');
  assert.ok(low.mix.cutoff < high.mix.cutoff - 600, '无光时低通应回到温暖暗色');
  assert.ok(low.mix.hope < 0.3 && low.mix.shimmer < 0.1);

  // 缺省字段保留上一次目标：只传 wind 不应把 solved/lit 重置。
  for (let i = 0; i < 30; i++) director.update(0.1, { wind: 0.5, solved: true });
  const partial = director.debugState();
  assert.ok(partial.modulation.solved > 0.9, '缺省 solved 应保持目标');
  assert.ok(partial.modulation.wind > 0.45 && partial.modulation.wind < 0.55);
  assert.ok(partial.modulation.height < 0.05, '先前 height=0 的目标应保持');
  // 有限 dt 的极端大值不应破坏范围。
  director.update(1e9, { wind: 1, height: 1e9, solved: 1, lit: 2 });
  const clamped = director.debugState();
  assert.ok(clamped.modulation.wind <= 1 && clamped.modulation.height <= 1 && clamped.modulation.lit <= 1);
});

test('update paused：首次暂停挂起 context 并停止调制，解除后尝试恢复；不重复挂起', async (t) => {
  const { director, ok, ctx } = await boot({ initialState: 'running' }, t);
  assert.equal(ok, true);
  const beforePause = director.debugState();
  assert.equal(ctx.suspendCalls, 0);

  director.update(0.1, { paused: true, wind: 1, height: 24, solved: true, lit: true });
  await flush();
  const paused = director.debugState();
  assert.equal(paused.paused, true);
  assert.equal(ctx.state, 'suspended');
  assert.equal(ctx.suspendCalls, 1);
  assert.equal(director.isRunning(), false);
  assert.equal(director.play('ui'), false, 'paused 挂起期间 play 应为 no-op');
  assert.deepEqual(paused.modulation, beforePause.modulation, '暂停首帧不应推进调制');
  assert.equal(ctx.closeCalls, 0, '暂停不应销毁 context');

  director.update(0.1, { paused: true, wind: 0 });
  director.update(0.5, { paused: true });
  await flush();
  const stillPaused = director.debugState();
  assert.equal(stillPaused.paused, true);
  assert.deepEqual(stillPaused.modulation, beforePause.modulation, '暂停期间不应继续调制');
  assert.equal(ctx.suspendCalls, 1, '重复 paused 不应反复调用 suspend');
  assert.equal(ctx.state, 'suspended');

  // 非 paused 但没有 paused 历史时也不会自动 resume；这里走解除路径。
  director.update(0.1, { paused: false, wind: 0.4, solved: false, lit: false });
  await flush();
  const resumed = director.debugState();
  assert.equal(resumed.paused, false);
  assert.equal(ctx.state, 'running');
  assert.equal(director.isRunning(), true);
  assert.ok(ctx.resumeCalls >= 1, '解除暂停应尝试恢复 context');
  assert.ok(resumed.modulation.wind < beforePause.modulation.wind + 0.1, '解除后恢复调制并按新目标推进');
  assert.equal(director.play('ui'), true, '解除暂停后应能继续播放');

  // 外部显式 suspend/resume 与 update 的 paused 状态互不破坏。
  director.dispose();
});

test('suspend/resume：Promise 容错、状态幂等、拒绝不抛错、不创建 context', async (t) => {
  const idle = new AudioDirector({ AudioContextCtor: makeFakeCtor() });
  assert.equal(await idle.suspend(), false);
  assert.equal(await idle.resume(), false);
  assert.equal(await idle.start(), true);
  assert.equal(idle.debugState().running, true);
  const ctx = idle.debugState().contextState;
  assert.equal(ctx, 'running');
  assert.equal(await idle.suspend(), true);
  assert.equal(idle.isRunning(), false);
  assert.equal(idle.play('ui'), false);
  const calls = idle.debugState();
  assert.equal(calls.contextState, 'suspended');
  assert.equal(await idle.suspend(), true, '已挂起时再 suspend 仍是安全成功的');
  assert.equal(await idle.resume(), true);
  assert.equal(idle.isRunning(), true);
  assert.equal(idle.play('ui'), true);
  assert.equal(await idle.resume(), true, '已运行时再 resume 直接成功');
  idle.update(0.016, { wind: 0.3 });
  idle.dispose();

  // suspend 抛错：返回 false 不抛；context 仍可继续运行。
  const { director: d1, ctx: c1 } = await boot({ initialState: 'running', suspendRejects: true }, t);
  assert.equal(await d1.suspend(), false);
  assert.equal(c1.state, 'running');
  assert.equal(d1.isRunning(), true);
  assert.equal(d1.play('ui'), true);
  c1.options.suspendRejects = false;
  assert.equal(await d1.suspend(), true);
  assert.equal(c1.state, 'suspended');

  // resume 被拒绝：返回 false 不抛；仍处于 suspended，不谎报 running。
  c1.options.resumeRejects = true;
  assert.equal(await d1.resume(), false);
  assert.equal(c1.state, 'suspended');
  assert.equal(d1.isRunning(), false);
  assert.equal(d1.play('ui'), false);
  c1.options.resumeRejects = false;
  assert.equal(await d1.resume(), true);
  assert.equal(d1.isRunning(), true);

  // suspend / resume 同步抛错也不得向外冒泡；dispose 后均安全返回 false。
  const { director: d2, ctx: c2 } = await boot({ initialState: 'running' }, t);
  c2.suspend = () => { throw new Error('suspend sync boom'); };
  assert.equal(await d2.suspend(), false);
  c2.suspend = () => ({ then() { throw new Error('weird thenable'); } });
  assert.equal(await d2.suspend(), false);
  c2.suspend = () => Promise.resolve();
  c2.resume = () => { throw new Error('resume sync boom'); };
  c2.state = 'suspended';
  assert.equal(await d2.resume(), false);
  assert.equal(d2.isRunning(), false);
  d2.dispose();
  assert.equal(await d2.suspend(), false);
  assert.equal(await d2.resume(), false);
});

test('dispose：计时器清理、close 抛错/拒绝容错、重复调用幂等、不会产生未处理拒绝', async (t) => {
  const previous = [];
  const onUnhandled = (reason) => { previous.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  try {
    // close 同步抛错
    const a = await boot({ initialState: 'running' }, t);
    assert.equal(a.director.play('lighthouse'), true);
    assert.equal(a.director.play('bell-all'), true);
    a.ctx.options.closeThrows = true;
    assert.doesNotThrow(() => a.director.dispose());
    const sa = a.director.debugState();
    assert.equal(sa.disposed, true);
    assert.equal(sa.activeVoices, 0);
    assert.equal(sa.activeSfxNodes, 0);
    assert.equal(sa.liveNodes, 0);
    assert.equal(a.ctx.closeCalls, 1);
    assert.equal(sa.contextState, 'none');
    assert.equal(a.ctx.sourceStarts.every((node) => node.stopped === true), true, 'close 抛错也必须先停止全部声源');
    assert.equal(a.ctx.created.every((node) => node.kind === 'destination' || node.disconnected === true), true, 'close 抛错也必须断开节点');
    assert.doesNotThrow(() => a.director.dispose());
    assert.equal(a.ctx.closeCalls, 1);

    // close 返回被拒绝的 Promise
    const b = await boot({ initialState: 'running' }, t);
    assert.equal(b.director.play('echo'), true);
    b.ctx.options.closeRejects = true;
    assert.doesNotThrow(() => b.director.dispose());
    await flush();
    await flush();
    assert.equal(b.ctx.closeCalls, 1);
    assert.equal(b.director.debugState().disposed, true);
    assert.equal(b.ctx.created.every((node) => node.kind === 'destination' || node.disconnected === true), true);

    // dispose 后 play/update/suspend/resume/start/setSettings 都安全。
    assert.equal(b.director.play('ui'), false);
    assert.doesNotThrow(() => b.director.update(0.016, { wind: 1, paused: false }));
    assert.doesNotThrow(() => b.director.setSettings({ musicVolume: 0.2 }));
    assert.equal(await b.director.suspend(), false);
    assert.equal(await b.director.resume(), false);
    assert.equal(await b.director.start(), false);
    await flush();
    assert.deepEqual(previous, [], '不应产生未处理的 Promise 拒绝');
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
  }
});

// ───────────────────────────── 可选能力缺失时的降级 ─────────────────────────────

test('可选能力缺失时按存在性检查降级：没有混响/声像/压缩器仍可启动和播放全部事件', async (t) => {
  const omit = ['createConvolver', 'createStereoPanner', 'createDynamicsCompressor'];
  const { director, ok, ctx } = await boot({ initialState: 'running', omit }, t);
  assert.equal(ok, true);
  assert.equal(ctx.ofKind('convolver').length, 0);
  assert.equal(ctx.ofKind('compressor').length, 0);
  assert.equal(ctx.ofKind('panner').length, 0);
  const state = director.debugState();
  assert.equal(state.quality, 'lite');
  assert.equal(state.busGains.master, 0.85, '没有压缩器时 master 应直连 destination');
  const master = ctx.ofKind('gain').find((node) => node.connections.includes(ctx.destination));
  assert.ok(master, 'master 应直接连接 destination');
  assert.ok(ctx.ofKind('biquad').length >= 2, '音乐/风声滤波仍应存在');
  assert.ok(ctx.ofKind('bufferSource').length >= 1, '风声仍应存在');

  for (const name of SOUND_NAMES) {
    if (director.play(name) !== true) assert.fail('降级模式下事件应仍能播放：' + name);
    ctx.advance(10);
    director.update(0.016, {});
    const s = director.debugState();
    assert.equal(s.activeVoices, 0, name + ' 在降级模式下同样应自动清理');
    assert.equal(s.lastEvent, name);
  }
  assert.equal(ctx.ofKind('panner').length, 0, '缺失 createStereoPanner 时不应凭空创建 panner');
  assert.equal(ctx.ofKind('convolver').length, 0);
  assert.equal(director.debugState().voicesDropped, 0);
});

test('缺少滤波器/噪声缓冲能力时仍可启动（minimal 音色），全部事件不抛错', async (t) => {
  const omit = ['createBiquadFilter', 'createBuffer', 'createBufferSource', 'createStereoPanner'];
  const { director, ok, ctx } = await boot({ initialState: 'running', omit }, t);
  assert.equal(ok, true, '缺少滤波与噪声能力不应阻止核心音乐振荡器工作');
  assert.equal(director.debugState().quality, 'minimal');
  assert.equal(ctx.ofKind('bufferSource').length, 0);
  assert.equal(ctx.ofKind('biquad').length, 0);
  assert.equal(director.debugState().liveNodes > 0, true);
  for (const name of SOUND_NAMES) {
    const played = director.play(name);
    assert.equal(played, true, name + ' 在无滤波/无噪声降级下应安全播放');
    ctx.advance(10);
    director.update(0.016, {});
    assert.equal(director.debugState().activeVoices, 0, name + ' 应可清理');
  }
  // 无滤波器时也能做参数调制，不产生 NaN。
  director.update(0.1, { wind: 0.8, height: 15, solved: true, lit: true });
  const st = director.debugState();
  assert.ok(st.mix === null || Object.values(st.mix).every((v) => Number.isFinite(v)));
  assert.ok(Number.isFinite(st.modulation.wind));

  // 再次确认：缺失 createBufferSource 但保留 createBuffer 也不应抛错。
  const partial = await boot({ initialState: 'running', omit: ['createBufferSource'] }, t);
  assert.equal(partial.ok, true);
  assert.equal(partial.director.play('fog-clear'), true, '无 bufferSource 时 fog-clear 仍能用纯振荡器播放');
  assert.equal(partial.director.play('windmill'), true);
  assert.equal(partial.ctx.ofKind('bufferSource').length, 0);
});

test('调试快照是纯数据：任何阶段都可 JSON 序列化且不暴露内部节点引用', async (t) => {
  const Ctor = makeFakeCtor();
  const dir = new AudioDirector({ AudioContextCtor: Ctor });
  t.after(() => dir.dispose());
  const check = (label) => {
    const st = dir.debugState();
    let json = '';
    assert.doesNotThrow(() => { json = JSON.stringify(st); }, label + ' debugState 应可序列化');
    assert.ok(json.length > 2);
    assert.equal(st.lastVoice === null || typeof st.lastVoice === 'object', true);
    for (const key of ['started', 'running', 'musicVolume', 'sfxVolume', 'muted', 'lastEvent', 'activeVoices', 'eventCount']) {
      assert.ok(Object.prototype.hasOwnProperty.call(st, key), label + ' 缺少字段 ' + key);
    }
    assert.equal(Object.prototype.hasOwnProperty.call(st, 'ctx'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(st, '_ctx'), false);
    assert.deepEqual(st, dir.debugState(), label + ' 两次读取应一致');
    return st;
  };
  check('构造后');
  await dir.start();
  check('启动后');
  dir.setSettings({ musicVolume: 0.2, sfxVolume: 0.4, muted: true });
  check('静音后');
  dir.setSettings({ muted: false });
  dir.play('bell-all');
  dir.update(0.016, { wind: 0.7, solved: true });
  const live = check('播放/更新后');
  assert.equal(live.lastEvent, 'bell-all');
  assert.equal(live.activeVoices, 1);
  assert.ok(live.lastVoice && live.lastVoice.name === 'bell-all');
  dir.dispose();
  const dead = check('销毁后');
  assert.equal(dead.disposed, true);
  assert.equal(dead.running, false);
  assert.equal(dead.activeVoices, 0);
});
