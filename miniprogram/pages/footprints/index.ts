import { call, errorMessage, isNotConfigured } from '../../core/api';
import { takePendingFootprintFilter } from '../../core/draft';
import { yearOf } from '../../core/format';
import { nationalLayer } from '../../core/region-locator';
import { session } from '../../core/session';
import { toCard, type FootprintCard } from '../../core/ui/footprint-card';
import { CATEGORIES, PAGE_SIZE } from '../../shared/constants';
import { PROVINCE_CODES } from '../../shared/region';
import type { Category, Footprint, FootprintFilter, MapOverview, Page as PageResult } from '../../shared/types';

interface Group {
  /** YYYY-MM */
  key: string;
  title: string;
  items: FootprintCard[];
}

interface Data {
  loading: boolean;
  loadingMore: boolean;
  error: string;
  notConfigured: boolean;
  groups: Group[];
  total: number;
  hasMore: boolean;
  keyword: string;
  year: number;
  category: string;
  provinceCode: number;
  yearOptions: number[];
  provinceOptions: Array<{ code: number; name: string }>;
  provinceIndex: number;
  categories: Array<{ key: string; label: string; icon: string }>;
  filtered: boolean;
}

interface ListResult {
  page: PageResult<Footprint>;
  urls: Record<string, Record<string, string>>;
}
type This = WechatMiniprogram.Page.Instance<Data, WechatMiniprogram.IAnyObject>;

const MONTH_TITLE = (ym: string): string => {
  const [y, m] = ym.split('-');
  return `${y} 年 ${Number(m)} 月`;
};

