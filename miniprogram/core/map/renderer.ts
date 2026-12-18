import { regionState } from '../../shared/constants';
import type { Category, VisitStat } from '../../shared/types';
import type { Camera } from './camera';
import { clusterMarkers, markerColor, type MarkerCluster } from './cluster';
import { pointInPolygon } from './geometry';
import type { MapLayer, MapPolygon, MapShape } from './geo-data';
import { hexToRgb, type MapPalette } from './palette';
import type { Projection } from './projection';

/** 渐变色标 */
export interface GradientLike {
  addColorStop(offset: number, color: string): void;
}

/**
 * 渲染器用到的画布接口（Canvas 2D 的子集）。
 * 小程序的 CanvasRenderingContext2D 与浏览器的同名方法结构一致，
 * 因此同一份绘制代码可以在浏览器中预先验证效果。
 */
export interface MapCanvasContext {
  fillStyle: string | GradientLike;
  strokeStyle: string | GradientLike;
  lineWidth: number;
  globalAlpha: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  fill(): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
  lineJoin: string;
  lineCap: string;
  clip(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  setLineDash(pattern: number[]): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): GradientLike;
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): GradientLike;
}

export interface DrawMarker {
  /** 地图坐标 */
  x: number;
  y: number;
  category: Category;
  id?: string;
}

export interface MapDrawState {
  width: number;
  height: number;
  camera: Camera;
  /** 整层刚好铺满视口时的缩放，用于选择细节级别与字号 */
  fitScale: number;
  layer: MapLayer;
  /** 南海十段线（仅全国图） */
  dashLines?: MapPolygon[];
  /** 各区域到访统计，键为省份代码（省份详情页为城市代码） */
  stats: Record<number, VisitStat>;
  markers: DrawMarker[];
  selected: number | null;
  /** 正在按下的区域及其按压进度 0..1 */
  pressed: number | null;
  press: number;
  /** 正在播放点亮动画的区域及其进度 0..1 */
  lit: { code: number; t: number } | null;
  /** 当前定位（地图坐标）与脉冲相位 0..1 */
  location: { x: number; y: number } | null;
  pulse: number;
  projection: Projection | null;
  palette: MapPalette;
  /** 手势进行中：省略次要细节以保证帧率 */
  fast: boolean;
}

const FONT = '-apple-system, "PingFang SC", "Helvetica Neue", sans-serif';
/** 全国图上名称标注的切换缩放比 */
const LOD_RATIOS = [1.7, 3.4];

const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

function lodIndexOf(s: MapDrawState, shape: MapShape): number {
  if (shape.lods.length === 1) return 0;
  const ratio = s.camera.scale / s.fitScale;
  return ratio < LOD_RATIOS[0] ? 0 : ratio < LOD_RATIOS[1] ? 1 : 2;
}

/** 区域的业务键：全国图为省份代码，省份详情页为城市代码 */
export function shapeKey(shape: MapShape): number {
  const r = shape as MapShape & { cityCode?: number };
  return r.cityCode ?? r.code;
}

function traceRing(ctx: MapCanvasContext, ring: Float32Array, s: MapDrawState): void {
  const { camera, width, height } = s;
  const k = camera.scale;
  const ox = width / 2 - camera.cx * k;
  const oy = height / 2 + camera.cy * k;
  ctx.moveTo(ring[0] * k + ox, -ring[1] * k + oy);
  for (let i = 2; i < ring.length; i += 2) ctx.lineTo(ring[i] * k + ox, -ring[i + 1] * k + oy);
}

function tracePolygon(ctx: MapCanvasContext, poly: MapPolygon, s: MapDrawState): void {
  traceRing(ctx, poly.outer, s);
  ctx.closePath();
}

function eachPolygon(s: MapDrawState, fn: (poly: MapPolygon, shape: MapShape) => void): void {
  for (const shape of s.layer.shapes) {
    const polys = shape.lods[lodIndexOf(s, shape)];
    for (const poly of polys) fn(poly, shape);
  }
}

