/** 相机：地图单位坐标 → 屏幕坐标的仿射变换 */
export interface Camera {
  /** 视口中心对应的地图坐标 */
  cx: number;
  cy: number;
  /** 每个地图单位对应的逻辑像素数 */
  scale: number;
}

export interface CameraLimits {
  minScale: number;
  maxScale: number;
  bbox: [number, number, number, number];
  width: number;
  height: number;
}

/** 计算把 bbox 完整放入视口的相机；padX/padY 为四周留白，top/bottom 为上下避让高度 */
export function fitCamera(
  bbox: [number, number, number, number],
  width: number,
  height: number,
  padX = 20,
  top = 0,
  bottom = 0
): Camera {
  const availW = Math.max(1, width - padX * 2);
  const availH = Math.max(1, height - top - bottom);
  const bw = bbox[2] - bbox[0];
  const bh = bbox[3] - bbox[1];
  const scale = Math.min(availW / bw, availH / bh);
  return { cx: (bbox[0] + bbox[2]) / 2, cy: (bbox[1] + bbox[3]) / 2, scale };
}

/** 围绕屏幕上的某个点缩放，保持该点下的地图坐标不动 */
export function zoomAt(camera: Camera, px: number, py: number, nextScale: number, width: number, height: number): Camera {
  const mx = camera.cx + (px - width / 2) / camera.scale;
  const my = camera.cy - (py - height / 2) / camera.scale;
  return {
    scale: nextScale,
    cx: mx - (px - width / 2) / nextScale,
    cy: my + (py - height / 2) / nextScale,
  };
}

/** 平移（屏幕像素） */
export function panBy(camera: Camera, dx: number, dy: number): Camera {
  return { ...camera, cx: camera.cx - dx / camera.scale, cy: camera.cy + dy / camera.scale };
}

const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);

/**
 * 地图被拖动时，至少要有这么多像素宽（高）的地图留在屏幕内。
 * 取视口尺寸的 28%，避免把整个国家拖到只剩一条边。
 */
const MIN_VISIBLE_RATIO = 0.28;

/**
 * 限制相机：缩放范围，并保证地图始终有足够大的一部分留在视口内。
 * 地图小于视口时，保持居中。
 */
export function clampCamera(camera: Camera, limits: CameraLimits): Camera {
  const { width, height, bbox } = limits;
  const scale = clamp(camera.scale, limits.minScale, limits.maxScale);
  let cx = camera.cx;
  let cy = camera.cy;
  const halfW = width / 2 / scale;
  const halfH = height / 2 / scale;
  const marginX = (Math.min(140, width * MIN_VISIBLE_RATIO)) / scale;
  const marginY = (Math.min(140, height * MIN_VISIBLE_RATIO)) / scale;
  const bw = bbox[2] - bbox[0];
  const bh = bbox[3] - bbox[1];
  // 地图右边缘到视口左边缘的距离不小于 marginX，即至少保留这么多地图在屏幕内
  cx = bw * scale <= width - 40 ? (bbox[0] + bbox[2]) / 2 : clamp(cx, bbox[0] - halfW + marginX, bbox[2] + halfW - marginX);
  cy = bh * scale <= height - 40 ? (bbox[1] + bbox[3]) / 2 : clamp(cy, bbox[1] - halfH + marginY, bbox[3] + halfH - marginY);
  return cx === camera.cx && cy === camera.cy && scale === camera.scale ? camera : { cx, cy, scale };
}

export const toScreenX = (c: Camera, x: number, width: number): number => (x - c.cx) * c.scale + width / 2;
export const toScreenY = (c: Camera, y: number, height: number): number => -(y - c.cy) * c.scale + height / 2;
export const toMapX = (c: Camera, px: number, width: number): number => c.cx + (px - width / 2) / c.scale;
export const toMapY = (c: Camera, py: number, height: number): number => c.cy - (py - height / 2) / c.scale;
