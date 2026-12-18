import type { MapComponentApi } from '../../components/ll-map/index';
import { call, errorMessage, isNotConfigured } from '../../core/api';
import type { MapLayer, MapPolygon } from '../../core/map/geo-data';
import { mapProjection, nationalLayer, regionLayer } from '../../core/region-locator';
import { session } from '../../core/session';
import { toCard, type FootprintCard } from '../../core/ui/footprint-card';
import type { Footprint, MapOverview, Page as PageResult, VisitStat } from '../../shared/types';
import { isMunicipality, provinceOfCity } from '../../shared/region';

interface CityOption {
  code: number;
  name: string;
  count: number;
}

interface CityGroup {
  code: number;
  name: string;
  items: FootprintCard[];
}

interface Data {
  code: number;
  name: string;
  loading: boolean;
  error: string;
  notConfigured: boolean;
  count: number;
  cityCount: number;
  photoCount: number;
  emptyTitle: string;
  /** 是否有城市级边界数据（台湾省没有，显示全省轮廓） */
  hasCityMap: boolean;
  cityOptions: CityOption[];
  cityFilter: number;
  groups: CityGroup[];
  listLoading: boolean;
  total: number;
}

interface ListResult {
  page: PageResult<Footprint>;
  urls: Record<string, Record<string, string>>;
}
type This = WechatMiniprogram.Page.Instance<Data, WechatMiniprogram.IAnyObject>;

/** 列表一次最多读取的条数（云函数端上限） */
const LIST_LIMIT = 50;
/** 地图组件晚于页面就绪时的重试次数与间隔 */
const MAP_RETRY_LIMIT = 20;
const MAP_RETRY_INTERVAL = 150;

