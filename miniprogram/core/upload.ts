import { call } from './api';
import type { Photo, UploadTicket } from '../shared/types';

export type UploadKind = 'footprint' | 'avatar';

const extOf = (path: string): string => {
  const m = /\.([a-zA-Z0-9]+)(\?|$)/.exec(path);
  const ext = (m?.[1] ?? 'jpg').toLowerCase();
  return ext === 'jpeg' ? 'jpg' : ext;
};

function compress(src: string): Promise<string> {
  return new Promise((resolve) => {
    wx.compressImage({
      src,
      quality: 80,
      success: (res) => resolve(res.tempFilePath),
      fail: () => resolve(src),
    });
  });
}

function imageSize(path: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    wx.getImageInfo({
      src: path,
      success: (res) => resolve({ width: res.width, height: res.height }),
      fail: () => resolve(null),
    });
  });
}

/**
 * 上传一张照片。
 * 流程：压缩 → 向云函数申请上传路径（由服务端按用户生成，防止伪造归属）→ 客户端直传云存储。
 * 照片默认仅上传者可读，他人访问需经云函数按足迹的公开状态授权。
 */
export async function uploadPhoto(
  kind: UploadKind,
  tempPath: string,
  onProgress?: (percent: number) => void
): Promise<Photo> {
  const filePath = await compress(tempPath);
  // 云函数返回 { ticket: { fileId, cloudPath } }
  const { ticket } = await call<{ ticket: UploadTicket }>('photo', 'prepareUpload', { kind, ext: extOf(filePath) });
  const fileId = await new Promise<string>((resolve, reject) => {
    const task = wx.cloud.uploadFile({
      cloudPath: ticket.cloudPath,
      filePath,
      success: (res) => resolve(res.fileID),
      fail: (e) => reject(new Error(e.errMsg?.includes('cancel') ? '上传已取消' : '照片上传失败，请重试')),
    });
    task.onProgressUpdate((res) => onProgress?.(res.progress));
  });
  const size = await imageSize(filePath);
  return { fileId, ...(size ?? {}) };
}

/** 批量上传，返回成功上传的照片；失败的那张会抛出异常并中止 */
export async function uploadPhotos(
  kind: UploadKind,
  paths: string[],
  onProgress?: (index: number, percent: number) => void
): Promise<Photo[]> {
  const out: Photo[] = [];
  for (let i = 0; i < paths.length; i++) {
    out.push(await uploadPhoto(kind, paths[i], (p) => onProgress?.(i, p)));
  }
  return out;
}
