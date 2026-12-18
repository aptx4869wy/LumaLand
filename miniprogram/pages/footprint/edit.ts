import { call, errorMessage, isApiError } from '../../core/api';
import { takePendingPlace } from '../../core/draft';
import { today } from '../../core/format';
import { back } from '../../core/nav';
import { invalidatePhotoUrls, resolvePhotoUrls } from '../../core/photo-url';
import { session } from '../../core/session';
import { uploadPhoto } from '../../core/upload';
import type { GridPhoto } from '../../components/ll-photo-grid/index';
import { CATEGORIES, MAX_DESCRIPTION_LENGTH, MAX_PHOTOS, MAX_TAGS } from '../../shared/constants';
import type { Category, Footprint, FootprintInput, FootprintLocation, Photo, PlaceSuggestion } from '../../shared/types';
import { validateFootprintInput } from '../../shared/validate';

type Place = PlaceSuggestion & { source: 'search' | 'map' | 'location' };

interface Data {
  id: string;
  editing: boolean;
  name: string;
  category: Category;
  visitedAt: string;
  today: string;
  photos: GridPhoto[];
  description: string;
  tags: string[];
  tagInput: string;
  rating: number;
  isPublic: boolean;
  place: { name: string; address: string } | null;
  saving: boolean;
  errors: Record<string, string>;
  categories: typeof CATEGORIES;
  maxPhotos: number;
  maxDescription: number;
  maxTags: number;
  stars: number[];
}

type This = WechatMiniprogram.Page.Instance<Data, WechatMiniprogram.IAnyObject>;