/** 描边外轮廓（用于雾状光晕与国界） */
function strokeOuters(ctx: MapCanvasContext, s: MapDrawState, style: string, width: number): void {
  ctx.beginPath();
  eachPolygon(s, (poly) => traceRing(ctx, poly.outer, s));
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.stroke();
}

function fillPolygon(ctx: MapCanvasContext, poly: MapPolygon, s: MapDrawState, style: string | GradientLike, seal: boolean): void {
  ctx.beginPath();
  tracePolygon(ctx, poly, s);
  for (const hole of poly.holes) {
    traceRing(ctx, hole, s);
    ctx.closePath();
  }
  ctx.fillStyle = style;
  ctx.fill();
  if (seal) {
    // 用与填充同色的描边封住相邻区域之间的发丝缝
    ctx.strokeStyle = style as string;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

/** 区域内的渐变填充：沿区域外接框从左上到右下 */
function litGradient(ctx: MapCanvasContext, poly: MapPolygon, s: MapDrawState, stops: [string, string]): GradientLike {
  const { camera, width, height } = s;
  const k = camera.scale;
  const x0 = (poly.minX - camera.cx) * k + width / 2;
  const y0 = -(poly.maxY - camera.cy) * k + height / 2;
  const x1 = (poly.maxX - camera.cx) * k + width / 2;
  const y1 = -(poly.minY - camera.cy) * k + height / 2;
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, stops[0]);
  g.addColorStop(1, stops[1]);
  return g;
}

function drawBackground(ctx: MapCanvasContext, s: MapDrawState): void {
  const g = ctx.createLinearGradient(0, 0, 0, s.height);
  g.addColorStop(0, s.palette.bgTop);
  g.addColorStop(1, s.palette.bgBottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s.width, s.height);
  if (s.fast || !s.projection) return;

  // 经纬网：每 10 度一条，低对比度的点线，交代空间感
  ctx.beginPath();
  const line = (points: Array<[number, number]>) => {
    for (let i = 0; i < points.length; i++) {
      const [x, y] = s.projection!.project(points[i][0], points[i][1]);
      const px = (x - s.camera.cx) * s.camera.scale + s.width / 2;
      const py = -(y - s.camera.cy) * s.camera.scale + s.height / 2;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
  };
  const lngs = [80, 90, 100, 110, 120, 130];
  const lats = [10, 20, 30, 40, 50];
  for (const lng of lngs) {
    const pts: Array<[number, number]> = [];
    for (let lat = 0; lat <= 60; lat += 2) pts.push([lng, lat]);
    line(pts);
  }
  for (const lat of lats) {
    const pts: Array<[number, number]> = [];
    for (let lng = 60; lng <= 145; lng += 2.5) pts.push([lng, lat]);
    line(pts);
  }
  ctx.strokeStyle = s.palette.graticule;
  ctx.lineWidth = 1;
  ctx.setLineDash([1, 7]);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawRegions(ctx: MapCanvasContext, s: MapDrawState): void {
  const p = s.palette;
  const outlineWidth = 2.4;

  // 1. 海岸线外的雾状光晕：三层由宽到窄的描边叠出柔和的边缘
  const haloPasses: Array<[number, number]> = s.fast ? [[6, 0.09]] : [[22, 0.045], [12, 0.06], [6, 0.09]];
  for (const [w, a] of haloPasses) strokeOuters(ctx, s, `rgba(${p.halo},${a})`, w);

  // 2. 国界/海岸线：先画粗线，填充后只露出外侧一半
  strokeOuters(ctx, s, p.outline, outlineWidth);

  // 3. 区域填充
  for (const shape of s.layer.shapes) {
    const key = shapeKey(shape);
    const state = regionState(s.stats[key]);
    const polys = shape.lods[lodIndexOf(s, shape)];
    const isPressed = s.pressed === key && s.press > 0;

    ctx.save();
    if (isPressed) {
      // 按压反馈：围绕标注点轻微放大
      const [lx, ly] = shape.label;
      const k = 1 + 0.035 * s.press;
      const px = (lx - s.camera.cx) * s.camera.scale + s.width / 2;
      const py = -(ly - s.camera.cy) * s.camera.scale + s.height / 2;
      ctx.translate(px, py);
      ctx.scale(k, k);
      ctx.translate(-px, -py);
    }

    for (const poly of polys) {
      if (state === 0) {
        fillPolygon(ctx, poly, s, p.land, true);
      } else {
        const stops = state === 2 ? p.rich : p.visited;
        fillPolygon(ctx, poly, s, litGradient(ctx, poly, s, stops), false);
        // 填充色是渐变，发丝缝用渐变的浅色端封住
        ctx.beginPath();
        tracePolygon(ctx, poly, s);
        ctx.strokeStyle = stops[1];
        ctx.lineWidth = 1;
        ctx.stroke();
        if (!s.fast) drawGlow(ctx, shape, poly, s, state);
      }
    }
    ctx.restore();
  }

  // 4. 内部行政边界
  ctx.beginPath();
  eachPolygon(s, (poly) => {
    tracePolygon(ctx, poly, s);
    for (const hole of poly.holes) {
      traceRing(ctx, hole, s);
      ctx.closePath();
    }
  });
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 0.6;
  ctx.stroke();

  // 5. 南海十段线
  if (s.dashLines) {
    ctx.fillStyle = p.dash;
    ctx.beginPath();
    for (const poly of s.dashLines) tracePolygon(ctx, poly, s);
    ctx.fill();
  }

  // 6. 选中与点亮动画
  if (s.selected !== null) drawSelected(ctx, s);
  if (s.lit) drawLit(ctx, s);
}

/** 已探索区域内的柔光与暖色微光，裁剪在区域范围内 */
function drawGlow(ctx: MapCanvasContext, shape: MapShape, poly: MapPolygon, s: MapDrawState, state: number): void {
  const p = s.palette;
  const [lx, ly, lr] = shape.label;
  const k = s.camera.scale;
  const cx = (lx - s.camera.cx) * k + s.width / 2;
  const cy = -(ly - s.camera.cy) * k + s.height / 2;
  ctx.save();
  ctx.beginPath();
  tracePolygon(ctx, poly, s);
  ctx.clip();
  const r = Math.max(50, lr * k * 2.4);
  const sheen = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  sheen.addColorStop(0, p.sheen);
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(poly.minX * k + s.width / 2 - s.camera.cx * k, -(poly.maxY * k) + s.height / 2 + s.camera.cy * k, (poly.maxX - poly.minX) * k, (poly.maxY - poly.minY) * k);
  if (state === 2) {
    const warm = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 0.7);
    warm.addColorStop(0, p.warm);
    warm.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = warm;
    ctx.fillRect(0, 0, s.width, s.height);
  }
  ctx.restore();
}

function drawSelected(ctx: MapCanvasContext, s: MapDrawState): void {
  const p = s.palette;
  for (const shape of s.layer.shapes) {
    if (shapeKey(shape) !== s.selected) continue;
    const polys = shape.lods[lodIndexOf(s, shape)];
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.16)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.beginPath();
    for (const poly of polys) tracePolygon(ctx, poly, s);
    ctx.fillStyle = p.selectedFill;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    for (const poly of polys) tracePolygon(ctx, poly, s);
    for (const poly of polys) for (const hole of poly.holes) {
      traceRing(ctx, hole, s);
      ctx.closePath();
    }
    ctx.strokeStyle = p.selected;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
}

/** 点亮动画：从标注点向外扩散的一圈柔光，随后归于平静 */
function drawLit(ctx: MapCanvasContext, s: MapDrawState): void {
  const t = s.lit!.t;
  const shape = s.layer.shapes.find((sh) => shapeKey(sh) === s.lit!.code);
  if (!shape) return;
  const p = s.palette;
  const [lx, ly, lr] = shape.label;
  const k = s.camera.scale;
  const cx = (lx - s.camera.cx) * k + s.width / 2;
  const cy = -(ly - s.camera.cy) * k + s.height / 2;
  for (const poly of shape.lods[lodIndexOf(s, shape)]) {
    ctx.save();
    ctx.beginPath();
    tracePolygon(ctx, poly, s);
    ctx.clip();
    const r = Math.max(40, lr * k * (1.2 + 4 * easeOutCubic(t)));
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(${p.light},${0.7 * (1 - t)})`);
    g.addColorStop(0.55, `rgba(${p.light},${0.32 * (1 - t)})`);
    g.addColorStop(1, `rgba(${p.light},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s.width, s.height);
    ctx.restore();
  }
}

/** 按当前相机把足迹点聚合为光点 */
export function computeClusters(s: MapDrawState): MarkerCluster[] {
  if (!s.markers.length) return [];
  const k = s.camera.scale;
  const ratio = s.camera.scale / s.fitScale;
  // 放大后聚合半径变小，光点逐渐展开为单条足迹
  const cell = Math.max(16, 30 / Math.max(1, ratio));
  return clusterMarkers(
    s.markers.map((m) => ({
      ...m,
      sx: (m.x - s.camera.cx) * k + s.width / 2,
      sy: -(m.y - s.camera.cy) * k + s.height / 2,
    })),
    cell
  );
}

const clusterRadius = (count: number): number => (count > 1 ? 4.5 + Math.min(3, Math.log2(count)) : 3.6);

/**
 * 命中检测：返回屏幕坐标点附近的光点（单击光点时优先于区域选中）。
 * 容差 8 像素。
 */
export function hitTestMarker(s: MapDrawState, clusters: MarkerCluster[], px: number, py: number): MarkerCluster | null {
  const k = s.camera.scale;
  for (const c of clusters) {
    const x = (c.x - s.camera.cx) * k + s.width / 2;
    const y = -(c.y - s.camera.cy) * k + s.height / 2;
    const r = clusterRadius(c.count) + 8;
    if ((px - x) ** 2 + (py - y) ** 2 <= r * r) return c;
  }
  return null;
}

function drawLabels(ctx: MapCanvasContext, s: MapDrawState, clusters: MarkerCluster[]): void {
  const p = s.palette;
  const ratio = s.camera.scale / s.fitScale;
  const size = Math.round(10.5 * Math.min(1.5, Math.max(1, ratio ** 0.4)) * 2) / 2;
  const k = s.camera.scale;
  interface Box {
    x: number;
    y: number;
    halfW: number;
    halfH: number;
  }
  interface Candidate extends Box {
    shape: MapShape;
    color: string;
    weight: string;
    priority: number;
  }
  const candidates: Candidate[] = [];
  for (const shape of s.layer.shapes) {
    const key = shapeKey(shape);
    const state = regionState(s.stats[key]);
    const [lx, ly, lr] = shape.label;
    // 标注点到边界的距离至少要能容下字高；横向是否放得下交给避让处理
    const need = size * (shape.short.length >= 3 ? 0.6 : 0.45);
    if (lr * k < need) continue;
    const x = (lx - s.camera.cx) * k + s.width / 2;
    const y = -(ly - s.camera.cy) * k + s.height / 2;
    if (x < -40 || x > s.width + 40 || y < -20 || y > s.height + 20) continue;
    const selected = s.selected === key;
    candidates.push({
      shape,
      x,
      y,
      halfW: (shape.short.length * size) / 2 + 3,
      halfH: size / 2 + 2,
      color: selected ? p.labelSelected : state > 0 ? p.labelVisited : p.label,
      weight: selected || state === 2 ? '600' : '500',
      priority: (selected ? 4 : state) * 100000 + lr,
    });
  }
  candidates.sort((a, b) => b.priority - a.priority);
  // 光点先占位，名称避让光点
  const placed: Box[] = clusters.map((c) => ({
    x: (c.x - s.camera.cx) * k + s.width / 2,
    y: -(c.y - s.camera.cy) * k + s.height / 2,
    halfW: clusterRadius(c.count) + 5,
    halfH: clusterRadius(c.count) + 5,
  }));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // 首选位置被占用时，尝试在附近小幅移动
  const OFFSETS: Array<[number, number]> = [[0, 0], [0, -12], [0, 12], [-15, 0], [15, 0], [0, -19], [0, 19]];
  for (const c of candidates) {
    let hit: [number, number] | null = null;
    for (const [dx, dy] of OFFSETS) {
      const x = c.x + dx;
      const y = c.y + dy;
      if (!placed.some((r) => Math.abs(r.x - x) < r.halfW + c.halfW && Math.abs(r.y - y) < r.halfH + c.halfH)) {
        hit = [x, y];
        break;
      }
    }
    if (!hit) continue;
    placed.push({ x: hit[0], y: hit[1], halfW: c.halfW, halfH: c.halfH });
    ctx.font = `${c.weight} ${size}px ${FONT}`;
    ctx.fillStyle = c.color;
    ctx.fillText(c.shape.short, hit[0], hit[1]);
  }
}

function drawMarkers(ctx: MapCanvasContext, s: MapDrawState, clusters: MarkerCluster[]): void {
  const k = s.camera.scale;
  for (const c of clusters) {
    const x = (c.x - s.camera.cx) * k + s.width / 2;
    const y = -(c.y - s.camera.cy) * k + s.height / 2;
    if (x < -20 || y < -20 || x > s.width + 20 || y > s.height + 20) continue;
    const rgb = hexToRgb(markerColor(c.category));
    // 光晕
    const halo = ctx.createRadialGradient(x, y, 0, x, y, 14);
    halo.addColorStop(0, `rgba(${rgb},0.3)`);
    halo.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, 14, 0, Math.PI * 2);
    ctx.fill();
    // 光点
    const r = clusterRadius(c.count);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = `rgb(${rgb})`;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = s.palette.markerRing;
    ctx.stroke();
    if (c.count > 1) {
      ctx.font = `600 ${Math.round(r * 1.25)}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = s.palette.markerRing;
      ctx.fillText(String(c.count), x, y + 0.5);
    }
  }
}

function drawLocation(ctx: MapCanvasContext, s: MapDrawState): void {
  if (!s.location) return;
  const k = s.camera.scale;
  const x = (s.location.x - s.camera.cx) * k + s.width / 2;
  const y = -(s.location.y - s.camera.cy) * k + s.height / 2;
  const rgb = hexToRgb(s.palette.location);
  ctx.beginPath();
  ctx.arc(x, y, 5 + 14 * s.pulse, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(${rgb},${0.45 * (1 - s.pulse)})`;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, 5, 0, Math.PI * 2);
  ctx.fillStyle = `rgb(${rgb})`;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();
}

/** 绘制一帧地图。渲染器不保存任何状态，全部输入来自 state。 */
export function drawMap(ctx: MapCanvasContext, s: MapDrawState): void {
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  drawBackground(ctx, s);
  drawRegions(ctx, s);
  const clusters = computeClusters(s);
  drawLabels(ctx, s, clusters);
  drawMarkers(ctx, s, clusters);
  drawLocation(ctx, s);
}

/** 命中检测：返回地图坐标点所在的区域，不在任何区域内时返回 null */
export function hitTest(s: MapDrawState, mapX: number, mapY: number): MapShape | null {
  for (const shape of s.layer.shapes) {
    // 使用最高细节做多边形判定，保证点击结果与放大后的视觉一致
    for (const poly of shape.lods[shape.lods.length - 1]) {
      if (mapX < poly.minX || mapX > poly.maxX || mapY < poly.minY || mapY > poly.maxY) continue;
      if (pointInPolygon(poly, mapX, mapY)) return shape;
    }
  }
  return null;
}
