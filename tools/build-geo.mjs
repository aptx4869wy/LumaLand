#!/usr/bin/env node
/**
 * 地图数据构建管线
 *
 * 输入：阿里云 DataV GeoAtlas 行政区划边界（GCJ-02 经纬度）
 *   https://geo.datav.aliyun.com/areas_v3/bound/100000_full.json        全国省级
 *   https://geo.datav.aliyun.com/areas_v3/bound/{省级 adcode}_full.json  省内城市级
 *
 * 输出：
 *   miniprogram/data/china.js                              全国省级边界（主包，3 级 LOD）
 *   miniprogram/data/regions/{adcode}.js                   省内城市边界（主包，按需 require）
 *
 * 处理：
 *   1. 经纬度投影为等积圆锥投影（Albers），单位为米，投影参数写入数据头，渲染端从数据头读取。
 *   2. 按投影距离做 Douglas-Peucker 抽稀，生成多级细节（LOD）。
 *   3. 坐标取整为 10 米单位并做增量编码，压缩体积。
 *   4. 用 polylabel 计算每个区域最适合放置名称的位置。
 *
 * 用法：node tools/build-geo.mjs [--src .geo-cache/src] [--out miniprogram]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const SRC = path.resolve(ROOT, readArg('src', '.geo-cache/src'));
const OUT = path.resolve(ROOT, readArg('out', 'miniprogram'));

/** 中国常用的等积圆锥投影参数：中央经线 105°E，标准纬线 25°N / 47°N */
const PROJ = { lon0: 105, lat1: 25, lat2: 47, lat0: 0 };

const PROVINCE_CODES = [
  110000, 120000, 130000, 140000, 150000, 210000, 220000, 230000, 310000, 320000, 330000, 340000, 350000,
  360000, 370000, 410000, 420000, 430000, 440000, 450000, 460000, 500000, 510000, 520000, 530000, 540000,
  610000, 620000, 630000, 640000, 650000, 710000, 810000, 820000,
];

/** 全国图参考视口宽度（逻辑像素），LOD 抽稀容差以“参考像素”为单位 */
const REF_WIDTH = 375;
/** 全国图三级细节的容差（参考像素） */
const NATIONAL_LOD_TOL = [0.055, 0.03, 0.012];
/** 十段线要素的 adcode，不作抽稀 */
const DASH_LINE_ADCODE = '100000_JD';
const SCALE = 0.1; // 存储单位：10 米

const rad = (d) => (d * Math.PI) / 180;
/** 圆锥常数 n = (sin φ1 + sin φ2) / 2 */
const sinN = (Math.sin(rad(PROJ.lat1)) + Math.sin(rad(PROJ.lat2))) / 2;
const C = Math.cos(rad(PROJ.lat1)) ** 2 + 2 * sinN * Math.sin(rad(PROJ.lat1));
const EARTH_RADIUS = 6371000;
const RHO0 = (Math.sqrt(C - 2 * sinN * Math.sin(rad(PROJ.lat0))) / sinN) * EARTH_RADIUS;

/** 经纬度（度）→ 投影坐标（米） */
function project(lng, lat) {
  const rho = (Math.sqrt(Math.max(0, C - 2 * sinN * Math.sin(rad(lat)))) / sinN) * EARTH_RADIUS;
  const theta = sinN * (rad(lng - PROJ.lon0));
  return [rho * Math.sin(theta), RHO0 - rho * Math.cos(theta)];
}

const distSq = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;

function segDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  if (len === 0) return distSq(px, py, ax, ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return distSq(px, py, ax + t * dx, ay + t * dy);
}

/** Douglas-Peucker 抽稀（迭代实现，避免长环递归过深） */
function simplify(points, tol) {
  if (points.length <= 4) return points;
  const tolSq = tol * tol;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let max = tolSq;
    let idx = -1;
    const [ax, ay] = points[s];
    const [bx, by] = points[e];
    for (let i = s + 1; i < e; i++) {
      const d = segDistSq(points[i][0], points[i][1], ax, ay, bx, by);
      if (d > max) {
        max = d;
        idx = i;
      }
    }
    if (idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
  return out;
}

function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return a / 2;
}

