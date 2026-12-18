import { nationalLayer } from './region-locator';
import type { MapShape } from './map/geo-data';
import { PROVINCE_CODES } from '../shared/region';
import type { MapOverview } from '../shared/types';

/** 七大地理分区 + 港澳台，用于“探索进度”与下一站推荐 */
export const AREAS: Array<{ name: string; codes: number[] }> = [
  { name: '华北', codes: [110000, 120000, 130000, 140000, 150000] },
  { name: '东北', codes: [210000, 220000, 230000] },
  { name: '华东', codes: [310000, 320000, 330000, 340000, 350000, 360000, 710000] },
  { name: '华中', codes: [410000, 420000, 430000] },
  { name: '华南', codes: [440000, 450000, 460000, 810000, 820000] },
  { name: '西南', codes: [500000, 510000, 520000, 530000, 540000] },
  { name: '西北', codes: [610000, 620000, 630000, 640000, 650000] },
];

export interface NextStop {
  code: number;
  /** 省份全称，用于页面标题 */
  name: string;
  /** 省份简称，用于列表 */
  short: string;
  /** 所属地理分区 */
  area: string;
  /** 推荐理由 */
  reason: string;
}

/** 省份代码所属的地理分区 */
export function areaOf(code: number): string {
  return AREAS.find((area) => area.codes.includes(code))?.name ?? '';
}

/**
 * 下一站推荐：在还没点亮的省份里，挑出离已点亮省份最近的几个。
 * 完全基于本地的行政边界数据计算，不依赖网络；还没有任何足迹时返回空数组。
 */
export function recommendNextStops(overview: MapOverview | null, limit = 3): NextStop[] {
  if (!overview) return [];
  const byCode = new Map<number, MapShape>(nationalLayer().shapes.map((shape) => [shape.code, shape]));
  const lit = PROVINCE_CODES.filter((code) => (overview.provinces[code]?.count ?? 0) > 0 && byCode.has(code));
  if (!lit.length) return [];

  const candidates = PROVINCE_CODES.filter((code) => (overview.provinces[code]?.count ?? 0) === 0 && byCode.has(code)).map(
    (code) => {
      const shape = byCode.get(code) as MapShape;
      let nearest = byCode.get(lit[0]) as MapShape;
      let distance = Infinity;
      for (const other of lit) {
        const target = byCode.get(other) as MapShape;
        const d = Math.hypot(shape.label[0] - target.label[0], shape.label[1] - target.label[1]);
        if (d < distance) {
          distance = d;
          nearest = target;
        }
      }
      return {
        code,
        name: shape.name,
        short: shape.short,
        area: areaOf(code),
        reason: `离${nearest.short}最近`,
        distance,
      };
    },
  );
  candidates.sort((a, b) => a.distance - b.distance);
  return candidates.slice(0, limit).map(({ distance: _distance, ...stop }) => stop);
}
