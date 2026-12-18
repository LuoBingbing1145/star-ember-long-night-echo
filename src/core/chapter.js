import { COURSE, getBell, getExpectedOrder } from '../world/course.js';

/**
 * 第一章「眠风原」的纯逻辑谜题状态机。
 * 与渲染、输入解耦，可在 Node 中直接测试。
 *
 * 规则：
 * - 三座风铃必须按叶序（双叶 → 单叶 → 三叶）共鸣；错序会令已应和的风铃全部沉寂。
 * - 三铃齐鸣后才能唤醒风车；风车唤醒即吹散雾障并解除阻挡碰撞。
 * - 风车唤醒后可在灯塔前共鸣点亮望海灯塔，完成第一章的垂直切片。
 * - 检查点「风车台」保证此前的三铃与滑翔已通过，因此读档/回站时保留三铃状态，
 *   只重置当前小节（风车与雾障）；初火台检查点则重置全部谜题。
 */
export class ChapterState {
  constructor(course = COURSE) {
    this.course = course;
    this.sequence = [...course.sequence];
    this.total = this.sequence.length;
    this.awakened = [];
    this.windmillAwake = false;
    this.fogCleared = false;
    this.lighthouseLit = false;
    this.hintRead = false;
  }

  get progress() { return this.awakened.length; }

  get nextBellId() {
    if (this.lighthouseLit || this.windmillAwake) return null;
    if (this.awakened.length >= this.total) return null;
    return this.sequence[this.awakened.length];
  }

  get bellsSolved() { return this.awakened.length === this.total; }

  isAwake(id) { return this.awakened.includes(id); }

  /** 玩家在风纹碑前按 E：只记录“已解读”，不修改风铃进度。 */
  readHint() {
    const first = !this.hintRead;
    this.hintRead = true;
    return { first, text: this.course.hint.text };
  }

  /**
   * 共鸣一座风铃。
   * @returns {{ok:boolean,type:'correct'|'complete'|'wrong'|'already'|'unknown'|'finished', bellId:string, expectedId?:string|null, resetIds?:string[], nextBellId?:string|null, progress:number}}
   */
  ringBell(id) {
    const bell = getBell(this.course, id);
    if (!bell) return { ok: false, type: 'unknown', bellId: id, progress: this.progress };
    if (this.lighthouseLit) return { ok: false, type: 'finished', bellId: id, progress: this.progress };
    if (this.windmillAwake || this.bellsSolved) {
      return { ok: false, type: 'already', bellId: id, expectedId: null, nextBellId: null, progress: this.progress };
    }
    if (this.awakened.includes(id)) {
      return { ok: false, type: 'already', bellId: id, expectedId: this.nextBellId, nextBellId: this.nextBellId, progress: this.progress };
    }
    const expectedId = this.sequence[this.awakened.length];
    if (id !== expectedId) {
      const resetIds = [...this.awakened];
      this.awakened = [];
      return {
        ok: false, type: 'wrong', bellId: id, expectedId,
        resetIds, nextBellId: expectedId, progress: 0,
      };
    }
    this.awakened.push(id);
    this.hintRead = true;
    if (this.awakened.length === this.total) {
      return { ok: true, type: 'complete', bellId: id, expectedId, resetIds: [], nextBellId: null, progress: this.total };
    }
    return {
      ok: true, type: 'correct', bellId: id, expectedId,
      resetIds: [], nextBellId: this.nextBellId, progress: this.progress,
    };
  }

  /** 在三铃齐鸣后唤醒眠风风车；成功即驱散雾障。 */
  awakenWindmill() {
    if (this.lighthouseLit) return { ok: false, type: 'finished' };
    if (this.windmillAwake) return { ok: false, type: 'already' };
    if (!this.bellsSolved) {
      return { ok: false, type: 'locked', nextBellId: this.nextBellId, progress: this.progress };
    }
    this.windmillAwake = true;
    this.fogCleared = true;
    return { ok: true, type: 'awake' };
  }

  /** 风车已唤醒后在望海灯塔前点亮灯火。 */
  lightLighthouse() {
    if (this.lighthouseLit) return { ok: false, type: 'already' };
    if (!this.windmillAwake) return { ok: false, type: 'locked' };
    this.lighthouseLit = true;
    return { ok: true, type: 'lit' };
  }

  /** 清空全部谜题状态（用于新游戏/全新章节）。已点亮的灯塔不会被清除。 */
  resetAll() {
    if (this.lighthouseLit) return;
    this.awakened = [];
    this.windmillAwake = false;
    this.fogCleared = false;
    this.hintRead = false;
  }

  /**
   * 按当前检查点恢复确定性状态（读档/新游戏/回站共用）。
   * completed 为真时恢复为灯塔已点亮、迷雾已散的完成态；
   * 否则「风车台」检查点自动保证三铃已鸣（谜题上一小节已完成），但当前风车/雾障小节重置。
   */
  restoreForCheckpoint(checkpointId, { completed = false } = {}) {
    this.lighthouseLit = Boolean(completed);
    this.windmillAwake = false;
    this.fogCleared = false;
    if (completed) {
      this.awakened = [...this.sequence];
      this.windmillAwake = true;
      this.fogCleared = true;
      this.hintRead = true;
    } else if (checkpointId === 'gale') {
      this.awakened = [...this.sequence];
      this.hintRead = true;
    } else {
      this.awakened = [];
      this.hintRead = false;
    }
  }

  /** 风铃与风车的当前目标文案（HUD）。 */
  objectiveText() {
    if (this.lighthouseLit) return '第一章「眠风原」灯火已亮 · 可自由漫步';
    if (this.windmillAwake) return '雾障已散 · 沿光桥抵达望海灯塔，与灯塔共鸣';
    if (this.bellsSolved) return '三铃齐鸣 · 滑翔到风车台，唤醒眠风风车';
    if (this.progress > 0) {
      const next = getBell(this.course, this.sequence[this.progress]);
      return '叶序已应 ' + this.progress + ' / ' + this.total + ' · 前往共鸣「' + (next ? next.name : '下一座风铃') + '」';
    }
    if (this.hintRead) return '依叶序共鸣风铃：' + getExpectedOrder(this.course).map((b) => b.name).join(' → ');
    return '解读风纹碑的叶序，依次共鸣三座风铃';
  }

  /** 轻量快照，便于 Game.snapshot() 暴露给测试与调试。 */
  snapshot() {
    const next = this.nextBellId ? getBell(this.course, this.nextBellId) : null;
    return {
      progress: this.progress,
      total: this.total,
      awakened: [...this.awakened],
      nextBellId: this.nextBellId,
      nextBellName: next ? next.name : null,
      bellsSolved: this.bellsSolved,
      hintRead: this.hintRead,
      windmillAwake: this.windmillAwake,
      fogCleared: this.fogCleared,
      lighthouseLit: this.lighthouseLit,
    };
  }
}
