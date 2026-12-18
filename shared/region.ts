/**
 * 行政区划代码规则。
 * 省级：adcode 后四位为 0；地级：后两位为 0。
 * 直辖市与港澳的下辖区县在产品中归并为同一个“城市”，城市代码取省级代码。
 */
export const MUNICIPALITIES = [110000, 120000, 310000, 500000, 810000, 820000];

/** 全部 34 个省级行政单位 */
export const PROVINCE_CODES = [
  110000, 120000, 130000, 140000, 150000, 210000, 220000, 230000, 310000, 320000, 330000, 340000, 350000,
  360000, 370000, 410000, 420000, 430000, 440000, 450000, 460000, 500000, 510000, 520000, 530000, 540000,
  610000, 620000, 630000, 640000, 650000, 710000, 810000, 820000,
];

const isAdcode = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 100000 && v <= 820000 + 199;

/** 把任意 adcode 归一化为省级代码 */
export function provinceOf(adcode: number): number {
  return Math.floor(adcode / 10000) * 10000;
}

/** 归一化省级代码，非法时返回 null */
export function normalizeProvinceCode(v: unknown): number | null {
  if (!isAdcode(v)) return null;
  const code = provinceOf(v);
  return PROVINCE_CODES.includes(code) ? code : null;
}

/**
 * 归一化城市代码：区县级代码截取到地级；直辖市与港澳归并为省级代码。
 * 非法时返回 null。
 */
export function normalizeCityCode(v: unknown): number | null {
  if (!isAdcode(v)) return null;
  const code = Math.floor(v / 100) * 100;
  const province = provinceOf(code);
  if (!PROVINCE_CODES.includes(province)) return null;
  return MUNICIPALITIES.includes(province) ? province : code;
}

/** 城市代码所属省份（前提：城市代码已归一化） */
export function provinceOfCity(cityCode: number): number {
  return provinceOf(cityCode);
}

/** 直辖市/港澳：区域详情页中的下级区县共用同一个城市代码 */
export const isMunicipality = (provinceCode: number): boolean => MUNICIPALITIES.includes(provinceCode);
