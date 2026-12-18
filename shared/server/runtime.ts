/**
 * 云函数运行时抽象。
 *
 * 每个云函数的入口都是 createHandler(cloud, actions)，其中 cloud 只依赖 wx-server-sdk 的极小子集
 * （见 CloudRuntime）。生产环境由 loadRuntime() 注入真实的 wx-server-sdk；
 * 测试注入一个语义一致的内存假实现（tests/helpers/fake-cloud.ts），
 * 这样测试运行的就是编译后的真实函数代码。
 */
import type { ApiResult } from '../types';
import { ApiError, DEFAULT_MESSAGES, fail, isApiError, unauthorized } from './response';

export interface DbLogger {
  log(obj: Record<string, unknown>): void;
  info(obj: Record<string, unknown>): void;
  warn(obj: Record<string, unknown>): void;
  error(obj: Record<string, unknown>): void;
}

export interface DbCommandLike {
  eq(v: unknown): DbCommandLike;
  neq(v: unknown): DbCommandLike;
  gt(v: unknown): DbCommandLike;
  gte(v: unknown): DbCommandLike;
  lt(v: unknown): DbCommandLike;
  lte(v: unknown): DbCommandLike;
  in(v: unknown[]): DbCommandLike;
  and(...expressions: unknown[]): DbCommandLike;
  or(...expressions: unknown[]): DbCommandLike;
}

export interface DbQueryLike {
  where(condition: Record<string, unknown>): DbQueryLike;
  orderBy(field: string, order: 'asc' | 'desc'): DbQueryLike;
  skip(n: number): DbQueryLike;
  limit(n: number): DbQueryLike;
  get(): Promise<{ data: any[]; errMsg?: string }>;
  count(): Promise<{ total: number; errMsg?: string }>;
  update(options: { data: Record<string, unknown> }): Promise<{ stats: { updated: number }; errMsg?: string }>;
  remove(): Promise<{ stats: { removed: number }; errMsg?: string }>;
}

export interface DbDocLike {
  get(): Promise<{ data: any; errMsg?: string }>;
  set(options: { data: Record<string, unknown> }): Promise<{ _id: string | number; stats: { updated: number; created: number }; errMsg?: string }>;
  update(options: { data: Record<string, unknown> }): Promise<{ stats: { updated: number }; errMsg?: string }>;
  remove(): Promise<{ stats: { removed: number }; errMsg?: string }>;
}

export interface DbCollectionLike extends DbQueryLike {
  doc(id: string | number): DbDocLike;
  add(options: { data: Record<string, unknown> }): Promise<{ _id: string | number; errMsg?: string }>;
}

export interface DbLike {
  collection(name: string): DbCollectionLike;
  command: DbCommandLike;
  RegExp(options: { regexp: string; options?: string }): unknown;
}

export interface WxContextLike {
  OPENID?: string;
  ENV?: string;
  APPID?: string;
  [key: string]: unknown;
}

export interface CloudRuntime {
  DYNAMIC_CURRENT_ENV: symbol;
  init(config: { env: symbol | string }): void;
  getWXContext(): WxContextLike;
  database(): DbLike;
  getTempFileURL(options: {
    fileList: Array<string | { fileID: string; maxAge?: number }>;
  }): Promise<{ fileList: Array<{ fileID: string; tempFileURL: string; maxAge: number; status: number; errMsg: string }>; errMsg?: string }>;
  deleteFile(options: { fileList: string[] }): Promise<{ fileList: Array<{ fileID: string; status: number; errMsg: string }>; errMsg?: string }>;
  logger(): DbLogger;
}

/** 每次调用解析出的上下文：身份与环境完全来自云端，绝不信任客户端传入的 ownerId */
export interface RequestContext {
  cloud: CloudRuntime;
  db: DbLike;
  openid: string | undefined;
  envId: string | undefined;
  log: DbLogger;
}

export type ActionHandler = (ctx: RequestContext, payload: unknown) => Promise<ApiResult<unknown>>;
export type ActionMap = Record<string, ActionHandler>;

const quietLogger: DbLogger = {
  log: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export function currentEnvId(cloud: CloudRuntime): string | undefined {
  let fromContext: string | undefined;
  try {
    fromContext = cloud.getWXContext()?.ENV;
  } catch {
    fromContext = undefined;
  }
  // wx-server-sdk 内部即以 TCB_ENV / SCF_NAMESPACE 填充 ENV；这里再做一次兜底。
  return fromContext || process.env.TCB_ENV || process.env.SCF_NAMESPACE || undefined;
}

/**
 * 创建统一的入口处理器：解析 action / 身份 / 环境，并把异常映射为 ApiResult。
 */
export function createHandler(cloud: CloudRuntime, actions: ActionMap) {
  cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
  const log = safeLogger(cloud);

  return async function handler(event: unknown): Promise<ApiResult<unknown>> {
    const action = readAction(event);
    try {
      if (!action) throw new ApiError('INVALID', DEFAULT_MESSAGES.INVALID);
      const run = actions[action];
      if (!run) throw new ApiError('INVALID', `不支持的操作：${action}`);
      const wx = safeWxContext(cloud);
      const ctx: RequestContext = {
        cloud,
        db: cloud.database(),
        openid: typeof wx.OPENID === 'string' && wx.OPENID ? wx.OPENID : undefined,
        envId: currentEnvId(cloud),
        log,
      };
      const payload = (event as { payload?: unknown }).payload;
      return await run(ctx, payload);
    } catch (e) {
      if (isApiError(e)) {
        if (e.code === 'INTERNAL') log.error({ action, code: e.code, message: e.message });
        return fail(e.code, e.message);
      }
      // 未预期异常：只记录在服务端日志，对外返回通用提示，不泄露内部信息
      const err = e as { message?: unknown; stack?: unknown; errCode?: unknown } | undefined;
      log.error({
        action,
        code: 'INTERNAL',
        message: typeof err?.message === 'string' ? err.message : String(e),
        errCode: err?.errCode,
        stack: typeof err?.stack === 'string' ? err.stack : undefined,
      });
      return fail('INTERNAL', DEFAULT_MESSAGES.INTERNAL);
    }
  };
}

function readAction(event: unknown): string | undefined {
  if (!event || typeof event !== 'object') return undefined;
  const action = (event as { action?: unknown }).action;
  return typeof action === 'string' ? action : undefined;
}

function safeWxContext(cloud: CloudRuntime): WxContextLike {
  try {
    const wx = cloud.getWXContext();
    return wx && typeof wx === 'object' ? wx : {};
  } catch {
    return {};
  }
}

function safeLogger(cloud: CloudRuntime): DbLogger {
  try {
    const logger = cloud.logger();
    if (logger && typeof logger.error === 'function') return logger;
  } catch {
    /* 使用静默日志 */
  }
  return quietLogger;
}

/** 延迟加载真实的 wx-server-sdk（仅在云函数进程内执行） */
export function loadRuntime(): CloudRuntime {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const cloud = require('wx-server-sdk');
  return cloud as unknown as CloudRuntime;
}

export function requireOpenid(ctx: RequestContext): string {
  if (!ctx.openid) throw unauthorized();
  return ctx.openid;
}
