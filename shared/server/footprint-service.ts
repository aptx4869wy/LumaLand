import { CATEGORY_KEYS, PAGE_SIZE } from '../constants';
import type { Category, Footprint, FootprintFilter, Page } from '../types';
import { validateFootprintInput } from '../validate';
import { COLLECTIONS, findAll, findOne } from './db';
import { ApiError, invalid, joinErrors, notFound, ok } from './response';
import { requireOpenid, type RequestContext } from './runtime';
import { assertCanReadFootprint, assertOwnedFileIds, ownedPhotoIds } from './visibility';
import { deleteFilesBestEffort, getTempUrlMap } from './storage';

const MAX_PAGE_SIZE = 50;
const MAX_KEYWORD_LENGTH = 40;

type DbRecord = Record<string, any>;

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function readId(payload: unknown): string {
  const id = (payload as { _id?: unknown } | undefined)?._id;
  if (typeof id !== 'string' || !id || id.length > 128) throw invalid('缺少记录标识');
  return id;
}

/** 新增足迹：服务端校验、绑定身份、默认私密 */
export async function createFootprint(ctx: RequestContext, payload: unknown): Promise<ReturnType<typeof ok<{ item: Footprint }>>> {
  const openid = requireOpenid(ctx);
  const result = validateFootprintInput(payload);
  if (!result.valid || !result.value) throw new ApiError('INVALID', joinErrors(result.errors));

  const fileIds = result.value.photos.map((p) => p.fileId);
  assertOwnedFileIds(ctx, openid, 'footprint', fileIds);

  const now = Date.now();
  // isPublic 只在客户端明确传 true 时为真（validateFootprintInput 已按 === true 归一化）
  const data: DbRecord = { ...result.value, ownerId: openid, createdAt: now, updatedAt: now };
  const res = await ctx.db.collection(COLLECTIONS.footprints).add({ data });
  return ok({ item: { ...data, _id: String(res._id) } as Footprint });
}

/**
 * 修改足迹：整体替换用户可编辑字段。
 * 照片的归属校验在写入前完成；被移除照片的存储文件在数据库更新成功之后才删除。
 */
export async function updateFootprint(ctx: RequestContext, payload: unknown): Promise<ReturnType<typeof ok<{ item: Footprint }>>> {
  const openid = requireOpenid(ctx);
  if (!isPlainObject(payload)) throw invalid('请求参数不正确');
  const id = readId(payload);

  const result = validateFootprintInput(payload.data);
  if (!result.valid || !result.value) throw new ApiError('INVALID', joinErrors(result.errors));
  assertOwnedFileIds(ctx, openid, 'footprint', result.value.photos.map((p) => p.fileId));

  const collection = ctx.db.collection(COLLECTIONS.footprints);
  // 以 ownerId 作为查询条件：非本人的记录与不存在的记录同样返回 NOT_FOUND，不泄露存在性
  const existing = await findOne(collection, { _id: id, ownerId: openid });
  if (!existing) throw notFound();

  const now = Date.now();
  const data: DbRecord = { ...result.value, updatedAt: now };
  // 条件中再次带上 ownerId，保证即使读取后记录被转移/删除也不会写入他人数据
  await collection.where({ _id: id, ownerId: openid }).update({ data });

  const removed = removedPhotoIds(existing.photos, result.value.photos);
  if (removed.length) await deleteFilesBestEffort(ctx.cloud, removed, ctx.log);

  return ok({ item: ({ ...existing, ...data, _id: id } as unknown) as Footprint });
}

/** 删除足迹：先删文档，再删其照片文件 */
export async function removeFootprint(ctx: RequestContext, payload: unknown): Promise<ReturnType<typeof ok<Record<string, never>>>> {
  const openid = requireOpenid(ctx);
  if (!isPlainObject(payload)) throw invalid('请求参数不正确');
  const id = readId(payload);

  const collection = ctx.db.collection(COLLECTIONS.footprints);
  const existing = await findOne(collection, { _id: id, ownerId: openid });
  if (!existing) throw notFound();

  const res = await collection.where({ _id: id, ownerId: openid }).remove();
  if (!res || res.stats.removed < 1) throw notFound();

  const fileIds = ownedPhotoIds(existing, ctx.envId);
  if (fileIds.length) await deleteFilesBestEffort(ctx.cloud, fileIds, ctx.log);
  return ok({});
}

