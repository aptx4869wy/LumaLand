/**
 * 前端地图核心逻辑测试：数据解码、投影、点击命中、光点聚合、相机、行政区划识别、渲染器。
 * 这些模块不依赖小程序运行时，可以直接在 Node 中验证。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampCamera, fitCamera, panBy, toMapX, toMapY, zoomAt, type CameraLimits } from '../miniprogram/core/map/camera';
import { clusterMarkers } from '../miniprogram/core/map/cluster';
import { decodeNational, decodeRing, type MapLayer } from '../miniprogram/core/map/geo-data';
import { pointInPolygon } from '../miniprogram/core/map/geometry';
import { LIGHT_PALETTE } from '../miniprogram/core/map/palette';
import { Projection } from '../miniprogram/core/map/projection';
import { locateRegion, nationalLayer, regionLayer } from '../miniprogram/core/region-locator';
import {
  computeClusters,
  drawMap,
  hitTest,
  hitTestMarker,
  shapeKey,
  type MapCanvasContext,
  type MapDrawState,
} from '../miniprogram/core/map/renderer';
import { CATEGORIES } from '../shared/constants';
import { iconMask, iconNames } from '../miniprogram/core/ui/icons';
import { PROVINCE_CODES } from '../shared/region';

const nation = nationalLayer();
const projection = new Projection(nation.meta);

function makeState(patch: Partial<MapDrawState> = {}): MapDrawState {
  const width = 375;
  const height = 650;
  const camera = fitCamera(nation.meta.bbox, width, height, 16);
  return {
    width,
    height,
    camera,
    fitScale: camera.scale,
    layer: nation as MapLayer,
    dashLines: nation.dashLines,
    stats: {},
    markers: [],
    selected: null,
    pressed: null,
    press: 0,
    lit: null,
    location: null,
    pulse: 0,
    projection,
    palette: LIGHT_PALETTE,
    fast: false,
    ...patch,
  };
}

/** 记录调用次数的画布，用于确认渲染器确实绘制了内容且没有抛错 */
function recordingContext(): MapCanvasContext & { calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  const gradient = { addColorStop() {} };
  const ctx = {
    calls,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineJoin: '',
    lineCap: '',
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    fill() {},
    stroke() {},
    fillText() {},
    clip() {},
    fillRect() {},
    setLineDash() {},
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
  };
  for (const key of Object.keys(ctx)) {
    if (typeof (ctx as unknown as Record<string, unknown>)[key] === 'function') {
      const original = (ctx as unknown as Record<string, (...args: unknown[]) => unknown>)[key];
      (ctx as unknown as Record<string, (...args: unknown[]) => unknown>)[key] = (...args: unknown[]) => {
        calls[key] = (calls[key] ?? 0) + 1;
        return original(...args);
      };
    }
  }
  return ctx;
}

test('数据：全国图包含 34 个省级单位、南海十段线，所有环闭合', () => {
  assert.equal(nation.shapes.length, 34);
  assert.deepEqual(nation.shapes.map((s) => s.code).sort((a, b) => a - b), [...PROVINCE_CODES].sort((a, b) => a - b));
  assert.equal(nation.dashLines.length, 10);
  for (const shape of nation.shapes) {
    assert.equal(shape.lods.length, 3, `${shape.name} 应有三级细节`);
    for (const lod of shape.lods) {
      for (const poly of lod) {
        for (const ring of [poly.outer, ...poly.holes]) {
          assert.equal(ring[0], ring[ring.length - 2], `${shape.name} 的环未闭合`);
          assert.equal(ring[1], ring[ring.length - 1], `${shape.name} 的环未闭合`);
        }
      }
    }
  }
  // 低细节级别的点数不应多于高细节级别
  for (const shape of nation.shapes) {
    const counts = shape.lods.map((lod) => lod.reduce((sum, poly) => sum + poly.outer.length, 0));
    assert.ok(counts[0] <= counts[2], `${shape.name} 的细节级别点数应递增`);
  }
});

