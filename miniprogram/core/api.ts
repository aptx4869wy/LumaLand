import type { ApiResult, ErrorCode } from '../shared/types';

/** 接口错误类型：code 为服务端错误码，或客户端网络层错误码 */
export class ApiError extends Error {
  code: ErrorCode | 'NO_CLOUD' | 'NETWORK' | 'TIMEOUT';

  constructor(code: ApiError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

/**
 * 调用云函数。所有云函数使用统一入参 { action, payload } 与统一返回 ApiResult。
 * 失败时抛出 ApiError，页面只需处理一种异常类型。
 */
export async function call<T>(fn: string, action: string, payload?: unknown, timeoutMs = 15000): Promise<T> {
  if (!wx.cloud) throw new ApiError('NO_CLOUD', '当前微信版本不支持云开发');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res = await Promise.race([
      wx.cloud.callFunction({ name: fn, data: { action, payload: payload ?? {} } }),
      new Promise<WechatMiniprogram.IAnyObject>((_, reject) => {
        timer = setTimeout(() => reject(new ApiError('TIMEOUT', '请求超时，请重试')), timeoutMs);
      }),
    ]);
    const r = res.result as ApiResult<T> | undefined;
    if (!r || typeof r !== 'object' || !('ok' in r)) {
      throw new ApiError('INTERNAL', '服务返回了无法识别的结果');
    }
    if (!r.ok) throw new ApiError(r.code, r.message);
    return r.data;
  } catch (e) {
    if (isApiError(e)) throw e;
    const msg = String((e as { errMsg?: string })?.errMsg ?? '');
    // 未开通云开发或环境 ID 不正确时，基础库返回 -601003 等错误
    if (/cloud|env|-601/i.test(msg) && !/timeout|network/i.test(msg)) {
      throw new ApiError('NO_CLOUD', '云开发环境尚未配置');
    }
    throw new ApiError('NETWORK', '网络连接失败，请检查网络后重试');
  } finally {
    // 请求结束后必须清理超时定时器，否则成功返回后仍会留下一个悬空定时器
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 把异常转换为适合展示给用户的提示文字 */
export function errorMessage(e: unknown): string {
  if (isApiError(e)) {
    if (e.code === 'NO_CLOUD') return '云开发环境尚未配置，暂时无法同步数据';
    if (e.code === 'NETWORK') return e.message;
    if (e.code === 'TIMEOUT') return e.message;
    return e.message || '操作未完成，请重试';
  }
  return (e as Error)?.message || '操作未完成，请重试';
}

/** 是否属于“环境未就绪”的错误，用于显示配置引导而不是普通报错 */
export const isNotConfigured = (e: unknown): boolean => isApiError(e) && (e.code === 'NO_CLOUD' || e.code === 'NOT_CONFIGURED');
