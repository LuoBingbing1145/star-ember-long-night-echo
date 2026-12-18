// 一键验收：先跑纯逻辑单元测试，再跑真实 Edge 无头端到端验收。
// 使用：pnpm test（需先 pnpm build 生成 release/index.html）。
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UNIT_DIR = resolve(ROOT, 'tests/unit');
const unitFiles = readdirSync(UNIT_DIR).filter((name) => name.endsWith('.test.mjs')).sort().map((name) => resolve(UNIT_DIR, name));

function run(title, args) {
  console.log('\n== ' + title + ' ==');
  const result = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
  if (result.error) {
    console.error('无法启动测试进程：' + result.error.message);
    return false;
  }
  if (result.signal) console.error('测试进程被信号终止：' + result.signal);
  return result.status === 0;
}

let ok = run('单元测试（' + unitFiles.length + ' 个文件）', ['--test', ...unitFiles]);
if (!ok) {
  console.error('\n单元测试失败，停止后续验收。');
  process.exitCode = 1;
} else {
  const release = resolve(ROOT, 'release/index.html');
  if (!existsSync(release) && !process.env.E2E_URL && !process.argv.some((arg) => arg.startsWith('--url='))) {
    console.error('\n找不到 release/index.html；请先运行 pnpm build。');
    process.exitCode = 1;
  } else {
    ok = run('端到端验收（真实 Edge 无头）', [resolve(ROOT, 'tests/e2e.mjs'), ...process.argv.slice(2)]);
    if (!ok) {
      console.error('\n端到端验收未通过。截图与摘要见 test-results/。');
      process.exitCode = 1;
    } else {
      console.log('\n全部验收通过。');
    }
  }
}
