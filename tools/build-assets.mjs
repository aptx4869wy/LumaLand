#!/usr/bin/env node
/**
 * 生成品牌资源（PNG）：
 *   miniprogram/assets/logo-mark.png      顶部品牌标记
 *   miniprogram/assets/logo-app.png       应用图标（512）
 *   miniprogram/assets/tab-*.png          标签栏图标（81×81，普通与选中两态）
 *
 * 不依赖图形库：用几何定义（等高线环、光点、线条）逐像素计算并超采样抗锯齿，
 * 与界面内的线条图标保持同一种视觉语言。
 * 用法：node tools/build-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'miniprogram/assets');

const INK = [138, 151, 158];
const SEA = [30, 90, 116];
const GLOW = [226, 162, 74];
const PAPER = [248, 245, 238];
const DEEP = [23, 63, 82];

// ---------- PNG 编码 ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

/** RGBA 像素（行主序）→ PNG 文件 */
function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- 几何 ----------
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

/** 椭圆环：a、b 为半轴，rot 为旋转角，w 为线宽 */
function ring(a, b, rot, w) {
  return (x, y) => {
    const c = Math.cos(-rot);
    const s = Math.sin(-rot);
    const u = x * c - y * s;
    const v = x * s + y * c;
    const d = (Math.hypot(u / a, v / b) - 1) * Math.min(a, b);
    return Math.abs(d) <= w / 2;
  };
}

function disc(r) {
  return (x, y) => x * x + y * y <= r * r;
}

/** 折线描边 */
function polyline(points, w, closed = false) {
  const segs = [];
  for (let i = 1; i < points.length; i++) segs.push([points[i - 1], points[i]]);
  if (closed) segs.push([points[points.length - 1], points[0]]);
  return (x, y) => {
    for (const [[ax, ay], [bx, by]] of segs) {
      const dx = bx - ax;
      const dy = by - ay;
      const len = dx * dx + dy * dy;
      let t = len ? ((x - ax) * dx + (y - ay) * dy) / len : 0;
      t = Math.max(0, Math.min(1, t));
      if (dist(x, y, ax + t * dx, ay + t * dy) <= w / 2) return true;
    }
    return false;
  };
}

/** 圆弧描边（角度弧度制，顺时针） */
function arc(r, from, to, w) {
  return (x, y) => {
    const d = Math.hypot(x, y);
    if (Math.abs(d - r) > w / 2) return false;
    let ang = Math.atan2(y, x);
    while (ang < from) ang += Math.PI * 2;
    return ang <= to;
  };
}

/**
 * 渲染一张图：layers 为 [{ color, test, glow }]，按顺序叠加。
 * 每个像素取 4×4 个采样点估计覆盖率。
 */
function render(size, layers) {
  const out = Buffer.alloc(size * size * 4);
  const N = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const layer of layers) {
        let cover = 0;
        for (let sy = 0; sy < N; sy++) {
          for (let sx = 0; sx < N; sx++) {
            const x = px + (sx + 0.5) / N - size / 2;
            const y = py + (sy + 0.5) / N - size / 2;
            if (layer.glow) cover += layer.test(x, y);
            else if (layer.test(x, y)) cover += 1;
          }
        }
        const alpha = Math.max(0, Math.min(1, cover / (N * N))) * (layer.opacity ?? 1);
        const color = typeof layer.color === 'function' ? layer.color(py) : layer.color;
        // 预乘叠加：后一层压在前一层上
        r = color[0] * alpha + r * (1 - alpha);
        g = color[1] * alpha + g * (1 - alpha);
        b = color[2] * alpha + b * (1 - alpha);
        a = alpha + a * (1 - alpha);
      }
      const i = (py * size + px) * 4;
      out[i] = Math.round(r);
      out[i + 1] = Math.round(g);
      out[i + 2] = Math.round(b);
      out[i + 3] = Math.round(a * 255);
    }
  }
  return out;
}

