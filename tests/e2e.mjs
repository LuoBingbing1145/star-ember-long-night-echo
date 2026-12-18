// 端到端验收：真实 Edge（无头）+ 构建后的离线单文件 release/index.html。
// 覆盖：离线加载、菜单/HUD、真实键盘移动/跳跃/滑翔/整条路线、检查点、手动回站、
// 失焦暂停与继续、坠落恢复、相机防穿模、窗口缩放、存档刷新继续/从头开始、WebGL2 降级与坏存档容错。
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCREENSHOTS = resolve(ROOT, 'test-results/screenshots');
mkdirSync(SCREENSHOTS, { recursive: true });
const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].filter(Boolean);
const executablePath = EDGE_CANDIDATES.find((p) => existsSync(p));
if (!executablePath) {
  console.error('找不到 Edge/Chrome 可执行文件；可用 EDGE_PATH 指定。');
  process.exit(2);
}
const urlArg = process.argv.find((a) => a.startsWith('--url='));
const URL = urlArg ? urlArg.slice(6) : (process.env.E2E_URL || pathToFileURL(resolve(ROOT, 'release/index.html')).href);
const launchArgs = ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--mute-audio'];
const results = [];
const notes = {};
const startTime = Date.now();

function expect(cond, message) {
  if (!cond) throw new Error('断言失败：' + message);
}
function near(a, b, eps, label) {
  expect(Math.abs(a - b) <= eps, label + ' 期望 ' + b + ' ± ' + eps + '，实际 ' + a);
}
function wrapDiff(a, b) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}
function summarize(s) {
  if (!s) return 'null';
  return JSON.stringify({
    state: s.state, screen: s.screen, checkpointId: s.checkpointId, visited: s.visited, completed: s.completed,
    pos: s.player.position, vel: s.player.velocity, grounded: s.player.grounded, gliding: s.player.gliding,
    respawnCount: s.respawnCount, fallCount: s.fallCount,
    camera: { yaw: +s.camera.yaw.toFixed(3), pitch: +s.camera.pitch.toFixed(3), distance: +s.camera.distance.toFixed(2), occluded: s.camera.occluded, insideSolid: s.camera.insideSolid },
    avatar: { wingAmount: +s.avatar.wingAmount.toFixed(2), visibility: +s.avatar.visibility.toFixed(2) },
  });
}

