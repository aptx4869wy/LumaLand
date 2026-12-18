import type { DbCollectionLike } from './runtime';

export const COLLECTIONS = {
  users: 'users',
  footprints: 'footprints',
} as const;

/** 云函数端单次查询最多返回的文档数 */
export const DB_PAGE_LIMIT = 1000;

/** 分页读取时的最大页数，防止异常情况下死循环 */
const MAX_PAGES = 200;

/**
 * 按条件读取一条。使用 where().limit(1).get() 而非 doc().get()，
 * 因为 doc().get() 在文档不存在时会抛错，而这里统一得到 null。
 */
export async function findOne(
  collection: DbCollectionLike,
  where: Record<string, unknown>,
): Promise<Record<string, any> | null> {
  const res = await collection.where(where).limit(1).get();
  return (res.data && res.data[0]) || null;
}

/**
 * 读取满足条件的全部文档（自动分页，突破单次 1000 条的限制）。
 * 以 _id 升序保证分页顺序稳定。
 */
export async function findAll(
  collection: DbCollectionLike,
  where: Record<string, unknown>,
  pageSize = DB_PAGE_LIMIT,
): Promise<Array<Record<string, any>>> {
  const size = Math.max(1, Math.min(pageSize, DB_PAGE_LIMIT));
  const all: Array<Record<string, any>> = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await collection.where(where).orderBy('_id', 'asc').skip(all.length).limit(size).get();
    const data = res.data || [];
    all.push(...data);
    if (data.length < size) break;
  }
  return all;
}

/** 判断云数据库“主键冲突”错误（并发创建同一用户时出现） */
export function isDuplicateKeyError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { errMsg?: unknown; message?: unknown; errCode?: unknown; code?: unknown };
  const text = `${String(err.errMsg ?? '')} ${String(err.message ?? '')}`;
  return /duplicate|E11000|already exist/i.test(text);
}