function bboxOf(ring) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function ringBBoxArea(ring) {
  const [minX, minY, maxX, maxY] = bboxOf(ring);
  return (maxX - minX) * (maxY - minY);
}

/**
 * polylabel：求多边形“视觉中心”（离边界最远的内点），作为名称标注位置。
 * 返回 [x, y, 到边界的距离]。
 */
function polylabel(ring, precision = 200) {
  const [minX, minY, maxX, maxY] = bboxOf(ring);
  const w = maxX - minX;
  const h = maxY - minY;
  const cellSize = Math.min(w, h);
  if (cellSize === 0) return [minX, minY, 0];

  const distToRing = (px, py) => {
    let min = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const d = segDistSq(px, py, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
      if (d < min) min = d;
    }
    return Math.sqrt(min);
  };
  const insideRing = (px, py) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  const queue = [];
  // 以 d + h√2 作为单元格的上界，取上界最大的单元格
  const push = (cell) => {
    let i = queue.length;
    queue.push(cell);
    const key = cell.d + cell.h * Math.SQRT2;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (queue[p].d + queue[p].h * Math.SQRT2 >= key) break;
      queue[i] = queue[p];
      i = p;
    }
    queue[i] = cell;
  };
  const pop = () => {
    const top = queue[0];
    const last = queue.pop();
    if (queue.length) {
      const key = last.d + last.h * Math.SQRT2;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let c = i;
        if (l < queue.length && queue[l].d + queue[l].h * Math.SQRT2 > key) c = l;
        if (r < queue.length && queue[r].d + queue[r].h * Math.SQRT2 > (c === l ? queue[l].d + queue[l].h * Math.SQRT2 : key)) c = r;
        if (c === i) break;
        queue[i] = queue[c];
        i = c;
      }
      queue[i] = last;
    }
    return top;
  };
  /** 以 (x, y) 为中心、h 为半边长的单元格 */
  const enqueue = (x, y, h) => {
    // 与多边形外接框不相交的单元格直接丢弃
    if (x + h < minX || x - h > maxX || y + h < minY || y - h > maxY) return;
    push({ x, y, h, d: insideRing(x, y) ? distToRing(x, y) : 0 });
  };

  const half = cellSize / 2;
  for (let x = minX; x < maxX; x += cellSize) {
    for (let y = minY; y < maxY; y += cellSize) enqueue(x + half, y + half, half);
  }
  for (let x = minX; x < maxX; x += cellSize) {
    enqueue(x + half, minY - half, half);
    enqueue(x + half, maxY + half, half);
  }
  for (let y = minY; y < maxY; y += cellSize) {
    enqueue(minX - half, y + half, half);
    enqueue(maxX + half, y + half, half);
  }

  let best = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, h: half, d: -1 };
  while (queue.length) {
    const cell = pop();
    if (cell.d > best.d) best = cell;
    // 单元格上界不可能超过当前最优值时停止细分
    if (cell.d + cell.h * Math.SQRT2 - best.d <= precision) continue;
    const q = cell.h / 2;
    enqueue(cell.x - q, cell.y - q, q);
    enqueue(cell.x + q, cell.y - q, q);
    enqueue(cell.x - q, cell.y + q, q);
    enqueue(cell.x + q, cell.y + q, q);
  }
  return [best.x, best.y, Math.max(0, best.d)];
}

/**
 * 紧凑字符串编码（与 miniprogram/core/map/geo-data.ts 的解码器一一对应）：
 *   每个环是一个字符串，首点 x、y 各 4 位，其后每个增量 dx、dy 各 2 位；
 *   每一位是 86 进制数字，字符码 40..125 跳过 92（反斜杠），数值用 zigzag 编码；
 *   4 位可表示 ±27359405，2 位可表示 -3698..3697，单位为 10 米。
 *   增量超出范围的线段由编码器插入共线的中间点。
 */
