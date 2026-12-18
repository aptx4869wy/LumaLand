import type { MapComponentApi } from '../../components/ll-map/index';
import { call, errorMessage, isNotConfigured } from '../../core/api';
import { setPendingFootprintFilter, takePendingProvince } from '../../core/draft';
import { addDays, daysBetween, formatVisitedAt, today } from '../../core/format';
import { overviewAsOf } from '../../core/map/as-of';
import { markerColor } from '../../core/map/cluster';
import { getLayout } from '../../core/layout';
import { recommendNextStops, type NextStop } from '../../core/next-stop';
import { locateRegion, mapProjection, nationalLayer } from '../../core/region-locator';
import { session } from '../../core/session';
import { toCard, type FootprintCard } from '../../core/ui/footprint-card';
import { countUp } from '../../core/ui/counter';
import { emptyStats } from '../../shared/constants';
import { provinceOfCity } from '../../shared/region';
import type { Footprint, MapOverview, Page as PageResult } from '../../shared/types';

const SHEET_PEEK = 96;
/** 顶部区域高度：自定义导航栏 + 探索数据 */
const HEADER_STATS_HEIGHT = 92;

interface Selected {
  code: number;
  name: string;
  count: number;
  /** 其中有照片或文字描述的记录数 */
  rich: number;
  cityCount: number;
  /** 最早到访日期；没有记录时为空 */
  firstAt: string;
  firstAtText: string;
}

interface Callout {
  id: string;
  name: string;
  date: string;
  /** 分类色圆点的颜色 */
  color: string;
  /** 卡片中心的屏幕坐标 */
  x: number;
  y: number;
  /** 小箭头在卡片内的位置，贴边夹紧后仍指向光点 */
  arrow: number;
  /** 顶部数据区放不下时改为向下弹出 */
  below: boolean;
}

interface Data {
  statusBarHeight: number;
  navBarHeight: number;
  safeBottom: number;
  peekHeight: number;
  stats: MapOverview['stats'];
  loading: boolean;
  error: string;
  notConfigured: boolean;
  sheet: 'closed' | 'peek' | 'open';
  selected: Selected | null;
  provinceList: FootprintCard[];
  recent: FootprintCard[];
  listLoading: boolean;
  zoomed: boolean;
  locating: boolean;
  mapReady: boolean;
  mapFailed: boolean;
  /** 已点亮的省份，按足迹数量排序 */
  litProvinces: Array<{ code: number; name: string; count: number }>;
  nextStops: NextStop[];
  /** 新点亮省份的提示文字，为空时不显示 */
  litBanner: string;
  /** 时光机面板是否打开 */
  timeMachine: boolean;
  /** 回看日期 YYYY-MM-DD；空串表示未在回看 */
  timeDate: string;
  /** 回看日期的展示文案 */
  timeDateText: string;
  /** 最早足迹日期，滑杆起点 */
  timeFirst: string;
  /** 滑杆最大值：最早足迹到今天的天数 */
  timeTotal: number;
  /** 滑杆当前值：从最早足迹起算的天数 */
  timeValue: number;
  /** 自动回看是否播放中 */
  playing: boolean;
  /** 光点信息卡；为空时不显示 */
  callout: Callout | null;
  /** 缩放按钮是否还能继续放大 / 缩小 */
  canZoomIn: boolean;
  canZoomOut: boolean;
}

interface ListResult {
  page: PageResult<Footprint>;
  urls: Record<string, Record<string, string>>;
}
type This = WechatMiniprogram.Page.Instance<Data, WechatMiniprogram.IAnyObject>;

/** 已点亮的省份，按足迹数量排序 */
function litList(provinces: MapOverview['provinces']) {
  const shapes = nationalLayer().shapes;
  return Object.keys(provinces)
    .map(Number)
    .filter((code) => provinces[code].count > 0)
    .map((code) => ({ code, name: shapes.find((shape) => shape.code === code)?.short ?? '', count: provinces[code].count }))
    .filter((item) => item.name)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'));
}

