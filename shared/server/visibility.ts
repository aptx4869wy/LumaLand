import type { Photo } from '../types';
import { invalid, notFound } from './response';
import type { RequestContext } from './runtime';

/** 云存储中的文件类别：足迹照片与头像分目录存放 */
export type FileKind = 'footprint' | 'avatar';

export const FILE_DIRS: Record<FileKind, string> = {
  footprint: 'footprints',
  avatar: 'avatars',
};

/** 某用户某类文件在当前环境下的 fileID 前缀 */
export function filePrefix(envId: string, openid: string, kind: FileKind): string {
  return `cloud://${envId}/${FILE_DIRS[kind]}/${openid}/`;
}

/**
 * 校验 fileID 是否属于指定用户的指定目录。
 * 云存储的 fileID 形如 cloud://<env-id>/<cloudPath>，而 cloudPath 由服务端在 prepareUpload 中
 * 按目录/<openid>/ 生成，因此前缀匹配即可证明归属。
 * envId 未知时退化为校验目录与 openid 段，避免完全失去保护。
 */
export function isOwnedFileId(envId: string | undefined, openid: string, kind: FileKind, fileId: unknown): boolean {
  if (typeof fileId !== 'string' || !fileId) return false;
  if (envId) return fileId.startsWith(filePrefix(envId, openid, kind));
  const rest = fileId.startsWith('cloud://') ? fileId.slice('cloud://'.length) : '';
  const parts = rest.split('/');
  // parts = [envId, dir, openid, ...fileName]
  return parts.length >= 4 && parts[1] === FILE_DIRS[kind] && parts[2] === openid;
}

/** 提交的照片必须全部属于调用者本人，否则拒绝 */
export function assertOwnedFileIds(ctx: RequestContext, openid: string, kind: FileKind, fileIds: unknown[]): void {
  for (const fileId of fileIds) {
    if (!isOwnedFileId(ctx.envId, openid, kind, fileId)) {
      throw invalid(kind === 'avatar' ? '头像尚未上传完成' : '照片尚未上传完成');
    }
  }
}

/** 可读条件：本人，或作者明确公开 */
export function canReadFootprint(item: { ownerId?: unknown; isPublic?: unknown } | null | undefined, openid: string): boolean {
  return !!item && (item.ownerId === openid || item.isPublic === true);
}

export function assertCanReadFootprint(
  item: { ownerId?: unknown; isPublic?: unknown } | null | undefined,
  openid: string,
): void {
  if (!canReadFootprint(item, openid)) throw notFound();
}

/** 过滤出属于该足迹作者的合法照片 fileID（写入时已校验，读取时再校验一次作为纵深防御） */
export function ownedPhotoIds(item: { ownerId?: unknown; photos?: unknown }, envId: string | undefined): string[] {
  const ownerId = typeof item.ownerId === 'string' ? item.ownerId : '';
  const photos = Array.isArray(item.photos) ? (item.photos as Photo[]) : [];
  const ids: string[] = [];
  for (const p of photos) {
    const id = p && typeof p.fileId === 'string' ? p.fileId : '';
    if (id && isOwnedFileId(envId, ownerId, 'footprint', id)) ids.push(id);
  }
  return ids;
}