const BASE = 86;
const MAX_ABS = (BASE ** 4 - 1) / 2;
const MAX_DELTA = BASE ** 2 / 2 - 1;

const digitChar = (d) => {
  let c = 40 + d;
  if (c >= 92) c++;
  return String.fromCharCode(c);
};
const zigzag = (v) => (v >= 0 ? v * 2 : -v * 2 - 1);
const encAbs = (v) => {
  if (Math.abs(v) > MAX_ABS) throw new Error(`坐标超出编码范围: ${v}`);
  const z = zigzag(v);
  return (
    digitChar(z % BASE) +
    digitChar(Math.floor(z / BASE) % BASE) +
    digitChar(Math.floor(z / BASE ** 2) % BASE) +
    digitChar(Math.floor(z / BASE ** 3))
  );
};
const encDelta = (v) => {
  if (Math.abs(v) > MAX_DELTA) throw new Error(`增量超出编码范围: ${v}`);
  const z = zigzag(v);
  return digitChar(z % BASE) + digitChar(Math.floor(z / BASE));
};

/** 环（米）→ 编码字符串 */
function encodeRing(ring) {
  const pts = [];
  let px = Math.round(ring[0][0] * SCALE);
  let py = Math.round(ring[0][1] * SCALE);
  pts.push(px, py);
  /** 从当前点走向 (x, y)，增量过大时插入共线的中间点 */
  const walkTo = (x, y) => {
    const ox = px;
    const oy = py;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x - ox), Math.abs(y - oy)) / MAX_DELTA));
    for (let s = 1; s <= steps; s++) {
      const ix = ox + Math.round(((x - ox) * s) / steps);
      const iy = oy + Math.round(((y - oy) * s) / steps);
      if (ix === px && iy === py) continue;
      pts.push(ix, iy);
      px = ix;
      py = iy;
    }
  };
  for (let i = 1; i < ring.length; i++) {
    walkTo(Math.round(ring[i][0] * SCALE), Math.round(ring[i][1] * SCALE));
  }
  // 保证闭合
  if (pts[pts.length - 2] !== pts[0] || pts[pts.length - 1] !== pts[1]) walkTo(pts[0], pts[1]);
  if (pts.length < 8) return '';
  let out = encAbs(pts[0]) + encAbs(pts[1]);
  for (let i = 2; i < pts.length; i += 2) out += encDelta(pts[i] - pts[i - 2]) + encDelta(pts[i + 1] - pts[i - 1]);
  return out;
}

/** 编码字符串 → 环（米），仅构建脚本自检使用 */
function decodeRing(encoded) {
  const val = (ch) => {
    let c = ch.charCodeAt(0);
    if (c > 92) c--;
    return c - 40;
  };
  const unzig = (z) => (z % 2 ? -(z + 1) / 2 : z / 2);
  const pts = [];
  let x = unzig(val(encoded[0]) + val(encoded[1]) * BASE + val(encoded[2]) * BASE ** 2 + val(encoded[3]) * BASE ** 3);
  let y = unzig(val(encoded[4]) + val(encoded[5]) * BASE + val(encoded[6]) * BASE ** 2 + val(encoded[7]) * BASE ** 3);
  pts.push([x * SCALE, y * SCALE]);
  for (let i = 8; i < encoded.length; i += 4) {
    x += unzig(val(encoded[i]) + val(encoded[i + 1]) * BASE);
    y += unzig(val(encoded[i + 2]) + val(encoded[i + 3]) * BASE);
    pts.push([x * SCALE, y * SCALE]);
  }
  return pts;
}

