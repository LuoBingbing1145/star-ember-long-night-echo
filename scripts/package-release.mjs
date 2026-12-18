// 把 Vite 构建出的离线单文件复制为 release/index.html，并做基本体积检查。
import { copyFileSync, mkdirSync, statSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'dist/index.html');
const target = resolve(root, 'release/index.html');
const html = readFileSync(source, 'utf8');
if (/<script[^>]+src=|\shref=["']https?:/.test(html)) {
  console.error('发布检查失败：dist/index.html 仍包含外部脚本或远程链接。');
  process.exit(1);
}
mkdirSync(dirname(target), { recursive: true });
copyFileSync(source, target);
const size = statSync(target).size;
console.log(`release/index.html 已更新：${(size / 1024).toFixed(1)} KiB（单文件、无外部脚本）`);