async function main() {
  console.log('E2E 目标：' + URL);
  console.log('浏览器：' + executablePath);
  const browser = await chromium.launch({ executablePath, headless: true, args: launchArgs });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, locale: 'zh-CN' });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('request', (req) => { const u = req.url(); if (/^https?:/i.test(u)) externalRequests.push(u); });

  const snap = () => page.evaluate(() => window.__STAR_EMBER__?.snapshot?.());
  const evaluate = (fn, arg) => page.evaluate(fn, arg);
  const sleep = (ms) => page.waitForTimeout(ms);
  async function shot(name) {
    try { await page.screenshot({ path: resolve(SCREENSHOTS, name + '.png') }); } catch (e) { console.log('  （截图失败：' + e.message + '）'); }
  }
  async function waitReady(p = page) {
    await p.waitForFunction(() => window.__STAR_EMBER__ && window.__STAR_EMBER__.ready === true, null, { timeout: 25000 });
  }
  async function waitFor(pred, { timeout = 5000, interval = 20, label = '条件' } = {}) {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < timeout) {
      last = await snap();
      if (last && pred(last)) return last;
      await sleep(interval);
    }
    throw new Error('等待超时：' + label + '。最后状态：' + summarize(last));
  }
  const held = new Set();
  async function down(key) { if (!held.has(key)) { await page.keyboard.down(key); held.add(key); } }
  async function up(key) { if (held.has(key)) { await page.keyboard.up(key); held.delete(key); } }
  async function releaseAll() {
    for (const k of [...held]) { try { await page.keyboard.up(k); } catch { /* 忽略 */ } held.delete(k); }
  }
  let stepNo = 0;
  async function step(name, fn) {
    stepNo += 1;
    const label = String(stepNo).padStart(2, '0') + ' ' + name;
    const t0 = Date.now();
    try {
      await fn();
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('✔ ' + label + ' (' + (Date.now() - t0) + 'ms)');
    } catch (error) {
      results.push({ name, ok: false, ms: Date.now() - t0, error: String(error && error.message || error) });
      console.log('✖ ' + label + '\n  ' + (error && error.message || error));
      throw error;
    }
  }

  let mainFailed = false;
  try {
    await step('离线单文件加载：主菜单可见、无外部请求、无控制台错误', async () => {
      await page.goto(URL, { waitUntil: 'load' });
      await waitReady();
      const menu = await waitFor((s) => s.state === 'menu' && s.screen === 'menu' && s.render.frames >= 4, { timeout: 12000, label: '主菜单就绪并出帧' });
      expect(await page.locator('#screen-menu').isVisible(), '主菜单应可见');
      expect(await page.locator('#boot-screen').isHidden(), '启动画面应已隐藏');
      expect((await page.locator('#btn-start').innerText()).includes('开始旅程'), '首次进入应为“开始旅程”');
      expect(!(await page.locator('#btn-continue').isVisible()), '无存档时“继续”按钮应隐藏');
      expect(externalRequests.length === 0, '不应产生任何 http(s) 请求，实际：' + JSON.stringify(externalRequests));
      expect(consoleErrors.length === 0, '控制台不应有 error：' + JSON.stringify(consoleErrors));
      expect(pageErrors.length === 0, '页面不应有未捕获异常：' + JSON.stringify(pageErrors));
      expect(menu.render.width === 1280 && menu.render.height === 720, '初始画布应为 1280×720');
      notes.firstScreen = menu.screen;
      notes.initialRender = menu.render;
      await sleep(250);
      await shot('01-menu');
    });

    await step('点击“开始旅程”：真实指针锁定、HUD、初始存档与光羽', async () => {
      await page.locator('#btn-start').click();
      const s = await waitFor((x) => x.state === 'playing' && x.screen === 'playing', { timeout: 6000, label: '进入游玩状态' });
      await waitFor((x) => x.render.frames > s.render.frames + 2, { timeout: 5000, label: '游玩循环持续出帧' });
      expect(await page.locator('#hud').isVisible(), 'HUD 应可见');
      expect(/初火台/.test(await page.locator('#hud-station').innerText()), 'HUD 应显示初火台');
      expect((await page.locator('#hud-goal').innerText()).includes('风蚀阶'), 'HUD 目标应提示风蚀阶');
      expect((await page.locator('.feather.active').count()) === 3, '应有 3 枚激活的光羽');
      expect(/3\s*\/\s*3/.test(await page.locator('#hud-feathers').getAttribute('aria-label')), '光羽应有 3 / 3 无障碍标签');
      const savedRaw = await evaluate(() => localStorage.getItem('star-ember-save-v1'));
      expect(savedRaw, '开始后应写入初始存档');
      const saved = JSON.parse(savedRaw);
      expect(saved.version === 1 && saved.checkpointId === 'ember' && saved.visited.includes('ember'), '初始存档应为 ember 检查点');
      near(s.player.position.x, 0, 0.02, '出生 x'); near(s.player.position.y, 0, 0.02, '出生 y'); near(s.player.position.z, 7.9, 0.02, '出生 z');
      notes.pointerLockedOnStart = s.input.pointerLocked;
      notes.initialSpawn = s.player.position;
      await sleep(300);
      await shot('02-playing-start');
    });

    await step('真实键盘 W 前进：相机相对移动、平滑加速、不偏离平台', async () => {
      const before = await snap();
      await down('w');
      await sleep(650);
      await up('w');
      await sleep(280);
      const after = await snap();
      expect(after.player.position.z < before.player.position.z - 2.0, 'W 应使角色沿 -Z 明显前进：' + JSON.stringify(after.player.position));
      expect(Math.abs(after.player.position.x - before.player.position.x) < 0.4, '直行不应明显横向漂移');
      near(after.player.position.y, 0, 0.03, '前进后仍站在初火台');
      expect(after.player.grounded, '前进后应接地');
      expect(Math.abs(after.player.velocity.z) < 0.15, '松开后应迅速停下');
      near(after.camera.target.z, after.player.position.z, 0.05, '相机目标应跟随角色 z');
      notes.afterMove = after.player.position;
    });

    await step('真实空格短跳（可变跳高）：离地、达到高度、落地回稳', async () => {
      const before = await snap();
      expect(before.player.grounded, '起跳前应接地');
      await down('Space');
      await sleep(170);
      const mid = await snap();
      expect(!mid.player.grounded, '按下空格后应离地');
      expect(mid.player.position.y > 0.3, '上升阶段应明显离地，y=' + mid.player.position.y);
      await up('Space');
      let peak = mid.player.position.y;
      let landed = null;
      const t0 = Date.now();
      while (Date.now() - t0 < 3500) {
        const s = await snap();
        peak = Math.max(peak, s.player.position.y);
        if (s.player.grounded && s.player.position.y < 0.2 && Date.now() - t0 > 150) { landed = s; break; }
        await sleep(20);
      }
      expect(landed, '跳跃后应重新落地');
      expect(peak > 0.65 && peak < 1.75, '短跳峰值应在合理范围（可变跳高），实际 ' + peak.toFixed(2));
      near(landed.player.position.y, 0, 0.02, '落回初火台面');
      notes.tapJumpPeak = Number(peak.toFixed(2));
    });

    await step('鼠标环视：pointer lock 或右键拖动后备能改变相机 yaw，且被钳制在俯仰范围', async () => {
      const before = await snap();
      if (before.input.pointerLocked) {
        await page.mouse.move(640, 360);
        await page.mouse.move(720, 380, { steps: 6 });
      } else {
        await page.mouse.move(640, 360);
        await page.mouse.down({ button: 'right' });
        await page.mouse.move(720, 380, { steps: 6 });
        await page.mouse.up({ button: 'right' });
      }
      await sleep(150);
      let after = await snap();
      let delta = wrapDiff(after.camera.yaw, before.camera.yaw);
      let route = before.input.pointerLocked ? 'pointer-lock' : 'right-drag';
      if (Math.abs(delta) < 0.004) {
        // 无头环境偶尔不把 CDP 鼠标位移折算为 movementX；直接向 window 派发带 movementX 的 mousemove 以验证事件处理。
        await evaluate(() => window.dispatchEvent(new MouseEvent('mousemove', { movementX: 90, movementY: 18, bubbles: true })));
        await sleep(120);
        after = await snap();
        delta = wrapDiff(after.camera.yaw, before.camera.yaw);
        route += '+synthetic-mousemove';
      }
      expect(Math.abs(delta) > 0.004, '环视应改变相机 yaw，delta=' + delta);
      const changedPitch = Math.abs(after.camera.pitch - before.camera.pitch) > 0.0005;
      expect(changedPitch, '环视应能改变 pitch');
      // 通过调试接口超限设置，验证 pitch 被钳制。
      await evaluate(() => window.__STAR_EMBER__.setCameraAngles(0, 99));
      let clamped = await snap();
      expect(clamped.camera.pitch <= 1.081 && clamped.camera.pitch >= -0.161, 'pitch 应被钳制在设定范围');
      await evaluate(() => window.__STAR_EMBER__.setCameraAngles(0, -99));
      clamped = await snap();
      expect(clamped.camera.pitch <= 1.081 && clamped.camera.pitch >= -0.161, 'pitch 下限应被钳制');
      await evaluate(() => window.__STAR_EMBER__.setCameraAngles(0, 0.30));
      await sleep(180);
      notes.lookRoute = route;
      notes.yawDelta = Number(delta.toFixed(3));
    });

    await step('真实键盘 R：淡出并回到初火台检查点，收集进度与存档不回退', async () => {
      const before = await snap();
      await page.keyboard.press('r');
      const respawning = await waitFor((s) => s.state === 'respawning', { timeout: 1200, label: '进入回站淡出' });
      await waitFor((s) => s.state === 'respawning' && s.respawn && s.respawn.teleported === true, { timeout: 1800, label: '淡出到黑幕并完成传送' });
      const faded = await evaluate(() => Number(getComputedStyle(document.getElementById('fade')).opacity));
      expect(faded > 0.85, '淡出遮罩应到达深处再传送，实际 opacity=' + faded);
      await waitFor((s) => s.state === 'playing' && s.respawnCount === before.respawnCount + 1, { timeout: 4500, label: '回站完成' });
      const after = await snap();
      near(after.player.position.x, 0, 0.05, '回站 x'); near(after.player.position.y, 0, 0.05, '回站 y'); near(after.player.position.z, 7.9, 0.05, '回站 z');
      expect(after.player.grounded, '回站后应落地');
      expect(after.checkpointId === 'ember', '仍为初火台检查点');
      expect(after.visited.includes('ember'), '已访问光站应保留');
      expect(['respawning', 'playing'].includes(respawning.state), '淡出状态应正常');
      notes.fadeObserved = Number.isFinite(faded) ? faded : null;
      await sleep(200);
      // 回到初始点后重新把镜头摆正，为整条路线做准备。
      await evaluate(() => window.__STAR_EMBER__.setCameraAngles(0, 0.30));
      await sleep(200);
    });

    await step('真实键盘走通白盒路线 A：初火台 → 风蚀阶 → 听风梁 → 断云桥 → 回风台（激活检查点）', async () => {
      // 1) 初火台 → 风蚀阶（+0.9m，1.2m 间隙）
      await down('w');
      await waitFor((s) => s.player.position.z <= 3.6, { timeout: 2500, label: '跑到第一跳起跳点 z<=3.6' });
      await down('Space'); await sleep(420); await up('Space');
      let landed = await waitFor((s) => s.player.grounded && Math.abs(s.player.position.y - 0.9) < 0.04 && s.player.position.z < 0.9 && s.player.position.z > -3.2, { timeout: 3000, label: '落到风蚀阶' });
      await up('w'); await sleep(240);
      notes.landingLedge = landed.player.position;
      console.log('   · 风蚀阶落点 ' + JSON.stringify(landed.player.position));

      // 2) 在风蚀阶左移到听风梁的 x 通道（约 -1.6），再跳过 0.7m 间隙
      await down('a');
      await waitFor((s) => s.player.position.x <= -1.55, { timeout: 2200, label: '风蚀阶上左移到 x<=-1.55' });
      await up('a'); await sleep(260);
      const alignedLedge = await snap();
      expect(alignedLedge.player.grounded && Math.abs(alignedLedge.player.position.y - 0.9) < 0.05, '横向调整后仍应站在风蚀阶：' + summarize(alignedLedge));
      await down('w');
      await waitFor((s) => s.player.position.z <= -2.55, { timeout: 2200, label: '跑到风蚀阶前缘 z<=-2.55' });
      await down('Space'); await sleep(360); await up('Space');
      landed = await waitFor((s) => s.player.grounded && Math.abs(s.player.position.y - 1.1) < 0.05 && s.player.position.z < -3.8, { timeout: 3000, label: '落到听风梁' });
      await up('w'); await sleep(220);
      notes.landingBeam = landed.player.position;
      console.log('   · 听风梁落点 ' + JSON.stringify(landed.player.position));
      expect(Math.abs(landed.player.position.x + 1.6) < 0.85, '应落在听风梁宽度范围内，实际 x=' + landed.player.position.x);

      // 3) 听风梁上右移到断云桥 x 通道（约 -1.1），跳过 1.5m 间隙与 0.2m 高差
      await down('d');
      await waitFor((s) => s.player.position.x >= -1.2, { timeout: 2000, label: '听风梁上右移到 x>=-1.2' });
      await up('d'); await sleep(200);
      const alignedBeam = await snap();
      expect(alignedBeam.player.grounded && Math.abs(alignedBeam.player.position.y - 1.1) < 0.05, '右移后仍应站在听风梁：' + summarize(alignedBeam));
      await down('w');
      await waitFor((s) => s.player.position.z <= -7.0, { timeout: 2000, label: '跑到听风梁前缘 z<=-7.0' });
      await down('Space'); await sleep(390); await up('Space');
      landed = await waitFor((s) => s.player.grounded && Math.abs(s.player.position.y - 1.3) < 0.05 && s.player.position.z < -9.25, { timeout: 3000, label: '落到断云桥' });
      await up('w'); await sleep(180);
      notes.landingBridge = landed.player.position;
      console.log('   · 断云桥落点 ' + JSON.stringify(landed.player.position));

      // 4) 穿过断云桥与回风台，触碰回风台光站
      await down('w');
      const arrived = await waitFor((s) => s.checkpointId === 'return' && s.visited.includes('return'), { timeout: 4000, label: '触碰回风台光站' });
      await up('w'); await sleep(300);
      expect(arrived.state === 'playing', '触达光站时应仍在游玩');
      const after = await snap();
      expect(after.checkpointId === 'return' && after.checkpointName === '回风台', '检查点应更新为回风台');
      expect(after.visited.includes('ember') && after.visited.includes('return'), '已访问光站应包含初火台与回风台');
      expect(after.checkpointId === 'return' && Math.abs(after.player.position.y - 1.3) < 0.08, '应站在回风台面');
      expect(/回风台/.test(await page.locator('#hud-station').innerText()), 'HUD 光站名应更新为回风台');
      expect(after.save.hasSaved && after.save.failed === false, '到站应自动保存成功');
      const saved = JSON.parse(await evaluate(() => localStorage.getItem('star-ember-save-v1')));
      expect(saved.checkpointId === 'return' && saved.visited.includes('return'), 'localStorage 应写入 return 检查点');
      const toastText = await page.locator('#toast').innerText();
      expect(/回风台|光站/.test(toastText), '到站应有文字提示，实际："' + toastText + '"');
      notes.returnStation = after.player.position;
      await sleep(200);
      await shot('03-return-station');
    });

    await step('真实键盘路线 B：回风台 → 浮石一 → 浮石二（两次高差跳）', async () => {
      // 当前在回风台 y=1.3、光站附近（x 约为 -1，z 约 -16.x）
      // 1) 左移对齐浮石一（x=-2.1）
      await down('a');
      await waitFor((s) => s.player.position.x <= -2.0, { timeout: 2200, label: '回风台左移到 x<=-2.0' });
      await up('a'); await sleep(280);
      let s = await snap();
      expect(s.player.grounded && Math.abs(s.player.position.y - 1.3) < 0.06, '左移后仍应站在回风台：' + summarize(s));
      // 2) 助跑并起跳到浮石一（+0.7m，gap 0.7m）
      await down('w');
      await waitFor((t) => t.player.position.z <= -17.35, { timeout: 2400, label: '助跑到 z<=-17.35' });
      await down('Space'); await sleep(400); await up('Space');
      let landed = await waitFor((t) => t.player.grounded && Math.abs(t.player.position.y - 2.0) < 0.05 && t.player.position.z < -19.85, { timeout: 3200, label: '落到浮石一' });
      await up('w'); await sleep(220);
      notes.landingHop1 = landed.player.position;
      console.log('   · 浮石一落点 ' + JSON.stringify(landed.player.position));
      // 3) 右前斜向跳上浮石二（+1.0m，x 通道右移，z 间隙 0.5m）
      await down('w'); await down('d');
      await waitFor((t) => t.player.position.z <= -21.8, { timeout: 2200, label: '斜向助跑到 z<=-21.8' });
      await down('Space'); await sleep(480); await up('Space');
      landed = await waitFor((t) => t.player.grounded && Math.abs(t.player.position.y - 3.0) < 0.05 && t.player.position.z < -23.0, { timeout: 3200, label: '落到浮石二' });
      await up('w'); await up('d'); await sleep(260);
      notes.landingHop2 = landed.player.position;
      console.log('   · 浮石二落点 ' + JSON.stringify(landed.player.position));
      expect(landed.player.position.x > -0.6 && landed.player.position.x < 2.2, '应落在浮石二 x 范围内，实际 x=' + landed.player.position.x);
      const after = await snap();
      expect(after.hints.glideShown === true, '落到浮石二后应触发一次滑翔提示');
    });

    await step('真实键盘路线 C：浮石二起跳并按住空格滑翔，展开光翼越过 7.2m 断口落到望风台', async () => {
      // 走到起跳线前；全程按住 W，起跳后持续按住 Space（到顶点自动展开光翼）。
      await down('w');
      await waitFor((s) => s.player.position.z <= -25.0, { timeout: 2200, label: '走到浮石二起跳线 z<=-25.0' });
      // 为了在 README 里留下「真正在空中」的截图：页面内 rAF 监视到滑翔中段时立即停表冻结这一帧。
      // 这只影响截图时机（冻结后由下方轮询恢复循环），不改变物理、状态或输入。
      await evaluate(() => {
        const api = window.__STAR_EMBER__;
        window.__glideFreezeSnapshot = null;
        const watch = () => {
          if (window.__glideFreezeSnapshot) return;
          const s = api.snapshot();
          if (s.player.gliding && s.avatar.wingAmount > 0.9 && s.player.position.z < -29.0) {
            window.__glideFreezeSnapshot = s;
            api.game._stopLoop();
            return;
          }
          requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
      });
      await down('Space');
      let sawGliding = false;
      let maxWing = 0;
      let glideShotTaken = false;
      let landed = null;
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        const s = await snap();
        if (s.player.gliding) sawGliding = true;
        maxWing = Math.max(maxWing, s.avatar.wingAmount);
        if (!glideShotTaken && await evaluate(() => Boolean(window.__glideFreezeSnapshot))) {
          glideShotTaken = true;
          const frozen = await evaluate(() => window.__glideFreezeSnapshot);
          maxWing = Math.max(maxWing, frozen.avatar.wingAmount);
          sawGliding = true;
          notes.glideFreeze = { z: Number(frozen.player.position.z.toFixed(2)), y: Number(frozen.player.position.y.toFixed(2)), wing: Number(frozen.avatar.wingAmount.toFixed(2)) };
          await sleep(60);
          await shot('glide-wings');
          await evaluate(() => window.__STAR_EMBER__.game._startLoop());
        }
        if (s.player.grounded && Math.abs(s.player.position.y - 1.6) < 0.07 && s.player.position.z < -30) { landed = s; break; }
        await sleep(18);
      }
      expect(glideShotTaken, '应捕获到滑翔中段用于验收截图的冻结帧');
      await up('Space'); await up('w');
      expect(landed, '滑翔后应落在望风台：' + summarize(await snap()));
      expect(sawGliding, '空中应观察到滑翔状态');
      expect(maxWing > 0.6, '滑翔应展开光翼（观察到最大展开量 ' + maxWing.toFixed(2) + '）');
      notes.glide = { sawGliding, maxWing: Number(maxWing.toFixed(2)), landing: landed.player.position };
      console.log('   · 望风台落点 ' + JSON.stringify(landed.player.position) + '，最大光翼展开 ' + maxWing.toFixed(2));
      await sleep(500);
      const after = await snap();
      expect(after.avatar.wingAmount < 0.25, '落地后光翼应收回');
      // 若落点还未进入光站触发半径，向前走到光站。
      if (after.checkpointId !== 'lookout') {
        await down('w');
        await waitFor((s) => s.checkpointId === 'lookout' && s.completed === true, { timeout: 2500, label: '走入望风台光站范围' });
        await up('w');
        await sleep(260);
      }
      const done = await snap();
      expect(done.checkpointId === 'lookout' && done.checkpointName === '望风台', '检查点应更新为望风台');
      expect(done.completed === true, '首次到达望风台应标记白盒路线走通');
      expect(['ember', 'return', 'lookout'].every((id) => done.visited.includes(id)), '已访问光站应为三座');
      expect(/望风台/.test(await page.locator('#hud-station').innerText()), 'HUD 光站名应为望风台');
      expect((await page.locator('#hud-goal').innerText()).includes('走通'), 'HUD 目标应显示白盒路线走通');
      const saved = JSON.parse(await evaluate(() => localStorage.getItem('star-ember-save-v1')));
      expect(saved.checkpointId === 'lookout' && saved.completed === true && saved.visited.length === 3, '到终点应保存完成状态');
      const toastText = await page.locator('#toast').innerText();
      expect(/走通|光站已点亮/.test(toastText), '终点应有清晰文字反馈，实际："' + toastText + '"');
      notes.finish = { checkpointId: done.checkpointId, completed: done.completed, position: done.player.position, toast: toastText };
      await sleep(200);
      await shot('04-lookout-complete');
    });

    await step('望风台按 R：回站到望风台检查点，完成与收集进度不回退', async () => {
      const before = await snap();
      await page.keyboard.press('r');
      await waitFor((s) => s.state === 'respawning', { timeout: 1200, label: '回站淡出' });
      const after = await waitFor((s) => s.state === 'playing' && s.respawnCount === before.respawnCount + 1, { timeout: 4500, label: '回站完成' });
      near(after.player.position.x, 0, 0.06, '望风台重生 x'); near(after.player.position.y, 1.6, 0.06, '望风台重生 y'); near(after.player.position.z, -34.2, 0.06, '望风台重生 z');
      expect(after.player.grounded, '重生后应站在光站平台');
      expect(after.checkpointId === 'lookout' && after.completed === true && after.visited.length === 3, '完成与访问记录不应回退');
      notes.afterR = after.player.position;
    });

    await step('窗口失焦自动暂停并停止渲染；点击继续恢复循环', async () => {
      const before = await snap();
      await evaluate(() => window.dispatchEvent(new Event('blur')));
      const paused = await waitFor((s) => s.state === 'paused' && s.screen === 'pause' && s.render.loopRunning === false, { timeout: 2000, label: '失焦触发暂停并停表' });
      expect(await page.locator('#screen-pause').isVisible(), '暂停面板应可见');
      const reasonText = await page.locator('#pause-reason').innerText();
      expect(reasonText.length > 3, '暂停原因应有可读文字');
      expect((await page.locator('#btn-return').innerText()).includes('望风台'), '暂停面板的回站按钮应带最近光站名称');
      const frozen = (await snap()).render.frames;
      await sleep(360);
      const still = await snap();
      expect(still.render.frames === frozen, '暂停期间不应继续渲染（frames 应冻结）');
      expect(still.render.loopRunning === false, '暂停时 rAF 循环应停止');
      await shot('05-paused');
      await page.locator('#btn-resume').click();
      const resumed = await waitFor((s) => s.state === 'playing' && s.screen === 'playing' && s.render.loopRunning === true, { timeout: 3000, label: '点击继续恢复游玩' });
      await sleep(260);
      const forward = await snap();
      expect(forward.render.frames > frozen, '恢复后应继续出帧');
      expect(await page.locator('#hud').isVisible(), '恢复后应显示 HUD');
      notes.pausedAtFrames = frozen;
      notes.pauseReason = reasonText;
    });

    await step('暂停面板“回到最近光站”：跳转到屏外按钮也能回到望风台', async () => {
      const before = await snap();
      await evaluate(() => window.dispatchEvent(new Event('blur')));
      await waitFor((s) => s.state === 'paused', { timeout: 2000, label: '再次暂停' });
      await page.locator('#btn-return').click();
      const after = await waitFor((s) => s.state === 'playing' && s.respawnCount === before.respawnCount + 1, { timeout: 4500, label: '按钮回站完成并回到游玩' });
      near(after.player.position.z, -34.2, 0.08, '按钮回站 z'); near(after.player.position.y, 1.6, 0.08, '按钮回站 y');
      expect(after.checkpointId === 'lookout' && after.completed === true, '按钮回站不应清除进度');
    });

    await step('从望风台走入虚空：淡出后自动回到最近光站，不扣完成进度', async () => {
      const before = await snap();
      expect(before.player.position.z > -35, '应从望风台重生点出发');
      // 相机 yaw=0 时 S 朝 +Z（平台后缘）。
      await down('s');
      await waitFor((s) => s.state === 'respawning' || s.player.position.y < 0.8, { timeout: 3500, label: '走出平台并坠落' });
      await up('s');
      const after = await waitFor((s) => s.state === 'playing' && s.respawnCount === before.respawnCount + 1, { timeout: 5000, label: '坠落后恢复完成' });
      expect(after.fallCount === before.fallCount + 1, 'fallCount 应增加 1，实际 ' + after.fallCount + ' vs ' + before.fallCount);
      near(after.player.position.x, 0, 0.08, '坠落恢复 x'); near(after.player.position.y, 1.6, 0.08, '坠落恢复 y'); near(after.player.position.z, -34.2, 0.08, '坠落恢复 z');
      expect(after.checkpointId === 'lookout' && after.completed === true && after.visited.length === 3, '坠落后进度不应回退');
      notes.fall = { respawns: after.respawnCount, falls: after.fallCount };
    });

    await step('相机防穿模：靠近石柱并转向墙侧时收缩、角色保持可见并淡出；离开遮挡后平滑恢复', async () => {
      const info = await evaluate(() => window.__STAR_EMBER__.getWorldInfo());
      const anchor = { x: 1.2, y: 1.3, z: -17.3 };
      const ok = await evaluate(({ x, y, z }) => window.__STAR_EMBER__.teleport(x, y, z, { yaw: Math.PI / 2, pitch: 0.2 }), anchor);
      expect(ok === true, 'teleport 调试钩子应在游玩状态可用');
      await sleep(220);
      const occluded = await waitFor((s) => s.camera.occluded && s.camera.distance < 2.0 && s.player.grounded, { timeout: 1800, label: '相机被听风柱·东压缩' });
      expect(occluded.camera.insideSolid === false, '收缩后的相机不应位于任何实体碰撞盒内部');
      expect(occluded.camera.distance < occluded.camera.desired - 1.5, '相机距离应明显小于期望 6m，实际 ' + occluded.camera.distance);
      expect(occluded.avatar.visibility < 0.95, '相机压近时角色应进入半透明淡出，visibility=' + occluded.avatar.visibility);
      expect(occluded.avatar.occludersHidden === true, '相机贴身时斗篷/兜帽等大件遮挡应自动隐藏，保留围巾、胸火与四肢');
      const cp = occluded.camera.position;
      const insideRaw = info.boxes.some((b) => cp.x > b.minX + 1e-4 && cp.x < b.maxX - 1e-4 && cp.y > b.minY + 1e-4 && cp.y < b.maxY - 1e-4 && cp.z > b.minZ + 1e-4 && cp.z < b.maxZ - 1e-4);
      expect(!insideRaw, '独立几何复核：相机不在任何碰撞盒内部 ' + JSON.stringify(cp));
      expect(occluded.camera.paddingHit !== null && occluded.camera.distance < occluded.camera.paddingHit, '收缩距离应小于扩张盒命中距离（未穿入安全球壳）');
      const pillar = info.course.pillars.find((p) => p.id === 'pillar-east');
      expect(pillar && cp.x < pillar.x - pillar.w / 2 + 1e-6, '相机应停在听风柱西面之外');
      notes.cameraOcclusion = { distance: Number(occluded.camera.distance.toFixed(3)), hit: Number(occluded.camera.paddingHit.toFixed(3)), avatarVisibility: Number(occluded.avatar.visibility.toFixed(2)), cameraPosition: cp };
      await sleep(120);
      await shot('06-camera-occlusion');
      // 转向开阔侧（-X），相机应平滑拉回完整距离。
      await evaluate(() => window.__STAR_EMBER__.setCameraAngles(-Math.PI / 2, 0.24));
      const open = await waitFor((s) => !s.camera.occluded && s.camera.distance > 5.6 && s.avatar.visibility > 0.95 && s.avatar.occludersHidden === false, { timeout: 2500, label: '转向开阔侧后相机恢复且角色大件重新出现' });
      expect(open.camera.insideSolid === false, '恢复后的相机仍不应在实体内部');
      // 此时玩家位于回风台光站触发圈内：最近光站应被更新为 return，但完成记录保留。
      expect(open.visited.length === 3 && open.completed === true, '回到回风台后仍保留已访问光站与完成记录');
      expect(open.checkpointId === 'return', '传送点处于回风台光站范围内，最近光站应为 return');
      notes.checkpointAfterCameraTest = open.checkpointId;
      await sleep(180);
    });

    await step('暂停状态下缩放窗口：画布与相机适配新视口，恢复后不丢输入', async () => {
      await evaluate(() => window.dispatchEvent(new Event('blur')));
      await waitFor((s) => s.state === 'paused', { timeout: 2000, label: '缩放前暂停' });
      await page.setViewportSize({ width: 1000, height: 640 });
      await sleep(280);
      const small = await snap();
      expect(small.render.cssWidth === 1000 && small.render.cssHeight === 640, 'CSS 视口应更新为 1000×640：' + JSON.stringify(small.render));
      expect(small.render.width === Math.round(1000 * small.render.pixelRatio) && small.render.height === Math.round(640 * small.render.pixelRatio), '画布像素尺寸应随视口与像素比更新');
      const aspect = await evaluate(() => window.__STAR_EMBER__.game.camera.aspect);
      near(aspect, 1000 / 640, 1e-3, '相机宽高比');
      await page.setViewportSize({ width: 1280, height: 720 });
      await sleep(280);
      const big = await snap();
      expect(big.render.cssWidth === 1280 && big.render.cssHeight === 720, '视口应恢复为 1280×720');
      await page.locator('#btn-resume').click();
      await waitFor((s) => s.state === 'playing' && s.render.loopRunning === true, { timeout: 3000, label: '缩放后继续游戏' });
      notes.resize = { small: small.render, aspect };
    });

    await step('刷新页面：主菜单显示“继续旅程 · 回风台”，继续后恢复检查点、三座访问站与完成标记', async () => {
      await releaseAll();
      await page.reload({ waitUntil: 'load' });
      await waitReady();
      const menu = await waitFor((s) => s.state === 'menu' && s.screen === 'menu', { timeout: 8000, label: '刷新后回到主菜单' });
      expect(await page.locator('#btn-continue').isVisible(), '有存档时“继续”按钮应可见');
      expect((await page.locator('#btn-continue').innerText()).includes('回风台'), '继续按钮应显示最近光站回风台');
      expect((await page.locator('#btn-start').innerText()).includes('从头开始'), '有存档时开始按钮应变为“从头开始”');
      expect(/走通/.test(await page.locator('#menu-save-hint').innerText()), '菜单应提示白盒路线已走通');
      expect(menu.checkpointId === 'return' && menu.completed === true && menu.visited.length === 3, '刷新后的内存存档应已恢复保存的元数据');
      await shot('07-menu-continue');
      await page.locator('#btn-continue').click();
      const cont = await waitFor((s) => s.state === 'playing' && s.screen === 'playing', { timeout: 5000, label: '点击继续进入游戏' });
      near(cont.player.position.x, 0, 0.08, '继续 x'); near(cont.player.position.y, 1.3, 0.08, '继续 y'); near(cont.player.position.z, -14.8, 0.08, '继续 z');
      expect(cont.checkpointId === 'return' && cont.completed === true, '继续游戏应恢复 return 检查点与完成标记');
      expect(['ember', 'return', 'lookout'].every((id) => cont.visited.includes(id)), '继续游戏应保留三座已访问光站');
      expect(/回风台/.test(await page.locator('#hud-station').innerText()), '继续后 HUD 应显示回风台');
      expect((await page.locator('#hud-goal').innerText()).includes('望风台'), '继续后目标应为前往望风台');
      await sleep(260);
      await shot('08-continue-from-return');
      notes.continue = { checkpointId: cont.checkpointId, position: cont.player.position };
    });

    await step('从头开始：清空旧进度，仅保留初火台，重新开始且覆盖存档', async () => {
      await releaseAll();
      await page.reload({ waitUntil: 'load' });
      await waitReady();
      await waitFor((s) => s.state === 'menu' && s.screen === 'menu', { timeout: 8000, label: '再次回到主菜单' });
      await page.locator('#btn-start').click();
      const fresh = await waitFor((s) => s.state === 'playing' && s.screen === 'playing', { timeout: 5000, label: '从头开始进入游玩' });
      near(fresh.player.position.z, 7.9, 0.08, '新游戏出生 z'); near(fresh.player.position.y, 0, 0.08, '新游戏出生 y');
      expect(fresh.checkpointId === 'ember' && fresh.completed === false, '新游戏应重置到初火台、完成标记为假');
      expect(fresh.visited.length === 1 && fresh.visited[0] === 'ember', '新游戏只应保留初火台，实际 ' + JSON.stringify(fresh.visited));
      const saved = JSON.parse(await evaluate(() => localStorage.getItem('star-ember-save-v1')));
      expect(saved.checkpointId === 'ember' && saved.completed === false && saved.visited.length === 1, '新游戏应覆盖旧存档');
      notes.newGameReset = true;
    });

    await step('性能基线：1280×720 无头 Edge 下采样游玩帧率', async () => {
      const a = await snap();
      const t0 = Date.now();
      await sleep(1600);
      const b = await snap();
      const seconds = (Date.now() - t0) / 1000;
      const measured = (b.render.frames - a.render.frames) / seconds;
      notes.performance = { measuredFps: Number(measured.toFixed(1)), smoothedFps: b.render.fps, triangles: b.render.triangles, drawCalls: b.render.drawCalls, viewport: '1280×720', environment: 'Edge headless / 本机 WebGL', scope: '单次 M1 白盒采样，不等同于 1080p 高画质 M5 验收' };
      expect(b.state === 'playing', '性能采样期间应保持游玩状态，实际 ' + b.state);
      expect(measured > 20, '无头渲染下应保持可玩帧率，实测 ' + measured.toFixed(1));
      console.log('   · 实测帧率 ' + measured.toFixed(1) + ' fps，drawCalls=' + b.render.drawCalls + '，triangles=' + b.render.triangles);
    });

    await step('指针锁定释放 / Esc 路径：从游玩进入暂停，暂停面板可见', async () => {
      // 这一步在真实硬件上由浏览器释放 pointer lock 触发；无头环境若锁定仍在，浏览器也可能直接派发 Esc。
      // 为了不依赖浏览器实现差异，这里用后退键与 Esc 验证至少一种路径：先主动失焦退出锁定，再点击继续，然后按 Esc。
      const s = await snap();
      if (!s.input.pointerLocked) {
        await page.keyboard.press('Escape');
        await waitFor((x) => x.state === 'paused' || x.state === 'playing', { timeout: 2000, label: 'Esc 后状态' });
        const after = await snap();
        if (after.state === 'paused') {
          expect(await page.locator('#screen-pause').isVisible(), 'Esc 应显示暂停面板');
          await page.locator('#btn-resume').click();
          await waitFor((x) => x.state === 'playing' && x.screen === 'playing', { timeout: 3000, label: 'Esc 暂停后继续' });
          notes.escapePause = 'keyboard';
          return;
        }
      }
      // pointer lock 激活时，以失焦暂停并继续后，再验证跨过 Esc：直接通过内部 exitPointerLock 触发 pointerlockchange 暂停路径。
      await evaluate(() => window.dispatchEvent(new Event('blur')));
      await waitFor((x) => x.state === 'paused', { timeout: 2000, label: '为 Esc 路径准备暂停' });
      await page.locator('#btn-resume').click();
      await waitFor((x) => x.state === 'playing' && x.screen === 'playing', { timeout: 3000, label: '为 Esc 路径准备恢复' });
      await page.keyboard.press('Escape');
      let ended = null;
      const t0 = Date.now();
      while (Date.now() - t0 < 1800) {
        const now = await snap();
        if (now.state === 'paused') { ended = now; break; }
        await sleep(30);
      }
      if (!ended && (await snap()).state === 'playing') {
        // 无头 Chromium 的 CDP 键盘事件不会触发浏览器级 pointer-lock 解锁；改成释放锁定以验证游戏对 pointerlockchange 的暂停响应。
        await evaluate(() => { document.exitPointerLock(); });
        ended = await waitFor((x) => x.state === 'paused', { timeout: 1500, label: '指针锁定释放触发暂停' });
      }
      expect(ended && ended.state === 'paused', 'Esc 或指针锁定释放应触发暂停');
      expect(await page.locator('#screen-pause').isVisible(), '暂停面板应可见');
      notes.escapePause = ended ? 'pointerlock-path' : 'none';
    });

    await step('最终检查：全程无 pageerror、无控制台 error、无外部网络请求', async () => {
      expect(pageErrors.length === 0, '页面未捕获异常：' + JSON.stringify(pageErrors));
      expect(consoleErrors.length === 0, '控制台 error：' + JSON.stringify(consoleErrors));
      expect(externalRequests.length === 0, '出现外部请求：' + JSON.stringify(externalRequests));
      notes.runtimeErrors = { pageErrors: [...pageErrors], consoleErrors: [...consoleErrors] };
    });
  } catch (error) {
    mainFailed = true;
    console.log('\n主流程失败，保存失败截图与诊断信息。');
    try { await shot('failure-main'); } catch { /* 忽略 */ }
    try {
      const s = await snap();
      console.log('最后快照：' + JSON.stringify(s));
      console.log('调试错误：' + JSON.stringify(await evaluate(() => ({ errs: window.__STAR_EMBER_ERRORS__ || [], last: window.__STAR_EMBER_LAST_ERROR__ || null }))));
    } catch { /* 忽略 */ }
  } finally {
    try { await releaseAll(); } catch { /* 忽略 */ }
  }

  // ───────────── 独立上下文：WebGL2 不可用与坏存档的降级检查 ─────────────
  async function extra(name, fn) {
    const t0 = Date.now();
    try {
      await fn();
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('✔ ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (error) {
      results.push({ name, ok: false, ms: Date.now() - t0, error: String(error && error.message || error) });
      console.log('✖ ' + name + '\n  ' + (error && error.message || error));
    }
  }

  await extra('WebGL2 不可用：显示友好降级说明，不进入游戏、不白屏', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'zh-CN' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function patched(type, ...args) {
        if (type === 'webgl2') return null;
        return original.call(this, type, ...args);
      };
    });
    try {
      await p.goto(URL, { waitUntil: 'load' });
      await p.waitForFunction(() => window.__STAR_EMBER__ && window.__STAR_EMBER__.ready === false, null, { timeout: 8000 });
      const info = await p.evaluate(() => ({
        reason: window.__STAR_EMBER__.reason,
        fallbackHidden: document.getElementById('webgl-fallback').hidden,
        menuHidden: document.getElementById('screen-menu').hidden,
        bootHidden: document.getElementById('boot-screen').hidden,
        text: document.getElementById('webgl-fallback').innerText,
      }));
      expect(info.reason === 'webgl2-unavailable', '应报告 webgl2-unavailable，实际 ' + info.reason);
      expect(info.fallbackHidden === false, '降级说明应显示');
      expect(info.menuHidden === true && info.bootHidden === true, '菜单与启动层应隐藏');
      expect(/WebGL2/.test(info.text) && /Chrome/.test(info.text) && /Edge/.test(info.text), '降级说明应包含 WebGL2 与 Chrome / Edge 指引');
      expect(errs.length === 0, '降级路径不应抛出 pageerror：' + JSON.stringify(errs));
      await p.waitForTimeout(900);
      await p.screenshot({ path: resolve(SCREENSHOTS, '09-webgl-fallback.png') });
      notes.fallback = { reason: info.reason };
    } finally { await ctx.close(); }
  });

  await extra('损坏的存档与旧版本存档：不白屏、不阻断启动，回退为无存档菜单', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'zh-CN' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    try {
      await p.goto(URL, { waitUntil: 'load' });
      await p.waitForFunction(() => window.__STAR_EMBER__ && window.__STAR_EMBER__.ready === true, null, { timeout: 25000 });
      for (const payload of ['{broken json', JSON.stringify({ version: 0, checkpointId: 'return', visited: ['ember', 'return'], completed: false })]) {
        await p.evaluate((raw) => localStorage.setItem('star-ember-save-v1', raw), payload);
        await p.reload({ waitUntil: 'load' });
        await p.waitForFunction(() => window.__STAR_EMBER__ && window.__STAR_EMBER__.ready === true, null, { timeout: 25000 });
        const s = await p.evaluate(() => window.__STAR_EMBER__.snapshot());
        expect(s.state === 'menu' && s.screen === 'menu', '坏存档后仍应正常进入主菜单');
        expect(s.save.hasSaved === false, '坏存档不应被当作有效存档加载');
        expect(!(await p.locator('#btn-continue').isVisible()), '坏存档时“继续”按钮应隐藏');
        expect((await p.locator('#btn-start').innerText()).includes('开始旅程'), '坏存档时主按钮应为“开始旅程”');
        expect(errs.length === 0, '坏存档路径不应报错：' + JSON.stringify(errs));
      }
      await p.locator('#btn-start').click();
      const play = await p.waitForFunction(() => window.__STAR_EMBER__.snapshot().state === 'playing', null, { timeout: 5000 }).then(() => p.evaluate(() => window.__STAR_EMBER__.snapshot()));
      expect(play.checkpointId === 'ember' && play.completed === false, '坏存档后新游戏应回到安全默认值');
      notes.corruptSave = 'fallback-ok';
    } finally { await ctx.close(); }
  });

  await browser.close();
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const summary = { url: URL, executablePath, totalMs: Date.now() - startTime, passed, failed, mainFailed, notes, results };
  writeFileSync(resolve(ROOT, 'test-results/e2e-summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log('\nE2E 结果：' + passed + ' 通过，' + failed + ' 失败；耗时 ' + ((Date.now() - startTime) / 1000).toFixed(1) + 's');
  console.log('测量记录：' + JSON.stringify(notes));
  if (failed > 0 || mainFailed) process.exitCode = 1;
}

main().catch((error) => {
  console.error('E2E 运行器异常：', error);
  process.exitCode = 1;
});
