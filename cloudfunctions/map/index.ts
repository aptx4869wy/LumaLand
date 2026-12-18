/**
 * 云函数：map —— 地图概览聚合，只基于调用者本人的足迹。
 */
import type { ActionMap, CloudRuntime } from '../../shared/server/runtime';

const runtime = require('./shared/server/runtime') as typeof import('../../shared/server/runtime');
const response = require('./shared/server/response') as typeof import('../../shared/server/response');
const aggregation = require('./shared/server/map-aggregation') as typeof import('../../shared/server/map-aggregation');
const service = require('./shared/server/footprint-service') as typeof import('../../shared/server/footprint-service');

export const actions: ActionMap = {
  overview: async (ctx) => {
    const openid = runtime.requireOpenid(ctx);
    const items = await service.loadOwnFootprints(ctx, openid);
    return response.ok({ overview: aggregation.computeOverview(items) });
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
