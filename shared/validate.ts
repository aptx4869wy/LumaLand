import {
  CATEGORY_KEYS,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PHOTOS,
  MAX_TAG_LENGTH,
  MAX_TAGS,
} from './constants';
import { normalizeCityCode, normalizeProvinceCode, provinceOfCity } from './region';
import type { Category, FootprintInput, Photo } from './types';

/** 中国大陆及港澳台经纬度的大致范围（GCJ-02），用于拒绝明显错误的坐标 */
const LNG_RANGE: [number, number] = [73, 136];
const LAT_RANGE: [number, number] = [3, 54];

export interface ValidationResult {
  valid: boolean;
  /** 字段名 → 错误提示 */
  errors: Record<string, string>;
  value: FootprintInput | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateString(v: unknown): v is string {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false;
  const ts = Date.parse(`${v}T00:00:00Z`);
  if (Number.isNaN(ts)) return false;
  // 拒绝 2023-02-30 这类被自动进位的日期
  return new Date(ts).toISOString().slice(0, 10) === v;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * 校验并归一化足迹输入。小程序端与云函数端使用同一份逻辑，
 * 但只有云函数端的校验具有安全意义。
 */
export function validateFootprintInput(raw: unknown): ValidationResult {
  const errors: Record<string, string> = {};
  const input = (raw ?? {}) as Record<string, unknown>;
  const loc = (input.location ?? {}) as Record<string, unknown>;

  const name = str(input.name);
  if (!name) errors.name = '请填写地点名称';
  else if (name.length > MAX_NAME_LENGTH) errors.name = `地点名称最多 ${MAX_NAME_LENGTH} 个字`;

  const lng = Number(loc.lng);
  const lat = Number(loc.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    errors.location = '请在地图上选择地点';
  } else if (lng < LNG_RANGE[0] || lng > LNG_RANGE[1] || lat < LAT_RANGE[0] || lat > LAT_RANGE[1]) {
    errors.location = '该地点不在支持的范围之内';
  }

  const provinceCode = normalizeProvinceCode(loc.provinceCode);
  const cityCode = normalizeCityCode(loc.cityCode);
  if (provinceCode === null) errors.region = '缺少有效的省份信息';
  else if (cityCode === null) errors.region = '缺少有效的城市信息';
  else if (provinceOfCity(cityCode) !== provinceCode) errors.region = '城市与省份不匹配';

  const category = input.category as Category;
  if (!CATEGORY_KEYS.includes(category)) errors.category = '请选择地点分类';

  const visitedAt = input.visitedAt;
  // 到访日期不能晚于今天（按 UTC+8 计算）
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  if (!isValidDateString(visitedAt)) errors.visitedAt = '请选择到访日期';
  else if (visitedAt > today) errors.visitedAt = '到访日期不能晚于今天';

  const description = str(input.description);
  if (description.length > MAX_DESCRIPTION_LENGTH) errors.description = `描述最多 ${MAX_DESCRIPTION_LENGTH} 个字`;

  let tags = Array.isArray(input.tags) ? input.tags.map(str).filter(Boolean) : [];
  tags = Array.from(new Set(tags));
  if (tags.length > MAX_TAGS) errors.tags = `最多添加 ${MAX_TAGS} 个标签`;
  else if (tags.some((t) => t.length > MAX_TAG_LENGTH)) errors.tags = `每个标签最多 ${MAX_TAG_LENGTH} 个字`;

  const photos = Array.isArray(input.photos) ? (input.photos as Photo[]) : [];
  if (photos.length > MAX_PHOTOS) errors.photos = `最多上传 ${MAX_PHOTOS} 张照片`;
  else if (photos.some((p) => !p || typeof p.fileId !== 'string' || !p.fileId.startsWith('cloud://'))) {
    errors.photos = '照片尚未上传完成';
  }

  const rating = Number(input.rating);
  if (input.rating !== 0 && !(rating >= 1 && rating <= 5)) errors.rating = '评分需在 1 到 5 星之间';

  const isPublic = input.isPublic === true;

  const provinceName = str(loc.provinceName);
  const cityName = str(loc.cityName);
  const districtName = str(loc.districtName);

  const value: FootprintInput = {
    name,
    category,
    location: {
      lng,
      lat,
      provinceCode: provinceCode as number,
      provinceName,
      cityCode: cityCode as number,
      cityName,
      ...(districtName ? { districtName } : {}),
      ...(str(loc.address) ? { address: str(loc.address) } : {}),
    },
    visitedAt: visitedAt as string,
    description,
    tags,
    rating: Number.isFinite(rating) && rating >= 1 && rating <= 5 ? Math.round(rating) : 0,
    photos: photos.map((p) => ({
      fileId: p.fileId,
      ...(typeof p.width === 'number' ? { width: p.width } : {}),
      ...(typeof p.height === 'number' ? { height: p.height } : {}),
    })),
    isPublic,
  };

  return { valid: Object.keys(errors).length === 0, errors, value };
}

export function isValidProfileInput(raw: unknown): { valid: boolean; value: { nickname: string; avatarUrl: string; bio: string } | null } {
  const input = (raw ?? {}) as Record<string, unknown>;
  const nickname = str(input.nickname);
  const bio = str(input.bio);
  const avatarUrl = str(input.avatarUrl);
  const valid =
    nickname.length >= 1 &&
    nickname.length <= 16 &&
    bio.length <= 60 &&
    (avatarUrl === '' || /^cloud:\/\/[\w./-]+$/.test(avatarUrl));
  return valid ? { valid: true, value: { nickname, avatarUrl, bio } } : { valid: false, value: null };
}