Page<Data, WechatMiniprogram.IAnyObject>({
  data: {
    statusBarHeight: 20,
    navBarHeight: 44,
    safeBottom: 0,
    peekHeight: SHEET_PEEK,
    stats: emptyStats(),
    loading: false,
    error: '',
    notConfigured: false,
    sheet: 'peek',
    selected: null,
    provinceList: [],
    recent: [],
    listLoading: false,
    zoomed: false,
    locating: false,
    mapReady: false,
    mapFailed: false,
    litProvinces: [],
    nextStops: [],
    litBanner: '',
    timeMachine: false,
    timeDate: '',
    timeDateText: '',
    timeFirst: '',
    timeTotal: 0,
    timeValue: 0,
    playing: false,
    callout: null,
    canZoomIn: true,
    canZoomOut: false,
  },

  overview: null as MapOverview | null,
  unsubscribe: null as (() => void) | null,
  /** 已显示的点亮省份数，用于数字递增动画 */
  shownProvince: 0,
  stopCount: null as (() => void) | null,
  /** 请求序号：只采用最后一次请求的结果 */
  listSeq: 0,
  /** 图层是否已装载；onReady 取不到组件时由 ready 事件补装载 */
  layerLoaded: false,
  /** 上一次概览里已点亮的省份；用于识别新点亮的省份 */
  litCodes: null as Set<number> | null,
  /** 页面是否在前台；隐藏期间新点亮的省份等回到前台再提示 */
  visible: false,
  pendingLit: [] as string[],
  bannerTimer: 0,
  /** 当前展示的概览：时光机回看时是按日期切片后的数据 */
  view: null as MapOverview | null,
  /** 完整的最近足迹与省份记录，回看时按日期过滤展示 */
  recentAll: [] as FootprintCard[],
  provinceAll: [] as FootprintCard[],
  /** 自动回看的定时器 */
  playTimer: 0,

  onLoad(this: This) {
    const layout = getLayout();
    this.setData({ statusBarHeight: layout.statusBarHeight, navBarHeight: layout.navBarHeight, safeBottom: layout.safeBottom });
    this.unsubscribe = session.subscribe((state) => {
      if (!state.overview) return;
      this.overview = state.overview;
      if (this.data.mapReady) this.applyOverview(state.overview);
    });
  },

  onReady(this: This) {
    this.loadMap();
    void this.refresh();
    // 兜底：即使 ready 事件丢失，也能从组件状态同步到页面
    setTimeout(() => this.syncMapReady(), 600);
  },

  onShow(this: This) {
    this.visible = true;
    // 从详情返回时收起可能过期的光点信息卡
    if (this.data.callout) this.setData({ callout: null });
    this.map()?.setPaused(false);
    // 从编辑页返回后刷新，保证新增的足迹立即点亮；地图尚未就绪时也要拉取，避免一直空白
    // 编辑页保存后已主动刷新；这里走带缓存的刷新，避免每次回到页面都请求
    void session.refreshOverview().catch(() => undefined);
    // 从足迹详情“在地图上查看”返回时，选中该足迹所在的省份
    const province = takePendingProvince();
    if (province) this.selectProvince(province);
    // 隐藏期间新点亮的省份，回到前台时再提示
    if (this.pendingLit.length) {
      this.showLitBanner(this.pendingLit);
      this.pendingLit = [];
    }
  },

  onHide(this: This) {
    this.visible = false;
    this.stopPlay();
    this.map()?.setPaused(true);
  },

  onUnload(this: This) {
    this.stopPlay();
    this.unsubscribe?.();
    this.stopCount?.();
    this.stopCount = null;
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = 0;
  },

  map(this: This): MapComponentApi | null {
    return this.selectComponent('#map') as unknown as MapComponentApi | null;
  },

  /** 画布真正就绪后才撤掉占位层，避免出现"什么都没有"的空白 */
  onMapReady(this: This) {
    this.setData({ mapReady: true });
    // onReady 时可能取不到组件，图层还没装载：画布就绪后补一次，避免地图永久空白
    if (!this.layerLoaded) this.loadMap();
  },

  /** 画布初始化失败：撤掉占位层，露出组件自己的失败提示 */
  onMapFail(this: This) {
    this.setData({ mapFailed: true });
  },

  syncMapReady(this: This) {
    const comp = this.selectComponent('#map') as unknown as { data?: { ready?: boolean; failed?: boolean } } | null;
    const state = comp && comp.data;
    if (!state) return;
    if (state.failed) {
      if (!this.data.mapFailed) this.setData({ mapFailed: true });
      return;
    }
    if (state.ready && !this.data.mapReady) {
      this.setData({ mapReady: true });
      if (!this.layerLoaded) this.loadMap();
    }
  },

  loadMap(this: This) {
    const map = this.map();
    if (!map) return;
    const layer = nationalLayer();
    map.loadLayer(layer, {
      projection: mapProjection(),
      dashLines: layer.dashLines,
      pad: 20,
      top: this.data.statusBarHeight + this.data.navBarHeight + HEADER_STATS_HEIGHT,
      bottom: SHEET_PEEK + this.data.safeBottom + 16,
    });
    this.layerLoaded = true;
    if (this.overview) this.applyOverview(this.overview);
  },

  async refresh(this: This) {
    this.setData({ loading: true, error: '', notConfigured: false });
    try {
      await session.refreshOverview(true);
      void this.loadRecent();
    } catch (e) {
      this.setData({ error: errorMessage(e), notConfigured: isNotConfigured(e) });
    } finally {
      this.setData({ loading: false });
    }
  },

  applyOverview(this: This, overview: MapOverview) {
    // 时光机回看中：会话刷新只更新底稿，画面仍按回看日期渲染
    if (this.data.timeMachine && this.data.timeDate) {
      this.setData({ error: '', notConfigured: false });
      this.applyTimeTravel(this.data.timeDate);
      return;
    }
    this.view = overview;
    this.map()?.setStats(overview.provinces);
    this.map()?.setMarkers(overview.points);
    const shapes = nationalLayer().shapes;
    const lit = new Set<number>(
      Object.keys(overview.provinces)
        .map(Number)
        .filter((code) => overview.provinces[code].count > 0),
    );
    const previous = this.litCodes;
    this.litCodes = lit;
    const extra = { litProvinces: litList(overview.provinces), nextStops: recommendNextStops(overview), recent: this.recentAll };
    // 首次加载不提示；之后发现新点亮的省份时给出文字反馈
    if (previous) {
      const added = Array.from(lit).filter((code) => !previous.has(code));
      if (added.length) {
        const names = added.map((code) => shapes.find((shape) => shape.code === code)?.short ?? '').filter(Boolean);
        if (this.visible) this.showLitBanner(names);
        else this.pendingLit = names;
      }
    }
    const target = overview.stats.provinceCount;
    const shown = this.shownProvince;
    this.shownProvince = target;
    this.stopCount?.();
    this.stopCount = null;
    if (shown > 0 && shown !== target) {
      // 只有数量真的变化时才播放递增动画，首次进入直接显示
      this.setData({ stats: { ...overview.stats, provinceCount: shown }, error: '', notConfigured: false, ...extra });
      this.stopCount = countUp(shown, target, 620, (value) => this.setData({ 'stats.provinceCount': value }));
    } else {
      this.setData({ stats: overview.stats, error: '', notConfigured: false, ...extra });
    }
    if (this.data.selected) this.selectProvince(this.data.selected.code);
  },

  /** 新点亮省份的提示：展示 2.6 秒后自动收起 */
  showLitBanner(this: This, names: string[]) {
    if (!names.length) return;
    this.setData({ litBanner: names.length > 2 ? `点亮了 ${names.length} 个省份` : `点亮了 ${names.join('、')}` });
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      this.bannerTimer = 0;
      this.setData({ litBanner: '' });
    }, 2600) as unknown as number;
  },

  async loadRecent(this: This) {
    try {
      const res = await call<ListResult>('footprint', 'list', { page: 1, pageSize: 6 });
      const list = res.page.list.map((item) => toCard(item, res.urls[item._id]));
      this.recentAll = list;
      // 回看中只展示截至该日期的最近足迹
      const date = this.data.timeDate;
      this.setData({ recent: date ? list.filter((card: FootprintCard) => card.visitedAt <= date) : list });
    } catch (e) {
      // 最近足迹只是辅助信息，失败时不影响地图使用
      console.warn('[map] recent footprints failed', e);
    }
  },

  onRetry(this: This) {
    void this.refresh();
  },

  onHelp(this: This) {
    wx.showModal({
      title: '数据服务尚未接通',
      content: '点亮数据保存在微信云开发中。请参照项目 README 开通云开发环境并部署云函数，然后重新进入本页。',
      showCancel: false,
    });
  },

  // ---------- 地图交互 ----------
  onRegionTap(this: This, e: WechatMiniprogram.CustomEvent<{ code: number }>) {
    if (this.data.callout) this.setData({ callout: null });
    this.selectProvince(e.detail.code);
  },

  /** 点在地图空白处：收起光点信息卡 */
  onMapTap(this: This) {
    if (this.data.callout) this.setData({ callout: null });
  },

  onMarkerTap(this: This, e: WechatMiniprogram.CustomEvent<{ id: string; x: number; y: number; count: number }>) {
    if (e.detail.id) {
      const point = this.view?.points.find((p: MapOverview['points'][number]) => p._id === e.detail.id);
      if (point) {
        this.showCallout(point, e.detail.x, e.detail.y);
        return;
      }
      // 数据刷新中的兜底：直接进详情
      wx.navigateTo({ url: `/pages/footprint/detail?id=${e.detail.id}` });
      return;
    }
    // 聚合光点：在原地放大展开为单条足迹
    this.setData({ callout: null });
    this.map()?.zoomAtPoint(e.detail.x, e.detail.y, 1.9);
    this.syncZoom();
  },

  /** 点击光点弹出信息卡：分类色点 + 名称 + 日期，点卡片进详情 */
  showCallout(this: This, point: MapOverview['points'][number], x: number, y: number) {
    const width = wx.getWindowInfo().windowWidth;
    // 卡片宽 190px：贴边时整体内收，箭头仍指向光点
    const left = Math.max(110, Math.min(x, width - 110));
    // 顶部数据区放不下时改为向下弹出
    const topLimit = this.data.statusBarHeight + this.data.navBarHeight + HEADER_STATS_HEIGHT + 24;
    this.setData({
      callout: {
        id: point._id,
        name: point.name || '这条足迹',
        date: formatVisitedAt(point.visitedAt, false),
        color: markerColor(point.category),
        x: left,
        y,
        arrow: Math.max(16, Math.min(x - left + 95, 174)),
        below: y < topLimit + 86,
      },
    });
  },

  onCalloutTap(this: This) {
    const id = this.data.callout?.id;
    this.setData({ callout: null });
    if (id) wx.navigateTo({ url: `/pages/footprint/detail?id=${id}` });
  },

  syncZoom(this: This) {
    const zoomed = this.map()?.isZoomed() ?? false;
    if (zoomed !== this.data.zoomed) this.setData({ zoomed });
  },

  onCameraChange(this: This, e: WechatMiniprogram.CustomEvent<{ canZoomIn?: boolean; canZoomOut?: boolean }>) {
    this.syncZoom();
    // 相机移动后光点位置失效：收起信息卡，并同步缩放按钮的可用状态
    const detail = e.detail;
    const patch: { callout: null; canZoomIn?: boolean; canZoomOut?: boolean } = { callout: null };
    if (typeof detail.canZoomIn === 'boolean') patch.canZoomIn = detail.canZoomIn;
    if (typeof detail.canZoomOut === 'boolean') patch.canZoomOut = detail.canZoomOut;
    this.setData(patch);
  },

  onZoomIn(this: This) {
    this.map()?.zoomBy(1.5);
    this.syncZoom();
  },

  onZoomOut(this: This) {
    this.map()?.zoomBy(1 / 1.5);
    this.syncZoom();
  },

  onResetView(this: This) {
    this.map()?.reset();
    this.setData({ zoomed: false });
  },

  async onLocate(this: This) {
    if (this.data.locating) return;
    this.setData({ locating: true });
    try {
      const res = await wx.getLocation({ type: 'gcj02' });
      const map = this.map();
      map?.setLocation({ lng: res.longitude, lat: res.latitude });
      map?.focus(res.longitude, res.latitude, 4.5);
      this.syncZoom();
      // 顺带选中当前所在的省份
      const region = locateRegion(res.longitude, res.latitude);
      if (region) this.selectProvince(region.provinceCode);
    } catch (e) {
      const msg = String((e as { errMsg?: string })?.errMsg ?? '');
      if (/auth|deny/i.test(msg)) {
        wx.showModal({
          title: '需要位置权限',
          content: '在地图上标出当前位置需要使用你的位置信息，请在设置中允许。',
          confirmText: '去设置',
          success: (r) => {
            if (r.confirm) void wx.openSetting({});
          },
        });
      } else {
        wx.showToast({ title: '暂时无法获取位置', icon: 'none' });
      }
    } finally {
      this.setData({ locating: false });
    }
  },

  selectProvince(this: This, code: number) {
    const selected = this.selectedAsOf(this.view ?? this.overview, code);
    this.map()?.setSelected(code);
    this.setData({ selected, sheet: this.data.sheet === 'closed' ? 'peek' : this.data.sheet });
    void this.loadProvinceList(code);
  },

  /** 选中省份的展示数据；回看时按切片后的概览计算，计数与最早到访同步缩小 */
  selectedAsOf(this: This, view: MapOverview | null, code: number): Selected {
    const shape = nationalLayer().shapes.find((s) => s.code === code);
    const stat = view?.provinces[code];
    let cityCount = 0;
    let firstAt = '';
    if (view) {
      for (const key of Object.keys(view.cities)) {
        const cityCode = Number(key);
        if (provinceOfCity(cityCode) === code && view.cities[cityCode].count > 0) cityCount++;
      }
      for (const p of view.points) {
        if (p.provinceCode !== code || !p.visitedAt) continue;
        if (!firstAt || p.visitedAt < firstAt) firstAt = p.visitedAt;
      }
    }
    return {
      code,
      name: shape?.name ?? '该省份',
      count: stat?.count ?? 0,
      rich: stat?.rich ?? 0,
      cityCount,
      firstAt,
      firstAtText: firstAt ? formatVisitedAt(firstAt, false) : '',
    };
  },

  async loadProvinceList(this: This, code: number) {
    const seq = ++this.listSeq;
    this.setData({ listLoading: true });
    try {
      const res = await call<ListResult>('footprint', 'list', { filter: { provinceCode: code }, page: 1, pageSize: 5 });
      if (seq !== this.listSeq) return;
      const list = res.page.list.map((item) => toCard(item, res.urls[item._id]));
      this.provinceAll = list;
      // 回看中只展示截至该日期的足迹
      const date = this.data.timeDate;
      this.setData({ provinceList: date ? list.filter((card: FootprintCard) => card.visitedAt <= date) : list });
    } catch (e) {
      // 最早到访来自概览光点，不受列表接口影响，这里只清空列表
      if (seq === this.listSeq) this.setData({ provinceList: [] });
    } finally {
      if (seq === this.listSeq) this.setData({ listLoading: false });
    }
  },

  onClearSelect(this: This) {
    this.map()?.setSelected(null);
    this.listSeq++;
    this.setData({ selected: null, provinceList: [], sheet: 'peek', listLoading: false });
  },

  onSheetChange(this: This, e: WechatMiniprogram.CustomEvent<{ state: 'closed' | 'peek' | 'open' }>) {
    const next = e.detail.state;
    // 收起抽屉等于取消选中；抽屉保留在 peek 状态，保证随时能再次展开，不会“关掉就找不回来”
    if (next === 'closed') {
      this.map()?.setSelected(null);
      this.listSeq++;
      this.setData({ selected: null, provinceList: [], sheet: 'peek', listLoading: false });
      return;
    }
    this.setData({ sheet: next });
  },

  // ---------- 时光机 ----------
  /** 打开 / 收起时光机 */
  onTimeMachine(this: This) {
    if (this.data.timeMachine) {
      this.closeTimeMachine();
      return;
    }
    const first = this.overview?.stats.firstVisitedAt;
    const total = first ? daysBetween(first, today()) : 0;
    if (!first || total <= 0) {
      wx.showToast({ title: '还没有更早的足迹', icon: 'none' });
      return;
    }
    this.stopPlay();
    this.setData({
      timeMachine: true,
      timeFirst: first,
      timeTotal: total,
      timeValue: total,
      timeDate: today(),
      timeDateText: formatVisitedAt(today(), false),
      // 抽屉先收起到摘要栏，给滑杆面板让出位置
      sheet: this.data.sheet === 'open' ? 'peek' : this.data.sheet,
      callout: null,
    });
  },

  /** 退出回看：恢复完整地图，省份数字从回看处继续递增 */
  closeTimeMachine(this: This) {
    this.stopPlay();
    this.setData({
      timeMachine: false,
      timeDate: '',
      timeDateText: '',
      timeFirst: '',
      timeTotal: 0,
      timeValue: 0,
      callout: null,
    });
    if (this.overview) this.applyOverview(this.overview);
  },

  /** 滑杆 / 自动播放统一入口：值 → 日期 → 切片渲染，同一天内不重复渲染 */
  seekTime(this: This, value: number) {
    if (!this.data.timeMachine || !this.data.timeFirst) return;
    const v = Math.max(0, Math.min(Math.round(value), this.data.timeTotal));
    const date = addDays(this.data.timeFirst, v);
    if (v !== this.data.timeValue) this.setData({ timeValue: v });
    if (date === this.data.timeDate) return;
    this.applyTimeTravel(date);
  },

  onTimeChanging(this: This, e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    // 手动拖动时停掉自动播放，避免互相抢滑杆
    if (this.data.playing) this.stopPlay();
    this.seekTime(e.detail.value);
  },

  onTimeChange(this: This, e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    this.seekTime(e.detail.value);
  },

  /** 回到今天 */
  onTimeToday(this: This) {
    this.stopPlay();
    this.seekTime(this.data.timeTotal);
  },

  /** 自动回看：从当前位置（已在今天则从头）逐段推进到今天 */
  onTimePlay(this: This) {
    if (this.data.playing) {
      this.stopPlay();
      return;
    }
    if (this.data.timeValue >= this.data.timeTotal) this.seekTime(0);
    this.setData({ playing: true });
    const step = Math.max(1, Math.ceil(this.data.timeTotal / 60));
    this.playTimer = setInterval(() => {
      const next = this.data.timeValue + step;
      if (next >= this.data.timeTotal) {
        this.seekTime(this.data.timeTotal);
        this.stopPlay();
        return;
      }
      this.seekTime(next);
    }, 90) as unknown as number;
  },

  stopPlay(this: This) {
    if (this.playTimer) {
      clearInterval(this.playTimer);
      this.playTimer = 0;
    }
    if (this.data.playing) this.setData({ playing: false });
  },

  /** 时光机回看：按日期切片重画地图与数据，拖动时保持安静无动画 */
  applyTimeTravel(this: This, date: string) {
    const full = this.overview;
    if (!full) return;
    const view = overviewAsOf(full.points, date);
    this.view = view;
    // 退出回看时省份数字从当前位置继续递增
    this.shownProvince = view.stats.provinceCount;
    this.map()?.setStats(view.provinces, false);
    this.map()?.setMarkers(view.points);
    this.setData({
      stats: view.stats,
      timeDate: date,
      timeDateText: formatVisitedAt(date, false),
      litProvinces: litList(view.provinces),
      nextStops: recommendNextStops(view),
      recent: this.recentAll.filter((card: FootprintCard) => card.visitedAt <= date),
      callout: null,
    });
    if (this.data.selected) {
      this.setData({
        selected: this.selectedAsOf(view, this.data.selected.code),
        provinceList: this.provinceAll.filter((card: FootprintCard) => card.visitedAt <= date),
      });
    }
  },

  // ---------- 跳转 ----------
  onAdd(this: This) {
    wx.navigateTo({ url: '/pages/footprint/edit' });
  },

  onOpenRegion(this: This) {
    const selected = this.data.selected;
    if (selected) wx.navigateTo({ url: `/pages/region/index?code=${selected.code}&name=${encodeURIComponent(selected.name)}` });
  },

  /** 在总览里直接选中一个已点亮的省份 */
  onPickProvince(this: This, e: WechatMiniprogram.CustomEvent<{ code: number }>) {
    this.selectProvince(Number(e.currentTarget.dataset.code));
  },

  /** 下一站推荐：进入该省份页，查看轮廓并记录足迹 */
  onOpenStop(this: This, e: WechatMiniprogram.CustomEvent<{ code: number; name: string }>) {
    const code = Number(e.currentTarget.dataset.code);
    const name = String(e.currentTarget.dataset.name);
    wx.navigateTo({ url: `/pages/region/index?code=${code}&name=${encodeURIComponent(name)}` });
  },

  onOpenFootprint(this: This, e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    wx.navigateTo({ url: `/pages/footprint/detail?id=${e.currentTarget.dataset.id}` });
  },

  onOpenList(this: This) {
    // “查看全部 N 个足迹”带上省份筛选，足迹页 onShow 时应用
    const selected = this.data.selected;
    if (selected) setPendingFootprintFilter({ provinceCode: selected.code });
    wx.switchTab({ url: '/pages/footprints/index' });
  },
});