/** 读取单条：本人，或作者已公开 */
export async function getFootprint(ctx: RequestContext, payload: unknown): Promise<ReturnType<typeof ok<{ item: Footprint }>>> {
  const openid = requireOpenid(ctx);
  if (!isPlainObject(payload)) throw invalid('请求参数不正确');
  const id = readId(payload);

  const item = await findOne(ctx.db.collection(COLLECTIONS.footprints), { _id: id });
  assertCanReadFootprint(item, openid);
  return ok({ item: item as unknown as Footprint });
}

/** 本人全部足迹（供地图聚合），自动分页 */
export function loadOwnFootprints(ctx: RequestContext, openid: string): Promise<DbRecord[]> {
  return findAll(ctx.db.collection(COLLECTIONS.footprints), { ownerId: openid });
}

/** 列表：只返回调用者本人的足迹（含公开与私密），按到访日期倒序 */
export async function listFootprints(ctx: RequestContext, payload: unknown): Promise<ReturnType<typeof ok<{ page: Page<Footprint>; urls: Record<string, Record<string, string>> }>>> {
  const openid = requireOpenid(ctx);
  const input = isPlainObject(payload) ? payload : {};
  const filter = parseFilter(input.filter);
  const page = parsePositiveInt(input.page, 1, '页码不正确', 1);
  const pageSize = parsePositiveInt(input.pageSize, PAGE_SIZE, '每页条数不正确', 1, MAX_PAGE_SIZE);

  const where = buildWhere(ctx, openid, filter);
  const collection = ctx.db.collection(COLLECTIONS.footprints);
  const counted = await collection.where(where).count();
  const total = counted?.total ?? 0;

  const offset = (page - 1) * pageSize;
  const res = await collection
    .where(where)
    .orderBy('visitedAt', 'desc')
    .orderBy('createdAt', 'desc')
    .skip(offset)
    .limit(pageSize)
    .get();
  const list = (res.data || []) as unknown as Footprint[];
  // 本页记录全部属于调用者（ownerId 条件已保证），为其中的照片批量换取临时链接；
  // 单个文件失败只是省略该条，不影响整个列表。
  const urls = await resolveUrlsForOwnItems(ctx, list);
  return ok({ page: { list, total, hasMore: offset + list.length < total }, urls });
}

/**
 * 为本人记录中的照片批量生成临时链接：{ _id: { fileId: url } }。
 * 只处理属于 openid 的记录；没有照片或换取失败的记录不出现在结果中。
 */
export async function resolveUrlsForOwnItems(ctx: RequestContext, items: Footprint[]): Promise<Record<string, Record<string, string>>> {
  const own = items.filter((f) => f && f.ownerId && f.ownerId === ctx.openid);
  const fileIds = new Set<string>();
  const perItem: Array<{ id: string; ids: string[] }> = [];
  for (const item of own) {
    const ids = ownedPhotoIds(item, ctx.envId);
    ids.forEach((id) => fileIds.add(id));
    perItem.push({ id: String(item._id), ids });
  }
  if (!fileIds.size) return {};
  let map: Record<string, string> = {};
  try {
    map = await getTempUrlMap(ctx.cloud, Array.from(fileIds));
  } catch (e) {
    ctx.log.warn({ code: 'TEMP_URL_FAILED', message: (e as { message?: string })?.message });
    return {};
  }
  const urls: Record<string, Record<string, string>> = {};
  for (const { id, ids } of perItem) {
    const entries: Record<string, string> = {};
    for (const fileId of ids) if (map[fileId]) entries[fileId] = map[fileId];
    if (Object.keys(entries).length) urls[id] = urls[id] ? { ...urls[id], ...entries } : entries;
  }
  return urls;
}

/** 可供读取的足迹（photo 函数复用）：本人或已公开，否则 NOT_FOUND */
export async function loadReadableFootprint(ctx: RequestContext, openid: string, id: string): Promise<DbRecord> {
  if (typeof id !== 'string' || !id || id.length > 128) throw notFound();
  const item = await findOne(ctx.db.collection(COLLECTIONS.footprints), { _id: id });
  assertCanReadFootprint(item, openid);
  return item as DbRecord;
}

