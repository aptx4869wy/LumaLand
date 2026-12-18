import { categoryLabel } from '../../shared/constants';
import type { Category, Footprint } from '../../shared/types';
import { markerColor } from '../map/cluster';

/** 列表中展示足迹所需的精简字段 */
export interface FootprintCard {
  _id: string;
  name: string;
  visitedAt: string;
  category: Category;
  categoryName: string;
  color: string;
  /** 省份 · 城市 */
  place: string;
  isPublic: boolean;
  photoCount: number;
  /** 第一张照片的链接，没有则为空 */
  thumb: string;
}

export function toCard(item: Footprint, urls: Record<string, string> = {}): FootprintCard {
  const first = item.photos[0];
  const loc = item.location;
  return {
    _id: item._id,
    name: item.name,
    visitedAt: item.visitedAt,
    category: item.category,
    categoryName: categoryLabel(item.category),
    color: markerColor(item.category),
    place: [loc.provinceName, loc.cityName !== loc.provinceName ? loc.cityName : '', loc.districtName ?? '']
      .filter(Boolean)
      .join(' · '),
    isPublic: item.isPublic,
    photoCount: item.photos.length,
    thumb: first ? urls[first.fileId] ?? '' : '',
  };
}
