/**
 * 云函数：footprint —— 足迹的增删改查。
 * 入口约定：event = { action, payload }，返回 ApiResult。
 *
 * 运行时从 ./shared 加载（部署时 shared/ 会被复制到函数目录内），
 * 类型则直接取自源码目录，便于编译期检查。
 */
import type { ActionMap, CloudRuntime } from '../../shared/server/runtime';

const runtime = require('./shared/server/runtime') as typeof import('../../shared/server/runtime');
const service = require('./shared/server/footprint-service') as typeof import('../../shared/server/footprint-service');

export const actions: ActionMap = {
  create: service.createFootprint,
  update: service.updateFootprint,
  remove: service.removeFootprint,
  get: service.getFootprint,
  list: service.listFootprints,
};

/** 用给定的运行时（真实 wx-server-sdk 或测试假实现）创建处理函数 */
export function createHandler(cloud: CloudRuntime) {
  return runtime.createHandler(cloud, actions);
}

let handler: ReturnType<typeof createHandler> | null = null;

export async function main(event: unknown, context?: unknown): Promise<unknown> {
  if (!handler) handler = createHandler(runtime.loadRuntime());
  return handler(event);
}
