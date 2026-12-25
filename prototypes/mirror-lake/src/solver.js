/**
 * C-02「镜湖回廊」独立纯逻辑原型 —— 穷举求解器。
 *
 * 状态空间很小（最多 2 面镜 × 2 种朝向 × 2 盏灯的亮/灭），
 * 使用分层 BFS 对“旋转任一日晷镜”与“共鸣一次”两类动作求最短操作序列。
 * 这里的“可解”只指本原型的 2D 格子规则下存在通关操作序列，
 * 不等同于 3D 场景可玩、手感或时长被验证。
 */

import { flipOrientation, resolveStrike } from './rules.js';
import { MIRROR_ORIENTATIONS } from './rules.js';

function stateKey(mirrors, litLights) {
  const mirrorPart = Object.keys(mirrors).sort().map((id) => id + '=' + mirrors[id]).join('&');
  const lightPart = [...litLights].sort().join(',');
  return mirrorPart + '|' + lightPart;
}

function withRotation(mirrors, mirrorId) {
  return { ...mirrors, [mirrorId]: flipOrientation(mirrors[mirrorId]) };
}

/**
 * 穷举所有镜向组合，并分别从“未亮任何灯”出发共鸣一次。
 * 用于核对每关的初始反馈与错误分支配对设计。
 */
export function enumerateMirrorConfigurations(puzzle) {
  let configurations = [{}];
  for (const mirror of puzzle.mirrors) {
    const next = [];
    for (const config of configurations) {
      for (const orientation of MIRROR_ORIENTATIONS) {
        next.push({ ...config, [mirror.id]: orientation });
      }
    }
    configurations = next;
  }
  return configurations.map((mirrors) => {
    const result = resolveStrike(puzzle, mirrors, []);
    return {
      mirrors,
      outcome: result.outcome,
      newlyLit: [...result.newlyLit],
      rejected: [...result.rejected],
      encounteredLights: [...result.trace.encounteredLights],
      stopReason: result.trace.stopReason,
    };
  });
}

/**
 * 求一关的最短操作序列（BFS）。
 * 返回：
 * - solvable：是否存在通关操作序列。
 * - minimalActions：最短操作总数（旋转一次或共鸣一次各计 1）。
 * - shortestPlans：BFS 找到的同长度最短解（同层同状态去重，不宣称穷举所有等价动作顺序）。
 *   每项为 { actions, finalMirrors, litLights }；actions 可直接交给会话回放。
 * - visitedStates：BFS 实际访问的去重状态数（不含目标态）。
 * - singlePulseSolutions：从全新状态出发，只共鸣一次就能成解的镜向组合。
 * - configurations：全部镜向组合各共鸣一次的穷举摘要。
 */
export function solvePuzzle(puzzle) {
  const mirrorIds = puzzle.mirrors.map((mirror) => mirror.id);
  const goalCount = puzzle.requiredOrder.length;
  const start = {
    mirrors: Object.fromEntries(puzzle.mirrors.map((mirror) => [mirror.id, mirror.initial])),
    litLights: [],
    actions: [],
  };
  const seen = new Set([stateKey(start.mirrors, start.litLights)]);
  let frontier = [start];
  let depth = 0;
  let minimalActions = null;
  const shortestPlans = [];

  while (frontier.length > 0) {
    const nextFrontier = [];
    const goalStates = [];

    for (const node of frontier) {
      const candidates = [];
      for (const mirrorId of mirrorIds) {
        candidates.push({
          mirrors: withRotation(node.mirrors, mirrorId),
          litLights: node.litLights,
          actions: [...node.actions, { type: 'rotate-mirror', mirrorId }],
        });
      }
      const result = resolveStrike(puzzle, node.mirrors, node.litLights);
      if (result.outcome === 'solved' || result.outcome === 'progress') {
        candidates.push({
          mirrors: { ...node.mirrors },
          litLights: [...result.litLights],
          actions: [...node.actions, { type: 'strike' }],
        });
      }

      for (const candidate of candidates) {
        if (candidate.litLights.length === goalCount) {
          goalStates.push(candidate);
          continue;
        }
        const key = stateKey(candidate.mirrors, candidate.litLights);
        if (seen.has(key)) continue;
        seen.add(key);
        nextFrontier.push(candidate);
      }
    }

    if (goalStates.length > 0) {
      minimalActions = depth + 1;
      for (const goal of goalStates) {
        shortestPlans.push({
          actions: goal.actions,
          finalMirrors: goal.mirrors,
          litLights: goal.litLights,
        });
      }
      break;
    }
    frontier = nextFrontier;
    depth += 1;
  }

  const configurations = enumerateMirrorConfigurations(puzzle);
  const singlePulseSolutions = configurations
    .filter((config) => config.outcome === 'solved')
    .map((config) => ({ mirrors: config.mirrors, outcome: config.outcome }));

  return {
    puzzleId: puzzle.id,
    solvable: minimalActions !== null,
    minimalActions,
    shortestPlans,
    visitedStates: seen.size,
    singlePulseSolutions,
    configurations,
  };
}