/** 按构建脚本的格式编码一个数：zigzag + 86 进制，低位在前 */
function encode(value: number, digits: number): string {
  const z = value >= 0 ? value * 2 : -value * 2 - 1;
  let out = '';
  let v = z;
  for (let i = 0; i < digits; i++) {
    let c = 40 + (v % 86);
    if (c >= 92) c++;
    out += String.fromCharCode(c);
    v = Math.floor(v / 86);
  }
  return out;
}

test('数据：解码器与编码格式一致', () => {
  // 首点 (100, -50)，增量 (3, 4)、(-3, -4)，回到起点后闭合
  const encoded = encode(100, 4) + encode(-50, 4) + encode(3, 2) + encode(4, 2) + encode(-3, 2) + encode(-4, 2);
  const ring = decodeRing(encoded);
  assert.deepEqual(Array.from(ring), [100, -50, 103, -46, 100, -50]);
});

test('投影：经纬度与地图坐标可以互相换算', () => {
  for (const [lng, lat] of [
    [116.4, 39.9],
    [87.6, 43.8],
    [121.5, 31.2],
    [110.3, 20.0],
    [103.8, 36.0],
  ]) {
    const [x, y] = projection.project(lng, lat);
    const [backLng, backLat] = projection.unproject(x, y);
    assert.ok(Math.abs(backLng - lng) < 1e-9, `经度回算偏差 ${Math.abs(backLng - lng)}`);
    assert.ok(Math.abs(backLat - lat) < 1e-9, `纬度回算偏差 ${Math.abs(backLat - lat)}`);
    // 等积圆锥投影：越往东 x 越大，越往北 y 越大
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
  }
  const east = projection.project(120, 35);
  const west = projection.project(100, 35);
  assert.ok(east[0] > west[0]);
  const north = projection.project(105, 48);
  const south = projection.project(105, 25);
  assert.ok(north[1] > south[1]);
});

test('命中检测：点击落在省份标注点时返回该省份，点击海上返回 null', () => {
  const state = makeState();
  for (const code of [650000, 440000, 110000, 810000]) {
    const shape = nation.shapes.find((s) => s.code === code)!;
    const hit = hitTest(state, shape.label[0], shape.label[1]);
    assert.ok(hit, `点击 ${shape.name} 应命中`);
    assert.equal(shapeKey(hit), code);
  }
  // 东海
  const sea = projection.project(125, 28);
  assert.equal(hitTest(state, sea[0], sea[1]), null);
  assert.equal(pointInPolygon(nation.shapes[0].lods[0][0], Infinity, Infinity), false);
});

test('本地行政区划识别：已知坐标能识别出正确的省市', () => {
  const cases: Array<[number, number, number, number]> = [
    [116.397, 39.909, 110000, 110000], // 北京 东城区
    [113.322, 23.106, 440000, 440100], // 广州
    [91.117, 29.647, 540000, 540100], // 拉萨
    [114.173, 22.32, 810000, 810000], // 香港
    [126.642, 45.756, 230000, 230100], // 哈尔滨
    [120.153, 30.287, 330000, 330100], // 杭州
  ];
  for (const [lng, lat, provinceCode, cityCode] of cases) {
    const region = locateRegion(lng, lat);
    assert.ok(region, `${lng},${lat} 应能识别`);
    assert.equal(region.provinceCode, provinceCode, `${lng},${lat} 省份`);
    assert.equal(region.cityCode, cityCode, `${lng},${lat} 城市`);
  }
  const beijing = locateRegion(116.397, 39.909)!;
  assert.equal(beijing.districtName, '东城区');
  assert.equal(beijing.cityName, '北京市');
  // 海上与非法坐标
  assert.equal(locateRegion(125, 28), null);
  assert.equal(locateRegion(NaN, 39.9), null);
  // 每个有城市数据的省份都能加载
  for (const code of PROVINCE_CODES) {
    const layer = regionLayer(code);
    if (code === 710000) assert.equal(layer, null, '台湾省没有城市级数据');
    else assert.ok(layer && layer.shapes.length > 0, `${code} 应有城市数据`);
  }
});

