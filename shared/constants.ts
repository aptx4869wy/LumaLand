import type { Category, MapOverview, RegionState, VisitStat } from './types';

export interface CategoryDef {
  key: Category;
  label: string;
  /** 图标名（对应小程序 ll-icon 组件） */
  icon: string;
}

/** 地点分类（顺序即界面展示顺序） */
export const CATEGORIES: CategoryDef[] = [
  { key: 'scenic', label: '景点', icon: 'scenic' },
  { key: 'nature', label: '自然风光', icon: 'nature' },
  { key: 'food', label: '美食', icon: 'food' },
  { key: 'restaurant', label: '餐厅', icon: 'restaurant' },
  { key: 'hotel', label: '酒店', icon: 'hotel' },
  { key: 'mall', label: '商场', icon: 'mall' },
  { key: 'fun', label: '娱乐', icon: 'fun' },
  { key: 'other', label: '其他', icon: 'other' },
];

export const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);

export const categoryLabel = (key: Category): string =>
  CATEGORIES.find((c) => c.key === key)?.label ?? '其他';

/** 每条足迹最多照片数 */
export const MAX_PHOTOS = 9;
export const MAX_NAME_LENGTH = 40;
export const MAX_DESCRIPTION_LENGTH = 1000;
export const MAX_TAGS = 8;
export const MAX_TAG_LENGTH = 12;
export const MAX_NICKNAME_LENGTH = 16;
export const MAX_BIO_LENGTH = 60;
/** 列表每页条数（云函数端单次最多读取 1000 条） */
export const PAGE_SIZE = 20;

/**
 * 判定区域探索状态。
 * 有记录即为“已到访”；其中至少有一条记录带照片或文字描述，视为“有详细记录”。
 */
export function regionState(stat: VisitStat | undefined): RegionState {
  if (!stat || stat.count <= 0) return 0;
  return stat.rich > 0 ? 2 : 1;
}

export const EMPTY_STAT: VisitStat = { count: 0, rich: 0 };

/** 占位统计，仅在数据尚未加载时使用（不等同于业务假数据） */
export function emptyStats(): MapOverview['stats'] {
  return {
    provinceCount: 0,
    cityCount: 0,
    footprintCount: 0,
    photoCount: 0,
    firstVisitedAt: null,
    lastVisitedAt: null,
    categories: {},
    topCities: [],
  };
}
