// M2 第一章「眠风原」端到端验收：真实 Edge 无头 + 离线单文件 release/index.html。
// 覆盖：离线加载、主菜单/章节卡/HUD、真实键盘移动与跳跃、鼠标环视、守夜人残响、风纹碑、
// 三风铃错序重置与正确顺序、滑翔缺口真实按键落点、风车台检查点、雾障碰撞、风车驱雾、
// 光桥真实跳跃、望海灯塔点亮与完成面板、继续漫步、暂停/设置/画质、R 与坠落恢复、存档继续/重开、
// 性能基线与 WebGL2/坏档降级。截图与摘要写入已忽略的 test-results/。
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
const SAVE_KEY = 'star-ember-save-v2';
const SETTINGS_KEY = 'star-ember-settings-v1';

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
    state: s.state, screen: s.screen, checkpoint: s.checkpointId, visited: s.visited, completed: s.completed,
    pos: s.player.position, grounded: s.player.grounded, gliding: s.player.gliding, puzzle: s.puzzle,
    prompt: s.prompt && s.prompt.label, camera: { yaw: +s.camera.yaw.toFixed(3), pitch: +s.camera.pitch.toFixed(3), distance: +s.camera.distance.toFixed(2), occluded: s.camera.occluded },
    render: s.render, audio: s.audio && { started: s.audio.started, running: s.audio.running, lastEvent: s.audio.lastEvent },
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
  async function lookupGetter(name) {
    return evaluate((n) => window.__STAR_EMBER__.getWorldInfo().course.debugAnchors[n], name);
  }
  async function go(name, { yaw = 0, pitch = 0.22, grounded = true } = {}) {
    const a = await lookupGetter(name);
    expect(a, '缺少测试锚点 ' + name);
    const ok = await evaluate(({ a, yaw, pitch, grounded }) => window.__STAR_EMBER__.teleport(a.x, a.y, a.z, { yaw, pitch, grounded }), { a, yaw, pitch, grounded });
    expect(ok === true, 'teleport 调试钩子应在游玩状态可用');
    await sleep(180);
  }
  async function readSave() {
    const raw = await evaluate((key) => localStorage.getItem(key), SAVE_KEY);
    return raw ? JSON.parse(raw) : null;
  }
  async function readSettings() {
    const raw = await evaluate((key) => localStorage.getItem(key), SETTINGS_KEY);
    return raw ? JSON.parse(raw) : null;
  }
  async function pressInteract(expectedType, expectedId) {
    await waitFor((s) => s.prompt && s.prompt.type === expectedType && (!expectedId || s.prompt.id === expectedId), { timeout: 2500, label: expectedType + ' 互动提示' });
    const promptText = await page.locator('#hud-prompt').innerText();
    expect(promptText.length > 0, '互动提示应显示文字');
    await page.keyboard.press('e');
    await sleep(70);
  }
  const held = new Set();
  async function down(key) { if (!held.has(key)) { await page.keyboard.down(key); held.add(key); } }
  async function up(key) { if (held.has(key)) { try { await page.keyboard.up(key); } catch { /* 忽略 */ } held.delete(key); } }
  async function releaseAll() {
    for (const k of [...held]) { try { await page.keyboard.up(k); } catch { /* 忽略 */ } held.delete(k); }
  }
  async function blurToPause() {
    await evaluate(() => window.dispatchEvent(new Event('blur')));
    await waitFor((s) => s.state === 'paused' && s.screen === 'pause' && s.render.loopRunning === false, { timeout: 2000, label: '失焦后暂停并停表' });
  }
  async function setRange(id, value) {
    await page.locator(id).evaluate((el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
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
    await step('离线单文件加载：M2 主菜单可见、无外部请求、无控制台错误', async () => {
      await page.goto(URL, { waitUntil: 'load' });
      await waitReady();
      const menu = await waitFor((s) => s.state === 'menu' && s.screen === 'menu' && s.render.frames >= 4, { timeout: 12000, label: '主菜单就绪并出帧' });
      expect(await page.locator('#screen-menu').isVisible(), '主菜单应可见');
      expect(await page.locator('#boot-screen').isHidden(), '启动画面应已隐藏');
      expect((await page.locator('#btn-start').innerText()).includes('开始旅程'), '首次进入应为“开始旅程”');
      expect(!(await page.locator('#btn-continue').isVisible()), '无存档时“继续”按钮应隐藏');
      expect(await page.locator('#btn-menu-settings').isVisible(), '主菜单应有设置按钮');
      const titleText = await page.locator('#game-title').innerText();
      expect(titleText.includes('星烬') && titleText.includes('长夜回响'), '标题应保留游戏名');
      const menuText = await page.locator('#screen-menu').innerText();
      expect(/眠风原|M2/.test(menuText), '主菜单应更新为 M2 / 第一章眠风原');
      expect(externalRequests.length === 0, '不应产生任何 http(s) 请求，实际：' + JSON.stringify(externalRequests));
      expect(consoleErrors.length === 0, '控制台不应有 error：' + JSON.stringify(consoleErrors));
      expect(pageErrors.length === 0, '页面不应有未捕获异常：' + JSON.stringify(pageErrors));
      expect(menu.render.width === 1280 && menu.render.height === 720, '初始画布应为 1280×720');
      expect(menu.render.postfx === true, '高画质应使用后处理管线');
      expect(menu.render.quality === 'high' && menu.render.shadows === true, '默认画质应为高且开启阴影');
      expect(menu.chapterId === 'slumberwind-plains' && menu.puzzle.progress === 0, '初始章节应为眠风原且谜题未解');
      notes.firstScreen = menu.screen;
      notes.initialRender = menu.render;
      await sleep(300);
      await shot('01-menu');
    });

    await step('点击开始旅程：章节标题卡、HUD、初始存档 v2、音频解锁与初始谜题状态', async () => {
      await page.locator('#btn-start').click();
      const s = await waitFor((x) => x.state === 'playing' && x.screen === 'playing', { timeout: 6000, label: '进入游玩状态' });
      await waitFor((x) => x.render.frames > s.render.frames + 2, { timeout: 5000, label: '游玩循环持续出帧' });
      await waitFor((x) => x.audio && x.audio.started === true, { timeout: 3000, label: '音频在首次点击后启动' });
      const audioReady = await snap();
      expect(audioReady.audio.contextState !== 'none', 'AudioContext 应已创建');
      expect(audioReady.audio.eventCount >= 1, '章节开场应触发过音效事件');
      expect(await page.locator('#hud').isVisible(), 'HUD 应可见');
      expect(await page.locator('#chapter-card').getAttribute('aria-hidden') === 'false', '新游戏应显示章节标题卡');
      expect((await page.locator('#chapter-card-title').innerText()).includes('眠风原'), '章节卡应显示眠风原');
      expect(/初火台/.test(await page.locator('#hud-station').innerText()), 'HUD 应显示初火台');
      expect((await page.locator('#hud-goal').innerText()).includes('风铃'), 'HUD 目标应提示风铃');
      expect((await page.locator('.feather.active').count()) === 3, '应有 3 枚激活的光羽');
      expect(/3\s*\/\s*3/.test(await page.locator('#hud-feathers').getAttribute('aria-label')), '光羽应有 3 / 3 无障碍标签');
      expect(await page.locator('#hud-puzzle').getAttribute('data-state') === 'unread', '未解读前风铃进度应为未解');
      expect((await page.locator('#hud-puzzle').innerText()).includes('0 / 3'), '风铃进度应为 0 / 3');
      expect(await page.locator('#hud-puzzle-order').isHidden(), '未解读风纹碑前不剧透叶序');
      const saved = await readSave();
      expect(saved, '开始后应写入初始存档');
      expect(saved.version === 2 && saved.chapterId === 'slumberwind-plains' && saved.checkpointId === 'dawn', '初始存档应为 v2 / dawn');
      expect(saved.completed === false && saved.lighthouseLit === false, '初始存档完成标记应为 false');
      near(s.player.position.x, 0, 0.02, '出生 x'); near(s.player.position.y, 0, 0.02, '出生 y'); near(s.player.position.z, 17.4, 0.02, '出生 z');
      notes.pointerLockedOnStart = s.input.pointerLocked;
      notes.initialSpawn = s.player.position;
      await sleep(550);
      await shot('02-playing-start');
    });

    await step('真实键盘 W 前进与空格短跳：相机相对移动、平滑加速、接地、可变跳高回稳', async () => {
      const before = await snap();
      await down('w');
      await sleep(520);
      await up('w');
      const afterMove = await waitFor((x) => x.state === 'playing' && x.player.position.z < before.player.position.z - 1.6
        && Math.abs(x.player.velocity.z) < 0.2 && x.player.grounded, { timeout: 3500, label: '松开 W 后前进并迅速停稳' });
      expect(Math.abs(afterMove.player.position.x - before.player.position.x) < 0.35, '直行不应明显横向漂移');
      near(afterMove.player.position.y, 0, 0.04, '前进后仍站在初火台');
      expect(afterMove.player.grounded, '前进后应接地');
      expect(Math.abs(afterMove.player.velocity.z) < 0.2, '松开后应迅速停下');
      near(afterMove.camera.target.z, afterMove.player.position.z, 0.05, '相机目标应跟随角色 z');
      // 短跳（从当前初火台继续）。
      await down('Space');
      await sleep(160);
      const mid = await snap();
      expect(!mid.player.grounded, '按下空格后应离地');
      expect(mid.player.position.y > 0.25, '上升阶段应明显离地，y=' + mid.player.position.y);
      await up('Space');
      let peak = mid.player.position.y;
      let landed = null;
      const t0 = Date.now();
      while (Date.now() - t0 < 3500) {
        const st = await snap();
        peak = Math.max(peak, st.player.position.y);
        if (st.player.grounded && st.player.position.y < 0.2 && Date.now() - t0 > 120) { landed = st; break; }
        await sleep(20);
      }
      expect(landed, '跳跃后应重新落地');
      expect(peak > 0.6 && peak < 1.75, '短跳峰值应在合理范围（可变跳高），实际 ' + peak.toFixed(2));
      near(landed.player.position.y, 0, 0.04, '落回初火台面');
      notes.afterMove = afterMove.player.position;
      notes.tapJumpPeak = Number(peak.toFixed(2));
    });

    await step('鼠标环视：真实鼠标或后备事件改变 yaw/pitch，俯仰被钳制', async () => {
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
        await evaluate(() => window.dispatchEvent(new MouseEvent('mousemove', { movementX: 90, movementY: 18, bubbles: true })));
        await sleep(120);
        after = await snap();
        delta = wrapDiff(after.camera.yaw, before.camera.yaw);
        route += '+synthetic-mousemove';
      }
      expect(Math.abs(delta) > 0.004, '环视应改变相机 yaw，delta=' + delta);
      expect(Math.abs(after.camera.pitch - before.camera.pitch) > 0.0005, '环视应能改变 pitch');
      await evaluate(() => window.__STAR_EMBER__.setCameraAngles(0, 99));
      let clamped = await snap();
      expect(clamped.camera.pitch <= 1.081 && clamped.camera.pitch >= -0.161, 'pitch 应被钳制在设定范围');
      await evaluate(() => window.__STAR_EMBER__.setCameraAngles(0, -99));
      clamped = await snap();
      expect(clamped.camera.pitch <= 1.081 && clamped.camera.pitch >= -0.161, 'pitch 下限应被钳制');
      await evaluate(() => window.__STAR_EMBER__.setCameraAngles(0, 0.22));
      await sleep(160);
      notes.lookRoute = route;
      notes.yawDelta = Number(delta.toFixed(3));
    });

    await step('守夜人残响：靠近出现互动提示，真实 E 触发多行字幕与残响音效', async () => {
      await go('wardenApproach');
      await pressInteract('warden', 'warden');
      // 在页面上下文里等待字幕：即使机器负载较高、无头轮询延迟，也不会错过整段轮播窗口。
      await page.waitForFunction(() => {
        const el = document.getElementById('hud-subtitle');
        const speaker = document.getElementById('hud-subtitle-speaker')?.textContent || '';
        const text = document.getElementById('hud-subtitle-text')?.textContent || '';
        return el && el.hidden === false && speaker.includes('守夜人残响') && /星火|初灯|风铃/.test(text);
      }, null, { timeout: 3200 });
      const subtitleSpeaker = await page.locator('#hud-subtitle-speaker').innerText();
      const subtitleText = await page.locator('#hud-subtitle-text').innerText();
      expect(subtitleSpeaker.includes('守夜人残响'), '字幕说话者应为守夜人残响');
      expect(/最后一粒星火|初灯不是被吹灭的|读懂风纹碑/.test(subtitleText), '字幕应显示守夜人的对白：' + subtitleText);
      const met = await waitFor((s) => s.hints.wardenMet === true, { timeout: 2000, label: '守夜人已相遇' });
      await waitFor((s) => s.audio.lastEvent === 'echo', { timeout: 2000, label: '残响音效事件' });
      notes.wardenSubtitle = subtitleText;
      await waitFor((s) => s.prompt && s.prompt.type === 'warden' && s.prompt.label.includes('低语'), { timeout: 1500, label: '交谈后提示更新为低语' });
      expect((await page.locator('#hud-prompt-label').innerText()).includes('守夜人残响'), '交谈后互动提示应更新为低语 · 守夜人残响');
      notes.wardenMet = met.hints.wardenMet;
      await sleep(260);
      await shot('03-warden-echo');
    });

    await step('风纹碑：真实 E 解读叶序，HUD 显示三枚叶纹标记与正确顺序目标', async () => {
      await go('steleApproach');
      await pressInteract('hint', 'wind-stele');
      const s = await waitFor((x) => x.puzzle.hintRead === true, { timeout: 2000, label: '提示已解读' });
      expect(s.puzzle.progress === 0, '解读风纹碑不应直接推进风铃进度');
      expect(await page.locator('#hud-puzzle-order').isVisible(), '解读后应显示风铃顺序');
      expect(await page.locator('#hud-puzzle')?.getAttribute('data-state') === 'inspected', '谜题 HUD 应进入已解读态');
      const items = await page.locator('#hud-puzzle-order .puzzle__item').evaluateAll((nodes) => nodes.map((n) => ({ id: n.dataset.id, text: n.innerText, awakened: n.dataset.awakened })));
      expect(items.length === 3 && items[0].id === 'double' && items[1].id === 'single' && items[2].id === 'triple', 'HUD 叶序应为 double → single → triple，实际 ' + JSON.stringify(items));
      expect(items.map((n) => n.text).join('|').includes('双叶') && items.map((n) => n.text).join('|').includes('单叶') && items.map((n) => n.text).join('|').includes('三叶'), 'HUD 应显示中文叶纹名');
      expect((await page.locator('#hud-goal').innerText()).includes('依叶序共鸣风铃'), 'HUD 目标应提示依叶序共鸣');
      await waitFor((x) => x.audio.lastEvent === 'hint', { timeout: 2000, label: '解读提示音' });
      expect(s.audio && s.audio.started === true, '音频应保持启动');
      await waitFor((x) => x.puzzle.nextBellId === 'double', { timeout: 1000, label: '下一声应为双叶铃' });
      await sleep(200);
      await shot('04-stele-hint');
    });

    await step('风车锁定与雾障碰撞：三铃未鸣时风车沉睡，雾障实实在在挡路且参与相机碰撞', async () => {
      await go('windmillApproach');
      await pressInteract('windmill', 'windmill');
      const locked = await waitFor((s) => s.puzzle.windmillAwake === false && s.puzzle.fogCleared === false, { timeout: 1000, label: '风车保持锁定' });
      expect((await page.locator('#toast').innerText()).includes('沉睡'), '风车锁定应给出文字反馈');
      expect(locked.fogBarrierActive === true, '未解谜时雾障应有效');
      let info = await evaluate(() => window.__STAR_EMBER__.getWorldInfo());
      expect(info.activeBoxes.some((b) => b.role === 'barrier'), '未解谜时 activeBoxes 应包含雾障');
      await go('barrierStop');
      await down('w');
      await sleep(620);
      await up('w');
      await sleep(180);
      const blocked = await snap();
      expect(blocked.player.position.z > -27.55 && blocked.player.position.z < -26.95, '雾障应把角色挡在风车台前缘，实际 z=' + blocked.player.position.z);
      near(blocked.player.position.y, 2.9, 0.06, '风车台面 y');
      expect(blocked.player.grounded, '被雾障挡住后应接地');
      expect(blocked.fogBarrierActive === true, '雾障标记应保持有效');
      // 面向雾障时相机也应被挡住（不会把相机放进雾中）。
      await evaluate(() => window.__STAR_EMBER__.setCameraAngles(0, 0.24));
      await sleep(160);
      const camBlocked = await snap();
      expect(camBlocked.camera.insideSolid === false, '未解谜时相机不能进入任何实体/雾障');
      notes.barrierStop = { z: Number(blocked.player.position.z.toFixed(3)), y: blocked.player.position.y };
      await shot('05-fog-barrier');
    });

    await step('风铃错序：真实 E 共鸣双叶后敲三叶，进度归零、全部沉寂并提示正确下一声', async () => {
      await go('bellDoubleApproach');
      await pressInteract('bell', 'double');
      let s = await waitFor((x) => x.puzzle.progress === 1 && x.puzzle.awakened.includes('double'), { timeout: 2400, label: '双叶铃第一声' });
      expect(s.puzzle.nextBellId === 'single', '第一声后下一座应为单叶铃');
      expect(await page.locator('#hud-puzzle-order .puzzle__item[data-id="double"]').getAttribute('data-awakened') === 'true', '双叶铃 HUD 标记应点亮');
      await waitFor((x) => x.audio.lastEvent === 'bell-1', { timeout: 2000, label: '第一声铃音' });
      await go('bellTripleApproach');
      await pressInteract('bell', 'triple');
      s = await waitFor((x) => x.puzzle.progress === 0 && x.puzzle.awakened.length === 0, { timeout: 2400, label: '错序后风铃全部沉寂' });
      expect(s.puzzle.nextBellId === 'double', '错序后应回到第一声双叶铃');
      await sleep(140);
      expect((await page.locator('#toast').innerText()).includes('叶序错落'), '错序应给出文字反馈');
      expect(await page.locator('#hud-puzzle-order .puzzle__item[data-awakened="true"]').count() === 0, '错序后 HUD 不应残留点亮标记');
      expect(s.puzzle.hintRead === true, '已解读的叶序提示不应丢失');
      await waitFor((x) => x.audio.lastEvent === 'bell-wrong', { timeout: 2000, label: '错序音效' });
      notes.wrongOrderReset = true;
      await shot('06-bell-wrong');
    });

    await step('三铃齐鸣：按 双叶 → 单叶 → 三叶 真实 E 共鸣，HUD 与目标同步、铃音逐级上行', async () => {
      for (const [anchor, id, expectProgress, expectNext, expectEvent] of [
        ['bellDoubleApproach', 'double', 1, 'single', 'bell-1'],
        ['bellSingleApproach', 'single', 2, 'triple', 'bell-2'],
        ['bellTripleApproach', 'triple', 3, null, 'bell-all'],
      ]) {
        await go(anchor);
        await pressInteract('bell', id);
        const s = await waitFor((x) => x.puzzle.progress === expectProgress && x.puzzle.awakened.includes(id), { timeout: 2600, label: id + ' 进度' });
        expect(s.puzzle.nextBellId === expectNext, id + ' 后下一目标应为 ' + expectNext);
        expect(s.puzzle.windmillAwake === false, '三铃齐鸣不应自动唤醒风车');
        await waitFor((x) => x.audio.lastEvent === expectEvent, { timeout: 2000, label: expectEvent + ' 音效' });
      }
      const solved = await snap();
      expect(solved.puzzle.bellsSolved === true && solved.puzzle.awakened.length === 3, '三铃应全部齐鸣');
      expect(await page.locator('#hud-puzzle').getAttribute('data-state') === 'solved', 'HUD 应显示三铃齐鸣状态');
      expect((await page.locator('#hud-puzzle-state').innerText()).includes('三铃齐鸣'), 'HUD 文案应为三铃齐鸣');
      expect((await page.locator('#hud-goal').innerText()).includes('唤醒眠风风车'), '目标应更新为唤醒风车');
      expect(await page.locator('#hud-puzzle-order .puzzle__item[data-awakened="true"]').count() === 3, '三枚风铃 HUD 标记应全部点亮');
      await waitFor((x) => x.audio.lastEvent === 'bell-all', { timeout: 2400, label: '三铃齐鸣音效' });
      await sleep(240);
      await shot('07-bells-solved');
      notes.bellsSolved = solved.puzzle;
    });

    await step('真实滑翔：三叶高台起跳按住空格展开光翼，越过 7.5m 缺口落到风车台', async () => {
      await go('glideTakeoff', { yaw: 0, pitch: 0.22 });
      const before = await snap();
      expect(before.player.grounded && before.player.position.y === 3.4, '滑翔起跳前应站在三叶高台边缘');
      await down('w');
      await down('Space');
      // 尝试在滑翔进行中抓一张图；即便无头调度错过瞬间，也不影响后续的遥测断言。
      try {
        await waitFor((s) => s.glide && s.glide.active === true, { timeout: 2600, interval: 20, label: '滑翔进行中' });
        await sleep(90);
        await shot('08-glide');
      } catch { notes.glideShotMissed = true; }
      // 使用游戏内的滑翔遥测：即使无头环境快照轮询较慢，也能确认腾空期间确实展开过光翼并记录了落点。
      const landed = await waitFor((s) => s.state === 'playing' && s.player.grounded && s.glide && s.glide.used && s.glide.maxWing > 0.45
        && s.glide.landing && s.glide.landing.y > 2.5 && s.glide.landing.z < -17.8 && s.glide.landing.z > -28.2
        && s.glide.landing.x > -7 && s.glide.landing.x < 5.4, { timeout: 6500, interval: 24, label: '滑翔展开光翼并落到风车台' });
      await up('w');
      await up('Space');
      await sleep(160);
      const landing = landed.glide.landing;
      near(landing.y, 2.9, 0.07, '滑翔落点风车台面 y');
      expect(landing.x >= -7 && landing.x <= 5.4 && landing.z <= -18.2 + 0.35 && landing.z >= -28.2 - 0.35, '滑翔落点应在风车台范围内：' + JSON.stringify(landing));
      expect(landed.glide.maxWing > 0.45, '滑翔过程中光翼应展开，maxWing=' + landed.glide.maxWing);
      expect(landed.glide.landing && landed.glide.active === false, '落地后滑翔应结束并记录落点');
      const afterLanding = await snap();
      expect(afterLanding.player.grounded && afterLanding.player.position.x >= -7 && afterLanding.player.position.x <= 5.4 && afterLanding.player.position.z >= -28.2 - 0.35 && afterLanding.player.position.z <= -18.2 + 0.35, '松开按键后应停在风车台范围内：' + JSON.stringify(afterLanding.player.position));
      expect(landed.checkpointId === 'dawn', '未经过风车台光站前检查点应仍为初火台');
      await sleep(720);
      const wingSettled = await snap();
      expect(wingSettled.avatar.wingsVisible === false && wingSettled.avatar.wingAmount < 0.02, '落地片刻后光翼应完全收回：' + JSON.stringify({ wingsVisible: wingSettled.avatar.wingsVisible, wingAmount: wingSettled.avatar.wingAmount }));
      notes.glide = { start: before.player.position, landing, maxWing: landed.glide.maxWing, current: afterLanding.player.position };
      await shot('08b-mill-landing');
    });

    await step('风车台光站：进入触发检查点并自动存档；R 回站仅重置风车/雾障，三铃保留', async () => {
      // 从落点真实走到光站附近：先向右前方斜跑，再直行穿过光站触发圈。
      await go('millLanding', { yaw: 0 });
      await down('w'); await down('d');
      await sleep(520);
      await up('d');
      await sleep(360);
      await up('w');
      await sleep(160);
      let s = await snap();
      // 若未踩进触发圈（步幅差异），用真实方向微调而非传送；若仍不在，退回调试锚点并记录。
      if (s.checkpointId !== 'gale') {
        await down('w'); await sleep(360); await up('w'); await sleep(180);
        s = await snap();
      }
      expect(s.checkpointId === 'gale', '真实键盘应能走到风车台光站并更新检查点，位置=' + JSON.stringify(s.player.position));
      expect(s.visited.includes('gale'), '风车台应加入已访问光站');
      const saved = await readSave();
      expect(saved && saved.checkpointId === 'gale' && saved.visited.includes('gale') && saved.completed === false, '光站应自动保存风车台检查点 v2');
      expect(s.puzzle.progress === 3 && s.puzzle.windmillAwake === false, '三铃已鸣但风车尚未唤醒');
      await sleep(200);
      await shot('09-gale-station');
      const before = await snap();
      await page.keyboard.press('r');
      await waitFor((x) => x.state === 'respawning' || x.respawnCount === before.respawnCount + 1, { timeout: 1800, label: 'R 回站淡出' });
      const after = await waitFor((x) => x.state === 'playing' && x.respawnCount === before.respawnCount + 1, { timeout: 5000, label: 'R 回站完成' });
      near(after.player.position.x, -0.8, 0.07, '风车台重生 x'); near(after.player.position.y, 2.9, 0.07, '风车台重生 y'); near(after.player.position.z, -21.6, 0.07, '风车台重生 z');
      expect(after.checkpointId === 'gale', '回站后检查点应保持风车台');
      expect(after.puzzle.progress === 3 && after.puzzle.awakened.length === 3, '风车台检查点恢复时三铃状态应保留');
      expect(after.puzzle.windmillAwake === false && after.puzzle.fogCleared === false, '回站应重置当前小节：风车/雾障');
      expect(after.fogBarrierActive === true, '回站后雾障应重新出现');
      expect(after.puzzle.lighthouseLit === false && after.completed === false, '灯塔未点亮完成态保持未完成');
      const info = await evaluate(() => window.__STAR_EMBER__.getWorldInfo());
      expect(info.activeBoxes.some((b) => b.role === 'barrier'), '重置后 activeBoxes 应重新含雾障');
      notes.afterGaleR = { positionKey: after.checkpointId, puzzle: after.puzzle };
    });

    await step('唤醒眠风风车：真实 E 触发风车驱雾、移除雾障碰撞并更新目标与引导', async () => {
      await go('windmillApproach');
      await pressInteract('windmill', 'windmill');
      const awake = await waitFor((x) => x.puzzle.windmillAwake === true && x.puzzle.fogCleared === true, { timeout: 2600, label: '风车唤醒并驱雾' });
      expect(awake.fogBarrierActive === false, '风车唤醒后雾障应失效');
      expect(awake.audio.lastEvent === 'windmill' || awake.audio.lastEvent === 'fog-clear', '风车唤醒应触发风车/风雾音效');
      const info = await evaluate(() => window.__STAR_EMBER__.getWorldInfo());
      expect(!info.activeBoxes.some((b) => b.role === 'barrier'), '驱雾后 activeBoxes 不应再含雾障');
      expect(info.boxes.some((b) => b.role === 'barrier'), '原始静态碰撞数据应仍保留雾障以便重置');
      expect((await page.locator('#hud-goal').innerText()).includes('望海灯塔'), '目标应更新为沿光桥前往望海灯塔');
      expect(awake.puzzle.progress === 3, '驱雾后三铃仍齐鸣');
      await sleep(900);
      await shot('10-windmill-awake');
      notes.windmillAwake = { fogCleared: awake.puzzle.fogCleared, goal: await page.locator('#hud-goal').innerText() };
    });

    await step('真实跳过光桥缺口：雾散后从风车台前缘跨到雾散桥，不落虚空', async () => {
      await go('barrierStop', { yaw: 0, pitch: 0.22 });
      const before = await snap();
      await down('w');
      await down('Space');
      let landed = null;
      const t0 = Date.now();
      let left = false;
      while (Date.now() - t0 < 4500) {
        const st = await snap();
        if (!st.player.grounded) left = true;
        if (left && st.state === 'playing' && st.player.grounded) { landed = st; break; }
        await sleep(16);
      }
      await up('w');
      await up('Space');
      await sleep(140);
      expect(landed, '从风车台起跳应落到雾散桥');
      near(landed.player.position.y, 3.35, 0.07, '雾散桥落点 y');
      expect(landed.player.position.z < -29.2 && landed.player.position.z > -36.6, '落点应在雾散桥范围内，z=' + landed.player.position.z);
      expect(landed.player.position.x >= -2.5 - 0.35 && landed.player.position.x <= 2.5 + 0.35, '落点应在雾散桥宽度内，x=' + landed.player.position.x);
      expect(landed.puzzle.windmillAwake === true, '跨桥后风车应仍清醒');
      notes.bridgeJump = { start: before.player.position, end: landed.player.position };
      await shot('11-mist-bridge');
    });

    await step('点亮望海灯塔：真实 E 共鸣，存储 v2 完成态、等待灯塔演出后弹出第一章完成面板', async () => {
      await go('lighthouseApproach', { yaw: 0, pitch: 0.14 });
      await pressInteract('lighthouse', 'lighthouse');
      const lit = await waitFor((x) => x.puzzle.lighthouseLit === true && x.completed === true, { timeout: 2800, label: '望海灯塔点亮' });
      expect(lit.checkpointId === 'tidewatch', '点亮灯塔后检查点应为望海台');
      expect(lit.visited.includes('tidewatch'), '望海台应加入访问记录');
      expect(lit.fogBarrierActive === false, '点亮后雾障应保持散去');
      expect(lit.audio.lastEvent === 'lighthouse' || lit.audio.lastEvent === 'complete' || lit.audio.lastEvent === 'bell-wrong', '点亮灯塔应触发音效事件，实际 ' + (lit.audio.lastEvent));
      const saved = await readSave();
      expect(saved && saved.version === 2 && saved.checkpointId === 'tidewatch' && saved.completed === true && saved.lighthouseLit === true, '存档应写入 v2 完成态 tidewatch');
      expect(saved.visited.includes('tidewatch'), '完成态存档应包含望海台');
      const done = await waitFor((x) => x.state === 'complete' && x.screen === 'complete', { timeout: 6000, label: '第一章完成面板' });
      expect(await page.locator('#screen-complete').isVisible(), '第一章完成面板应可见');
      expect((await page.locator('#complete-title').innerText()).includes('灯塔初明'), '完成标题应为灯塔初明');
      expect((await page.locator('#complete-chapter').innerText()).includes('眠风原'), '完成面板应标明第一章眠风原');
      const stats = await page.locator('#complete-stats').innerText();
      expect(stats.includes('用时') && stats.includes('风铃') && stats.includes('3 / 3') && stats.includes('望海台'), '完成面板应展示用时、风铃与归处：' + stats);
      expect((await page.locator('#complete-line').innerText()).includes('第一盏灯'), '完成面板应有第一章收束短句');
      expect(done.render.loopRunning === true, '完成面板显示时场景应继续渲染灯塔光束');
      notes.lit = { completedAt: Date.now() - startTime, litLevel: done.litLevel, save: saved };
      await sleep(450);
      await shot('12-chapter-complete');
    });

    await step('继续漫步与暂停：完成面板收起后仍可游玩，失焦自动暂停停表并可继续', async () => {
      await page.locator('#btn-complete-continue').click();
      const resumed = await waitFor((x) => x.state === 'playing' && x.screen === 'playing' && x.render.loopRunning === true, { timeout: 3000, label: '完成面板“继续漫步”' });
      expect(await page.locator('#hud').isVisible(), '继续漫步后 HUD 应重新可见');
      expect((await page.locator('#hud-goal').innerText()).includes('灯火已亮'), '完成后的目标应为灯火已亮');
      expect((await page.locator('#hud-station').innerText()).includes('望海台'), 'HUD 最近光站应为望海台');
      expect(resumed.completed === true && resumed.puzzle.lighthouseLit === true, '继续漫步不应清除完成态');
      await sleep(280);
      const beforeFrames = (await snap()).render.frames;
      await blurToPause();
      expect(await page.locator('#screen-pause').isVisible(), '暂停面板应可见');
      expect((await page.locator('#pause-reason').innerText()).length > 3, '暂停原因应有可读文字');
      expect((await page.locator('#btn-return').innerText()).includes('望海台'), '暂停面板回站按钮应带望海台');
      const frozen = (await snap()).render.frames;
      await sleep(360);
      const still = await snap();
      expect(still.render.frames === frozen, '暂停期间不应继续渲染（frames 应冻结）');
      expect(still.render.loopRunning === false, '暂停时 rAF 循环应停止');
      expect(frozen >= beforeFrames, '暂停前应已出帧');
      await shot('13-paused');
      await page.locator('#btn-resume').click();
      const back = await waitFor((x) => x.state === 'playing' && x.screen === 'playing' && x.render.loopRunning === true, { timeout: 3000, label: '点击继续恢复游玩' });
      await sleep(220);
      const forward = await snap();
      expect(forward.render.frames > frozen, '恢复后应继续出帧');
      expect(await page.locator('#hud').isVisible(), '恢复后应显示 HUD');
      expect(back.audio && back.audio.started === true, '恢复后音频应保持已启动');
      notes.pause = { frozen, pauseReason: await page.locator('#pause-reason').innerText().catch(() => '') };
    });

    await step('设置面板：暂停中调音乐/音效/灵敏度/静音/画质即时生效并持久化，Esc 关闭返回暂停', async () => {
      await blurToPause();
      await page.locator('#btn-pause-settings').click();
      await waitFor((x) => x.screen === 'settings', { timeout: 1800, label: '设置面板打开' });
      expect(await page.locator('#screen-settings').isVisible(), '设置面板应可见');
      const high = await snap();
      const highGrass = high.render.grassCount;
      await setRange('#settings-music', 0.4);
      await waitFor((x) => x.settings.musicVolume === 0.4 && x.audio.musicVolume === 0.4, { timeout: 1600, label: '音乐音量即时生效' });
      await setRange('#settings-sfx', 0.55);
      await waitFor((x) => x.settings.sfxVolume === 0.55 && x.audio.sfxVolume === 0.55, { timeout: 1600, label: '音效音量即时生效' });
      await setRange('#settings-sensitivity', 1.3);
      const sens = await waitFor((x) => x.settings.sensitivity === 1.3, { timeout: 1600, label: '灵敏度即时生效' });
      near(sens.camera.sensitivity, 0.00225 * 1.3, 1e-6, '镜头灵敏度按倍率缩放');
      await page.locator('#settings-muted').click();
      const muted = await waitFor((x) => x.settings.muted === true && x.audio.muted === true, { timeout: 1600, label: '静音即时生效' });
      expect(muted.audio.started === true, '静音不应销毁已启动的音频上下文');
      await page.locator('input[name="settings-quality"][value="low"]').evaluate((el) => { el.checked = true; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
      const low = await waitFor((x) => x.settings.quality === 'low' && x.render.quality === 'low', { timeout: 1800, label: '低画质即时生效' });
      expect(low.render.shadows === false, '低画质应关闭阴影');
      expect(low.render.grassCount < highGrass, '低画质应减少草叶实例（' + low.render.grassCount + ' < ' + highGrass + '）');
      expect(low.render.postfx === true, '低画质仍应保留基础画面管线');
      expect(typeof low.render.pixelRatio === 'number' && low.render.pixelRatio <= 1.0001, '低画质应限制像素比至 1');
      const stored = await readSettings();
      expect(stored && stored.musicVolume === 0.4 && stored.sfxVolume === 0.55 && stored.muted === true && stored.sensitivity === 1.3 && stored.quality === 'low', '设置应独立持久化到 ' + SETTINGS_KEY + '：' + JSON.stringify(stored));
      await shot('14-settings');
      // 调回高画质（保留音量/静音/灵敏度）并验证恢复。
      await page.locator('input[name="settings-quality"][value="high"]').evaluate((el) => { el.checked = true; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
      const restored = await waitFor((x) => x.settings.quality === 'high' && x.render.quality === 'high' && x.render.shadows === true, { timeout: 1800, label: '高画质恢复' });
      expect(restored.render.grassCount === highGrass, '高画质应恢复草叶实例数量');
      // Esc 应只关闭设置面板，回到暂停，不应直接恢复游戏。
      await page.keyboard.press('Escape');
      await waitFor((x) => x.state === 'paused' && x.screen === 'pause', { timeout: 1800, label: 'Esc 关闭设置返回暂停' });
      expect(await page.locator('#screen-pause').isVisible(), '返回暂停面板应可见');
      await page.locator('#btn-resume').click();
      await waitFor((x) => x.state === 'playing' && x.screen === 'playing', { timeout: 2400, label: '设置后继续游戏' });
      notes.settings = { highGrass, lowGrass: low.render.grassCount, stored: await readSettings(), cameraSensitivity: sens.camera.sensitivity };
    });

    await step('完成态 R 回站与坠落：回到望海台、灯火与完成标记不回退、雾障不再出现', async () => {
      const before = await snap();
      await page.keyboard.press('r');
      await waitFor((x) => x.state === 'respawning' || x.respawnCount === before.respawnCount + 1, { timeout: 1800, label: '完成态 R 淡出' });
      const afterR = await waitFor((x) => x.state === 'playing' && x.respawnCount === before.respawnCount + 1, { timeout: 5000, label: '完成态 R 回站完成' });
      near(afterR.player.position.x, 0, 0.07, '望海台重生 x'); near(afterR.player.position.y, 4.5, 0.07, '望海台重生 y'); near(afterR.player.position.z, -44.4, 0.07, '望海台重生 z');
      expect(afterR.checkpointId === 'tidewatch' && afterR.completed === true && afterR.puzzle.lighthouseLit === true, '完成态回站不应丢失灯火与完成标记');
      expect(afterR.puzzle.progress === 3 && afterR.puzzle.windmillAwake === true && afterR.puzzle.fogCleared === true, '完成态回站应保持三铃、风车与雾散');
      expect(afterR.fogBarrierActive === false, '完成态雾障不应重新出现');
      // 从望海台前端传送至岛外空中，验证坠落也能自动回到望海台并保留完成态。
      const ok = await evaluate(() => window.__STAR_EMBER__.teleport(0, 4.5, -56.8, { yaw: 0, pitch: 0.22, grounded: false }));
      expect(ok === true, '越界坠落测试应能传送');
      await waitFor((x) => x.state === 'respawning' || x.fallCount === before.fallCount + 1, { timeout: 3000, label: '走出望海台边沿开始坠落' });
      const afterFall = await waitFor((x) => x.state === 'playing' && x.respawnCount === before.respawnCount + 2, { timeout: 7000, label: '坠落后回到望海台' });
      expect(afterFall.fallCount === before.fallCount + 1, 'fallCount 应增加 1');
      near(afterFall.player.position.x, 0, 0.07, '坠落恢复 x'); near(afterFall.player.position.y, 4.5, 0.07, '坠落恢复 y'); near(afterFall.player.position.z, -44.4, 0.07, '坠落恢复 z');
      expect(afterFall.checkpointId === 'tidewatch' && afterFall.completed === true && afterFall.puzzle.lighthouseLit === true, '坠落后完成态与灯塔灯火不应回退');
      notes.completedRespawns = { respawnCount: afterFall.respawnCount, fallCount: afterFall.fallCount };
    });

    await step('返回主菜单与刷新继续：主菜单提示灯塔已点亮，继续后恢复完成态、灯光、设置与望海台重生点', async () => {
      await blurToPause();
      await page.locator('#btn-pause-menu').click();
      const menu = await waitFor((x) => x.state === 'menu' && x.screen === 'menu', { timeout: 2500, label: '暂停返回主菜单' });
      expect(await page.locator('#btn-continue').isVisible(), '有完成存档时继续按钮应可见');
      expect((await page.locator('#btn-continue').innerText()).includes('望海台'), '继续按钮应显示望海台');
      expect((await page.locator('#btn-start').innerText()).includes('从头开始'), '有存档时开始按钮应变为从头开始');
      expect((await page.locator('#menu-save-hint').innerText()).includes('灯塔已点亮'), '菜单应提示眠风原灯塔已点亮');
      expect(menu.save && menu.save.hasSaved === true && menu.completed === true, '菜单状态应加载完成存档');
      await shot('15-menu-continue');
      await page.reload({ waitUntil: 'load' });
      await waitReady();
      const menu2 = await waitFor((x) => x.state === 'menu' && x.screen === 'menu' && x.render.frames >= 3, { timeout: 10000, label: '刷新后主菜单' });
      expect(menu2.checkpointId === 'tidewatch' && menu2.completed === true && menu2.puzzle.lighthouseLit === true, '刷新后应恢复完成态存档元数据');
      expect(menu2.settings.sfxVolume === 0.55 && menu2.settings.musicVolume === 0.4 && menu2.settings.sensitivity === 1.3 && menu2.settings.quality === 'high' && menu2.settings.muted === true, '刷新后应恢复独立保存的用户设置：' + JSON.stringify(menu2.settings));
      expect(await page.locator('#btn-continue').isVisible(), '刷新后继续按钮应可见');
      await page.locator('#btn-continue').click();
      const cont = await waitFor((x) => x.state === 'playing' && x.screen === 'playing' && x.render.frames > 2, { timeout: 6000, label: '继续完成存档进入游戏' });
      near(cont.player.position.x, 0, 0.07, '继续 x'); near(cont.player.position.y, 4.5, 0.07, '继续 y'); near(cont.player.position.z, -44.4, 0.07, '继续 z');
      expect(cont.checkpointId === 'tidewatch' && cont.completed === true && cont.puzzle.lighthouseLit === true, '继续应恢复望海台与完成态');
      expect(cont.puzzle.progress === 3 && cont.puzzle.windmillAwake === true && cont.puzzle.fogCleared === true, '继续应恢复全谜题完成态');
      expect(cont.fogBarrierActive === false, '继续完成存档不应恢复雾障');
      expect((await page.locator('#hud-goal').innerText()).includes('灯火已亮'), '继续后 HUD 目标应为灯火已亮');
      await waitFor((x) => x.audio && x.audio.started === true, { timeout: 2500, label: '继续后音频启动' });
      await sleep(1100);
      const litState = await snap();
      expect(litState.litLevel > 0.35, '继续完成存档后天空与灯塔应逐渐点亮，litLevel=' + litState.litLevel);
      await shot('16-continue-lit');
      notes.continue = { checkpointId: cont.checkpointId, position: cont.player.position, litLevel: litState.litLevel, settings: cont.settings };
    });

    await step('从头开始：清空灯塔、风铃与风车进度，雾障重新出现，覆盖 v2 存档但保留用户设置', async () => {
      await blurToPause();
      await page.locator('#btn-pause-menu').click();
      await waitFor((x) => x.state === 'menu' && x.screen === 'menu', { timeout: 2500, label: '再次返回主菜单' });
      await page.locator('#btn-start').click();
      const fresh = await waitFor((x) => x.state === 'playing' && x.screen === 'playing', { timeout: 5000, label: '从头开始进入游玩' });
      near(fresh.player.position.z, 17.4, 0.07, '新游戏出生 z'); near(fresh.player.position.y, 0, 0.07, '新游戏出生 y');
      expect(fresh.checkpointId === 'dawn' && fresh.completed === false && fresh.puzzle.lighthouseLit === false, '新游戏应重置到初火台、完成标记为假');
      expect(fresh.visited.length === 1 && fresh.visited[0] === 'dawn', '新游戏只应保留初火台');
      expect(fresh.puzzle.progress === 0 && fresh.puzzle.windmillAwake === false && fresh.puzzle.fogCleared === false, '新游戏应重置三铃、风车与雾障');
      expect(fresh.fogBarrierActive === true, '新游戏雾障应重新生效');
      const info = await evaluate(() => window.__STAR_EMBER__.getWorldInfo());
      expect(info.activeBoxes.some((b) => b.role === 'barrier'), '新游戏 activeBoxes 应重新包含雾障');
      const saved = await readSave();
      expect(saved && saved.version === 2 && saved.checkpointId === 'dawn' && saved.completed === false && saved.lighthouseLit === false && saved.visited.length === 1, '新游戏应覆盖旧存档为 v2 初始态');
      expect(fresh.settings.musicVolume === 0.4 && fresh.settings.sfxVolume === 0.55 && fresh.settings.muted === true && fresh.settings.quality === 'high', '从头开始不应重置用户设置');
      notes.newGameReset = true;
      await sleep(600);
      await shot('17-new-game-fresh');
    });

    await step('性能基线：1280×720 无头 Edge 高画质下采样游玩帧率与渲染规模', async () => {
      const a = await snap();
      const t0 = Date.now();
      await sleep(1600);
      const b = await snap();
      const seconds = (Date.now() - t0) / 1000;
      const measured = (b.render.frames - a.render.frames) / seconds;
      notes.performance = {
        measuredFps: Number(measured.toFixed(1)), smoothedFps: b.render.fps, triangles: b.render.triangles, drawCalls: b.render.drawCalls,
        grassCount: b.render.grassCount, quality: b.render.quality, postfx: b.render.postfx, viewport: '1280×720', environment: 'Edge headless / 本机 WebGL / 高画质',
      };
      expect(b.state === 'playing', '性能采样期间应保持游玩状态，实际 ' + b.state);
      expect(measured > 20, '无头渲染下应保持可玩帧率，实测 ' + measured.toFixed(1));
      console.log('   · 实测帧率 ' + measured.toFixed(1) + ' fps，drawCalls=' + b.render.drawCalls + '，triangles=' + b.render.triangles + '，grass=' + b.render.grassCount);
    });

    await step('Esc / 指针锁定释放：游玩可进入暂停并继续', async () => {
      const s = await snap();
      if (s.input.pointerLocked) {
        await page.keyboard.press('Escape');
        await sleep(320);
        if ((await snap()).state !== 'paused') {
          await evaluate(() => { document.exitPointerLock(); });
          await waitFor((x) => x.state === 'paused', { timeout: 1600, label: '指针锁定释放进入暂停' });
        }
      } else {
        await page.keyboard.press('Escape');
        await waitFor((x) => x.state === 'paused', { timeout: 1600, label: 'Esc 进入暂停' });
      }
      const paused = await snap();
      expect(paused.state === 'paused' && paused.screen === 'pause', 'Esc 或指针锁定释放应进入暂停');
      expect(await page.locator('#screen-pause').isVisible(), '暂停面板应可见');
      await page.locator('#btn-resume').click();
      await waitFor((x) => x.state === 'playing' && x.screen === 'playing', { timeout: 2500, label: 'Esc 暂停后继续' });
      notes.escapePause = 'ok';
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

  await extra('WebGL2 不可用：显示友好中文降级说明，不进入游戏、不白屏', async () => {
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
      await p.waitForTimeout(650);
      await p.screenshot({ path: resolve(SCREENSHOTS, '18-webgl-fallback.png') });
      notes.fallback = { reason: info.reason };
    } finally { await ctx.close(); }
  });

  await extra('损坏、v1 旧版与非法检查点存档：不白屏、不阻断启动，回退为无存档菜单', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'zh-CN' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    try {
      await p.goto(URL, { waitUntil: 'load' });
      await p.waitForFunction(() => window.__STAR_EMBER__ && window.__STAR_EMBER__.ready === true, null, { timeout: 25000 });
      const payloads = [
        '{broken json',
        JSON.stringify({ version: 1, checkpointId: 'ember', visited: ['ember'], completed: false }),
        JSON.stringify({ version: 2, chapterId: 'slumberwind-plains', checkpointId: 'tidewatch', visited: ['dawn', 'tidewatch'], completed: false, lighthouseLit: false }),
      ];
      for (const payload of payloads) {
        await p.evaluate(({ key, raw }) => { localStorage.removeItem('star-ember-settings-v1'); localStorage.setItem(key, raw); }, { key: SAVE_KEY, raw: payload });
        await p.reload({ waitUntil: 'load' });
        await p.waitForFunction(() => window.__STAR_EMBER__ && window.__STAR_EMBER__.ready === true, null, { timeout: 25000 });
        const s = await p.evaluate(() => window.__STAR_EMBER__.snapshot());
        expect(s.state === 'menu' && s.screen === 'menu', '坏存档后仍应正常进入主菜单');
        expect(s.save.hasSaved === false, '坏存档不应被当作有效存档加载');
        expect(!(await p.locator('#btn-continue').isVisible()), '坏存档时“继续”按钮应隐藏');
        expect((await p.locator('#btn-start').innerText()).includes('开始旅程'), '坏存档时主按钮应为开始旅程');
        expect(s.settings.musicVolume > 0.5 && s.settings.quality === 'high', '损坏的存档不应影响默认设置');
        expect(errs.length === 0, '坏存档路径不应报错：' + JSON.stringify(errs));
      }
      await p.locator('#btn-start').click();
      const play = await p.waitForFunction(() => window.__STAR_EMBER__.snapshot().state === 'playing', null, { timeout: 5000 }).then(() => p.evaluate(() => window.__STAR_EMBER__.snapshot()));
      expect(play.checkpointId === 'dawn' && play.completed === false && play.puzzle.progress === 0, '坏存档后新游戏应回到安全默认值');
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
