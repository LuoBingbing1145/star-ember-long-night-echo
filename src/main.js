import { OverlayUI } from './ui/overlay.js';
import './ui/overlay.css';
import { Game } from './core/game.js';
import { VERSION } from './core/config.js';

/** 通过试建上下文检测 WebGL2；之后立即释放探针，不影响正式渲染器。 */
function probeWebGL2() {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return { ok: false, detail: '浏览器未能创建 WebGL2 上下文' };
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return { ok: true, detail: '' };
  } catch (error) {
    return { ok: false, detail: String(error && error.message ? error.message : error) };
  }
}

function boot() {
  window.__STAR_EMBER_ERRORS__ = [];
  window.addEventListener('error', (event) => {
    window.__STAR_EMBER_ERRORS__.push(String(event.message || event.error || 'unknown error'));
  });
  window.addEventListener('unhandledrejection', (event) => {
    window.__STAR_EMBER_ERRORS__.push(String(event.reason || 'unhandled rejection'));
  });

  const ui = new OverlayUI(document);
  ui.showBoot();

  const support = probeWebGL2();
  if (!support.ok) {
    ui.showFallback(support.detail);
    window.__STAR_EMBER__ = { version: VERSION, ready: false, reason: 'webgl2-unavailable' };
    return;
  }

  try {
    const canvas = document.getElementById('scene-canvas');
    if (!canvas) throw new Error('找不到渲染画布 #scene-canvas');
    const game = new Game({ canvas, ui });
    window.__STAR_EMBER__ = {
      version: VERSION,
      ready: true,
      game,
      snapshot: () => game.snapshot(),
      getWorldInfo: () => game.getWorldInfo(),
      teleport: (x, y, z, options) => game.teleport(x, y, z, options),
      setCameraAngles: (yaw, pitch) => game.setCameraAngles(yaw, pitch),
      debugInteract: (type, id) => game.debugInteract(type, id),
      startNew: () => game.startNew(),
      continueGame: () => game.continueGame(),
      pause: (reason) => game.pause(reason),
      resume: () => game.resume(),
    };
    ui.hideBoot();
  } catch (error) {
    console.error('[星烬] 初始化失败：', error);
    window.__STAR_EMBER__ = { version: VERSION, ready: false, reason: 'init-failed', error: String(error && error.stack ? error.stack : error) };
    ui.showBootError('初始化 3D 场景时遇到了问题。请刷新页面重试，或换用桌面版 Chrome / Edge。');
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();
