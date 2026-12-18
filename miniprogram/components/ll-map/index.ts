import { clampCamera, fitCamera, panBy, toMapX, toMapY, zoomAt, type Camera, type CameraLimits } from '../../core/map/camera';
import type { MapLayer, MapPolygon } from '../../core/map/geo-data';
import { LIGHT_PALETTE } from '../../core/map/palette';
import type { Projection } from '../../core/map/projection';
import {
  computeClusters,
  drawMap,
  hitTest,
  hitTestMarker,
  shapeKey,
  type DrawMarker,
  type MapCanvasContext,
  type MapDrawState,
} from '../../core/map/renderer';
import { WithMethods } from '../../core/ui/component-types';
import type { Category, VisitStat } from '../../shared/types';

const TAP_SLOP = 8;
const TAP_TIME = 350;
const DOUBLE_TAP_GAP = 280;
const DOUBLE_TAP_SLOP = 24;
const LIT_DURATION = 760;
const LIT_STAGGER = 260;
const MAX_ZOOM_RATIO = 14;

export interface LoadOptions {
  projection: Projection;
  dashLines?: MapPolygon[];
  /** 地图四周的留白，以及被顶部栏、底部抽屉遮挡的高度 */
  pad?: number;
  top?: number;
  bottom?: number;
}

/** 画布组件对外提供的方法；页面通过 selectComponent('#map') 取得 */
export type MapComponentApi = {
  loadLayer(layer: MapLayer, options: LoadOptions): void;
  /** animate 为 false 时不播点亮动画（时光机拖动滑杆时保持安静） */
  setStats(stats: Record<number, VisitStat>, animate?: boolean): void;
  setMarkers(markers: Array<{ lng: number; lat: number; category: Category; id?: string }>): void;
  setSelected(code: number | null): void;
  setLocation(point: { lng: number; lat: number } | null): void;
  playLit(codes: number[]): void;
  focus(lng: number, lat: number, ratio: number): void;
  zoomBy(factor: number): void;
  /** 以某个屏幕坐标为中心缩放 */
  zoomAtPoint(x: number, y: number, factor: number): void;
  /** 是否已离开整图视图 */
  isZoomed(): boolean;
  reset(): void;
  setPaused(paused: boolean): void;
  toScreen(lng: number, lat: number): { x: number; y: number } | null;
};

type MapThis = WithMethods<MapComponentApi>;

interface LitTask {
  code: number;
  startAt: number;
}

/** 每个组件实例的运行时状态（画布、相机、动画），不进入 setData */
class Runtime {
  canvas: WechatMiniprogram.Canvas | null = null;
  ctx: MapCanvasContext | null = null;
  width = 0;
  height = 0;
  dpr = 1;
  projection: Projection | null = null;
  inset = { pad: 16, top: 0, bottom: 0 };
  fitScale = 1;
  raf = 0;
  drawPending = false;
  frame = 0;
  paused = false;
  pressTarget = 0;
  litQueue: LitTask[] = [];
  lastTap = { x: 0, y: 0, at: 0 };
  touch = { x: 0, y: 0, at: 0, moved: false };
  pinch: { dist: number; camera: Camera } | null = null;
  /** 单指拖动的锚点：按下时的屏幕坐标与相机，拖动时按"锚点相机 + 总位移"计算 */
  pan: { x: number; y: number; camera: Camera } | null = null;
  state: MapDrawState = {
    width: 0,
    height: 0,
    camera: { cx: 0, cy: 0, scale: 1 },
    fitScale: 1,
    layer: { meta: { bbox: [0, 0, 1, 1], proj: { lon0: 105, lat1: 25, lat2: 47, lat0: 0 }, unitMeters: 10 }, shapes: [] },
    stats: {},
    markers: [],
    selected: null,
    pressed: null,
    press: 0,
    lit: null,
    location: null,
    pulse: 0,
    projection: null,
    palette: LIGHT_PALETTE,
    fast: false,
  };
}

const runtimes = new WeakMap<object, Runtime>();

function runtimeOf(component: object): Runtime {
  let r = runtimes.get(component);
  if (!r) {
    r = new Runtime();
    runtimes.set(component, r);
  }
  return r;
}