Page<Data, WechatMiniprogram.IAnyObject>({
  data: {
    loading: false,
    loadingMore: false,
    error: '',
    notConfigured: false,
    groups: [],
    total: 0,
    hasMore: false,
    keyword: '',
    year: 0,
    category: '',
    provinceCode: 0,
    yearOptions: [],
    provinceOptions: [{ code: 0, name: '全部省份' }],
    provinceIndex: 0,
    categories: [{ key: '', label: '全部', icon: 'compass' }, ...CATEGORIES],
    filtered: false,
  },

  page: 1,
  listSeq: 0,
  /** 当前列表所对应的概览与筛选条件；两者都没变时不重复请求 */
  listOverview: null as MapOverview | null,
  listFilter: '',

  async onShow(this: This) {
    // 地图页“查看全部 N 个足迹”带过来的省份筛选优先应用
    const pending = takePendingFootprintFilter();
    if (pending) this.setData({ keyword: '', year: 0, category: '', provinceCode: pending.provinceCode });
    // 先按最新数据重建筛选项（之后新增的足迹也能筛到）
    await this.buildFilters().catch(() => undefined);
    // 概览对象或筛选条件变化、列表为空或上次加载失败时才重新拉取
    const overview = session.state.overview;
    const filter = JSON.stringify(this.filter());
    const unchanged =
      this.listOverview === overview && this.listFilter === filter && this.data.groups.length > 0 && !this.data.error;
    if (unchanged) return;
    this.listOverview = overview;
    this.listFilter = filter;
    await this.load(true);
  },

  /** 年份与省份选项来自个人地图数据，只列出用户真正有可能筛到的范围 */
  async buildFilters(this: This) {
    let overview = session.state.overview;
    try {
      // 复用进行中的请求或缓存，拿到最新的一份概览
      overview = await session.refreshOverview();
    } catch (e) {
      // 刷新失败时沿用已有概览；完全没有数据时保持现有筛选项
      if (!overview) return;
    }
    const currentYear = new Date().getFullYear();
    const first = overview.stats.firstVisitedAt ? yearOf(overview.stats.firstVisitedAt) : currentYear;
    const years: number[] = [];
    for (let y = currentYear; y >= first; y--) years.push(y);
    const shapes = nationalLayer().shapes;
    const provinceOptions: Array<{ code: number; name: string }> = [{ code: 0, name: '全部省份' }];
    for (const code of PROVINCE_CODES) {
      if (overview.provinces[code]?.count > 0) {
        const shape = shapes.find((s) => s.code === code);
        if (shape) provinceOptions.push({ code, name: shape.short });
      }
    }
    // 保留仍有效的当前筛选：选项里已经没有的筛选退回“全部”
    const year = this.data.year && years.includes(this.data.year) ? this.data.year : 0;
    const provinceIndex = provinceOptions.findIndex((option) => option.code === this.data.provinceCode);
    this.setData({
      yearOptions: years,
      provinceOptions,
      year,
      provinceCode: provinceIndex > 0 ? this.data.provinceCode : 0,
      provinceIndex: Math.max(provinceIndex, 0),
    });
  },

  filter(this: This): FootprintFilter {
    const { keyword, year, category, provinceCode } = this.data;
    return {
      ...(keyword ? { keyword } : {}),
      ...(year ? { year } : {}),
      ...(category ? { category: category as Category } : {}),
      ...(provinceCode ? { provinceCode } : {}),
    };
  },

  async load(this: This, reset: boolean) {
    const seq = ++this.listSeq;
    const page = reset ? 1 : this.page + 1;
    if (reset) this.setData({ loading: this.data.groups.length === 0, error: '', notConfigured: false });
    else this.setData({ loadingMore: true });
    try {
      const res = await call<ListResult>('footprint', 'list', { filter: this.filter(), page, pageSize: PAGE_SIZE });
      if (seq !== this.listSeq) return;
      const cards = res.page.list.map((item) => toCard(item, res.urls[item._id]));
      const groups = reset ? [] : this.data.groups.slice();
      for (const card of cards) {
        const key = card.visitedAt.slice(0, 7);
        let group = groups[groups.length - 1];
        if (!group || group.key !== key) {
          group = { key, title: MONTH_TITLE(key), items: [] };
          groups.push(group);
        }
        group.items.push(card);
      }
      this.page = page;
      this.setData({
        groups,
        total: res.page.total,
        hasMore: res.page.hasMore,
        filtered: this.isFiltered(),
      });
    } catch (e) {
      if (seq !== this.listSeq) return;
      this.setData({ error: errorMessage(e), notConfigured: isNotConfigured(e), hasMore: false });
    } finally {
      if (seq === this.listSeq) this.setData({ loading: false, loadingMore: false });
      if (reset) wx.stopPullDownRefresh();
    }
  },

  isFiltered(this: This): boolean {
    const { keyword, year, category, provinceCode } = this.data;
    return Boolean(keyword || year || category || provinceCode);
  },

  /** 筛选条件变化：清空列表并回到顶部 */
  async reapply(this: This) {
    this.setData({ groups: [], hasMore: false });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    this.listOverview = session.state.overview;
    this.listFilter = JSON.stringify(this.filter());
    await this.load(true);
  },

  onPullDownRefresh(this: This) {
    void this.load(true);
  },

  onReachBottom(this: This) {
    if (this.data.hasMore && !this.data.loadingMore) void this.load(false);
  },

  onRetry(this: This) {
    void this.load(true);
  },

  onYear(this: This, e: WechatMiniprogram.CustomEvent<{ year: number }>) {
    const year = Number(e.currentTarget.dataset.year);
    if (year === this.data.year) return;
    this.setData({ year });
    void this.reapply();
  },

  onCategory(this: This, e: WechatMiniprogram.CustomEvent<{ key: string }>) {
    const key = String(e.currentTarget.dataset.key);
    if (key === this.data.category) return;
    this.setData({ category: key });
    void this.reapply();
  },

  onProvinceChange(this: This, e: WechatMiniprogram.PickerChange) {
    const index = Number(e.detail.value);
    const option = this.data.provinceOptions[index];
    if (!option || option.code === this.data.provinceCode) return;
    this.setData({ provinceIndex: index, provinceCode: option.code });
    void this.reapply();
  },

  onKeyword(this: This, e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ keyword: e.detail.value });
  },

  onSearch(this: This) {
    void this.reapply();
  },

  onClearKeyword(this: This) {
    this.setData({ keyword: '' });
    void this.reapply();
  },

  onClearFilters(this: This) {
    this.setData({ keyword: '', year: 0, category: '', provinceCode: 0, provinceIndex: 0 });
    void this.reapply();
  },

  onOpen(this: This, e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    wx.navigateTo({ url: `/pages/footprint/detail?id=${e.currentTarget.dataset.id}` });
  },

  onEmptyAction(this: This) {
    if (this.data.filtered) this.onClearFilters();
    else this.onAdd();
  },

  onAdd(this: This) {
    wx.navigateTo({ url: '/pages/footprint/edit' });
  },
});
