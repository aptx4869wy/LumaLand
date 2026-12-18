import type { GeoPoint } from '../../shared/types';

const rad = (d: number): number => (d * Math.PI) / 180;
const deg = (r: number): number => (r * 180) / Math.PI;
const EARTH_RADIUS = 6371000;

/**
 * 等积圆锥投影（Albers）。
 * 投影参数来自地图数据的 meta，保证渲染端与数据构建端一致。
 * 输入输出：GCJ-02 经纬度 ↔ 地图单位（10 米）。
 */
export class Projection {
  private readonly sinN: number;
  private readonly c: number;
  private readonly rho0: number;
  private readonly lon0: number;
  private readonly unit: number;

  constructor(meta: { proj: { lon0: number; lat1: number; lat2: number; lat0: number }; unitMeters: number }) {
    const { lon0, lat1, lat2, lat0 } = meta.proj;
    this.lon0 = lon0;
    this.unit = meta.unitMeters;
    this.sinN = (Math.sin(rad(lat1)) + Math.sin(rad(lat2))) / 2;
    this.c = Math.cos(rad(lat1)) ** 2 + 2 * this.sinN * Math.sin(rad(lat1));
    this.rho0 = (Math.sqrt(this.c - 2 * this.sinN * Math.sin(rad(lat0))) / this.sinN) * EARTH_RADIUS;
  }

  /** 经纬度 → 地图坐标 [x, y]（y 向北增大） */
  project(lng: number, lat: number): [number, number] {
    const rho = (Math.sqrt(Math.max(0, this.c - 2 * this.sinN * Math.sin(rad(lat)))) / this.sinN) * EARTH_RADIUS;
    const theta = this.sinN * rad(lng - this.lon0);
    return [(rho * Math.sin(theta)) / this.unit, (this.rho0 - rho * Math.cos(theta)) / this.unit];
  }

  /** 地图坐标 → 经纬度 [lng, lat] */
  unproject(x: number, y: number): [number, number] {
    const mx = x * this.unit;
    const my = y * this.unit;
    const dy = this.rho0 - my;
    // 投影公式以地球半径为单位，这里把米换算回去
    const rho = (((this.sinN < 0 ? -1 : 1) * Math.sqrt(mx * mx + dy * dy)) / EARTH_RADIUS) * this.sinN;
    const theta = Math.atan2(mx, dy);
    // 浮点误差可能使反三角函数的参数略超出 [-1, 1]
    // sin φ = (C − (nρ)²) / (2n)
    const sinLat = Math.max(-1, Math.min(1, (this.c - rho * rho) / (2 * this.sinN)));
    const lat = deg(Math.asin(sinLat));
    const lng = deg(theta / this.sinN) + this.lon0;
    return [lng, lat];
  }

  projectPoint(p: GeoPoint): [number, number] {
    return this.project(p.lng, p.lat);
  }

  /** 米/地图单位换算后的长度 */
  metersToUnits(meters: number): number {
    return meters / this.unit;
  }
}