function limitsOf(r: Runtime): CameraLimits {
  return {
    minScale: r.fitScale,
    maxScale: r.fitScale * MAX_ZOOM_RATIO,
    bbox: r.state.layer.meta.bbox,
    width: r.width,
    height: r.height,
  };
}

/** 相机变化事件的载荷：告诉页面缩放是否还能继续，用于禁用 +/- 按钮 */
function cameraEvent(r: Runtime): { canZoomIn: boolean; canZoomOut: boolean } {
  const limits = limitsOf(r);
  const scale = r.state.camera.scale;
  return { canZoomIn: scale < limits.maxScale * 0.999, canZoomOut: scale > limits.minScale * 1.001 };
}

function devicePixelRatio(): number {
  try {
    return wx.getWindowInfo().pixelRatio || 2;
  } catch (e) {
    return 2;
  }
}

function distance(a: WechatMiniprogram.TouchDetail, b: WechatMiniprogram.TouchDetail): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

function draw(r: Runtime): void {
  if (r.ctx) drawMap(r.ctx, r.state);
}

/** 请求在下一帧绘制（合并同一帧内的多次请求） */
function scheduleDraw(r: Runtime): void {
  r.drawPending = true;
  requestFrame(r, false);
}

/** 启动动画循环；有按压、点亮、定位脉冲动画时持续绘制，否则只绘制一帧 */
function requestFrame(r: Runtime, immediate: boolean): void {
  if (!r.canvas || r.paused) return;
  if (immediate) {
    r.state.press = r.pressTarget;
    draw(r);
    return;
  }
  if (r.raf) return;
  r.raf = r.canvas.requestAnimationFrame((ts: number) => {
    r.raf = 0;
    const s = r.state;
    let animating = false;

    // 按压反馈：向目标值缓动
    if (s.press !== r.pressTarget) {
      s.press += (r.pressTarget - s.press) * 0.35;
      if (Math.abs(s.press - r.pressTarget) < 0.02) s.press = r.pressTarget;
      else animating = true;
    }

    if (r.litQueue.length) {
      const active = r.litQueue.filter((task) => ts - task.startAt < LIT_DURATION);
      const current = active.find((task) => ts >= task.startAt);
      if (current) s.lit = { code: current.code, t: Math.min(1, (ts - current.startAt) / LIT_DURATION) };
      r.litQueue = active;
      if (r.litQueue.length) animating = true;
      else s.lit = null;
      r.drawPending = true;
    }

    if (s.location) {
      s.pulse = (ts % 2400) / 2400;
      // 定位脉冲每两帧绘制一次即可
      if (r.frame++ % 2 === 0) r.drawPending = true;
      animating = true;
    }

    if (r.drawPending) {
      r.drawPending = false;
      draw(r);
    }
    if (animating) requestFrame(r, false);
  });
}

function handleTap(component: MapThis, r: Runtime, x: number, y: number) {
  const now = Date.now();
  const isDouble = now - r.lastTap.at < DOUBLE_TAP_GAP && Math.hypot(x - r.lastTap.x, y - r.lastTap.y) < DOUBLE_TAP_SLOP;
  r.lastTap = { x, y, at: now };
  if (isDouble) {
    r.lastTap.at = 0;
    r.state.camera = clampCamera(zoomAt(r.state.camera, x, y, r.state.camera.scale * 1.9, r.width, r.height), limitsOf(r));
    component.triggerEvent('camerachange', cameraEvent(r));
    return;
  }
  const marker = hitTestMarker(r.state, computeClusters(r.state), x, y);
  if (marker) {
    // 事件里给屏幕坐标：页面用它在光点旁定位信息卡，聚合点也能在原地放大
    const k = r.state.camera.scale;
    component.triggerEvent('markertap', {
      x: (marker.x - r.state.camera.cx) * k + r.width / 2,
      y: -(marker.y - r.state.camera.cy) * k + r.height / 2,
      count: marker.count,
      category: marker.category,
      id: marker.id ?? '',
    });
    return;
  }
  const shape = hitTest(r.state, toMapX(r.state.camera, x, r.width), toMapY(r.state.camera, y, r.height));
  if (shape) {
    component.triggerEvent('regiontap', { code: shape.code, name: shape.name, key: shapeKey(shape) });
    return;
  }
  // 点在空白处：让页面收起光点信息卡
  component.triggerEvent('maptap', {});
}

