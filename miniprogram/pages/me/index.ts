import { call, errorMessage, isNotConfigured } from '../../core/api';
import { mapProjection, nationalLayer } from '../../core/region-locator';
import { AREAS } from '../../core/next-stop';
import { invalidateAvatarUrl, resolveAvatarUrl } from '../../core/photo-url';
import { session } from '../../core/session';
import { uploadPhoto } from '../../core/upload';
import { countUp } from '../../core/ui/counter';
import { toCard, type FootprintCard } from '../../core/ui/footprint-card';
import { emptyStats, regionState } from '../../shared/constants';
import { PROVINCE_CODES } from '../../shared/region';
import type { Footprint, MapOverview, Page as PageResult, UserProfile } from '../../shared/types';
import { isValidProfileInput } from '../../shared/validate';


interface AreaProgress {
  name: string;
  lit: number;
  total: number;
  percent: number;
}

interface Data {
  loading: boolean;
  error: string;
  notConfigured: boolean;
  user: UserProfile | null;
  avatar: string;
  stats: MapOverview['stats'];
  areas: AreaProgress[];
  percent: number;
  recent: FootprintCard[];
  editing: boolean;
  nicknameInput: string;
  bioInput: string;
  saving: boolean;
}

interface ListResult {
  page: PageResult<Footprint>;
  urls: Record<string, Record<string, string>>;
}
type This = WechatMiniprogram.Page.Instance<Data, WechatMiniprogram.IAnyObject>;

