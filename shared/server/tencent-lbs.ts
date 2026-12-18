/**
 * 腾讯位置服务 WebService API 客户端（服务端代理）。
 * 文档：https://lbs.qq.com/service/web/webguide/sign （签名校验）
 * 注意：本模块无法在本地对真实服务进行验证，签名与请求参数均按公开文档实现。
 */
import { createHash } from 'node:crypto';
import * as https from 'node:https';
import { MUNICIPALITIES, normalizeCityCode, normalizeProvinceCode } from '../region';
import type { PlaceSuggestion, RegionRef } from '../types';
import { ApiError, invalid } from './response';

const LBS_HOST = 'apis.map.qq.com';
const SEARCH_PATH = '/ws/place/v1/search';
const GEOCODER_PATH = '/ws/geocoder/v1';
const REQUEST_TIMEOUT_MS = 6000;
const MAX_BODY_BYTES = 1024 * 1024;

export const LNG_RANGE: [number, number] = [73, 136];
export const LAT_RANGE: [number, number] = [3, 54];
const MAX_KEYWORD_LENGTH = 40;
const SEARCH_RADIUS_METERS = 50000;
const SEARCH_PAGE_SIZE = 10;

export interface LbsConfig {
  key: string;
  sk?: string;
}

export type Transport = (url: string, timeoutMs: number) => Promise<unknown>;

export interface LbsClient {
  /** 参数为客户端原始输入，内部完成校验；不合法时抛出 INVALID */
  search(keyword: unknown, near?: unknown): Promise<{ items: PlaceSuggestion[]; provider: 'tencent' }>;
  regeocode(lng: unknown, lat: unknown): Promise<{ region: RegionRef & { address?: string } }>;
}

/** 从环境变量读取配置；缺少 KEY 时返回 null（调用方返回 NOT_CONFIGURED） */
export function lbsConfigFromEnv(env: Record<string, string | undefined> = process.env): LbsConfig | null {
  const key = (env.TENCENT_LBS_KEY || '').trim();
  if (!key) return null;
  const sk = (env.TENCENT_LBS_SK || '').trim();
  return sk ? { key, sk } : { key };
}

/** 按 key 的 ASCII 升序排列参数并拼接为 k=v&k=v（不含 sig） */
export function sortedQueryString(params: Record<string, string | number | undefined>): string {
  return Object.keys(params)
    .filter((k) => k !== 'sig' && params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((k) => `${k}=${String(params[k])}`)
    .join('&');
}

/**
 * WebService 签名：sig = MD5(host + path + "?" + 按 key 升序拼接的请求参数 + SK)，小写十六进制。
 * 参数值使用原始文本（不进行 URL 编码），与腾讯文档示例一致。
 */
export function signRequest(host: string, path: string, params: Record<string, string | number | undefined>, sk: string): string {
  const raw = `${host}${path}?${sortedQueryString(params)}${sk}`;
  return createHash('md5').update(raw, 'utf8').digest('hex');
}

/** 构造最终请求 URL（参数值做 URL 编码，签名按原文计算） */
export function buildRequestUrl(host: string, path: string, params: Record<string, string | number | undefined>, sk?: string): string {
  const query = sortedQueryString(params)
    .split('&')
    .filter(Boolean)
    .map((pair) => {
      const idx = pair.indexOf('=');
      return `${encodeURIComponent(pair.slice(0, idx))}=${encodeURIComponent(pair.slice(idx + 1))}`;
    });
  if (sk) query.push(`sig=${signRequest(host, path, params, sk)}`);
  return `https://${host}${path}?${query.join('&')}`;
}

/** 使用 Node 内置 https 发起 GET 请求，带超时 */
export const httpsGetJson: Transport = (url, timeoutMs = REQUEST_TIMEOUT_MS) =>
  new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { timeout: timeoutMs, headers: { Accept: 'application/json' } },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            req.destroy(new Error('response too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            reject(new ApiError('INTERNAL', `位置服务响应异常（HTTP ${res.statusCode}）`));
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            reject(new ApiError('INTERNAL', '位置服务返回了无法解析的数据'));
          }
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => reject(new ApiError('INTERNAL', '位置服务请求失败或超时')));
  });

/** 把腾讯返回的 status 转为统一错误 */
function assertLbsOk(res: unknown): asserts res is { result?: unknown; data?: unknown } {
  const status = (res as { status?: unknown })?.status;
  if (status === 0) return;
  if (status === 120) throw new ApiError('RATE_LIMITED', '位置服务请求过于频繁，请稍后再试');
  throw new ApiError('INTERNAL', '位置服务暂时不可用');
}

