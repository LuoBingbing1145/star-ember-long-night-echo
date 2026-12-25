#!/usr/bin/env node
/**
 * 将 prototypes/mirror-lake/src 的规则/数据/会话与灰盒 UI 内联为一个可双击打开的单文件。
 * 不改正式游戏、不联网、不引入外部资源。
 * 用法（仓库根）：node prototypes/mirror-lake/greybox/build.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(here, '../src');

function stripModuleSyntax(source) {
  return source
    .replace(/^import\s+[^\n]*\n/gm, '')
    .replace(/^export\s+/gm, '');
}

const prototypeFiles = ['rules.js', 'puzzles.js', 'session.js'];
const bundled = prototypeFiles.map(function (name) {
  const code = stripModuleSyntax(readFileSync(join(srcDir, name), 'utf8'));
  return '// ===== prototypes/mirror-lake/src/' + name + ' =====\n' + code.trimEnd();
}).join('\n\n');

const app = readFileSync(join(here, 'app.js'), 'utf8').trimEnd();
const script = "(() => {\n'use strict';\n" + bundled + '\n\n// ===== prototypes/mirror-lake/greybox/app.js =====\n' + app + '\n})();\n';
const css = readFileSync(join(here, 'styles.css'), 'utf8');
const template = readFileSync(join(here, 'template.html'), 'utf8');

let html = template.replace('/*__STYLES__*/', function () { return css; });
html = html.replace('/*__SCRIPT__*/', function () { return script; });

if (html.includes('/*__STYLES__*/') || html.includes('/*__SCRIPT__*/')) {
  throw new Error('模板占位符替换失败');
}
if (/<script[^>]+\bsrc\s*=/i.test(html) || /<link[^>]+\bhref\s*=\s*["']https?:/i.test(html)) {
  throw new Error('生成物包含外部脚本或样式引用');
}

const outFile = join(here, 'index.html');
writeFileSync(outFile, html, 'utf8');
console.log('已生成 ' + outFile + '（' + Buffer.byteLength(html, 'utf8') + ' 字节）');
