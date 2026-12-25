/**
 * C-02「镜湖回廊」独立纯逻辑原型 —— 单章会话状态机。
 *
 * 刻意保持与 src/core/chapter.js 解耦：本文件不导入正式游戏代码。
 * 会话只维护原型所需状态：当前关、镜向、当前已亮灯、已完成的小节。
 * 这是内存状态，不是正式存档；检查点恢复规则见设计文档。
 */

import { flipOrientation, previewReflection, resolveStrike } from './rules.js';
import { PUZZLES } from './puzzles.js';

export class MirrorLakeSession {
  /**
   * @param {Array} puzzles 谜题数组，默认四关 PUZZLES。
   * @param {{startIndex?: number}} [options] 原型/测试可直接从某一关开始。
   */
  constructor(puzzles = PUZZLES, { startIndex = 0 } = {}) {
    if (!Array.isArray(puzzles) || puzzles.length === 0) {
      throw new Error('MirrorLakeSession 需要非空谜题数组');
    }
    if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex >= puzzles.length) {
      throw new Error('startIndex 越界');
    }
    this.puzzles = puzzles;
    this.currentIndex = 0;
    this.completed = new Set();
    this.mirrorStates = {};
    this.litLights = new Set();
    this.lastAttempt = null;
    this._enter(startIndex);
  }

  _enter(index) {
    const puzzle = this.puzzles[index];
    this.currentIndex = index;
    this.mirrorStates = Object.fromEntries(puzzle.mirrors.map((mirror) => [mirror.id, mirror.initial]));
    this.litLights = new Set();
    this.lastAttempt = null;
  }

  get currentPuzzle() {
    return this.puzzles[this.currentIndex];
  }

  get total() {
    return this.puzzles.length;
  }

  /** 当前小节的光桥是否已经升起。 */
  get bridgeRaised() {
    return this.completed.has(this.currentPuzzle.id);
  }

  /** 是否四关都已完成（原型章节完成；不等于正式 M3 内容完成）。 */
  get chapterComplete() {
    return this.completed.size === this.puzzles.length;
  }

  isCompleted(puzzleId) {
    return this.completed.has(puzzleId);
  }

  /**
   * 在日晷镜旁按 E：把镜子翻到另一朝向。
   * 未知镜 id 返回 unknown-mirror；已完成小节返回 already-solved 且不改状态。
   */
  rotateMirror(mirrorId) {
    const puzzle = this.currentPuzzle;
    const mirror = puzzle.mirrors.find((item) => item.id === mirrorId);
    if (!mirror) return { ok: false, type: 'unknown-mirror', mirrorId };
    if (this.completed.has(puzzle.id)) {
      return { ok: false, type: 'already-solved', mirrorId, puzzleId: puzzle.id };
    }
    const from = this.mirrorStates[mirrorId];
    const to = flipOrientation(from);
    this.mirrorStates[mirrorId] = to;
    return { ok: true, type: 'rotated', mirrorId, from, to, puzzleId: puzzle.id };
  }

  /**
   * 在源灯旁按 E：共鸣一次。
   * - type: solved | progress | wrong-order | incomplete | already-solved。
   * - 失败/无进展不会留下半完成状态；已亮的月牙灯在 progress 后保留在本会话内。
   * - 全部灯都亮后立即使光桥升起（bridgeRaised = true）。
   */
  strike() {
    const puzzle = this.currentPuzzle;
    if (this.completed.has(puzzle.id)) {
      return { ok: false, type: 'already-solved', puzzleId: puzzle.id, bridgeRaised: true };
    }
    const result = resolveStrike(puzzle, this.mirrorStates, [...this.litLights]);
    this.litLights = new Set(result.litLights);
    this.lastAttempt = result;
    if (result.outcome === 'solved') this.completed.add(puzzle.id);
    return {
      ok: result.outcome === 'solved' || result.outcome === 'progress',
      type: result.outcome,
      puzzleId: puzzle.id,
      newlyLit: [...result.newlyLit],
      rejected: [...result.rejected],
      litLights: [...result.litLights],
      trace: result.trace,
      bridgeRaised: this.bridgeRaised,
    };
  }

  /**
   * 水面倒影预演：返回当前镜向下的镜像光路；不点亮灯、不记录尝试、不改任何状态。
   */
  preview() {
    const puzzle = this.currentPuzzle;
    const reflection = previewReflection(puzzle, this.mirrorStates);
    return {
      puzzleId: puzzle.id,
      axisY: reflection.axisY,
      path: reflection.path,
      stopCell: reflection.stopCell,
      stopReason: reflection.stopReason,
      litLights: puzzle.requiredOrder.filter((id) => this.litLights.has(id)),
      completed: this.bridgeRaised,
    };
  }

  /**
   * R / 回站 / 刷新继续：只重置当前未完成小节（镜向回到初始、已亮灯清空）。
   * 已完成小节不回退；已完成光桥保持升起。
   * 若当前未完成小节本来就在初始态（镜向初始、零亮灯、无尝试记录），
   * 返回 unchanged 且 changed=false，不虚报发生了变更。
   */
  resetSection() {
    const puzzle = this.currentPuzzle;
    if (this.completed.has(puzzle.id)) {
      return { ok: true, type: 'already-completed', changed: false, puzzleId: puzzle.id };
    }
    const freshMirrors = Object.fromEntries(puzzle.mirrors.map((mirror) => [mirror.id, mirror.initial]));
    const atInitial = puzzle.mirrors.every((mirror) => this.mirrorStates[mirror.id] === mirror.initial);
    if (atInitial && this.litLights.size === 0 && this.lastAttempt === null) {
      return { ok: true, type: 'unchanged', changed: false, puzzleId: puzzle.id };
    }
    this.mirrorStates = freshMirrors;
    this.litLights = new Set();
    this.lastAttempt = null;
    return { ok: true, type: 'reset', changed: true, puzzleId: puzzle.id };
  }

  /**
   * 当前小节光桥升起后才能进入下一小节。
   * 返回 advanced | locked | finished。
   */
  nextPuzzle() {
    const puzzle = this.currentPuzzle;
    if (!this.completed.has(puzzle.id)) return { ok: false, type: 'locked', puzzleId: puzzle.id };
    if (this.currentIndex >= this.puzzles.length - 1) {
      return { ok: false, type: 'finished', puzzleId: puzzle.id };
    }
    this._enter(this.currentIndex + 1);
    return { ok: true, type: 'advanced', puzzleId: this.currentPuzzle.id };
  }

  /** 仅原型试玩用：清空整章进度并回到第一关。 */
  restartAll() {
    this.completed = new Set();
    this._enter(0);
    return { ok: true, type: 'restarted', puzzleId: this.currentPuzzle.id };
  }

  /** 可 JSON 序列化的轻量快照；字段仅为原型与测试需要，不对应正式存档 v2。 */
  snapshot() {
    const puzzle = this.currentPuzzle;
    return {
      currentIndex: this.currentIndex,
      currentPuzzleId: puzzle.id,
      completed: this.puzzles.filter((item) => this.completed.has(item.id)).map((item) => item.id),
      bridgeRaised: this.bridgeRaised,
      mirrors: { ...this.mirrorStates },
      litLights: puzzle.requiredOrder.filter((id) => this.litLights.has(id)),
      lastOutcome: this.lastAttempt ? this.lastAttempt.outcome : null,
      chapterComplete: this.chapterComplete,
    };
  }
}
