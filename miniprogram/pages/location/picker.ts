import { call, errorMessage, isApiError } from '../../core/api';
import { setPendingPlace, type PickedPlace } from '../../core/draft';
import { locateRegion } from '../../core/region-locator';
import { back } from '../../core/nav';
import { normalizeCityCode, normalizeProvinceCode, provinceOfCity } from '../../shared/region';
import type { PlaceSuggestion } from '../../shared/types';

type SearchState = 'idle' | 'searching' | 'done' | 'unavailable' | 'error';

interface Data {
  keyword: string;
  searchState: SearchState;
  message: string;
  results: PlaceSuggestion[];
  working: boolean;
}

type This = WechatMiniprogram.Page.Instance<Data, WechatMiniprogram.IAnyObject>;

const SEARCH_DEBOUNCE = 450;

/** 搜索结果自带的行政区划是否可用：代码有效且城市属于该省 */
function hasValidRegion(place: PlaceSuggestion): boolean {
  const provinceCode = normalizeProvinceCode(place.provinceCode);
  const cityCode = normalizeCityCode(place.cityCode);
  return provinceCode !== null && cityCode !== null && provinceOfCity(cityCode) === provinceCode;
}

Page<Data, WechatMiniprogram.IAnyObject>({
  data: {
    keyword: '',
    searchState: 'idle',
    message: '',
    results: [],
    working: false,
  },

  timer: 0,
  seq: 0,
  searchUnavailable: false,

  onUnload(this: This) {
    if (this.timer) clearTimeout(this.timer);
  },

  onInput(this: This, e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const keyword = e.detail.value;
    this.setData({ keyword });
    if (this.timer) clearTimeout(this.timer);
    if (!keyword.trim()) {
      this.setData({ searchState: 'idle', results: [] });
      return;
    }
    if (this.searchUnavailable) return;
    this.timer = setTimeout(() => void this.search(), SEARCH_DEBOUNCE) as unknown as number;
  },

  onConfirm(this: This) {
    if (this.timer) clearTimeout(this.timer);
    void this.search();
  },

  async search(this: This) {
    const keyword = this.data.keyword.trim();
    if (!keyword) return;
    const seq = ++this.seq;
    this.setData({ searchState: 'searching', results: [] });
    try {
      const res = await call<{ items: PlaceSuggestion[] }>('geo', 'search', { keyword });
      if (seq !== this.seq) return;
      this.setData({
        searchState: res.items.length ? 'done' : 'idle',
        message: res.items.length ? '' : `没有找到“${keyword}”，试试在地图上选点`,
        results: res.items,
      });
    } catch (e) {
      if (seq !== this.seq) return;
      if (isApiError(e) && e.code === 'NOT_CONFIGURED') this.searchUnavailable = true;
      this.setData({ searchState: isApiError(e) && e.code === 'NOT_CONFIGURED' ? 'unavailable' : 'error', message: errorMessage(e) });
    }
  },

  onPick(this: This, e: WechatMiniprogram.CustomEvent<{ index: number }>) {
    const place = this.data.results[Number(e.currentTarget.dataset.index)];
    if (!place) return;
    // 搜索结果可能缺少行政区划（境外地点或 adcode 缺失）：先用本地行政边界数据兜底识别，
    // 识别不到就当场提示，避免回到编辑页保存时才报“缺少有效的省份信息”
    if (!hasValidRegion(place)) {
      const region = locateRegion(place.lng, place.lat);
      if (!region) {
        wx.showToast({ title: '无法识别这个地点所在的省市，请改用地图选点', icon: 'none', duration: 2600 });
        return;
      }
      this.finish({ ...place, ...region, source: 'search' });
      return;
    }
    this.finish({ ...place, source: 'search' });
  },

  /** 在微信内置地图上选点，再用本地行政边界数据识别所属省市 */
  async onChooseOnMap(this: This) {
    if (this.data.working) return;
    this.setData({ working: true });
    try {
      const res = await wx.chooseLocation({});
      const region = locateRegion(res.longitude, res.latitude);
      if (!region) {
        wx.showToast({ title: '这个位置不在支持的范围内，请重新选择', icon: 'none', duration: 2600 });
        return;
      }
      this.finish({
        // 用户输入了关键词时优先采用，否则使用地图选点的名称
        name: this.data.keyword.trim() || res.name || '未命名地点',
        address: res.address,
        lng: res.longitude,
        lat: res.latitude,
        ...region,
        source: 'map',
      });
    } catch (e) {
      const msg = String((e as { errMsg?: string })?.errMsg ?? '');
      if (/cancel/i.test(msg)) return;
      if (/auth|deny/i.test(msg)) {
        // 与地图页 onLocate 一致：给出“去设置”的入口，而不是只有一句提示
        wx.showModal({
          title: '需要位置权限',
          content: '在地图上选点需要使用你的位置信息，请在设置中允许。',
          confirmText: '去设置',
          success: (r) => {
            if (r.confirm) void wx.openSetting({});
          },
        });
      } else {
        wx.showToast({ title: '无法打开地图选点，请检查位置权限', icon: 'none', duration: 2600 });
      }
    } finally {
      this.setData({ working: false });
    }
  },

  finish(this: This, place: PickedPlace) {
    setPendingPlace(place);
    back();
  },
});
