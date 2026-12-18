import type { MapPolygon } from './geo-data';

/** 射线法：点是否在环内 */
export function pointInRing(ring: Float32Array, px: number, py: number): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = ring[i];
    const yi = ring[i + 1];
    const xj = ring[j];
    const yj = ring[j + 1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(poly: MapPolygon, px: number, py: number): boolean {
  if (px < poly.minX || px > poly.maxX || py < poly.minY || py > poly.maxY) return false;
  if (!pointInRing(poly.outer, px, py)) return false;
  for (const hole of poly.holes) {
    if (pointInRing(hole, px, py)) return false;
  }
  return true;
}

/**
 * 点到环的最近距离的平方（用于点落在边界附近时的容错选取）。
 */
export function distSqToRing(ring: Float32Array, px: number, py: number): number {
  let min = Infinity;
  const n = ring.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    const ax = ring[i];
    const ay = ring[i + 1];
    const dx = ring[j] - ax;
    const dy = ring[j + 1] - ay;
    const len = dx * dx + dy * dy;
    let t = len > 0 ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + t * dx - px;
    const ey = ay + t * dy - py;
    const d = ex * ex + ey * ey;
    if (d < min) min = d;
  }
  return min;
}
