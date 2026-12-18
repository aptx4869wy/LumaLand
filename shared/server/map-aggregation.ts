import { emptyStats } from '../constants';
import type { Category, MapOverview, VisitStat } from '../types';

type FootprintRecord = Record<string, any>;

/** 判断一条记录是否“有详细记录”：至少一张照片或非空描述 */
export function isRich(item: FootprintRecord): boolean {
  const photos = Array.isArray(item.photos) ? item.photos.length : 0;
  return photos > 0 || (typeof item.description === 'string' && item.description.trim().length > 0);
}

function addStat(map: Record<number, VisitStat>, key: unknown, rich: boolean): void {
  if (typeof key !== 'number' || !Number.isFinite(key)) return;
  const stat = map[key] || (map[key] = { count: 0, rich: 0 });
  stat.count += 1;
  if (rich) stat.rich += 1;
}

/**
 * 根据本人全部足迹计算地图概览。调用方必须只传入当前用户自己的记录。
 */
export function computeOverview(items: FootprintRecord[]): MapOverview {
  const provinces: Record<number, VisitStat> = {};
  const cities: Record<number, VisitStat> = {};
  const categories: Partial<Record<Category, number>> = {};
  const cityNames: Record<number, string> = {};
  let photoCount = 0;
  let first: string | null = null;
  let last: string | null = null;
  const points: MapOverview['points'] = [];

  for (const item of items) {
    const loc = item.location || {};
    const rich = isRich(item);
    addStat(provinces, loc.provinceCode, rich);
    // 城市代码直接使用存储时已归一化的 cityCode
    addStat(cities, loc.cityCode, rich);
    if (typeof loc.cityCode === 'number' && typeof loc.cityName === 'string' && loc.cityName && !cityNames[loc.cityCode]) {
      cityNames[loc.cityCode] = loc.cityName;
    }
    if (typeof item.category === 'string') categories[item.category as Category] = (categories[item.category as Category] || 0) + 1;
    photoCount += Array.isArray(item.photos) ? item.photos.length : 0;

    if (typeof item.visitedAt === 'string') {
      if (first === null || item.visitedAt < first) first = item.visitedAt;
      if (last === null || item.visitedAt > last) last = item.visitedAt;
    }
    if (typeof loc.lng === 'number' && typeof loc.lat === 'number') {
      points.push({
        _id: String(item._id),
        lng: loc.lng,
        lat: loc.lat,
        category: item.category,
        provinceCode: loc.provinceCode,
        cityCode: loc.cityCode,
        name: typeof item.name === 'string' ? item.name : '',
        visitedAt: typeof item.visitedAt === 'string' ? item.visitedAt : '',
        rich,
        photos: Array.isArray(item.photos) ? item.photos.length : 0,
        cityName: typeof loc.cityName === 'string' ? loc.cityName : '',
      });
    }
  }

  const topCities = Object.keys(cities)
    .map((code) => ({ code: Number(code), name: cityNames[Number(code)] || '', count: cities[Number(code)].count }))
    .sort((a, b) => b.count - a.count || a.code - b.code)
    .slice(0, 5);

  const stats = emptyStats();
  stats.provinceCount = Object.keys(provinces).length;
  stats.cityCount = Object.keys(cities).length;
  stats.footprintCount = items.length;
  stats.photoCount = photoCount;
  stats.firstVisitedAt = first;
  stats.lastVisitedAt = last;
  stats.categories = categories;
  stats.topCities = topCities;

  return { provinces, cities, stats, points };
}