test('光点聚合：同格内的点合并且不再对应单条足迹，分开的点各自保留 id', () => {
  const base = { sx: 100, sy: 100, x: 10, y: 10, category: 'scenic' as const };
  const far = { ...base, sx: 300, sy: 400, x: 50, y: 50, category: 'food' as const };
  const merged = clusterMarkers([{ ...base, id: 'a' }, { ...base, sx: 104, sy: 103, id: 'b' }, { ...far, id: 'c' }], 30);
  assert.equal(merged.length, 2);
  const pair = merged.find((c) => c.count === 2)!;
  assert.equal(pair.id, undefined, '两个足迹合并后不应保留 id');
  const single = merged.find((c) => c.count === 1)!;
  assert.equal(single.id, 'c');
  assert.equal(single.category, 'food');
  // 同一条记录不会重复出现，因此单点聚合总是保留 id
  assert.equal(clusterMarkers([{ ...base, id: 'a' }], 30)[0].id, 'a');
  // 没有可点击的光点时返回 null
  assert.equal(hitTestMarker(makeState(), [], 0, 0), null);
});

test('光点命中：按屏幕坐标判断，超出容差则不命中', () => {
  assert.equal(hitTestMarker(makeState(), [], 0, 0), null, '没有光点');
  const [x, y] = projection.project(116.4, 39.9);
  const state = makeState({ markers: [{ x, y, category: 'hotel', id: 'f1' }] });
  const clusters = computeClusters(state);
  const sx = (x - state.camera.cx) * state.camera.scale + state.width / 2;
  const sy = -(y - state.camera.cy) * state.camera.scale + state.height / 2;
  const hit = hitTestMarker(state, clusters, sx + 3, sy - 3);
  assert.ok(hit);
  assert.equal(hit.id, 'f1');
  assert.equal(hit.count, 1);
  // 单点半径 3.6 + 容差 8：距离 13 像素处不命中
  assert.equal(hitTestMarker(state, clusters, sx + 13, sy), null);
});

test('相机：整图适配、缩放锚点不变、平移与边界约束', () => {
  const limits: CameraLimits = {
    minScale: 1,
    maxScale: 10,
    bbox: [0, 0, 100, 100],
    width: 200,
    height: 200,
  };
  const fit = fitCamera([0, 0, 100, 50], 200, 200, 20);
  assert.ok(Math.abs(100 * fit.scale - 160) < 1e-9, '两侧各留 20 后刚好铺满');
  assert.deepEqual([fit.cx, fit.cy], [50, 25]);

  // 围绕锚点缩放后，锚点下的地图坐标不变
  const camera = { cx: 50, cy: 50, scale: 2 };
  const zoomed = zoomAt(camera, 150, 60, 4, 200, 200);
  const before = [camera.cx + (150 - 100) / camera.scale, camera.cy - (60 - 100) / camera.scale];
  const after = [zoomed.cx + (150 - 100) / zoomed.scale, zoomed.cy - (60 - 100) / zoomed.scale];
  assert.ok(Math.abs(before[0] - after[0]) < 1e-9 && Math.abs(before[1] - after[1]) < 1e-9);

  // 向右拖动 10px：地图右移，相机中心向左（cx 减小）；向上拖动 20px：地图上移，相机中心向南（cy 减小）
  const panned = panBy(camera, 10, -20);
  assert.ok(Math.abs(panned.cx - 45) < 1e-9);
  assert.ok(Math.abs(panned.cy - 40) < 1e-9);

  // 超出缩放范围会被收敛
  assert.equal(clampCamera({ cx: 50, cy: 50, scale: 99 }, limits).scale, 10);
  assert.equal(clampCamera({ cx: 50, cy: 50, scale: 0.1 }, limits).scale, 1);
  // 把地图拖出屏幕会被拉回，保证地图至少有一部分可见
  // 视口宽 200 时至少保留 56px（28%）的地图：缩放为 2，即 28 个地图单位
  const clamped = clampCamera({ cx: 5000, cy: 50, scale: 2 }, limits);
  assert.ok(Math.abs(clamped.cx - 122) < 1e-9, '横向拖动应被限制在 cx = 122');
  const visibleUnits = 100 - (clamped.cx - 100 / 2);
  assert.ok(Math.abs(visibleUnits - 28) < 1e-9, '地图应至少有一部分留在视口内');
  // 地图小于视口时保持居中
  assert.deepEqual(clampCamera({ cx: 80, cy: 20, scale: 1 }, limits), { cx: 50, cy: 50, scale: 1 });
});