Page<Data, WechatMiniprogram.IAnyObject>({
  data: {
    loading: true,
    error: '',
    notConfigured: false,
    user: null,
    avatar: '',
    stats: emptyStats(),
    areas: [],
    percent: 0,
    recent: [],
    editing: false,
    nicknameInput: '',
    bioInput: '',
    saving: false,
  },

  onShow(this: This) {
    void this.load();
  },

  /** 上一次显示的统计数据，用于数字递增动画 */
  shownStats: null as MapOverview['stats'] | null,
  stopCount: [] as Array<() => void>,
  /** 迷你地图图层是否已装载 */
  layerLoaded: false,
  /** 迷你地图已绘制过的概览；未变化时不重复重绘 */
  drawnOverview: null as MapOverview | null,
  /** 最近足迹列表所对应的概览；未变化时不重新请求 */
  recentOverview: null as MapOverview | null,
  /** 页面是否仍存活；卸载后异步回调不再 setData */
  alive: true,

  onUnload(this: This) {
    this.alive = false;
    for (const stop of this.stopCount) stop();
    this.stopCount = [];
  },

  map(this: This) {
    return this.selectComponent('#mini-map') as unknown as import('../../components/ll-map/index').MapComponentApi | null;
  },

  async load(this: This) {
    this.setData({ loading: !this.data.user, error: '', notConfigured: false });
    try {
      const [user, overview] = await Promise.all([session.ensureUser(), session.refreshOverview()]);
      const avatar = user.avatarUrl ? await resolveAvatarUrl(user._id).catch(() => '') : '';
      if (!this.alive) return;
      this.apply(user, overview, avatar);
      // 最近足迹只在概览数据变化时重新请求
      if (overview !== this.recentOverview) void this.loadRecent(overview);
    } catch (e) {
      if (!this.alive) return;
      this.setData({ error: errorMessage(e), notConfigured: isNotConfigured(e) });
    } finally {
      if (this.alive) this.setData({ loading: false });
    }
  },

  apply(this: This, user: UserProfile, overview: MapOverview, avatar: string) {
    const map = this.map();
    if (map) {
      // 图层只需装载一次；每次 onShow 重复 loadLayer 会重置相机并多画一遍
      if (!this.layerLoaded) {
        map.loadLayer(nationalLayer(), { projection: mapProjection(), pad: 6, top: 4, bottom: 4 });
        this.layerLoaded = true;
      }
      // 概览没有变化时不重复重绘迷你地图
      if (overview !== this.drawnOverview) {
        map.setStats(overview.provinces);
        map.setMarkers(overview.points);
        this.drawnOverview = overview;
      }
    }
    const areas: AreaProgress[] = AREAS.map((area) => {
      const lit = area.codes.filter((code) => regionState(overview.provinces[code]) > 0).length;
      return { name: area.name, lit, total: area.codes.length, percent: Math.round((lit / area.codes.length) * 100) };
    });
    // 数字递增：只有统计数真的变化时才播放，首次进入直接显示
    const prev = this.shownStats;
    this.shownStats = overview.stats;
    for (const stop of this.stopCount) stop();
    this.stopCount = [];
    this.setData({
      user,
      avatar,
      areas,
      percent: Math.round((overview.stats.provinceCount / PROVINCE_CODES.length) * 100),
      stats: prev
        ? {
            ...overview.stats,
            provinceCount: prev.provinceCount,
            cityCount: prev.cityCount,
            footprintCount: prev.footprintCount,
            photoCount: prev.photoCount,
          }
        : overview.stats,
    });
    if (prev) {
      if (prev.provinceCount !== overview.stats.provinceCount) {
        this.stopCount.push(
          countUp(prev.provinceCount, overview.stats.provinceCount, 620, (value) => this.setData({ 'stats.provinceCount': value })),
        );
      }
      if (prev.cityCount !== overview.stats.cityCount) {
        this.stopCount.push(countUp(prev.cityCount, overview.stats.cityCount, 620, (value) => this.setData({ 'stats.cityCount': value })));
      }
      if (prev.footprintCount !== overview.stats.footprintCount) {
        this.stopCount.push(
          countUp(prev.footprintCount, overview.stats.footprintCount, 620, (value) => this.setData({ 'stats.footprintCount': value })),
        );
      }
      if (prev.photoCount !== overview.stats.photoCount) {
        this.stopCount.push(countUp(prev.photoCount, overview.stats.photoCount, 620, (value) => this.setData({ 'stats.photoCount': value })));
      }
    }
  },

  async loadRecent(this: This, overview: MapOverview) {
    // 先记录本次请求对应的概览，避免同一份数据重复请求；失败时清空，下次进入仍会重试
    this.recentOverview = overview;
    try {
      const res = await call<ListResult>('footprint', 'list', { page: 1, pageSize: 8 });
      if (!this.alive) return;
      this.setData({ recent: res.page.list.map((item) => toCard(item, res.urls[item._id])) });
    } catch (e) {
      if (this.recentOverview === overview) this.recentOverview = null;
      console.warn('[me] recent footprints failed', e);
    }
  },

  onRetry(this: This) {
    void this.load();
  },

  // ---------- 资料编辑 ----------
  onEditProfile(this: This) {
    const user = this.data.user;
    if (!user) return;
    this.setData({ editing: true, nicknameInput: user.nickname, bioInput: user.bio });
  },

  onCancelEdit(this: This) {
    this.setData({ editing: false });
  },

  onNickname(this: This, e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ nicknameInput: e.detail.value });
  },

  onBio(this: This, e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ bioInput: e.detail.value });
  },

  /** 微信头像选择：先上传到云存储（仅本人可读），再保存资料 */
  async onChooseAvatar(this: This, e: WechatMiniprogram.CustomEvent<{ avatarUrl: string }>) {
    const path = e.detail.avatarUrl;
    if (!path) return;
    wx.showLoading({ title: '正在保存', mask: true });
    let failure: unknown = null;
    let failed = false;
    try {
      const photo = await uploadPhoto('avatar', path);
      const input = { nickname: this.data.user?.nickname ?? '', avatarUrl: photo.fileId, bio: this.data.user?.bio ?? '' };
      const { user } = await call<{ user: UserProfile }>('login', 'updateProfile', input);
      invalidateAvatarUrl();
      session.setUser(user);
      session.refreshOverview().catch(() => undefined);
      const avatar = await resolveAvatarUrl(user._id).catch(() => '');
      if (!this.alive) return;
      this.setData({ user, avatar });
    } catch (err) {
      failure = err;
      failed = true;
    } finally {
      wx.hideLoading();
    }
    // 先关闭加载提示再弹错误提示，否则提示会被立即关掉
    if (!failed || !this.alive) return;
    wx.showToast({ title: errorMessage(failure), icon: 'none' });
  },

  async onSaveProfile(this: This) {
    if (this.data.saving) return;
    const input = { nickname: this.data.nicknameInput.trim(), avatarUrl: this.data.user?.avatarUrl ?? '', bio: this.data.bioInput.trim() };
    const result = isValidProfileInput(input);
    if (!result.valid || !result.value) {
      wx.showToast({ title: '昵称需为 1 到 16 个字，简介不超过 60 个字', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    try {
      const { user } = await call<{ user: UserProfile }>('login', 'updateProfile', result.value);
      session.setUser(user);
      if (!this.alive) return;
      this.setData({ user, editing: false });
      wx.showToast({ title: '资料已更新', icon: 'none' });
    } catch (e) {
      if (!this.alive) return;
      wx.showToast({ title: errorMessage(e), icon: 'none' });
    } finally {
      if (this.alive) this.setData({ saving: false });
    }
  },

  // ---------- 跳转 ----------
  onOpenMap(this: This) {
    wx.switchTab({ url: '/pages/map/index' });
  },

  onOpenFootprints(this: This) {
    wx.switchTab({ url: '/pages/footprints/index' });
  },

  onOpen(this: This, e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    wx.navigateTo({ url: `/pages/footprint/detail?id=${e.currentTarget.dataset.id}` });
  },

  onAdd(this: This) {
    wx.navigateTo({ url: '/pages/footprint/edit' });
  },
});
