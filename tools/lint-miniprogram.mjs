#!/usr/bin/env node
/**
 * 小程序静态检查。
 * 开发者工具未运行时，这里能提前发现一类常见错误：
 *   - app.json 中的页面、标签栏图标文件不存在
 *   - usingComponents 指向的组件不存在
 *   - WXML 标签未闭合、属性引号或 {{ }} 不成对
 *   - WXML 绑定的处理函数在对应的 TS 中没有定义
 *   - 使用了未定义的图标名
 * 它不能替代开发者工具与真机测试。
 *
 * 用法：node tools/lint-miniprogram.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MP = path.join(ROOT, 'miniprogram');
const errors = [];
const fail = (msg) => errors.push(msg);

const exists = (p) => fs.existsSync(p);
const read = (p) => fs.readFileSync(p, 'utf8');

// ---------- 图标 ----------
const iconsSrc = read(path.join(MP, 'core/ui/icons.ts'));
const iconNames = new Set([...iconsSrc.matchAll(/^\s{2}'?([\w-]+)'?: '/gm)].map((m) => m[1]));

// ---------- 方法名 ----------
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'new', 'await', 'else', 'try', 'do']);
function methodNames(ts) {
  const names = new Set();
  for (const m of ts.matchAll(/^\s+(?:async\s+)?([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/gm)) {
    if (!KEYWORDS.has(m[1])) names.add(m[1]);
  }
  return names;
}

// ---------- WXML ----------
const VOID_TAGS = new Set(['input', 'image', 'icon', 'progress', 'slider', 'switch', 'import', 'include', 'wxs', 'camera', 'live-player', 'video', 'map', 'checkbox', 'radio', 'form']);

function lintWxml(file, methods) {
  const src = read(file);
  const rel = path.relative(ROOT, file);
  // 去掉注释
  const code = src.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
  const stack = [];
  const tagRe = /<(\/?)([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  let m;
  while ((m = tagRe.exec(code))) {
    const [, closing, tag, attrText] = m;
    // 自闭合的斜杠会被属性部分吞掉，这里单独判断
    const selfClose = /\/\s*$/.test(attrText) ? '/' : '';
    const attrs = selfClose ? attrText.replace(/\/\s*$/, '') : attrText;
    const line = code.slice(0, m.index).split('\n').length;
    if (closing) {
      const top = stack.pop();
      if (!top) fail(`${rel}:${line} 多余的结束标签 </${tag}>`);
      else if (top.tag !== tag) fail(`${rel}:${line} 结束标签 </${tag}> 与开始标签 <${top.tag}>（第 ${top.line} 行）不匹配`);
      continue;
    }
    if (!selfClose && !VOID_TAGS.has(tag)) stack.push({ tag, line });

    // 属性：引号必须成对
    if ((attrs.match(/"/g) ?? []).length % 2 !== 0) fail(`${rel}:${line} <${tag}> 的属性引号不成对`);
    if ((attrs.match(/'/g) ?? []).length % 2 !== 0) fail(`${rel}:${line} <${tag}> 的属性单引号不成对`);
    // {{ }} 必须成对，且不允许嵌套
    for (const mustache of attrs.matchAll(/\{\{([^{}]*)\}\}/g)) {
      void mustache;
    }
    const open = (attrs.match(/\{\{/g) ?? []).length;
    const close = (attrs.match(/\}\}/g) ?? []).length;
    if (open !== close) fail(`${rel}:${line} <${tag}> 的 {{ }} 不成对`);
    // 嵌套的 {{ {{ }} }}
    if (/\{\{[^}]*\{\{/.test(attrs)) fail(`${rel}:${line} <${tag}> 存在嵌套的 {{ }}，WXML 不支持`);

    // 同时支持 bindtap、bind:tap、catch:tap 等写法
    for (const attr of attrs.matchAll(/(?:bind|catch|mut-bind|capture-bind|capture-catch)(?::|-)?([\w-]+)\s*=\s*"([^"]*)"/g)) {
      const handler = attr[2];
      if (handler.includes('{{')) continue; // 动态绑定，无法静态检查
      if (!methods.has(handler)) fail(`${rel}:${line} 绑定了不存在的处理函数 ${handler}（事件 ${attr[1]}）`);
    }
    for (const attr of attrs.matchAll(/\bname\s*=\s*"([\w-]+)"/g)) {
      if (tag === 'll-icon' && !iconNames.has(attr[1])) fail(`${rel}:${line} 使用了未定义的图标 "${attr[1]}"`);
    }
  }
  for (const left of stack) fail(`${rel}:${left.line} 标签 <${left.tag}> 没有闭合`);
  // 文本节点中的 {{ }}
  const text = code.replace(tagRe, '');
  if ((text.match(/\{\{/g) ?? []).length !== (text.match(/\}\}/g) ?? []).length) fail(`${rel} 文本中的 {{ }} 不成对`);
}

// ---------- 页面与组件 ----------
function lintUnit(base, from) {
  for (const ext of ['.ts', '.json', '.wxml', '.wxss']) {
    if (!exists(base + ext)) fail(`${path.relative(ROOT, base + ext)} 缺少（被 ${from} 引用）`);
  }
  if (!exists(base + '.json') || !exists(base + '.wxml') || !exists(base + '.ts')) return;
  const config = JSON.parse(read(base + '.json'));
  for (const [name, target] of Object.entries(config.usingComponents ?? {})) {
    const compBase = target.startsWith('/') ? path.join(MP, target.slice(1)) : path.resolve(path.dirname(base), target);
    // 入口文件为 TS（由开发者工具编译）或 JS
    if (!exists(compBase + '.ts') && !exists(compBase + '.js')) fail(`${path.relative(ROOT, base)}.json 中的组件 ${name} 指向不存在的文件 ${target}`);
    for (const ext of ['.json', '.wxml']) {
      if (!exists(compBase + ext)) fail(`${path.relative(ROOT, base)}.json 中的组件 ${name} 指向不存在的文件 ${target}${ext}`);
    }
  }
  lintWxml(base + '.wxml', methodNames(read(base + '.ts')));
}

const app = JSON.parse(read(path.join(MP, 'app.json')));
for (const page of app.pages) lintUnit(path.join(MP, page), 'app.json');
for (const item of app.tabBar?.list ?? []) {
  if (!app.pages.includes(item.pagePath)) fail(`标签栏页面 ${item.pagePath} 不在 pages 中`);
  for (const key of ['iconPath', 'selectedIconPath']) {
    if (!exists(path.join(MP, item[key]))) fail(`标签栏图标不存在：${item[key]}`);
  }
}

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? e.name === 'node_modules' ? [] : walk(p) : [p];
  });
for (const file of walk(path.join(MP, 'components')).filter((f) => f.endsWith('.wxml'))) {
  const base = file.replace(/\.wxml$/, '');
  lintUnit(base, 'components');
}

if (errors.length) {
  console.error(`静态检查发现 ${errors.length} 个问题：`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`静态检查通过：${app.pages.length} 个页面、${app.tabBar?.list?.length ?? 0} 个标签页、${iconNames.size} 个图标`);
