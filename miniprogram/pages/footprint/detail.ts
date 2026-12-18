import { call, errorMessage, isApiError } from '../../core/api';
import { setPendingProvince } from '../../core/draft';
import { formatVisitedAt } from '../../core/format';
import { invalidatePhotoUrls, resolvePhotoUrls } from '../../core/photo-url';
import { session } from '../../core/session';
import { markerColor } from '../../core/map/cluster';
import { back } from '../../core/nav';
import { categoryLabel } from '../../shared/constants';
import type { Footprint, FootprintInput } from '../../shared/types';
import { validateFootprintInput } from '../../shared/validate';

interface PhotoView {
  key: string;
  url: string;
}

interface Data {
  loading: boolean;
  error: string;
  notFound: boolean;
  item: Footprint | null;
  name: string;
  visitedText: string;
  categoryName: string;
  color: string;
  place: string;
  photos: PhotoView[];
  urlsLoading: boolean;
  ratingText: string;
  busy: boolean;
}

type This = WechatMiniprogram.Page.Instance<Data, WechatMiniprogram.IAnyObject>;

const RATING_TEXT: Record<number, string> = { 1: '不太推荐', 2: '有待改进', 3: '值得一去', 4: '很喜欢', 5: '不虚此行' };

Page<Data, WechatMiniprogram.IAnyObject>({
  data: {
    loading: true,
    error: '',
    notFound: false,
    item: null,
    name: '',
    visitedText: '',
    categoryName: '',
    color: '#8e8e93',
    place: '',
    photos: [],
    urlsLoading: false,
    ratingText: '',
    busy: false,
  },

  id: '',
  /** 页面是否仍存活；卸载后异步回调不再 setData */
  alive: true,
  /** onLoad 已发起首次请求，首次 onShow 不再重复拉取 */
  shown: false,
  /** 延时返回的定时器，页面卸载时清理 */
  backTimer: 0,
  /** 请求序号：只采用最后一次加载的结果 */
  loadSeq: 0,

  onLoad(this: This, query: Record<string, string>) {
    this.id = query.id ?? '';
    void this.load();
  },

  onShow(this: This) {
    // 首次显示时 onLoad 已经发起请求；从编辑页返回后重新拉取最新数据
    if (!this.shown) {
      this.shown = true;
      return;
    }
    void this.load();
  },

  onUnload(this: This) {
    this.alive = false;
    if (this.backTimer) clearTimeout(this.backTimer);
    this.backTimer = 0;
  },

  async load(this: This) {
    if (!this.id) {
      this.setData({ loading: false, notFound: true });
      return;
    }
    const seq = ++this.loadSeq;
    this.setData({ loading: true, error: '' });
    try {
      const { item } = await call<{ item: Footprint }>('footprint', 'get', { _id: this.id });
      if (!this.alive || seq !== this.loadSeq) return;
      const loc = item.location;
      this.setData({
        item,
        name: item.name,
        visitedText: formatVisitedAt(item.visitedAt),
        categoryName: categoryLabel(item.category),
        color: markerColor(item.category),
        place: [loc.provinceName, loc.cityName !== loc.provinceName ? loc.cityName : '', loc.districtName ?? '']
          .filter(Boolean)
          .join(' · '),
        ratingText: item.rating ? RATING_TEXT[item.rating] ?? '' : '',
        loading: false,
      });
      void this.loadPhotos(seq);
    } catch (e) {
      if (!this.alive || seq !== this.loadSeq) return;
      this.setData({ loading: false, notFound: isApiError(e) && e.code === 'NOT_FOUND', error: errorMessage(e) });
    }
  },

  /** 照片链接由服务端按足迹的公开状态授权后下发 */
  async loadPhotos(this: This, seq: number) {
    const item = this.data.item;
    if (!item || !item.photos.length) {
      this.setData({ photos: [], urlsLoading: false });
      return;
    }
    this.setData({ urlsLoading: true });
    try {
      const urls = await resolvePhotoUrls(item._id);
      if (!this.alive || seq !== this.loadSeq) return;
      this.setData({
        photos: item.photos.map((p, i) => ({ key: `${i}-${p.fileId}`, url: urls[p.fileId] ?? '' })).filter((p) => p.url),
      });
    } catch (e) {
      if (!this.alive || seq !== this.loadSeq) return;
      wx.showToast({ title: errorMessage(e), icon: 'none' });
    } finally {
      if (this.alive && seq === this.loadSeq) this.setData({ urlsLoading: false });
    }
  },

  onRetry(this: This) {
    void this.load();
  },

  onBack(this: This) {
    back();
  },

  onPreview(this: This, e: WechatMiniprogram.CustomEvent<{ index: number }>) {
    const urls = this.data.photos.map((p) => p.url);
    if (!urls.length) return;
    wx.previewImage({ current: urls[Number(e.currentTarget.dataset.index)] ?? urls[0], urls });
  },

  onEdit(this: This) {
    wx.navigateTo({ url: `/pages/footprint/edit?id=${this.id}` });
  },

  onShowOnMap(this: This) {
    const item = this.data.item;
    if (!item) return;
    setPendingProvince(item.location.provinceCode);
    wx.switchTab({ url: '/pages/map/index' });
  },

  /** 公开与取消公开都走 update，由服务端重新校验归属 */
  async onTogglePublic(this: This) {
    const item = this.data.item;
    if (!item || this.data.busy) return;
    this.setData({ busy: true });
    try {
      const input: FootprintInput = {
        name: item.name,
        category: item.category,
        location: item.location,
        visitedAt: item.visitedAt,
        description: item.description,
        tags: item.tags,
        rating: item.rating,
        photos: item.photos,
        isPublic: !item.isPublic,
      };
      const result = validateFootprintInput(input);
      if (!result.valid || !result.value) throw new Error(Object.values(result.errors)[0] ?? '足迹信息不完整');
      const res = await call<{ item: Footprint }>('footprint', 'update', { _id: this.id, data: result.value });
      if (!this.alive) return;
      this.setData({ item: res.item });
      invalidatePhotoUrls(this.id);
      // 列表里的公开图标依赖概览数据：使缓存失效，返回列表时重新拉取
      session.invalidate();
      wx.showToast({ title: res.item.isPublic ? '已公开' : '已设为私密', icon: 'none' });
    } catch (e) {
      if (!this.alive) return;
      wx.showToast({ title: errorMessage(e), icon: 'none' });
    } finally {
      if (this.alive) this.setData({ busy: false });
    }
  },

  onDelete(this: This) {
    wx.showModal({
      title: '删除这个足迹？',
      content: '删除后，地点照片也会一并删除，且无法恢复。',
      confirmText: '删除',
      confirmColor: '#ff3b30',
      success: async (res) => {
        if (!res.confirm || this.data.busy) return;
        this.setData({ busy: true });
        try {
          await call('footprint', 'remove', { _id: this.id });
          invalidatePhotoUrls(this.id);
          session.invalidate();
          void session.refreshOverview(true).catch(() => undefined);
          if (!this.alive) return;
          wx.showToast({ title: '已删除', icon: 'none' });
          this.backTimer = setTimeout(() => back(), 400);
        } catch (e) {
          if (!this.alive) return;
          wx.showToast({ title: errorMessage(e), icon: 'none' });
          this.setData({ busy: false });
        }
      },
    });
  },
});
