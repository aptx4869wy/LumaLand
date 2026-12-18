import type { PlaceSuggestion } from '../shared/types';

/** 地点选择页与足迹编辑页之间传递的一次性结果 */
export type PickedPlace = PlaceSuggestion & { source: 'search' | 'map' | 'location' };

let pendingPlace: PickedPlace | null = null;

export function setPendingPlace(place: PickedPlace): void {
  pendingPlace = place;
}

/** 取出并清除待处理的地点；没有时返回 null */
export function takePendingPlace(): PickedPlace | null {
  const place = pendingPlace;
  pendingPlace = null;
  return place;
}

/** 从详情页“在地图上查看”跳回地图页时，需要选中的省份 */
let pendingProvince: number | null = null;

export function setPendingProvince(code: number): void {
  pendingProvince = code;
}

export function takePendingProvince(): number | null {
  const code = pendingProvince;
  pendingProvince = null;
  return code;
}

/** 从地图页“查看全部 N 个足迹”跳到足迹页时，需要应用的筛选条件 */
let pendingFootprintFilter: { provinceCode: number } | null = null;

export function setPendingFootprintFilter(filter: { provinceCode: number }): void {
  pendingFootprintFilter = filter;
}

/** 取出并清除待应用的筛选条件；没有时返回 null */
export function takePendingFootprintFilter(): { provinceCode: number } | null {
  const filter = pendingFootprintFilter;
  pendingFootprintFilter = null;
  return filter;
}
