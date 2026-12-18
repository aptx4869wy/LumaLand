import { emptyStats } from '../../shared/constants';
import type { MapOverview } from '../../shared/types';

type Point = MapOverview['points'][number];

/**
 * 时光机：只保留指定日期（含）之前的足迹，并按服务端同样的规则重算聚合，
 * 让地图光点、顶部数据与抽屉总览在回看任意一天时保持一致。
 */
export function overviewAsOf(points: Point[], date: string): MapOverview {
  const kept = points.filter((p) => p.visitedAt && p.visitedAt <= date);
  const overview: MapOverview = { provinces: {}, cities: {}, stats: emptyStats(), points: kept };
  const cityNames: Record<number, string> = {};
  for (const p of kept) {
    const province = overview.provinces[p.provinceCode] || (overview.provinces[p.provinceCode] = { count: 0, rich: 0 });
    province.count++;
    if (p.rich) province.rich++;
    const city = overview.cities[p.cityCode] || (overview.cities[p.cityCode] = { count: 0, rich: 0 });
    city.count++;
    if (p.rich) city.rich++;
    const stats = overview.stats;
    stats.categories[p.category] = (stats.categories[p.category] || 0) + 1;
    stats.photoCount += p.photos;
    if (p.cityName && !cityNames[p.cityCode]) cityNames[p.cityCode] = p.cityName;
    if (stats.firstVisitedAt === null || p.visitedAt < stats.firstVisitedAt) stats.firstVisitedAt = p.visitedAt;
    if (stats.lastVisitedAt === null || p.visitedAt > stats.lastVisitedAt) stats.lastVisitedAt = p.visitedAt;
  }
  const stats = overview.stats;
  stats.provinceCount = Object.keys(overview.provinces).length;
  stats.cityCount = Object.keys(overview.cities).length;
  stats.footprintCount = kept.length;
  stats.topCities = Object.keys(overview.cities)
    .map((code) => ({ code: Number(code), name: cityNames[Number(code)] || '', count: overview.cities[Number(code)].count }))
    .sort((a, b) => b.count - a.count || a.code - b.code)
    .slice(0, 5);
  return overview;
}