Page<Data, WechatMiniprogram.IAnyObject>({
  data: {
    id: '',
    editing: false,
    name: '',
    category: 'scenic',
    visitedAt: '',
    today: '',
    photos: [],
    description: '',
    tags: [],
    tagInput: '',
    rating: 0,
    isPublic: false,
    place: null,
    saving: false,
    errors: {},
    categories: CATEGORIES,
    maxPhotos: MAX_PHOTOS,
    maxDescription: MAX_DESCRIPTION_LENGTH,
    maxTags: MAX_TAGS,
    stars: [1, 2, 3, 4, 5],
  },

  /** 已选地点的完整信息 */
  place: null as Place | null,
  /** 与 photos 一一对应的已上传文件；未完成或失败的位置为 null */
  files: [] as Array<Photo | null>,
  dirty: false,
  alertsEnabled: false,
  /** 页面是否仍存活；卸载后异步回调不再 setData */
  alive: true,
  /** 延时返回的定时器，页面卸载时统一清理 */
  timers: [] as number[],

  onLoad(this: This, query: Record<string, string>) {
    const date = today();
    this.setData({ visitedAt: date, today: date });
    if (query.id) void this.loadExisting(query.id);
    wx.setNavigationBarTitle({ title: query.id ? '编辑足迹' : '记录足迹' });
  },

  onUnload(this: This) {
    this.alive = false;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    if (this.alertsEnabled && wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
  },

  /** 延时返回上一页；定时器登记在册，页面卸载时统一清理，避免多退一页 */
  backAfter(this: This, delay: number) {
    this.timers.push(setTimeout(() => back(), delay));
  },

  /** 保存或删除成功后关闭离开前提示，避免返回时误弹"还有未保存的修改" */
  disableLeaveAlert(this: This) {
    this.dirty = false;
    if (this.alertsEnabled && wx.disableAlertBeforeUnload) {
      this.alertsEnabled = false;
      wx.disableAlertBeforeUnload();
    }
  },

  async loadExisting(this: This, id: string) {
    wx.showLoading({ title: '加载中', mask: true });
    let failure: unknown = null;
    let failed = false;
    try {
      const { item } = await call<{ item: Footprint }>('footprint', 'get', { _id: id });
      const urls = item.photos.length ? await resolvePhotoUrls(id).catch(() => ({} as Record<string, string>)) : {};
      if (!this.alive) return;
      this.fillFrom(item, urls);
      this.setData({ id, editing: true });
    } catch (e) {
      failure = e;
      failed = true;
    } finally {
      wx.hideLoading();
    }
    // 先关闭加载提示再弹错误提示，否则提示会被立即关掉
    if (!failed || !this.alive) return;
    wx.showToast({ title: errorMessage(failure), icon: 'none' });
    this.backAfter(800);
  },

  fillFrom(this: This, item: Footprint, urls: Record<string, string>) {
    const loc = item.location;
    this.place = {
      name: loc.address && loc.address !== item.name ? loc.address : item.name,
      address: loc.address ?? '',
      lng: loc.lng,
      lat: loc.lat,
      provinceCode: loc.provinceCode,
      provinceName: loc.provinceName,
      cityCode: loc.cityCode,
      cityName: loc.cityName,
      districtName: loc.districtName,
      source: 'map',
    };
    this.files = item.photos.slice();
    this.setData({
      name: item.name,
      category: item.category,
      visitedAt: item.visitedAt,
      description: item.description,
      tags: item.tags,
      rating: item.rating,
      isPublic: item.isPublic,
      place: { name: item.name, address: this.regionText() },
      photos: item.photos.map((p, i) => ({ key: `${i}-${p.fileId}`, url: urls[p.fileId] ?? '', status: 'done', progress: 100 })),
    });
    this.dirty = false;
  },

  regionText(this: This): string {
    const p = this.place;
    if (!p) return '';
    return [p.provinceName, p.cityName !== p.provinceName ? p.cityName : '', p.districtName ?? '']
      .filter(Boolean)
      .join(' · ');
  },

  onShow(this: This) {
    const place = takePendingPlace();
    if (!place) return;
    this.place = place;
    this.setData({
      place: { name: place.name, address: this.regionText() || place.address },
      errors: { ...this.data.errors, location: '' },
    });
    this.markDirty();
  },

  /** 有未保存的修改时，离开前提示确认 */
  markDirty(this: This) {
    this.dirty = true;
    if (!this.alertsEnabled && wx.enableAlertBeforeUnload) {
      this.alertsEnabled = true;
      wx.enableAlertBeforeUnload({ message: '还有未保存的修改，确定要离开吗？' });
    }
  },

  // ---------- 表单 ----------
  onField(this: This, e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = String(e.currentTarget.dataset.field) as 'name' | 'description' | 'tagInput';
    const patch: Partial<Data> = { [field]: e.detail.value };
    if (field === 'name') patch.errors = { ...this.data.errors, name: '' };
    this.setData(patch);
    if (field !== 'tagInput') this.markDirty();
  },

  onCategory(this: This, e: WechatMiniprogram.CustomEvent<{ key: string }>) {
    this.setData({ category: e.currentTarget.dataset.key as Category });
    this.markDirty();
  },

  onDate(this: This, e: WechatMiniprogram.PickerChange) {
    this.setData({ visitedAt: String(e.detail.value) });
    this.markDirty();
  },

  onRating(this: This, e: WechatMiniprogram.CustomEvent<{ value: number }>) {
    const value = Number(e.currentTarget.dataset.value);
    // 再次点击同一颗星表示清除评分
    this.setData({ rating: this.data.rating === value ? 0 : value });
    this.markDirty();
  },

  onPublicChange(this: This, e: WechatMiniprogram.SwitchChange) {
    this.setData({ isPublic: e.detail.value });
    this.markDirty();
  },

  onAddTag(this: This) {
    const tag = this.data.tagInput.trim();
    if (!tag) return;
    if (this.data.tags.includes(tag)) {
      this.setData({ tagInput: '' });
      return;
    }
    if (this.data.tags.length >= MAX_TAGS) {
      wx.showToast({ title: `最多添加 ${MAX_TAGS} 个标签`, icon: 'none' });
      return;
    }
    this.setData({ tags: [...this.data.tags, tag], tagInput: '' });
    this.markDirty();
  },

  onRemoveTag(this: This, e: WechatMiniprogram.CustomEvent<{ index: number }>) {
    const tags = this.data.tags.slice();
    tags.splice(Number(e.currentTarget.dataset.index), 1);
    this.setData({ tags });
    this.markDirty();
  },

  // ---------- 照片 ----------
  async onAddPhoto(this: This) {
    const remaining = MAX_PHOTOS - this.data.photos.length;
    if (remaining <= 0) {
      wx.showToast({ title: `最多上传 ${MAX_PHOTOS} 张照片`, icon: 'none' });
      return;
    }
    let chosen: WechatMiniprogram.ChooseMediaSuccessCallbackResult;
    try {
      chosen = await wx.chooseMedia({ count: remaining, mediaType: ['image'], sizeType: ['compressed'] });
    } catch (e) {
      return; // 用户取消选择
    }
    if (!this.alive) return;
    const items: GridPhoto[] = [];
    chosen.tempFiles.forEach((file, i) => {
      items.push({ key: `new-${Date.now()}-${i}`, url: file.tempFilePath, status: 'uploading', progress: 0 });
      this.files.push(null);
    });
    this.setData({ photos: [...this.data.photos, ...items] });
    this.markDirty();
    // 逐张上传，界面实时显示进度
    for (const item of items) {
      const index = this.data.photos.findIndex((p) => p.key === item.key);
      if (index < 0) continue;
      try {
        const photo = await uploadPhoto('footprint', item.url, (percent) => this.patchPhoto(item.key, { progress: percent }));
        if (!this.alive) return;
        this.files[index] = photo;
        this.patchPhoto(item.key, { status: 'done', progress: 100 });
      } catch (e) {
        if (!this.alive) return;
        this.patchPhoto(item.key, { status: 'error' });
      }
    }
  },

  patchPhoto(this: This, key: string, patch: Partial<GridPhoto>) {
    if (!this.alive) return;
    const photos = this.data.photos.map((p) => (p.key === key ? { ...p, ...patch } : p));
    this.setData({ photos });
  },

  onRemovePhoto(this: This, e: WechatMiniprogram.CustomEvent<{ index: number }>) {
    const index = Number(e.detail.index);
    const photos = this.data.photos.slice();
    const files = this.files.slice();
    photos.splice(index, 1);
    files.splice(index, 1);
    this.files = files;
    this.setData({ photos });
    this.markDirty();
  },

  onMovePhoto(this: This, e: WechatMiniprogram.CustomEvent<{ from: number; to: number }>) {
    const from = Number(e.detail.from);
    const to = Math.max(0, Math.min(this.data.photos.length - 1, Number(e.detail.to)));
    if (from === to) return;
    const photos = this.data.photos.slice();
    const files = this.files.slice();
    const [photo] = photos.splice(from, 1);
    const [file] = files.splice(from, 1);
    photos.splice(to, 0, photo);
    files.splice(to, 0, file);
    this.files = files;
    this.setData({ photos });
    this.markDirty();
  },

  // ---------- 地点 ----------
  onChoosePlace(this: This) {
    wx.navigateTo({ url: '/pages/location/picker' });
  },

  location(this: This): FootprintLocation | null {
    const p = this.place;
    if (!p) return null;
    return {
      lng: p.lng,
      lat: p.lat,
      provinceCode: p.provinceCode ?? 0,
      provinceName: p.provinceName ?? '',
      cityCode: p.cityCode ?? 0,
      cityName: p.cityName ?? '',
      ...(p.districtName ? { districtName: p.districtName } : {}),
      ...(p.address ? { address: p.address } : {}),
    };
  },

  collect(this: This): FootprintInput {
    return {
      name: this.data.name.trim(),
      category: this.data.category,
      location: this.location() as FootprintLocation,
      visitedAt: this.data.visitedAt,
      description: this.data.description.trim(),
      tags: this.data.tags,
      rating: this.data.rating,
      // 页面的自定义字段不做类型推导，这里显式标注
      photos: (this.files as Array<Photo | null>).filter((file): file is Photo => file !== null),
      isPublic: this.data.isPublic,
    };
  },

  /** 上传失败（files 中为 null）的照片下标；正在上传的照片由调用方先行拦截 */
  failedIndexes(this: This): number[] {
    const out: number[] = [];
    this.data.photos.forEach((_, i) => {
      if (!this.files[i]) out.push(i);
    });
    return out;
  },

  /** 重新上传失败的照片 */
  async retryPhotos(this: This, indexes: number[]) {
    for (const index of indexes) {
      const photo = this.data.photos[index];
      if (!photo) continue;
      this.patchPhoto(photo.key, { status: 'uploading', progress: 0 });
      try {
        const uploaded = await uploadPhoto('footprint', photo.url, (percent) => this.patchPhoto(photo.key, { progress: percent }));
        if (!this.alive) return;
        const current = this.data.photos.findIndex((p) => p.key === photo.key);
        if (current < 0) continue;
        this.files[current] = uploaded;
        this.patchPhoto(photo.key, { status: 'done', progress: 100 });
      } catch (e) {
        if (!this.alive) return;
        this.patchPhoto(photo.key, { status: 'error' });
      }
    }
  },

  /** 移除上传失败的照片 */
  removePhotos(this: This, indexes: number[]) {
    const drop = new Set(indexes);
    // 页面的自定义字段不做类型推导，这里显式标注
    this.files = (this.files as Array<Photo | null>).filter((_file: Photo | null, i: number) => !drop.has(i));
    this.setData({ photos: this.data.photos.filter((_, i) => !drop.has(i)) });
    this.markDirty();
  },

  // ---------- 保存与删除 ----------
  async onSave(this: This) {
    if (this.data.saving) return;
    if (this.data.photos.some((p) => p.status === 'uploading')) {
      wx.showToast({ title: '照片还在上传，请稍候', icon: 'none' });
      return;
    }
    // 上传失败的照片会被 collect() 丢弃，保存前先让用户决定重试还是移除
    const failed = this.failedIndexes();
    if (failed.length) {
      wx.showModal({
        title: `有 ${failed.length} 张照片上传失败`,
        content: '重试上传，或移除失败的照片后再保存。',
        confirmText: '重试上传',
        cancelText: '移除失败照片',
        success: (res) => {
          if (!this.alive) return;
          if (res.confirm) void this.retryPhotos(failed);
          else if (res.cancel) this.removePhotos(failed);
        },
      });
      return;
    }
    const result = validateFootprintInput(this.collect());
    if (!result.valid || !result.value) {
      const first = Object.values(result.errors)[0] ?? '请检查填写的内容';
      this.setData({ errors: result.errors });
      wx.showToast({ title: first, icon: 'none' });
      return;
    }
    this.setData({ saving: true, errors: {} });
    try {
      if (this.data.id) {
        await call('footprint', 'update', { _id: this.data.id, data: result.value });
        invalidatePhotoUrls(this.data.id);
      } else {
        await call('footprint', 'create', result.value);
      }
      // 立即刷新地图数据，返回地图时即可看到点亮效果
      session.invalidate();
      void session.refreshOverview(true).catch(() => undefined);
      if (!this.alive) return;
      this.disableLeaveAlert();
      wx.showToast({ title: this.data.id ? '已保存' : '足迹已记录', icon: 'success' });
      this.backAfter(500);
    } catch (e) {
      if (!this.alive) return;
      const message = isApiError(e) && e.code === 'INVALID' ? e.message : errorMessage(e);
      wx.showToast({ title: message, icon: 'none', duration: 2600 });
    } finally {
      if (this.alive) this.setData({ saving: false });
    }
  },

  onDelete(this: This) {
    wx.showModal({
      title: '删除这个足迹？',
      content: '删除后，地点照片也会一并删除，且无法恢复。',
      confirmText: '删除',
      confirmColor: '#ff3b30',
      success: async (res) => {
        if (!res.confirm || !this.data.id) return;
        try {
          await call('footprint', 'remove', { _id: this.data.id });
          invalidatePhotoUrls(this.data.id);
          session.invalidate();
          void session.refreshOverview(true).catch(() => undefined);
          if (!this.alive) return;
          this.disableLeaveAlert();
          wx.showToast({ title: '已删除', icon: 'none' });
          this.backAfter(400);
        } catch (e) {
          if (!this.alive) return;
          wx.showToast({ title: errorMessage(e), icon: 'none' });
        }
      },
    });
  },
});
