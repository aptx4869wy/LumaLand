import { call } from './api';

interface CacheEntry {
  urls: Record<string, string>;
  expiresAt: number;
}

/** 已授权的临时链接缓存。有效期远短于服务端签发的链接有效期 */
const TTL = 5 * 60 * 1000;
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<Record<string, string>>>();

/**
 * 获取一条足迹的照片链接。
 * 照片不直接暴露云存储文件 ID 给图片组件，而是经云函数按足迹的公开状态授权后换取临时链接。
 * 足迹被取消公开后，本缓存随即失效，后续请求会被服务端拒绝。
 */
export function resolvePhotoUrls(footprintId: string): Promise<Record<string, string>> {
  const hit = cache.get(footprintId);
  if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.urls);
  const pending = inflight.get(footprintId);
  if (pending) return pending;
  const task = call<{ urls: Record<string, string> }>('photo', 'resolve', { footprintId })
    .then((res) => {
      cache.set(footprintId, { urls: res.urls, expiresAt: Date.now() + TTL });
      return res.urls;
    })
    .finally(() => {
      inflight.delete(footprintId);
    });
  inflight.set(footprintId, task);
  return task;
}

/** 足迹被修改、删除或取消公开后调用 */
export function invalidatePhotoUrls(footprintId?: string): void {
  if (footprintId) cache.delete(footprintId);
  else cache.clear();
}

/** 当前用户的头像链接（头像文件同样受存储权限保护） */
let avatarUrl: { ownerId: string; url: string; expiresAt: number } | null = null;

export function resolveAvatarUrl(ownerId: string): Promise<string> {
  if (avatarUrl && avatarUrl.ownerId === ownerId && avatarUrl.expiresAt > Date.now()) {
    return Promise.resolve(avatarUrl.url);
  }
  return call<{ url: string }>('photo', 'resolveAvatar', { ownerId }).then((res) => {
    avatarUrl = { ownerId, url: res.url, expiresAt: Date.now() + TTL };
    return res.url;
  });
}

export function invalidateAvatarUrl(): void {
  avatarUrl = null;
}
