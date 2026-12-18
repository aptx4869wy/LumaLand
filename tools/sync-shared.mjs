#!/usr/bin/env node
/**
 * 把 shared/ 下的共享代码同步到小程序目录。
 * 小程序打包时不能引用 miniprogram/ 之外的文件，因此需要一份拷贝；
 * 只同步顶层文件（服务端专用代码位于 shared/server，不进入小程序包）。
 * 修改 shared/ 后需执行：npm run sync
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'shared');
const DEST = path.join(ROOT, 'miniprogram/shared');

fs.mkdirSync(DEST, { recursive: true });
let count = 0;
for (const file of fs.readdirSync(SRC)) {
  if (!file.endsWith('.ts')) continue;
  fs.copyFileSync(path.join(SRC, file), path.join(DEST, file));
  count++;
}
console.log(`sync-shared: 已同步 ${count} 个文件到 miniprogram/shared`);
