import type { Category } from '../../shared/types';
import { CATEGORY_COLORS } from './palette';

export interface MapMarker {
  /** 地图坐标 */
  x: number;
  y: number;
  category: Category;
  /** 单条足迹的 id；聚合后的光点为空 */
  id?: string;
}

export interface MarkerCluster {
  /** 聚合中心的地图坐标（成员坐标的平均值） */
  x: number;
  y: number;
  count: number;
  /** 成员中数量最多的分类，决定颜色 */
  category: Category;
  /** 成员包含的分类数 */
  categories: number;
  /** 仅包含一条足迹时的足迹 id */
  id?: string;
}

/**
 * 网格聚合：把屏幕上落在同一格内的足迹点合并为一个光点。
 * sx/sy 为已换算的屏幕坐标，cell 为格子边长（像素）。
 */
export function clusterMarkers(
  points: Array<MapMarker & { sx: number; sy: number }>,
  cell: number
): MarkerCluster[] {
  interface Acc {
    sumX: number;
    sumY: number;
    count: number;
    counts: Record<string, number>;
    id?: string;
  }
  const grid = new Map<string, Acc>();
  for (const p of points) {
    const key = `${Math.floor(p.sx / cell)}:${Math.floor(p.sy / cell)}`;
    let a = grid.get(key);
    if (!a) {
      a = { sumX: 0, sumY: 0, count: 0, counts: {}, id: p.id };
      grid.set(key, a);
    } else if (a.id !== p.id) {
      // 格内出现第二条不同的记录后，这个光点不再对应单条足迹
      a.id = undefined;
    }
    a.sumX += p.x;
    a.sumY += p.y;
    a.count++;
    a.counts[p.category] = (a.counts[p.category] ?? 0) + 1;
  }
  const out: MarkerCluster[] = [];
  for (const a of grid.values()) {
    let best: Category = 'other';
    let bestCount = 0;
    for (const k of Object.keys(a.counts)) {
      if (a.counts[k] > bestCount) {
        bestCount = a.counts[k];
        best = k as Category;
      }
    }
    out.push({
      x: a.sumX / a.count,
      y: a.sumY / a.count,
      count: a.count,
      category: best,
      categories: Object.keys(a.counts).length,
      ...(a.id ? { id: a.id } : {}),
    });
  }
  out.sort((m, n) => n.count - m.count);
  return out;
}

export const markerColor = (category: Category): string => CATEGORY_COLORS[category] ?? CATEGORY_COLORS.other;