export function validateKeyword(keyword: unknown): string {
  if (typeof keyword !== 'string') throw invalid('请输入搜索关键词');
  const kw = keyword.trim();
  if (!kw) throw invalid('请输入搜索关键词');
  if (kw.length > MAX_KEYWORD_LENGTH) throw invalid(`关键词最多 ${MAX_KEYWORD_LENGTH} 个字`);
  return kw;
}

export function validateCoordinate(lng: unknown, lat: unknown): { lng: number; lat: number } {
  const nLng = typeof lng === 'string' && lng.trim() ? Number(lng) : lng;
  const nLat = typeof lat === 'string' && lat.trim() ? Number(lat) : lat;
  if (typeof nLng !== 'number' || !Number.isFinite(nLng) || nLng < LNG_RANGE[0] || nLng > LNG_RANGE[1]) throw invalid('经度超出支持范围');
  if (typeof nLat !== 'number' || !Number.isFinite(nLat) || nLat < LAT_RANGE[0] || nLat > LAT_RANGE[1]) throw invalid('纬度超出支持范围');
  return { lng: nLng, lat: nLat };
}

export function createLbsClient(config: LbsConfig, transport: Transport = httpsGetJson): LbsClient {
  return {
    async search(keyword, near) {
      const kw = validateKeyword(keyword);
      const params: Record<string, string | number | undefined> = {
        keyword: kw,
        key: config.key,
        output: 'json',
        page_size: SEARCH_PAGE_SIZE,
        page_index: 1,
      };
      if (near !== undefined && near !== null) {
        if (!near || typeof near !== 'object' || Array.isArray(near)) throw invalid('定位参数不正确');
        const c = validateCoordinate((near as { lng?: unknown }).lng, (near as { lat?: unknown }).lat);
        // 腾讯 nearby 的参数顺序为 (纬度, 经度, 半径)
        params.boundary = `nearby(${c.lat},${c.lng},${SEARCH_RADIUS_METERS})`;
        params.orderby = '_distance';
      } else {
        params.boundary = 'region(全国,0,0,0,0)';
      }
      const res = await transport(buildRequestUrl(LBS_HOST, SEARCH_PATH, params, config.sk), REQUEST_TIMEOUT_MS);
      assertLbsOk(res);
      const list = Array.isArray(res.data) ? res.data : [];
      return { items: list.map(toSuggestion).filter((s): s is PlaceSuggestion => !!s), provider: 'tencent' };
    },

    async regeocode(lng, lat) {
      const c = validateCoordinate(lng, lat);
      const params: Record<string, string | number | undefined> = {
        location: `${c.lat},${c.lng}`,
        get_poi: 0,
        key: config.key,
        output: 'json',
      };
      const res = await transport(buildRequestUrl(LBS_HOST, GEOCODER_PATH, params, config.sk), REQUEST_TIMEOUT_MS);
      assertLbsOk(res);
      const result = (res.result || {}) as Record<string, any>;
      const component = result.address_component || {};
      const adcode = result.ad_info?.adcode ?? component.adcode;
      const region = toRegion(adcode, {
        province: component.province || result.ad_info?.province,
        city: component.city || result.ad_info?.city,
        district: component.district || result.ad_info?.district,
      });
      if (!region) throw new ApiError('INTERNAL', '无法识别该位置的行政区划');
      const address = typeof result.address === 'string' ? result.address : undefined;
      return { region: address ? { ...region, address } : region };
    },
  };
}

interface RegionNames {
  province?: string;
  city?: string;
  district?: string;
}

/** 由 adcode 与名称字段组装行政区划引用；直辖市/港澳的城市名取省名 */
export function toRegion(adcode: unknown, names: RegionNames): RegionRef | null {
  const provinceCode = normalizeProvinceCode(adcode);
  const cityCode = normalizeCityCode(adcode);
  if (provinceCode === null || cityCode === null) return null;
  const provinceName = names.province || '';
  const cityName = MUNICIPALITIES.includes(cityCode) ? provinceName : names.city || '';
  const region: RegionRef = { provinceCode, provinceName, cityCode, cityName };
  if (names.district) region.districtName = names.district;
  return region;
}

function toSuggestion(raw: unknown): PlaceSuggestion | null {
  const item = (raw || {}) as Record<string, any>;
  const loc = item.location || {};
  if (typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return null;
  const ad = item.ad_info || {};
  const region = toRegion(ad.adcode, { province: ad.province, city: ad.city, district: ad.district });
  const suggestion: PlaceSuggestion = {
    name: typeof item.title === 'string' ? item.title : '',
    address: typeof item.address === 'string' ? item.address : '',
    lng: loc.lng,
    lat: loc.lat,
  };
  if (region) {
    suggestion.provinceCode = region.provinceCode;
    suggestion.provinceName = region.provinceName;
    suggestion.cityCode = region.cityCode;
    suggestion.cityName = region.cityName;
    if (region.districtName) suggestion.districtName = region.districtName;
  }
  return suggestion;
}