// ---------- 标记与图标 ----------
/** 品牌标记：三道等高线 + 一枚光点。scale 为 1 个设计单位对应的像素数 */
function markLayers(scale, contour, glow, halo = glow) {
  const layers = [];
  const rot = -0.24;
  layers.push({ color: contour, test: ring(10.5 * scale, 8.6 * scale, rot, 1.6 * scale), opacity: 0.5 });
  layers.push({ color: contour, test: ring(7 * scale, 5.6 * scale, rot, 1.6 * scale), opacity: 0.75 });
  layers.push({ color: contour, test: ring(3.7 * scale, 2.8 * scale, rot, 1.6 * scale), opacity: 1 });
  if (halo) {
    layers.push({
      color: halo,
      glow: true,
      test: (x, y) => 0.6 * Math.exp(-(x * x + y * y) / (2 * (2.9 * scale) ** 2)),
    });
  }
  layers.push({ color: glow, test: disc(1.9 * scale) });
  return layers;
}

/** 标签栏图标（24 网格），s 为 1 网格单位对应的像素数 */
function tabLayers(name, s) {
  const w = 1.8 * s;
  const at = (pts) => pts.map(([x, y]) => [(x - 12) * s, (y - 12) * s]);
  if (name === 'map') {
    return [
      { color: INK, test: polyline(at([[3, 6.2], [9, 4], [15, 6], [21, 4], [21, 17.8], [15, 20], [9, 18], [3, 20]]), w, true) },
      { color: INK, test: polyline(at([[9, 4], [9, 18]]), w) },
      { color: INK, test: polyline(at([[15, 6], [15, 20]]), w) },
    ];
  }
  if (name === 'route') {
    return [
      { color: INK, test: polyline(at([[5, 19], [5, 16], [8, 14.5], [12, 12], [16, 9.5], [19, 8], [19, 5]]), w) },
      ...[[5, 19], [12, 12], [19, 5]].map(([x, y]) => ({ color: INK, test: (px, py) => dist(px, py, (x - 12) * s, (y - 12) * s) <= 1.9 * s })),
    ];
  }
  // 头像图标：头肩轮廓（圆与一段弧）
  return [
    { color: INK, test: (x, y) => ring(4 * s, 4 * s, 0, w)(x, y + 3.6 * s) },
    { color: INK, test: (x, y) => arc(8.6 * s, Math.PI * 1.17, Math.PI * 1.83, w)(x, y - 9.2 * s) },
  ];
}

const save = (file, buf) => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, file), buf);
  console.log(`${file} ${buf.length} bytes`);
};

// 顶部品牌标记（96px）
save('logo-mark.png', encodePng(96, 96, render(96, markLayers(96 / 30, SEA, GLOW, GLOW))));

// 应用图标（512px）：深海蓝底、浅色等高线、暖色光点
{
  const size = 512;
  const px = render(size, [
    // 背景自带上下渐变（直接参与混合，事后改色会留下暗边）
    {
      color: (py) => [0, 1, 2].map((k) => Math.round(SEA[k] + (DEEP[k] - SEA[k]) * (py / size))),
      test: () => true,
      opacity: 1,
    },
    // 深色底上的光晕用浅暖色，避免与深蓝叠加后发暗
    ...markLayers(size / 34, [168, 201, 213], GLOW, [246, 222, 178]),
  ]);
  save('logo-app.png', encodePng(size, size, px));
}

// 标签栏图标（81px）
for (const name of ['map', 'route', 'me']) {
  const off = render(81, tabLayers(name, 81 / 30).map((l) => ({ ...l, color: l.color === GLOW ? [176, 184, 190] : l.color })));
  const on = render(81, tabLayers(name, 81 / 30).map((l) => ({ ...l, color: l.color === GLOW ? GLOW : SEA })));
  save(`tab-${name}.png`, encodePng(81, 81, off));
  save(`tab-${name}-on.png`, encodePng(81, 81, on));
}
