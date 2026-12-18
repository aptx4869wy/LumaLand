#!/usr/bin/env node
/**
 * 地图渲染预览：把与小程序完全相同的渲染器代码放到无头浏览器里截图。
 * 用途是在开发阶段校准配色、光效和标注，不能替代开发者工具与真机测试
 * （字体、画布实现和性能在真机上可能不同）。
 *
 * 用法：node tools/render-map-preview.mjs [scene ...]
 * 输出：tools/.preview/<scene>.png
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tools/.preview');
const DIST = path.join(ROOT, 'dist/functions');
const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
];

const scenes = process.argv.slice(2);
const names = scenes.length ? scenes : ['empty', 'explored', 'zoom', 'lighting'];

function build() {
  execFileSync(process.execPath, [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', path.join(ROOT, 'tsconfig.functions.json')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

const MODULES = [
  'miniprogram/core/map/geo-data.js',
  'miniprogram/core/map/projection.js',
  'miniprogram/core/map/renderer.js',
  'miniprogram/core/map/camera.js',
  'miniprogram/core/map/cluster.js',
  'miniprogram/core/map/palette.js',
  'miniprogram/core/map/geometry.js',
  'shared/constants.js',
  'shared/types.js',
  'shared/region.js',
  'shared/validate.js',
];

function bundle() {
  const files = MODULES.map((m) => path.join(DIST, m)).filter((f) => fs.existsSync(f));
  files.push(path.join(ROOT, 'miniprogram/data/china.js'));
  const entries = [];
  for (const f of files) {
    // 注册名：地图模块相对于 dist/functions，数据文件相对于项目根目录
    const rel = f.startsWith(DIST) ? path.relative(DIST, f).replace(/\\/g, '/') : path.relative(ROOT, f).replace(/\\/g, '/');
    // 不能用模板字符串拼接源码，否则源码里的反引号和 ${} 会被解析
    const code = 'function (require, module, exports) {\n' + fs.readFileSync(f, 'utf8') + '\n}';
    entries.push(JSON.stringify(rel) + ': ' + code);
    // 地图模块按小程序内的路径引用共享代码，这里登记一个同名别名
    if (rel.startsWith('shared/')) entries.push(JSON.stringify('miniprogram/' + rel) + ': ' + code);
  }
  const runtime = `
(function () {
  var registry = {
__ENTRIES__
  };
  var cache = {};
  var req = function (id, from) {
    var key = id;
    if (id.charAt(0) === '.') key = pathNorm(from, id);
    if (key.slice(-3) !== '.js') key += '.js';
    if (cache[key]) return cache[key].exports;
    if (!registry[key]) throw new Error('找不到模块: ' + key);
    var mod = { exports: {} };
    cache[key] = mod;
    registry[key](function (p) { return req(p, key); }, mod, mod.exports);
    return mod.exports;
  };
  function pathNorm(from, rel) {
    var parts = from.split('/').slice(0, -1);
    rel.split('/').forEach(function (p) {
      if (p === '..') parts.pop(); else if (p !== '.') parts.push(p);
    });
    return parts.join('/');
  }
  window.req = function (id) { return req(id, 'x.js'); };
})();
`;
  return runtime.replace('__ENTRIES__', entries.join(',\n'));
}

const PAGE = (scene) => `<!doctype html>
<html><head><meta charset="utf-8">
<script>window.onerror = function (m, s, l, c, e) { document.title = 'ERR ' + m + ' @' + l + ':' + c + ' ' + ((e && e.stack) || ''); };</script>
<style>html,body{margin:0;background:#fff}canvas{display:block}</style></head>
<body><canvas id="c" width="750" height="1300"></canvas>
<script>${bundle()}</script>
<script>
var W = 375, H = 650;
var cv = document.getElementById('c');
var ctx = cv.getContext('2d');
var geo = req('miniprogram/core/map/geo-data.js');
var cam = req('miniprogram/core/map/camera.js');
var renderer = req('miniprogram/core/map/renderer.js');
var palette = req('miniprogram/core/map/palette.js');
var china = geo.decodeNational(req('miniprogram/data/china.js'));
var Projection = req('miniprogram/core/map/projection.js').Projection;
var projection = new Projection(china.meta);
var fit = cam.fitCamera(china.meta.bbox, W, H, 16, 0, 0);
var markerAt = function (lng, lat, category) { var p = projection.project(lng, lat); return { x: p[0], y: p[1], category: category }; };

var state = {
  width: W, height: H, camera: fit, fitScale: fit.scale, layer: china, dashLines: china.dashLines,
  stats: {}, markers: [], selected: null, pressed: null, press: 0, lit: null, location: null, pulse: 0,
  projection: projection, palette: palette.LIGHT_PALETTE, fast: false
};

var scene = ${JSON.stringify(scene)};
if (scene === 'explored' || scene === 'zoom' || scene === 'lighting') {
  state.stats = {
    110000: { count: 3, rich: 2 }, 130000: { count: 2, rich: 0 }, 320000: { count: 4, rich: 3 },
    330000: { count: 2, rich: 1 }, 440000: { count: 5, rich: 4 }, 510000: { count: 2, rich: 0 },
    650000: { count: 1, rich: 1 }, 230000: { count: 1, rich: 0 }, 610000: { count: 1, rich: 0 },
    530000: { count: 3, rich: 2 }, 370000: { count: 2, rich: 0 }, 500000: { count: 1, rich: 1 }
  };
  state.markers = [
    markerAt(116.40, 39.90, 'scenic'), markerAt(116.30, 39.95, 'food'), markerAt(116.46, 39.92, 'hotel'),
    markerAt(114.50, 38.04, 'scenic'), markerAt(118.78, 32.04, 'scenic'), markerAt(120.15, 30.28, 'nature'),
    markerAt(113.28, 23.13, 'food'), markerAt(113.60, 22.94, 'scenic'), markerAt(114.06, 22.55, 'mall'),
    markerAt(104.07, 30.66, 'food'), markerAt(87.62, 43.80, 'nature'), markerAt(103.83, 36.06, 'scenic'),
    markerAt(126.64, 45.76, 'scenic'), markerAt(102.71, 25.04, 'nature'), markerAt(117.00, 36.68, 'restaurant'),
    markerAt(106.55, 29.56, 'hotel'), markerAt(121.47, 31.23, 'fun')
  ];
}
if (scene === 'zoom') {
  var gz = projection.project(113.3, 23.1);
  state.camera = { cx: gz[0], cy: gz[1], scale: fit.scale * 4.2 };
}
if (scene === 'lighting') {
  state.selected = 440000;
  state.lit = { code: 330000, t: 0.45 };
  state.pressed = 510000; state.press = 1;
  var loc = projection.project(117.2, 39.1);
  state.location = { x: loc[0], y: loc[1] }; state.pulse = 0.5;
}
ctx.scale(2, 2);
renderer.drawMap(ctx, state);
</script></body></html>`;

fs.mkdirSync(OUT, { recursive: true });
build();
const chrome = CHROME_CANDIDATES.find((c) => fs.existsSync(c));
if (!chrome) {
  console.error('未找到 Chrome 或 Edge，无法生成预览');
  process.exit(1);
}
for (const scene of names) {
  const html = path.join(OUT, `${scene}.html`);
  fs.writeFileSync(html, PAGE(scene));
  const png = path.join(OUT, `${scene}.png`);
  execFileSync(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    `--screenshot=${png}`,
    '--window-size=750,1300',
    '--virtual-time-budget=2000',
    `file:///${html.replace(/\\/g, '/')}`,
  ], { stdio: 'ignore' });
  // 截图前确认页面脚本没有抛错，否则输出空白图而不易察觉
  const dom = execFileSync(chrome, ['--headless=new', '--disable-gpu', '--dump-dom', `file:///${html.replace(/\\/g, '/')}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const err = /<title>ERR[^<]*/.exec(dom);
  if (err) {
    console.error(`${scene}: 页面脚本出错\n  ${err[0].slice(7)}`);
    process.exitCode = 1;
    continue;
  }
  console.log(`${scene} -> ${path.relative(ROOT, png)}`);
}
