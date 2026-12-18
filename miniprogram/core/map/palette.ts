import type { Category } from '../../shared/types';

/** 分类颜色：取苹果系统色系，低饱和、彼此区分明显 */
export const CATEGORY_COLORS: Record<Category, string> = {
  scenic: '#0071e3',
  nature: '#34c759',
  food: '#ff9500',
  restaurant: '#ff3b30',
  hotel: '#5e5ce6',
  mall: '#ffcc00',
  fun: '#ff2d55',
  other: '#8e8e93',
};

/**
 * 地图配色。地图上的全部颜色都来自这里，渲染器本身不含色值。
 * 原则：低对比度的浅色底图，未探索区域柔和低饱和，已探索区域用细腻渐变与微光体现。
 */
export interface MapPalette {
  bgTop: string;
  bgBottom: string;
  /** 经纬网 */
  graticule: string;
  /** 海岸线外的雾状光晕 */
  halo: string;
  /** 未探索区域 */
  land: string;
  /** 内部行政边界 */
  border: string;
  /** 国界/海岸线 */
  outline: string;
  /** 南海十段线 */
  dash: string;
  /** 已到访：渐变起止色 */
  visited: [string, string];
  /** 有详细记录：渐变起止色 */
  rich: [string, string];
  /** 已探索区域内的柔光 */
  sheen: string;
  /** 详细记录区域的暖色微光 */
  warm: string;
  /** 点亮动画的颜色 */
  light: string;
  /** 选中区域的描边与提亮 */
  selected: string;
  selectedFill: string;
  label: string;
  labelVisited: string;
  labelSelected: string;
  markerRing: string;
  location: string;
}

export const LIGHT_PALETTE: MapPalette = {
  bgTop: '#FBFBFD',
  bgBottom: '#F0F0F3',
  graticule: 'rgba(0,0,0,0.05)',
  halo: '200,200,205',
  land: '#E8E8ED',
  border: 'rgba(0,0,0,0.1)',
  outline: 'rgba(0,0,0,0.24)',
  dash: 'rgba(0,0,0,0.3)',
  visited: ['#D7E8FB', '#93C2F1'],
  rich: ['#A8CEF4', '#4B93DE'],
  sheen: 'rgba(255,255,255,0.6)',
  warm: 'rgba(255,255,255,0.28)',
  light: '0,113,227',
  selected: '#0071e3',
  selectedFill: 'rgba(255,255,255,0.4)',
  label: '#86868b',
  labelVisited: '#2c6fa8',
  labelSelected: '#00427a',
  markerRing: '#FFFFFF',
  location: '#0071e3',
};

/** 十六进制颜色 → “r,g,b”，用于拼接 rgba */
export function hexToRgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}
