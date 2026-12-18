import { isValidProfileInput } from '../validate';
import type { UserProfile } from '../types';
import { COLLECTIONS, findOne, isDuplicateKeyError } from './db';
import { invalid, notConfigured, ok } from './response';
import { requireOpenid, type RequestContext } from './runtime';
import { assertOwnedFileIds } from './visibility';
import { getTempUrlMap } from './storage';

type DbRecord = Record<string, any>;

/** 用户文档以 openid 作为 _id，天然保证一个微信用户只有一份资料 */
export function toProfile(doc: DbRecord): UserProfile {
  return {
    _id: String(doc._id),
    nickname: typeof doc.nickname === 'string' ? doc.nickname : '',
    avatarUrl: typeof doc.avatarUrl === 'string' ? doc.avatarUrl : '',
    bio: typeof doc.bio === 'string' ? doc.bio : '',
    createdAt: typeof doc.createdAt === 'number' ? doc.createdAt : 0,
    updatedAt: typeof doc.updatedAt === 'number' ? doc.updatedAt : 0,
  };
}

function defaultNickname(openid: string): string {
  const tail = openid.slice(-4).toUpperCase();
  return `旅行者${tail}`;
}

/** 读取或创建当前用户的资料 */
export async function ensureUser(ctx: RequestContext, openid: string): Promise<{ user: UserProfile; isNew: boolean }> {
  const collection = ctx.db.collection(COLLECTIONS.users);
  const existing = await findOne(collection, { _id: openid });
  if (existing) return { user: toProfile(existing), isNew: false };

  const now = Date.now();
  const profile = { nickname: defaultNickname(openid), avatarUrl: '', bio: '', createdAt: now, updatedAt: now };
  try {
    await collection.add({ data: { _id: openid, ...profile } });
    return { user: { _id: openid, ...profile }, isNew: true };
  } catch (e) {
    // 并发首次登录：另一个请求已创建，直接读取
    if (isDuplicateKeyError(e)) {
      const again = await findOne(collection, { _id: openid });
      if (again) return { user: toProfile(again), isNew: false };
    }
    throw e;
  }
}

export async function session(ctx: RequestContext): Promise<ReturnType<typeof ok<{ user: UserProfile; isNew: boolean }>>> {
  const openid = requireOpenid(ctx);
  return ok(await ensureUser(ctx, openid));
}

export async function updateProfile(ctx: RequestContext, payload: unknown): Promise<ReturnType<typeof ok<{ user: UserProfile }>>> {
  const openid = requireOpenid(ctx);
  const result = isValidProfileInput(payload);
  if (!result.valid || !result.value) throw invalid('昵称需为 1 到 16 个字，简介不超过 60 个字');

  if (result.value.avatarUrl) {
    // 头像 fileID 必须是本人上传的，防止借 resolveAvatar 读取他人文件
    if (!ctx.envId) throw notConfigured();
    assertOwnedFileIds(ctx, openid, 'avatar', [result.value.avatarUrl]);
  }

  const { user } = await ensureUser(ctx, openid);
  const now = Date.now();
  const data = { ...result.value, updatedAt: now };
  await ctx.db.collection(COLLECTIONS.users).doc(openid).update({ data });
  return ok({ user: { ...user, ...data } });
}

/** 读取任意用户的头像临时链接；非云存储文件或无头像时返回空字符串 */
export async function resolveAvatar(ctx: RequestContext, payload: unknown): Promise<ReturnType<typeof ok<{ url: string }>>> {
  requireOpenid(ctx);
  const ownerId = (payload as { ownerId?: unknown } | undefined)?.ownerId;
  if (typeof ownerId !== 'string' || !/^[\w-]{1,64}$/.test(ownerId)) throw invalid('参数不正确');

  const doc = await findOne(ctx.db.collection(COLLECTIONS.users), { _id: ownerId });
  const avatarUrl = doc?.avatarUrl;
  if (typeof avatarUrl !== 'string' || !avatarUrl.startsWith('cloud://') || !avatarUrl.includes('/avatars/')) {
    return ok({ url: '' });
  }
  const urls = await getTempUrlMap(ctx.cloud, [avatarUrl]);
  return ok({ url: urls[avatarUrl] || '' });
}
