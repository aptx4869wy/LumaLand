/**
 * 内置地图数据的解码。
 * 数据由 tools/build-geo.mjs 生成，每个环是一个紧凑字符串：
 *   首点 x、y 各 4 位，其后每个增量 dx、dy 各 2 位，86 进制，zigzag 编码，单位 10 米。
 */
export const MAP_UNIT_METERS = 10;

const BASE = 86;

function digitVal(code: number): number {
  let c = code;
  if (c > 92) c--;
  return c - 40;
}

function unzig(z: number): number {
  return z % 2 ? -(z + 1) / 2 : z / 2;
}

/** 解码一个环，返回 [x0, y0, x1, y1, ...]（闭合），单位：地图单位 */
export function decodeRing(encoded: string): Float32Array {
  const count = 1 + (encoded.length - 8) / 4;
  const out = new Float32Array(count * 2);
  let x = unzig(digitVal(encoded.charCodeAt(0)) + digitVal(encoded.charCodeAt(1)) * BASE + digitVal(encoded.charCodeAt(2)) * BASE * BASE + digitVal(encoded.charCodeAt(3)) * BASE * BASE * BASE);
  let y = unzig(digitVal(encoded.charCodeAt(4)) + digitVal(encoded.charCodeAt(5)) * BASE + digitVal(encoded.charCodeAt(6)) * BASE * BASE + digitVal(encoded.charCodeAt(7)) * BASE * BASE * BASE);
  out[0] = x;
  out[1] = y;
  let o = 2;
  for (let i = 8; i < encoded.length; i += 4) {
    x += unzig(digitVal(encoded.charCodeAt(i)) + digitVal(encoded.charCodeAt(i + 1)) * BASE);
    y += unzig(digitVal(encoded.charCodeAt(i + 2)) + digitVal(encoded.charCodeAt(i + 3)) * BASE);
    out[o++] = x;
    out[o++] = y;
  }
  return out;
}

/** 一个多边形：outer 为外环，holes 为内环，均为解码后的坐标 */
export interface MapPolygon {
  outer: Float32Array;
  holes: Float32Array[];
  /** 外环最小/最大 x、y */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function decodePolygon(encoded: string[]): MapPolygon {
  const outer = decodeRing(encoded[0]);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < outer.length; i += 2) {
    const x = outer[i];
    const y = outer[i + 1];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const holes: Float32Array[] = [];
  for (let i = 1; i < encoded.length; i++) holes.push(decodeRing(encoded[i]));
  return { outer, holes, minX, minY, maxX, maxY };
}

/** 一个可点选的区域（省份或城市） */
export interface MapShape {
  code: number;
  name: string;
  short: string;
  /** 名称标注点 [x, y, 到边界的距离] */
  label: [number, number, number];
  /** 各级细节的多边形；仅一级时长度为 1 */
  lods: MapPolygon[][];
}

export interface MapMeta {
  bbox: [number, number, number, number];
  proj: { lon0: number; lat1: number; lat2: number; lat0: number };
  unitMeters: number;
  lodCount?: number;
}

export interface MapLayer {
  meta: MapMeta;
  shapes: MapShape[];
}

interface RawNational {
  meta: MapMeta;
  provinces: Array<{
    code: number;
    name: string;
    short: string;
    label: [number, number, number];
    /** 细节级别 → 多边形 → 环 */
    lods: string[][][];
  }>;
  dashLines: string[][];
}

interface RawRegion {
  meta: MapMeta;
  cities: Array<{
    code: number;
    name: string;
    cityCode: number;
    label: [number, number, number];
    polys: string[][];
  }>;
}

/** 解码全国省级图（含南海十段线） */
export function decodeNational(raw: unknown): MapLayer & { dashLines: MapPolygon[] } {
  const data = raw as RawNational;
  const shapes: MapShape[] = data.provinces.map((p) => ({
    code: p.code,
    name: p.name,
    short: p.short,
    label: p.label,
    lods: p.lods.map((lod) => lod.map((poly) => decodePolygon(poly))),
  }));
  return { meta: data.meta, shapes, dashLines: data.dashLines.map(decodePolygon) };
}

/** 解码省内城市图 */
export function decodeRegion(raw: unknown): MapLayer {
  const data = raw as RawRegion;
  const shapes: MapShape[] = data.cities.map((c) => ({
    code: c.code,
    name: c.name,
    short: c.name.replace(/(市|地区|自治州|盟|林区)$/, ''),
    // 城市代码与区县代码不同（直辖市），标注时使用城市代码
    ...(c.cityCode !== c.code ? { cityCode: c.cityCode } : {}),
    label: c.label,
    lods: [c.polys.map((poly) => decodePolygon(poly))],
  })) as MapShape[];
  return { meta: data.meta, shapes };
}

export interface RegionShape extends MapShape {
  cityCode?: number;
}
