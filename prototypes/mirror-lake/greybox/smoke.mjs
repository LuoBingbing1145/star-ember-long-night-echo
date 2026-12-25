#!/usr/bin/env node
/**
 * 独立灰盒的浏览器冒烟：用 Playwright-core 驱动本机 Edge 无头打开 index.html，
 * 验证四关可通关、错误反馈、重置、倒影遮罩、提示与主持记录。
 * 用法（仓库根）：node prototypes/mirror-lake/greybox/smoke.mjs
 * 可用 EDGE_PATH 指定浏览器；截图输出到 test-results/（已在 .gitignore）。
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const shotDir = resolve(root, 'test-results');
mkdirSync(shotDir, { recursive: true });

const candidates = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome'
].filter(Boolean);
const executablePath = candidates.find((candidate) => existsSync(candidate));
assert.ok(executablePath, '找不到 Edge；请设置 EDGE_PATH 指向 Edge/Chromium 可执行文件');

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--disable-gpu', '--mute-audio']
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
const externalRequests = [];
page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push('console: ' + message.text());
});
page.on('request', (request) => {
  if (!request.url().startsWith('file:')) externalRequests.push(request.url());
});

const textOf = async (selector) => (await page.locator(selector).innerText()).trim();
const pathPoints = async () => page.locator('#reflectionSvg polyline.gb-path').getAttribute('points');
const screenshot = async (name) => page.screenshot({ path: resolve(shotDir, name), fullPage: true });

try {
  await page.goto(pathToFileURL(resolve(here, 'index.html')).href);
  await page.locator('#startBtn').waitFor({ state: 'visible' });
  await screenshot('greybox-01-intro.png');
  await page.locator('#startBtn').click();
  await page.locator('#board [data-kind="source"]').waitFor({ state: 'visible' });

  // ---- m1 初响：直接共鸣 ----
  assert.match(await textOf('#levelTitle'), /初响/);
  assert.ok((await page.locator('#reflectionSvg polyline.gb-path').count()) === 1, '倒影应有一条预演光路');
  assert.ok((await pathPoints()).length > 0);
  await page.locator('#board [data-kind="source"]').click();
  assert.match(await textOf('#feedbackText'), /光桥/);
  assert.equal(await page.locator('#nextBtn').isVisible(), true);
  await screenshot('greybox-02-m1-solved.png');
  await page.locator('#nextBtn').click();

  // ---- m2 折光：转镜后倒影改道，再一次共鸣点亮双灯 ----
  assert.match(await textOf('#levelTitle'), /折光/);
  const m2Before = await pathPoints();
  await page.locator('#board [data-kind="mirror"][data-mirror-id="m1"]').click();
  const m2After = await pathPoints();
  assert.notEqual(m2After, m2Before, '旋转镜子后倒影路径应更新');
  assert.match(await textOf('#feedbackText'), /日晷镜 1 转成了/);
  await page.locator('#board [data-kind="source"]').click();
  assert.match(await textOf('#feedbackText'), /光桥/);
  await page.locator('#nextBtn').click();

  // ---- m3 先后：先试错→重置→点亮月牙→转回→点亮满月 ----
  assert.match(await textOf('#levelTitle'), /先后/);
  await page.locator('#board [data-kind="source"]').click();
  assert.match(await textOf('#feedbackText'), /满月灯没有接应/);
  assert.equal(await page.locator('.cell.light.refused').count(), 1, '错序应标出未接应的满月灯');
  await page.keyboard.press('r');
  assert.match(await textOf('#feedbackText'), /已回到本节开始/);
  assert.equal(await page.locator('.cell.light.refused').count(), 0);
  await page.keyboard.press('1');
  assert.match(await textOf('#feedbackText'), /日晷镜 1 转成了/);
  await page.keyboard.press('e');
  assert.match(await textOf('#feedbackText'), /月牙灯/);
  assert.equal(await page.locator('.cell.light.lit').count(), 1);
  await page.keyboard.press('1');
  await page.keyboard.press('e');
  assert.match(await textOf('#feedbackText'), /光桥/);
  await page.locator('#nextBtn').click();

  // ---- m4 镜湖回廊：提示、遮罩、用两面镜完成综合关 ----
  assert.match(await textOf('#levelTitle'), /镜湖回廊/);
  await page.locator('#whisperBtn').click();
  assert.match(await textOf('#hintOutput'), /低语/);
  await page.locator('#explicitBtn').click();
  assert.match(await textOf('#hintOutput'), /明确提示/);
  await page.locator('#hideReflectionBtn').click();
  assert.equal(await page.locator('#reflectionMask').isVisible(), true);
  assert.equal(await page.locator('#reflectionSvg').isVisible(), false);
  await page.locator('#hideReflectionBtn').click();
  assert.equal(await page.locator('#reflectionSvg').isVisible(), true);
  await page.keyboard.press('1'); // m1: \ -> /
  await page.keyboard.press('e'); // 月牙灯
  assert.match(await textOf('#feedbackText'), /月牙灯/);
  await page.keyboard.press('1'); // m1: / -> \
  await page.keyboard.press('2'); // m2: / -> \
  await page.keyboard.press('e'); // 满月灯
  assert.match(await textOf('#feedbackText'), /光桥/);
  assert.equal(await page.locator('#nextBtn').isVisible(), true);
  assert.match(await textOf('#nextBtn'), /查看试玩小结/);
  await screenshot('greybox-03-m4-solved.png');
  await page.locator('#nextBtn').click();

  // ---- 试玩小结与主持记录 ----
  assert.equal(await page.locator('#summary').isVisible(), true);
  assert.equal(await page.locator('#summaryBody tr').count(), 4);
  const summaryText = (await page.locator('#summaryText').textContent()) || '';
  for (const id of ['m1 初响', 'm2 折光', 'm3 先后', 'm4 镜湖回廊']) {
    assert.ok(summaryText.includes(id), '总结应包含 ' + id);
  }
  assert.ok(summaryText.includes('明确提示'), 'm4 请求过明确提示');
  assert.match(summaryText, /m1 初响：完成/);
  assert.match(summaryText, /倒影遮罩：用过/);
  assert.match(summaryText, /重置 1/);
  await screenshot('greybox-04-summary.png');

  assert.deepEqual(errors, [], '不应有页面异常或控制台 error');
  assert.deepEqual(externalRequests, [], '不应有外部请求');
  console.log('灰盒冒烟通过：4 关通关；错序反馈、重置、倒影遮罩、三级提示、总结记录正常；0 页面错误；0 外部请求。');
  console.log('截图：test-results/greybox-01-intro.png、greybox-02-m1-solved.png、greybox-03-m4-solved.png、greybox-04-summary.png');
} finally {
  await browser.close();
}