test('渲染器：各种状态下都能完整绘制，不抛错', () => {
  const scenarios: Array<[string, Partial<MapDrawState>]> = [
    ['空地图', {}],
    ['有探索数据', { stats: { 110000: { count: 3, rich: 2 }, 650000: { count: 1, rich: 0 } } }],
    [
      '完整状态',
      {
        stats: { 440000: { count: 5, rich: 4 }, 330000: { count: 2, rich: 1 }, 510000: { count: 1, rich: 1 } },
        markers: [
          { x: projection.project(113.3, 23.1)[0], y: projection.project(113.3, 23.1)[1], category: 'food' },
          { x: projection.project(116.4, 39.9)[0], y: projection.project(116.4, 39.9)[1], category: 'scenic', id: 'x' },
        ],
        selected: 440000,
        pressed: 510000,
        press: 0.6,
        lit: { code: 330000, t: 0.4 },
        location: { x: 0, y: 0 },
        pulse: 0.5,
      },
    ],
    ['手势中（快速模式）', { stats: { 110000: { count: 1, rich: 1 } }, fast: true }],
    ['放大后使用高细节级别', { camera: { ...makeState().camera, scale: makeState().fitScale * 5 } }],
  ];
  for (const [name, patch] of scenarios) {
    const ctx = recordingContext();
    const state = makeState(patch);
    assert.doesNotThrow(() => drawMap(ctx as unknown as MapCanvasContext, state), name);
    assert.ok((ctx.calls.fill ?? 0) > 34, `${name}：应填充每个省份`);
    assert.ok((ctx.calls.stroke ?? 0) >= 3, `${name}：应绘制光晕、国界与内部边界`);
    assert.ok((ctx.calls.fillRect ?? 0) >= 1, `${name}：应绘制背景`);
  }
  // 完整状态下应绘制名称、光点与定位
  const ctx = recordingContext();
  drawMap(ctx as unknown as MapCanvasContext, makeState(scenarios[2][1]));
  // 整图视图下放得下的省份名称约二十余个（其余被避让，放大后显示）
  assert.ok((ctx.calls.fillText ?? 0) >= 20, '应绘制省份名称');
  assert.ok((ctx.calls.arc ?? 0) >= 4, '应绘制光点与定位点');
  assert.ok((ctx.calls.clip ?? 0) > 0, '已探索区域应裁剪绘制柔光');
  // 空地图不绘制文字之外的光点
  const empty = recordingContext();
  drawMap(empty as unknown as MapCanvasContext, makeState());
  assert.equal(empty.calls.arc ?? 0, 0, '没有足迹与定位时不应绘制圆点');
});

test('图标：分类图标均已定义，掩码是可用的数据地址', () => {
  const names = new Set(iconNames());
  for (const category of CATEGORIES) assert.ok(names.has(category.icon), `缺少分类图标 ${category.icon}`);
  for (const name of ['map', 'route', 'me', 'plus', 'close', 'chevron-right', 'search', 'locate', 'globe', 'lock', 'star', 'star-fill']) {
    assert.ok(names.has(name), `缺少图标 ${name}`);
  }
  const mask = iconMask('map');
  assert.ok(mask.startsWith('data:image/svg+xml,'));
  assert.ok(decodeURIComponent(mask).includes('<svg'), '掩码内容应是一段 SVG');
  // 未定义的图标回退到“其他”，不会渲染成空白
  assert.equal(iconMask('no-such-icon'), iconMask('other'));
  // 实心图标使用填充
  assert.ok(decodeURIComponent(iconMask('star-fill')).includes("fill='#000'"));
  assert.ok(decodeURIComponent(iconMask('star')).includes("fill='none'"));
});
