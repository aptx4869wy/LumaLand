import { call, errorMessage, isApiError } from './api';
import { createStore } from './store';
import type { MapOverview, UserProfile } from '../shared/types';

export interface SessionState {
  /** 云开发是否可用：null 表示尚未探测 */
  cloudReady: boolean | null;
  user: UserProfile | null;
  overview: MapOverview | null;
  overviewLoading: boolean;
  overviewError: string;
}

const REFRESH_INTERVAL = 60 * 1000;

/** 云开发环境 ID，在开发者工具「云开发」控制台左上角可见 */
const CLOUD_ENV = 'lumaland-cloud-d2gd3ke1n89fcebf3';

/**
 * 应用级的会话与个人地图数据。
 * 页面通过 subscribe 获取更新；任何页面修改足迹后调用 refreshOverview，
 * 地图首页会随之重新点亮。
 */
class Session {
  private store = createStore<SessionState>({
    cloudReady: null,
    user: null,
    overview: null,
    overviewLoading: false,
    overviewError: '',
  });
  private lastLoadedAt = 0;
  private pending: Promise<MapOverview> | null = null;
  private initialized = false;

  get state(): SessionState {
    return this.store.get();
  }

  subscribe(fn: (state: SessionState) => void): () => void {
    return this.store.subscribe(fn);
  }

  /** 初始化云开发；重复调用无副作用 */
  init(): void {
    if (this.initialized) return;
    this.initialized = true;
    if (!wx.cloud) {
      this.store.set({ cloudReady: false });
      return;
    }
    try {
      // 必须显式指定环境，否则没有默认环境的环境会报 -501000 Environment not found
      wx.cloud.init({ env: CLOUD_ENV, traceUser: true });
      this.store.set({ cloudReady: true });
    } catch (e) {
      console.error('[session] cloud init failed', e);
      this.store.set({ cloudReady: false });
    }
  }

  /** 确保已登录；返回用户资料 */
  async ensureUser(): Promise<UserProfile> {
    this.init();
    if (this.state.user) return this.state.user;
    const data = await call<{ user: UserProfile; isNew: boolean }>('login', 'session');
    this.store.set({ user: data.user });
    return data.user;
  }

  /** 资料变更后由页面写回缓存，并通知订阅者；避免 ensureUser 命中旧值 */
  setUser(user: UserProfile): void {
    this.store.set({ user });
  }

  /**
   * 加载个人地图概览。短时间内的重复调用会合并为一次请求。
   * @param force 忽略缓存强制刷新
   */
  refreshOverview(force = false): Promise<MapOverview> {
    this.init();
    if (this.pending) return this.pending;
    if (!force && this.state.overview && Date.now() - this.lastLoadedAt < REFRESH_INTERVAL) {
      return Promise.resolve(this.state.overview);
    }
    this.store.set({ overviewLoading: true, overviewError: '' });
    // 云函数返回 { overview }，这里解包成 MapOverview 后再写入状态
    this.pending = call<{ overview: MapOverview }>('map', 'overview')
      .then(({ overview }) => {
        this.lastLoadedAt = Date.now();
        this.store.set({ overview, overviewLoading: false });
        return overview;
      })
      .catch((e: unknown) => {
        this.lastLoadedAt = 0;
        this.store.set({ overviewLoading: false, overviewError: errorMessage(e) });
        throw e;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }

  /** 足迹发生变化后调用：使缓存失效 */
  invalidate(): void {
    this.lastLoadedAt = 0;
  }

  /** 回到前台时按需刷新 */
  resume(): void {
    if (!this.initialized) return;
    if (this.state.overview && Date.now() - this.lastLoadedAt >= REFRESH_INTERVAL) {
      this.refreshOverview(true).catch((e: unknown) => {
        if (isApiError(e) && e.code === 'NETWORK') return;
        console.warn('[session] resume refresh failed', e);
      });
    }
  }
}

export const session = new Session();