function initCanvas(component: MapThis, attempt = 0): void {
  const r = runtimeOf(component);
  if (r.canvas) return;
  wx.createSelectorQuery()
    .in(component)
    .select('#ll-map')
    .fields({ node: true, size: true })
    .exec((res) => {
      const info = res && (res[0] as { node: WechatMiniprogram.Canvas; width: number; height: number } | null);
      if (!info || !info.node || !info.width || !info.height) {
        // 组件 ready 时布局可能还没算完，尺寸为 0；短时间重试几次再判定失败
        if (attempt < 3) {
          setTimeout(() => initCanvas(component, attempt + 1), 120);
          return;
        }
        component.setData({ failed: true });
        component.triggerEvent('fail', {});
        return;
      }
      const canvas = info.node;
      r.canvas = canvas;
      r.dpr = devicePixelRatio();
      r.width = info.width;
      r.height = info.height;
      canvas.width = Math.round(info.width * r.dpr);
      canvas.height = Math.round(info.height * r.dpr);
      const ctx = canvas.getContext('2d') as unknown as MapCanvasContext;
      r.ctx = ctx;
      ctx.scale(r.dpr, r.dpr);
      r.state.width = info.width;
      r.state.height = info.height;
      // 页面可能在画布就绪前就调用了 loadLayer，此时宽高为 0，相机缩放会算成 0，
      // 整张地图会塌缩成一个点。画布就绪后必须按真实尺寸重新取景。
      if (r.state.layer.shapes.length) {
        const camera = fitCamera(r.state.layer.meta.bbox, r.width, r.height, r.inset.pad, r.inset.top, r.inset.bottom);
        r.fitScale = camera.scale;
        r.state.fitScale = camera.scale;
        r.state.camera = camera;
      }
      draw(r);
      component.setData({ ready: true });
      component.triggerEvent('ready', {});
    });
}