function removedPhotoIds(before: unknown, afterPhotos: { fileId: string }[]): string[] {
  const kept = new Set(afterPhotos.map((p) => p.fileId));
  const prev = Array.isArray(before) ? (before as Array<{ fileId?: unknown }>) : [];
  return prev
    .map((p) => (p && typeof p.fileId === 'string' ? p.fileId : ''))
    .filter((id) => id && !kept.has(id));
}

/** 校验并归一化列表筛选条件 */
export function parseFilter(raw: unknown): FootprintFilter {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw)) throw invalid('筛选条件不正确');
  const filter: FootprintFilter = {};

  if (raw.year !== undefined) {
    if (!Number.isInteger(raw.year) || (raw.year as number) < 1900 || (raw.year as number) > 2200) throw invalid('年份不正确');
    filter.year = raw.year as number;
  }
  if (raw.month !== undefined) {
    if (filter.year === undefined || !Number.isInteger(raw.month) || (raw.month as number) < 1 || (raw.month as number) > 12)
      throw invalid('月份不正确');
    filter.month = raw.month as number;
  }
  if (raw.provinceCode !== undefined) {
    if (!Number.isInteger(raw.provinceCode)) throw invalid('省份代码不正确');
    filter.provinceCode = raw.provinceCode as number;
  }
  if (raw.cityCode !== undefined) {
    if (!Number.isInteger(raw.cityCode)) throw invalid('城市代码不正确');
    filter.cityCode = raw.cityCode as number;
  }
  if (raw.category !== undefined) {
    if (!CATEGORY_KEYS.includes(raw.category as Category)) throw invalid('地点分类不正确');
    filter.category = raw.category as Category;
  }
  if (raw.keyword !== undefined) {
    if (typeof raw.keyword !== 'string') throw invalid('关键词不正确');
    const kw = raw.keyword.trim();
    if (kw.length > MAX_KEYWORD_LENGTH) throw invalid(`关键词最多 ${MAX_KEYWORD_LENGTH} 个字`);
    if (kw) filter.keyword = kw;
  }
  return filter;
}

function parsePositiveInt(v: unknown, fallback: number, message: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (v === undefined || v === null) return fallback;
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min) throw invalid(message);
  // 超过上限时截断而不是报错（pageSize 最大 50）
  return Math.min(n, max);
}

/** 把用户输入转为安全的正则源文本：所有正则元字符转义，用户输入不会成为任意正则 */
export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function monthRange(year: number, month?: number): [string, string] {
  const pad = (n: number) => String(n).padStart(2, '0');
  if (month) {
    const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
    return [`${year}-${pad(month)}-01`, `${next.y}-${pad(next.m)}-01`];
  }
  return [`${year}-01-01`, `${year + 1}-01-01`];
}

/** 构造查询条件：ownerId 永远是第一个条件，保证结果只包含本人的记录 */
function buildWhere(ctx: RequestContext, openid: string, filter: FootprintFilter): Record<string, unknown> {
  const _ = ctx.db.command;
  const where: Record<string, unknown> = { ownerId: openid };

  if (filter.year !== undefined) {
    const [start, end] = monthRange(filter.year, filter.month);
    // visitedAt 为 YYYY-MM-DD 字符串，按字典序比较即按日期比较
    where.visitedAt = _.gte(start).and(_.lt(end));
  }
  if (filter.provinceCode !== undefined) where['location.provinceCode'] = filter.provinceCode;
  if (filter.cityCode !== undefined) where['location.cityCode'] = filter.cityCode;
  if (filter.category !== undefined) where.category = filter.category;
  if (filter.keyword) {
    const rx = ctx.db.RegExp({ regexp: escapeRegex(filter.keyword), options: 'i' });
    // wx-server-sdk 会把放在任一键下的 or 命令提升为顶层 $or，并删除该键；
    // 这里使用中性的键名，避免与 $or 原始键冲突。
    where.keyword = _.or([{ name: rx }, { 'location.address': rx }, { tags: rx }]);
  }
  return where;
}
