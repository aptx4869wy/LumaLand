import { decodeNational, decodeRegion, type MapLayer, type MapShape } from './map/geo-data';
import { pointInPolygon } from './map/geometry';
import { Projection } from './map/projection';
import { isMunicipality } from '../shared/region';

/** 全国地图数据：应用内唯一一份，解码一次后复用 */
let nationalCache: (MapLayer & { dashLines: ReturnType<typeof decodeNational>['dashLines'] }) | null = null;
const regionCache = new Map<number, MapLayer>();
let projectionCache: Projection | null = null;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const rawChina: unknown = require('../data/china.js');

export function nationalLayer(): ReturnType<typeof decodeNational> {
  if (!nationalCache) nationalCache = decodeNational(rawChina);
  return nationalCache;
}

/** 与地图数据配套的投影，用于把经纬度换算为地图坐标 */
export function mapProjection(): Projection {
  if (!projectionCache) projectionCache = new Projection(nationalLayer().meta);
  return projectionCache;
}

/** 各省城市边界数据索引（由构建脚本生成，静态 require 以便被打包分析） */
interface RegionIndex {
  [code: number]: () => unknown;
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const regionIndex: RegionIndex = require('../data/regions/index.js');

/** 省内城市地图；没有城市级数据的省份返回 null */
export function regionLayer(provinceCode: number): MapLayer | null {
  if (regionCache.has(provinceCode)) return regionCache.get(provinceCode) ?? null;
  const loader = regionIndex[provinceCode];
  if (!loader) return null;
  const layer = decodeRegion(loader());
  regionCache.set(provinceCode, layer);
  return layer;
}

export interface LocatedRegion {
  provinceCode: number;
  provinceName: string;
  cityCode: number;
  cityName: string;
  districtName?: string;
}

function inShape(shape: MapShape, x: number, y: number): boolean {
  for (const poly of shape.lods[shape.lods.length - 1]) {
    if (x < poly.minX || x > poly.maxX || y < poly.minY || y > poly.maxY) continue;
    if (pointInPolygon(poly, x, y)) return true;
  }
  return false;
}

/**
 * 根据经纬度（GCJ-02）在本地行政边界数据中查找所属省份与城市。
 * 不依赖网络与地图服务密钥；坐标落在海上或省界之外时返回 null。
 */
export function locateRegion(lng: number, lat: number): LocatedRegion | null {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const [x, y] = mapProjection().project(lng, lat);
  const nation = nationalLayer();
  const province = nation.shapes.find((s) => inShape(s, x, y));
  if (!province) return null;

  const base: LocatedRegion = {
    provinceCode: province.code,
    provinceName: province.name,
    cityCode: province.code,
    cityName: province.name,
  };
  // 直辖市、港澳：下级区县归属同一个“城市”，城市即省级单位
  if (isMunicipality(province.code)) {
    const metro = regionLayer(province.code);
    const district = metro?.shapes.find((s) => inShape(s, x, y));
    return district ? { ...base, districtName: district.name } : base;
  }
  const layer = regionLayer(province.code);
  // 没有城市级数据的省份（如台湾省）退化为省级：城市代码取省级代码，避免选点被判为“不支持”
  if (!layer) return base;
  const city = layer.shapes.find((s) => inShape(s, x, y));
  if (!city) return null;
  const cityCode = (city as MapShape & { cityCode?: number }).cityCode ?? city.code;
  return { ...base, cityCode, cityName: city.name };
}
