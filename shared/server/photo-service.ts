import { randomBytes } from 'node:crypto';
import { invalid, notConfigured, ok } from './response';
import { loadReadableFootprint } from './footprint-service';
import { requireOpenid, type RequestContext } from './runtime';
import { FILE_DIRS, ownedPhotoIds, type FileKind } from './visibility';
import { getTempUrlMap } from './storage';

export const ALLOWED_IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif'] as const;
export type AllowedExt = typeof ALLOWED_IMAGE_EXTS[number];

const KINDS: FileKind[] = ['footprint', 'avatar'];

export function normalizeExt(raw: unknown): AllowedExt | null {
  if (typeof raw !== 'string') return null;
  const ext = raw.trim().toLowerCase().replace(/^\./, '');
  return (ALLOWED_IMAGE_EXTS as readonly string[]).includes(ext) ? (ext as AllowedExt) : null;
}

function requireEnv(ctx: RequestContext): string {
  if (!ctx.envId) throw notConfigured();
  return ctx.envId;
}

/**
 * 生成上传凭证：cloudPath 由服务端按 目录/<openid>/ 生成，客户端只能用 wx.cloud.uploadFile
 * 向该路径写入；确定性 fileID 之后会存入足迹记录。
 */
export async function prepareUpload(ctx: RequestContext, payload: unknown): Promise<
  ReturnType<typeof ok<{ ticket: { fileId: string; cloudPath: string } }>>
> {
  const openid = requireOpenid(ctx);
  const envId = requireEnv(ctx);
  const input = (payload || {}) as Record<string, unknown>;
  const kind = input.kind as FileKind;
  if (!KINDS.includes(kind)) throw invalid('上传类型不正确');
  const ext = normalizeExt(input.ext);
  if (!ext) throw invalid('不支持的图片格式');

  const dir = FILE_DIRS[kind];
  const cloudPath = `${dir}/${openid}/${Date.now()}-${randomBytes(6).toString('hex')}.${ext}`;
  // 云存储 fileID 的固定格式：cloud://<env-id>/<cloudPath>
  const fileId = `cloud://${envId}/${cloudPath}`;
  return ok({ ticket: { fileId, cloudPath } });
}

/** 把足迹照片换成临时链接；私密足迹只有作者本人可以换取 */
export async function resolvePhotos(ctx: RequestContext, payload: unknown): Promise<ReturnType<typeof ok<{ urls: Record<string, string> }>>> {
  const openid = requireOpenid(ctx);
  const footprintId = (payload as { footprintId?: unknown } | undefined)?.footprintId;
  if (typeof footprintId !== 'string' || !footprintId || footprintId.length > 128) throw invalid('缺少记录标识');

  // 不是本人且未公开（包括刚刚取消公开）→ NOT_FOUND，不会调用 getTempFileURL
  const item = await loadReadableFootprint(ctx, openid, footprintId);
  const fileIds = ownedPhotoIds(item, ctx.envId);
  const urls = fileIds.length ? await getTempUrlMap(ctx.cloud, fileIds) : {};
  return ok({ urls });
}