Component({
  properties: {
    /** 背景色，与页面保持一致 */
    background: { type: String, value: '#F5F5F7' },
    /** 是否响应拖动与缩放；迷你地图设为 false，避免拦截页面滚动 */
    interactive: { type: Boolean, value: true },
  },
  data: { ready: false, failed: false },
  lifetimes: {
    ready(this: MapThis) {
      initCanvas(this);
    },
    detached(this: MapThis) {
      const r = runtimeOf(this);
      if (r.raf && r.canvas) r.canvas.cancelAnimationFrame(r.raf);
      r.raf = 0;
      r.canvas = null;
      r.ctx = null;
    },
  },
  methods: {
    // ---------- 手势 ----------
    onTouchStart(this: MapThis, e: WechatMiniprogram.TouchEvent) {
      const r = runtimeOf(this);
      if (!r.ctx) return;
      const t = e.touches;
      if (!(this.data as { interactive: boolean }).interactive) return;
      if (t.length >= 2) {
        // 只有真正开始缩放或拖动时才简化绘制，轻点不会触发
        r.pinch = { dist: distance(t[0], t[1]), camera: { ...r.state.camera } };
        r.pan = null;
        r.pressTarget = 0;
        r.state.pressed = null;
        return;
      }
      r.touch = { x: t[0].clientX, y: t[0].clientY, at: Date.now(), moved: false };
      r.pinch = null;
      r.pan = { x: t[0].clientX, y: t[0].clientY, camera: { ...r.state.camera } };
      // 按压反馈：落在区域上时轻微放大
      const shape = hitTest(r.state, toMapX(r.state.camera, t[0].clientX, r.width), toMapY(r.state.camera, t[0].clientY, r.height));
      if (shape) {
        r.state.pressed = shapeKey(shape);
        r.pressTarget = 1;
        requestFrame(r, true);
      }
    },

    onTouchMove(this: MapThis, e: WechatMiniprogram.TouchEvent) {
      const r = runtimeOf(this);
      if (!r.ctx || !(this.data as { interactive: boolean }).interactive) return;
      const t = e.touches;
      if (t.length >= 2 && r.pinch) {
        const mid = { clientX: (t[0].clientX + t[1].clientX) / 2, clientY: (t[0].clientY + t[1].clientY) / 2 };
        const scale = (r.pinch.camera.scale * distance(t[0], t[1])) / r.pinch.dist;
        r.state.camera = clampCamera(zoomAt(r.pinch.camera, mid.clientX, mid.clientY, scale, r.width, r.height), limitsOf(r));
        scheduleDraw(r);
        return;
      }
      if (r.pinch) return;
      const dx = t[0].clientX - r.touch.x;
      const dy = t[0].clientY - r.touch.y;
      if (!r.touch.moved && Math.hypot(dx, dy) > TAP_SLOP) {
        r.touch.moved = true;
        r.pressTarget = 0;
        r.state.pressed = null;
      }
      if (r.touch.moved) {
        r.state.fast = true;
        // 必须以按下时的相机为基准叠加总位移；若每帧都往当前相机上再加一次总位移，位移会成倍累加
        const origin = r.pan ?? { x: r.touch.x, y: r.touch.y, camera: { ...r.state.camera } };
        const totalX = t[0].clientX - origin.x;
        const totalY = t[0].clientY - origin.y;
        r.state.camera = clampCamera(panBy(origin.camera, totalX, totalY), limitsOf(r));
        scheduleDraw(r);
      }
    },

    onTouchEnd(this: MapThis, e: WechatMiniprogram.TouchEvent) {
      const r = runtimeOf(this);
      if (!r.ctx) return;
      // 双指抬起一根：以剩下的手指重新开始单指拖动
      if (e.touches.length === 1) {
        r.pinch = null;
        r.touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: Date.now(), moved: true };
        r.pan = { x: e.touches[0].clientX, y: e.touches[0].clientY, camera: { ...r.state.camera } };
        return;
      }
      // 先记录是否在捏合缩放，下面会清掉 pinch 状态
      const hadPinch = r.pinch !== null;
      r.pinch = null;
      r.pan = null;
      const { x, y, at, moved } = r.touch;
      r.pressTarget = 0;
      r.state.pressed = null;
      r.state.fast = false;
      // 手势期间相机可能被拖动或捏合过，松手时同步一次，让页面更新缩放按钮状态
      const gestured = moved || hadPinch;
      if (!moved && Date.now() - at < TAP_TIME) handleTap(this, r, x, y);
      if (gestured) this.triggerEvent('camerachange', cameraEvent(r));
      scheduleDraw(r);
      requestFrame(r, false);
    },

    /** 阻止触摸事件穿透 */
    noop() {},

    // ---------- 供页面调用的方法 ----------
    loadLayer(this: MapThis, layer: MapLayer, options: LoadOptions) {
      const r = runtimeOf(this);
      r.projection = options.projection;
      r.inset = { pad: options.pad ?? 16, top: options.top ?? 0, bottom: options.bottom ?? 0 };
      r.state.layer = layer;
      r.state.dashLines = options.dashLines ?? [];
      r.state.projection = options.projection;
      r.state.markers = [];
      r.state.selected = null;
      r.state.location = null;
      r.litQueue = [];
      // 画布尚未就绪（宽高为 0）时不取景，等 initCanvas 按真实尺寸重算
      if (r.width > 0 && r.height > 0) {
        const camera = fitCamera(layer.meta.bbox, r.width, r.height, r.inset.pad, r.inset.top, r.inset.bottom);
        r.fitScale = camera.scale;
        r.state.fitScale = camera.scale;
        r.state.camera = camera;
      }
      draw(r);
    },

    setStats(this: MapThis, stats: Record<number, VisitStat>, animate = true) {
      const r = runtimeOf(this);
      const before = r.state.stats;
      r.state.stats = stats;
      // 由未探索变为已探索的省份播放点亮动画；首次加载不播放，避免进入页面时满屏闪烁。
      // animate=false 用于时光机拖动滑杆：状态快速变化时保持安静
      const lit: number[] = [];
      for (const code of Object.keys(stats)) {
        const key = Number(code);
        if (stats[key].count > 0 && !(before[key] && before[key].count > 0)) lit.push(key);
      }
      if (animate && Object.keys(before).length > 0 && lit.length) this.playLit(lit);
      draw(r);
    },

    setMarkers(this: MapThis, markers: Array<{ lng: number; lat: number; category: Category; id?: string }>) {
      const r = runtimeOf(this);
      r.state.markers = r.projection
        ? markers.map((m): DrawMarker => {
            const [x, y] = (r.projection as Projection).project(m.lng, m.lat);
            return { x, y, category: m.category, ...(m.id ? { id: m.id } : {}) };
          })
        : [];
      draw(r);
    },

    setSelected(this: MapThis, code: number | null) {
      const r = runtimeOf(this);
      if (r.state.selected === code) return;
      r.state.selected = code;
      draw(r);
    },

    setLocation(this: MapThis, point: { lng: number; lat: number } | null) {
      const r = runtimeOf(this);
      if (!point || !r.projection) {
        r.state.location = null;
        draw(r);
        return;
      }
      const [x, y] = r.projection.project(point.lng, point.lat);
      r.state.location = { x, y };
      r.state.pulse = 0;
      draw(r);
      requestFrame(r, false);
    },

    /** 播放点亮动画：多个省份依次点亮 */
    playLit(this: MapThis, codes: number[]) {
      const r = runtimeOf(this);
      const now = Date.now();
      codes.forEach((code, i) => r.litQueue.push({ code, startAt: now + 160 + i * LIT_STAGGER }));
      requestFrame(r, false);
    },

    /** 把相机对准某个经纬度；ratio 为相对整图的放大倍数 */
    focus(this: MapThis, lng: number, lat: number, ratio: number) {
      const r = runtimeOf(this);
      if (!r.projection) return;
      const [cx, cy] = r.projection.project(lng, lat);
      r.state.camera = clampCamera({ cx, cy, scale: r.fitScale * ratio }, limitsOf(r));
      draw(r);
      this.triggerEvent('camerachange', cameraEvent(r));
    },

    zoomBy(this: MapThis, factor: number) {
      const r = runtimeOf(this);
      const scale = r.state.camera.scale * factor;
      r.state.camera = clampCamera(zoomAt(r.state.camera, r.width / 2, r.height / 2, scale, r.width, r.height), limitsOf(r));
      draw(r);
      this.triggerEvent('camerachange', cameraEvent(r));
    },

    zoomAtPoint(this: MapThis, x: number, y: number, factor: number) {
      const r = runtimeOf(this);
      const scale = r.state.camera.scale * factor;
      r.state.camera = clampCamera(zoomAt(r.state.camera, x, y, scale, r.width, r.height), limitsOf(r));
      draw(r);
      this.triggerEvent('camerachange', cameraEvent(r));
    },

    isZoomed(this: MapThis): boolean {
      const r = runtimeOf(this);
      return r.state.camera.scale > r.fitScale * 1.05;
    },

    reset(this: MapThis) {
      const r = runtimeOf(this);
      r.state.camera = fitCamera(r.state.layer.meta.bbox, r.width, r.height, r.inset.pad, r.inset.top, r.inset.bottom);
      r.state.selected = null;
      draw(r);
      this.triggerEvent('camerachange', cameraEvent(r));
    },

    /** 页面隐藏时暂停动画循环，回到前台后恢复 */
    setPaused(this: MapThis, paused: boolean) {
      const r = runtimeOf(this);
      r.paused = paused;
      if (paused) {
        if (r.raf && r.canvas) r.canvas.cancelAnimationFrame(r.raf);
        r.raf = 0;
      } else {
        draw(r);
        if (r.state.location) requestFrame(r, false);
      }
    },

    /** 把经纬度换算为组件内的屏幕坐标，用于在光点旁弹出信息 */
    toScreen(this: MapThis, lng: number, lat: number): { x: number; y: number } | null {
      const r = runtimeOf(this);
      if (!r.projection) return null;
      const [x, y] = r.projection.project(lng, lat);
      return {
        x: (x - r.state.camera.cx) * r.state.camera.scale + r.width / 2,
        y: -(y - r.state.camera.cy) * r.state.camera.scale + r.height / 2,
      };
    },
  },
});