/** GeoJSON 几何 → [{ outer: ring, holes: ring[] }]（投影后的米制坐标） */
function toPolygons(geometry) {
  const g = geometry;
  const groups = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const polys = [];
  for (const poly of groups) {
    const [outer, ...holes] = poly.map((ring) => ring.map(([lng, lat]) => project(lng, lat)));
    if (outer.length >= 4) polys.push({ outer, holes });
  }
  return polys;
}

const SHORT_NAMES = {
  150000: '内蒙古',
  450000: '广西',
  640000: '宁夏',
  650000: '新疆',
  810000: '香港',
  820000: '澳门',
};

/** 省级简称：去掉“省/市/自治区/特别行政区”等后缀 */
function shortName(name, code) {
  if (SHORT_NAMES[code]) return SHORT_NAMES[code];
  return name.replace(/(维吾尔|壮族|回族)?自治区$|特别行政区$|省$|市$/, '');
}

/**
 * 生成一个区域的一级 LOD。
 * tolMeters：抽稀容差（米）；keepAll：不抽稀、不丢弃小面。
 */
function buildLod(polys, tolMeters, keepAll = false) {
  const minDiag = keepAll ? 0 : tolMeters * 1.2;
  const out = [];
  for (const { outer, holes } of polys) {
    const diag = Math.sqrt(ringBBoxArea(outer));
    if (!keepAll && diag < minDiag) continue;
    const simp = keepAll ? outer : simplify(outer, tolMeters);
    if (simp.length < 4) continue;
    const encoded = [encodeRing(simp)];
    for (const hole of holes) {
      const hs = keepAll ? hole : simplify(hole, tolMeters);
      if (hs.length >= 4) encoded.push(encodeRing(hs));
    }
    out.push(encoded);
  }
  // 大的放前面，便于命中检测提前返回
  out.sort((a, b) => ringBBoxArea(decodeRing(b[0])) - ringBBoxArea(decodeRing(a[0])));
  return out;
}

function buildArea(polys) {
  let s = 0;
  for (const { outer, holes } of polys) s += Math.abs(ringArea(outer));
  return s;
}

/** 取面积最大的多边形求标注点 */
function labelOf(polys) {
  let biggest = polys[0];
  for (const p of polys) {
    if (Math.abs(ringArea(p.outer)) > Math.abs(ringArea(biggest.outer))) biggest = p;
  }
  const [x, y, d] = polylabel(biggest.outer);
  return [Math.round(x * SCALE), Math.round(y * SCALE), Math.round(d * SCALE)];
}

function bboxUnion(a, b) {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

const fmt = (v) => (Math.abs(v) < 1e-9 ? 0 : Math.round(v));
const writeModule = (file, obj) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = JSON.stringify(obj);
  fs.writeFileSync(file, `/* eslint-disable */\nmodule.exports = ${body};\n`);
  return Buffer.byteLength(body);
};

