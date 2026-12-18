/**
 * 云函数：login —— 用户资料（首次调用 session 时自动建档）。
 * 用户文档以 OPENID 作为 _id；身份只来自云端上下文。
 */
import type { ActionMap, CloudRuntime } from '../../shared/server/runtime';

const runtime = require('./shared/server/runtime') as typeof import('../../shared/server/runtime');
const service = require('./shared/server/profile-service') as typeof import('../../shared/server/profile-service');

export const actions: ActionMap = {
  session: service.session,
  updateProfile: service.updateProfile,
};

export function createHandler(cloud: CloudRuntime) {
  return runtime.createHandler(cloud, actions);
}

let handler: ReturnType<typeof createHandler> | null = null;

export async function main(event: unknown, context?: unknown): Promise<unknown> {
  if (!handler) handler = createHandler(runtime.loadRuntime());
  return handler(event);
}
