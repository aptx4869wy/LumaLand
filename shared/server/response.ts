import type { ApiResult, ErrorCode } from '../types';

/** 业务错误：携带对外的错误码；其它异常一律视为 INTERNAL */
export class ApiError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

export const ok = <T>(data: T): ApiResult<T> => ({ ok: true, data });

export const fail = (code: ErrorCode, message: string): ApiResult<never> => ({ ok: false, code, message });

/** 各错误码的默认中文提示 */
export const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  UNAUTHORIZED: '请先登录',
  FORBIDDEN: '没有权限执行此操作',
  NOT_FOUND: '记录不存在',
  INVALID: '请求参数不正确',
  NOT_CONFIGURED: '服务尚未完成配置',
  RATE_LIMITED: '操作过于频繁，请稍后再试',
  INTERNAL: '服务暂时不可用，请稍后再试',
};

export const unauthorized = (): ApiError => new ApiError('UNAUTHORIZED', DEFAULT_MESSAGES.UNAUTHORIZED);
export const notFound = (): ApiError => new ApiError('NOT_FOUND', DEFAULT_MESSAGES.NOT_FOUND);
export const invalid = (message: string): ApiError => new ApiError('INVALID', message);
export const notConfigured = (message = DEFAULT_MESSAGES.NOT_CONFIGURED): ApiError =>
  new ApiError('NOT_CONFIGURED', message);
export const internal = (message = DEFAULT_MESSAGES.INTERNAL): ApiError => new ApiError('INTERNAL', message);

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError || (!!e && typeof e === 'object' && (e as { name?: unknown }).name === 'ApiError');
}

/** 把校验错误表合并为一条提示（第一项在最前） */
export function joinErrors(errors: Record<string, string>): string {
  const list = Object.values(errors).filter(Boolean);
  return list.length ? list.join('；') : DEFAULT_MESSAGES.INVALID;
}
