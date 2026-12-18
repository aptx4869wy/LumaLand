#!/usr/bin/env node
/**
 * 整理编译后的云函数，产出可直接在开发者工具中“上传并部署”的目录：
 *   dist/functions/cloudfunctions/<name>/
 *     index.js        入口
 *     package.json    依赖声明（云端安装）
 *     shared/         该函数用到的共享代码
 *
 * 在 npm run build:functions 的 tsc 之后执行。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist/functions');
const FN_SRC = path.join(ROOT, 'cloudfunctions');
const FN_OUT = path.join(OUT, 'cloudfunctions');
const SHARED_OUT = path.join(OUT, 'shared');

if (!fs.existsSync(FN_OUT)) {
  console.error('未找到编译产物，请先执行 tsc -p tsconfig.functions.json');
  process.exit(1);
}

const copyDir = (from, to) => {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else fs.copyFileSync(src, dest);
  }
};

// 地图数据（JS 模块）不经过 tsc，测试与预览需要它们随编译产物一起存在
const DATA_SRC = path.join(ROOT, 'miniprogram/data');
// 源码中 core/ 下的模块以 ../data 引用，对应编译产物的 dist/functions/miniprogram/data
const DATA_OUT = path.join(OUT, 'miniprogram/data');
fs.rmSync(DATA_OUT, { recursive: true, force: true });
copyDir(DATA_SRC, DATA_OUT);

const names = fs.readdirSync(FN_SRC, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
for (const name of names) {
  const dir = path.join(FN_OUT, name);
  if (!fs.existsSync(path.join(dir, 'index.js'))) {
    console.warn(`  跳过 ${name}：没有编译产物`);
    continue;
  }
  fs.copyFileSync(path.join(FN_SRC, name, 'package.json'), path.join(dir, 'package.json'));
  copyDir(SHARED_OUT, path.join(dir, 'shared'));
  console.log(`  ${name}`);
}
console.log(`stage-functions: 已整理 ${names.length} 个云函数到 dist/functions/cloudfunctions`);