function main() {
  const national = JSON.parse(fs.readFileSync(path.join(SRC, '100000_full.json'), 'utf8'));
  const dash = national.features.find((f) => f.properties.adcode === DASH_LINE_ADCODE);

  // 全国外接框：由全部省级单位（含十段线）决定
  let bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const prepared = [];
  for (const f of national.features) {
    if (f === dash) continue;
    const polys = toPolygons(f.geometry);
    if (!polys.length) continue;
    for (const { outer } of polys) bbox = bboxUnion(bbox, bboxOf(outer));
    prepared.push({ f, polys });
  }
  const dashPolys = dash ? toPolygons(dash.geometry) : [];
  for (const { outer } of dashPolys) bbox = bboxUnion(bbox, bboxOf(outer));

  const refScale = REF_WIDTH / (bbox[2] - bbox[0]);
  const lods = NATIONAL_LOD_TOL.map((t) => t / refScale);

  const provinces = [];
  for (const { f, polys } of prepared) {
    const code = Number(f.properties.adcode);
    const name = f.properties.name;
    const label = labelOf(polys);
    provinces.push({
      code,
      name,
      short: shortName(name, code),
      /** 标注点及其到边界的距离（米），用于判断当前缩放下是否显示名称 */
      label,
      lods: lods.map((tol) => buildLod(polys, tol)),
    });
  }
  provinces.sort((a, b) => a.code - b.code);

  const nationalData = {
    meta: {
      source: 'DataV GeoAtlas areas_v3（GCJ-02）',
      proj: PROJ,
      /** 全国外接框（含南海诸岛与十段线），单位：10 米 */
      bbox: bbox.map((v) => Math.round(v * SCALE)),
      lodCount: lods.length,
      unitMeters: 1 / SCALE,
    },
    provinces,
    dashLines: buildLod(dashPolys, 0, true),
  };
  const natSize = writeModule(path.join(OUT, 'data/china.js'), nationalData);
  console.log(`china.js ${(natSize / 1024).toFixed(1)} KB，省级 ${provinces.length} 个`);

  // 省内城市级：放在主包内，按需 require（主包代码不能引用分包文件）
  const regionDir = path.join(OUT, 'data/regions');
  fs.rmSync(regionDir, { recursive: true, force: true });
  let regionTotal = 0;
  const summary = [];
  for (const code of PROVINCE_CODES) {
    const file = path.join(SRC, `${code}_full.json`);
    if (!fs.existsSync(file)) continue;
    let geo;
    try {
      geo = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      console.warn(`  跳过 ${code}（无城市级数据）`);
      continue;
    }
    const isMunicipality = [110000, 120000, 310000, 500000, 810000, 820000].includes(code);
    const cities = [];
    for (const f of geo.features) {
      const polys = toPolygons(f.geometry);
      if (!polys.length) continue;
      const bboxC = bboxOf(polys[0].outer);
      let bb = bboxC;
      for (const { outer } of polys) bb = bboxUnion(bb, bboxOf(outer));
      const ref = Math.max(bb[2] - bb[0], bb[3] - bb[1]) / REF_WIDTH;
      const tol = 0.03 * ref;
      const label = labelOf(polys);
      cities.push({
        code: Number(f.properties.adcode),
        name: f.properties.name,
        /** 直辖市/特区的下辖区县归并为同一“城市” */
        cityCode: isMunicipality ? code : Number(f.properties.adcode),
        label,
        polys: buildLod(polys, tol),
      });
    }
    cities.sort((a, b) => a.code - b.code);
    let pBox = [Infinity, Infinity, -Infinity, -Infinity];
    for (const c of cities) {
      for (const poly of c.polys) pBox = bboxUnion(pBox, bboxOf(decodeRing(poly[0])));
    }
    const size = writeModule(path.join(regionDir, `${code}.js`), {
      meta: { code, bbox: pBox.map((v) => Math.round(v * SCALE)), unitMeters: 1 / SCALE },
      cities,
    });
    regionTotal += size;
    summary.push(`${code} ${geo.features.length}市 ${(size / 1024).toFixed(0)}KB`);
  }
  console.log(`region 分包数据 ${(regionTotal / 1024).toFixed(1)} KB`);
  console.log(summary.join(' | '));
  // 省级数据索引：使用静态 require，便于小程序打包分析依赖
  const codes = fs
    .readdirSync(regionDir)
    .filter((f) => /^\d{6}\.js$/.test(f))
    .map((f) => f.slice(0, 6))
    .sort();
  const indexSrc =
    '/* 由 tools/build-geo.mjs 生成，请勿手工修改 */\nmodule.exports = {\n' +
    codes.map((c) => `  ${c}: () => require('./${c}.js'),`).join('\n') +
    '\n};\n';
  fs.writeFileSync(path.join(regionDir, 'index.js'), indexSrc);
  if (!fs.existsSync(path.join(SRC, '710000_full.json'))) {
    console.log('  台湾省无城市级数据，省份详情页使用全国图轮廓');
  }
}

main();