Page<Data, WechatMiniprogram.IAnyObject>({
  data: {
    code: 0,
    name: '',
    loading: true,
    error: '',
    notConfigured: false,
    count: 0,
    cityCount: 0,
    photoCount: 0,
    emptyTitle: '',
    hasCityMap: false,
    cityOptions: [],
    cityFilter: 0,
    groups: [],
    listLoading: false,
    total: 0,
  },

  listSeq: 0,
  /** 首次加载由 onReady 触发；之后每次回到页面都重新加载 */
  loaded: false,
  /** 图层是否已装载；onReady 取不到组件时由 ensureMap 重试补装载 */
  mapLoaded: false,
  mapTries: 0,
  mapTimer: 0,
  /** 最近一次概览下的地图数据，组件晚于页面就绪时由 ensureMap 补装 */
  mapCities: {} as Record<number, VisitStat>,
  mapPoints: [] as MapOverview['points'],
  /** 列表分页状态（不进入 setData） */
  listPage: 0,
  listHasMore: false,
  listMoreLoading: false,
  loadedPhotos: 0,

  onLoad(this: This, query: Record<string, string>) {
    const code = Number(query.code);
    const name = decodeURIComponent(query.name ?? '') || '省份地图';
    this.setData({ code, name, emptyTitle: `还没有在${name}留下足迹` });
    wx.setNavigationBarTitle({ title: name });
  },

  onShow(this: This) {
    // 从编辑页/详情页返回后重新加载，统计与列表反映最新数据；首次加载仍由 onReady 触发
    if (this.loaded) void this.load();
  },

  onReady(this: This) {
    void this.load();
    // 组件可能晚于页面 onReady 注入：取不到时重试，避免图层永久不装载
    this.ensureMap();
  },

  onUnload(this: This) {
    if (this.mapTimer) clearTimeout(this.mapTimer);
    this.mapTimer = 0;
  },

  map(this: This): MapComponentApi | null {
    return this.selectComponent('#map') as unknown as MapComponentApi | null;
  },

  /** 组件尚未注入时重试几次，注入后补装载图层与数据 */
  ensureMap(this: This) {
    if (this.mapLoaded) return;
    if (this.map()) {
      this.mountMap(this.buildLayer(this.data.code));
      return;
    }
    if (this.mapTries++ >= MAP_RETRY_LIMIT) return;
    this.mapTimer = setTimeout(() => this.ensureMap(), MAP_RETRY_INTERVAL) as unknown as number;
  },

  /** 装载省份图层并同步点亮状态与选中城市；图层已装载时不重新取景 */
  mountMap(this: This, layer: MapLayer) {
    const map = this.map();
    if (!map) return;
    if (!this.mapLoaded) {
      map.loadLayer(layer, { projection: mapProjection(), pad: 20, top: 8, bottom: 8 });
      this.mapLoaded = true;
    }
    map.setStats(this.mapCities);
    map.setMarkers(this.mapPoints);
    map.setSelected(this.data.cityFilter || null);
  },

  /** 省份地图：有城市边界时显示城市分区，否则只显示全省轮廓 */
  buildLayer(this: This, code: number): MapLayer {
    const region = regionLayer(code);
    if (region) return region;
    const nation = nationalLayer();
    const shape = nation.shapes.find((s) => s.code === code);
    if (!shape) return nation;
    const bbox = this.bboxOf(shape.lods);
    // 省份没有可用轮廓时退回全国图，避免无穷大包围盒把相机算成 NaN
    if (!Number.isFinite(bbox[0]) || !Number.isFinite(bbox[1]) || bbox[2] <= bbox[0] || bbox[3] <= bbox[1]) return nation;
    return { meta: { ...nation.meta, bbox }, shapes: [shape] };
  },

  bboxOf(lods: MapPolygon[][]): [number, number, number, number] {
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const poly of lods.flat()) {
      box[0] = Math.min(box[0], poly.minX);
      box[1] = Math.min(box[1], poly.minY);
      box[2] = Math.max(box[2], poly.maxX);
      box[3] = Math.max(box[3], poly.maxY);
    }
    return box;
  },

  async load(this: This) {
    const code = this.data.code;
    this.loaded = true;
    this.setData({ loading: true, error: '', notConfigured: false });
    const layer = this.buildLayer(code);
    this.mountMap(layer);
    this.setData({ hasCityMap: Boolean(regionLayer(code)) });
    try {
      const overview = await session.refreshOverview();
      const points = overview.points.filter((p) => p.provinceCode === code);
      const cities: Record<number, VisitStat> = {};
      for (const key of Object.keys(overview.cities)) {
        const cityCode = Number(key);
        if (provinceOfCity(cityCode) === code) cities[cityCode] = overview.cities[cityCode];
      }
      this.mapCities = cities;
      this.mapPoints = points;
      this.mountMap(layer);
      this.setData({
        count: points.length,
        cityCount: Object.keys(cities).filter((k) => cities[Number(k)].count > 0).length,
      });
      await this.buildCityOptions(code, cities, layer);
      this.keepCityFilter();
      void this.loadList();
    } catch (e) {
      this.setData({ error: errorMessage(e), notConfigured: isNotConfigured(e) });
    } finally {
      this.setData({ loading: false });
    }
  },

  /** 刷新后保留仍有效的城市筛选与地图选中态 */
  keepCityFilter(this: This) {
    const code = this.data.cityFilter;
    if (code && !this.data.cityOptions.some((c) => c.code === code)) {
      this.setData({ cityFilter: 0, emptyTitle: `还没有在${this.data.name}留下足迹` });
    }
    this.map()?.setSelected(this.data.cityFilter || null);
  },

  /** 城市列表按点亮数量排序，未点亮的城市排在后面 */
  async buildCityOptions(this: This, code: number, cities: Record<number, VisitStat>, layer: MapLayer) {
    const options: CityOption[] = [];
    if (isMunicipality(code)) {
      options.push({ code, name: this.data.name, count: cities[code]?.count ?? 0 });
    } else {
      for (const shape of layer.shapes) {
        const cityCode = (shape as MapLayer['shapes'][number] & { cityCode?: number }).cityCode ?? shape.code;
        options.push({ code: cityCode, name: shape.name, count: cities[cityCode]?.count ?? 0 });
      }
    }
    // 直辖市的下辖区县共用同一个城市代码，需要去重
    const unique = new Map<number, CityOption>();
    for (const option of options) if (!unique.has(option.code)) unique.set(option.code, option);
    const list = Array.from(unique.values());
    list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'));
    this.setData({ cityOptions: list });
  },

  /** 读取列表；more 为 true 时接着读下一页并追加到已有分组 */
  async loadList(this: This, more = false) {
    const seq = ++this.listSeq;
    const cityCode = this.data.cityFilter;
    const page = more ? this.listPage + 1 : 1;
    if (more) this.listMoreLoading = true;
    else this.setData({ listLoading: true });
    try {
      const res = await call<ListResult>('footprint', 'list', {
        filter: { provinceCode: this.data.code, ...(cityCode ? { cityCode } : {}) },
        page,
        pageSize: LIST_LIMIT,
      });
      if (seq !== this.listSeq) return;
      const names = new Map(this.data.cityOptions.map((c) => [c.code, c.name]));
      const groups: CityGroup[] = more ? this.data.groups.map((g) => ({ ...g, items: g.items.slice() })) : [];
      for (const item of res.page.list) {
        const card = toCard(item, res.urls[item._id]);
        const code = item.location.cityCode;
        let group = groups.find((g) => g.code === code);
        if (!group) {
          group = { code, name: names.get(code) ?? item.location.cityName, items: [] };
          groups.push(group);
        }
        group.items.push(card);
      }
      // 全部记录都已读入时才可以准确统计照片数量
      this.loadedPhotos = (more ? this.loadedPhotos : 0) + res.page.list.reduce((sum, item) => sum + item.photos.length, 0);
      this.listPage = page;
      this.listHasMore = res.page.hasMore;
      this.setData({ groups, total: res.page.total, photoCount: res.page.hasMore ? 0 : this.loadedPhotos });
    } catch (e) {
      if (seq === this.listSeq) {
        this.listHasMore = false;
        if (!more) this.setData({ groups: [] });
      }
    } finally {
      if (seq === this.listSeq) {
        this.listMoreLoading = false;
        if (!more) this.setData({ listLoading: false });
      }
    }
  },

  /** 触底分页：服务端单页上限 50 条，超出部分继续加载 */
  onReachBottom(this: This) {
    if (!this.listHasMore || this.listMoreLoading || this.data.listLoading) return;
    void this.loadList(true);
  },

  onRetry(this: This) {
    void this.load();
  },

  onRegionTap(this: This, e: WechatMiniprogram.CustomEvent<{ key: number }>) {
    this.selectCity(Number(e.detail.key));
  },

  /** 点击光点直接查看这条足迹；聚合光点则在原地放大展开 */
  onMarkerTap(this: This, e: WechatMiniprogram.CustomEvent<{ id: string; x: number; y: number }>) {
    if (e.detail.id) {
      wx.navigateTo({ url: `/pages/footprint/detail?id=${e.detail.id}` });
      return;
    }
    this.map()?.zoomAtPoint(e.detail.x, e.detail.y, 1.9);
  },

  onCityFilter(this: This, e: WechatMiniprogram.CustomEvent<{ code: number }>) {
    this.selectCity(Number(e.currentTarget.dataset.code));
  },

  /** 选中城市：地图高亮，列表只显示该城市的足迹 */
  selectCity(this: This, code: number) {
    const known = this.data.cityOptions.some((c) => c.code === code);
    const next = this.data.cityFilter === code || !known ? 0 : code;
    this.map()?.setSelected(next || null);
    this.setData({ cityFilter: next, emptyTitle: next ? `${this.data.cityOptions.find((c) => c.code === next)?.name ?? '这个城市'}还没有足迹` : `还没有在${this.data.name}留下足迹` });
    void this.loadList();
  },

  onOpen(this: This, e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    wx.navigateTo({ url: `/pages/footprint/detail?id=${e.currentTarget.dataset.id}` });
  },

  onAdd(this: This) {
    wx.navigateTo({ url: '/pages/footprint/edit' });
  },
});
