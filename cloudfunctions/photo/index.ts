/**
 * 云函数：photo —— 照片上传凭证与临时链接。
 * 存储桶规则为“仅创建者可读写”，所有照片访问都经由本函数鉴权后换取临时链接。
 */
import type { ActionMap, CloudRuntime } from '../../shared/server/runtime';

const runtime = require('./shared/server/runtime') as typeof import('../../shared/server/runtime');
const service = require('./shared/server/photo-service') as typeof import('../../shared/server/photo-service');
const profile = require('./shared/server/profile-service') as typeof import('../../shared/server/profile-service');

export const actions: ActionMap = {
  prepareUpload: service.prepareUpload,
  resolve: service.resolvePhotos,
  resolveAvatar: profile.resolveAvatar,
};

export function createHandler(cloud: CloudRuntime) {
  return runtime.createHandler(cloud, actions);
}

let handler: ReturnType<typeof createHandler> | null = null;

export async function main(event: unknown, context?: unknown): Promise<unknown> {
  if (!handler) handler = createHandler(runtime.loadRuntime());
  return handler(event);
}
