/**
 * 云函数：geo —— 腾讯位置服务 WebService 的服务端代理。
 * 密钥通过云函数环境变量 TENCENT_LBS_KEY / TENCENT_LBS_SK 配置，不下发到客户端。
 */
import type { ActionMap, CloudRuntime } from '../../shared/server/runtime';

const runtime = require('./shared/server/runtime') as typeof import('../../shared/server/runtime');
const response = require('./shared/server/response') as typeof import('../../shared/server/response');
const lbs = require('./shared/server/tencent-lbs') as typeof import('../../shared/server/tencent-lbs');

type LbsClient = ReturnType<typeof lbs.createLbsClient>;

function requireClient(): LbsClient {
  const config = lbs.lbsConfigFromEnv();
  if (!config) throw response.notConfigured('尚未配置位置服务密钥');
  return lbs.createLbsClient(config);
}

function asRecord(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw response.invalid('请求参数不正确');
  return payload as Record<string, unknown>;
}

export const actions: ActionMap = {
  search: async (_ctx, payload) => {
    const input = asRecord(payload);
    return response.ok(await requireClient().search(input.keyword, input.near));
  },
  regeocode: async (_ctx, payload) => {
    const input = asRecord(payload);
    return response.ok(await requireClient().regeocode(input.lng, input.lat));
  },
};

export function createHandler(cloud: CloudRuntime) {
  return runtime.createHandler(cloud, actions);
}

let handler: ReturnType<typeof createHandler> | null = null;

export async function main(event: unknown, context?: unknown): Promise<unknown> {
  if (!handler) handler = createHandler(runtime.loadRuntime());
  return handler(event);
}
