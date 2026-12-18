import type { CloudRuntime, DbLogger } from './runtime';

/**
 * 批量删除云存储文件。调用方应先完成数据库更新，再调用本函数；
 * 删除失败只记录日志，不影响已完成的业务操作。
 */
export async function deleteFilesBestEffort(cloud: CloudRuntime, fileIds: string[], log: DbLogger): Promise<void> {
  const list = Array.from(new Set(fileIds.filter((id) => typeof id === 'string' && id.startsWith('cloud://'))));
  if (!list.length) return;
  // 云存储单次最多删除 50 个文件
  for (let i = 0; i < list.length; i += 50) {
    const chunk = list.slice(i, i + 50);
    try {
      const res = await cloud.deleteFile({ fileList: chunk });
      for (const f of res?.fileList || []) {
        if (f && f.status !== 0) log.warn({ code: 'STORAGE_DELETE_FAILED', fileID: f.fileID, errMsg: f.errMsg });
      }
    } catch (e) {
      log.warn({ code: 'STORAGE_DELETE_FAILED', message: (e as { message?: string })?.message });
    }
  }
}

/** 批量获取临时链接，返回 fileID → URL 的映射；失败的文件不包含在结果中 */
export async function getTempUrlMap(
  cloud: CloudRuntime,
  fileIds: string[],
  maxAge = 2 * 3600,
): Promise<Record<string, string>> {
  const list = Array.from(new Set(fileIds.filter((id) => typeof id === 'string' && id.startsWith('cloud://'))));
  const map: Record<string, string> = {};
  if (!list.length) return map;
  // 云存储单次最多处理 50 个文件
  for (let i = 0; i < list.length; i += 50) {
    const chunk = list.slice(i, i + 50);
    const res = await cloud.getTempFileURL({ fileList: chunk.map((fileID) => ({ fileID, maxAge })) });
    for (const f of res?.fileList || []) {
      if (f && f.status === 0 && typeof f.tempFileURL === 'string' && f.tempFileURL) map[f.fileID] = f.tempFileURL;
    }
  }
  return map;
}
