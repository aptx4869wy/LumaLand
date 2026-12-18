/**
 * 点亮山海 —— 前后端共享类型
 * 该目录是唯一源码，构建时同步到小程序（miniprogram/shared）与各云函数（shared/）。
 */

/** 地点分类 */
export type Category =
  | 'scenic'
  | 'food'
  | 'restaurant'
  | 'hotel'
  | 'mall'
  | 'fun'
  | 'nature'
  | 'other';

/** 地理坐标，统一使用 GCJ-02（与微信定位、腾讯位置服务、内置地图数据一致） */
export interface GeoPoint {
  lng: number;
  lat: number;
}

/** 行政区划归属，使用标准行政区划代码（adcode） */
export interface RegionRef {
  provinceCode: number;
  provinceName: string;
  /** 地级市代码；直辖市、港澳为对应的省级代码 */
  cityCode: number;
  cityName: string;
  districtName?: string;
}

/** 照片（云存储文件引用） */
export interface Photo {
  fileId: string;
  width?: number;
  height?: number;
}

export interface FootprintLocation extends GeoPoint, RegionRef {
  address?: string;
}

/** 区域探索状态：0 未探索，1 已到访，2 有详细记录 */
export enum RegionState {
  Unvisited = 0,
  Visited = 1,
  Rich = 2,
}

/** 足迹（服务端返回的完整记录） */
export interface Footprint {
  _id: string;
  ownerId: string;
  name: string;
  category: Category;
  location: FootprintLocation;
  /** 到访日期 YYYY-MM-DD */
  visitedAt: string;
  description: string;
  tags: string[];
  /** 1-5 星，0 表示未评分 */
  rating: number;
  photos: Photo[];
  isPublic: boolean;
  createdAt: number;
  updatedAt: number;
}

/** 新增/修改足迹的输入 */
export type FootprintInput = Omit<Footprint, '_id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export interface VisitStat {
  count: number;
  /** 带照片或文字描述的记录数 */
  rich: number;
}

/** 地图概览：点亮状态由服务端按真实足迹聚合得出 */
export interface MapOverview {
  provinces: Record<number, VisitStat>;
  cities: Record<number, VisitStat>;
  stats: {
    provinceCount: number;
    cityCount: number;
    footprintCount: number;
    photoCount: number;
    firstVisitedAt: string | null;
    lastVisitedAt: string | null;
    /** 各分类记录数 */
    categories: Partial<Record<Category, number>>;
    /** 最常到访的城市 */
    topCities: Array<{ code: number; name: string; count: number }>;
  };
  /** 当前用户全部足迹的位置（仅包含本人数据） */
  points: Array<{
    _id: string;
    lng: number;
    lat: number;
    category: Category;
    provinceCode: number;
    cityCode: number;
    /** 足迹名称，用于地图上点击光点弹出的信息卡 */
    name: string;
    /** 到访日期 YYYY-MM-DD，时光机按此回看到任意一天 */
    visitedAt: string;
    /** 是否有照片或描述，回看时保持省份颜色深浅准确 */
    rich: boolean;
    /** 照片数量，时光机回看时照片统计同步缩小 */
    photos: number;
    /** 城市名称，回看时常去的城市榜仍能显示名称 */
    cityName: string;
  }>;
}

export interface UserProfile {
  _id: string;
  nickname: string;
  avatarUrl: string;
  bio: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProfileInput {
  nickname: string;
  avatarUrl: string;
  bio: string;
}

export interface Page<T> {
  list: T[];
  total: number;
  hasMore: boolean;
}

export interface FootprintFilter {
  year?: number;
  month?: number;
  provinceCode?: number;
  cityCode?: number;
  category?: Category;
  keyword?: string;
}

export interface PlaceSuggestion {
  name: string;
  address: string;
  lng: number;
  lat: number;
  provinceCode?: number;
  provinceName?: string;
  cityCode?: number;
  cityName?: string;
  districtName?: string;
}

export interface UploadTicket {
  fileId: string;
  cloudPath: string;
}

/** 云函数统一返回结构 */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; code: ErrorCode; message: string };

export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INVALID'
  | 'NOT_CONFIGURED'
  | 'RATE_LIMITED'
  | 'INTERNAL';
