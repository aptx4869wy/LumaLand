/** 照片项：key 用于列表复用，url 为可用于显示的链接 */
import { WithData } from "../../core/ui/component-types";

export interface GridPhoto {
  key: string;
  url: string;
  /** done 已就绪；uploading 上传中；error 失败 */
  status: 'done' | 'uploading' | 'error';
  progress: number;
}

const orderActions = ['设为封面', '向左移动', '向右移动', '删除照片'];

Component({
  properties: {
    photos: { type: Array, value: [] },
    /** 是否允许添加、删除、排序 */
    editable: { type: Boolean, value: false },
    max: { type: Number, value: 9 },
    /** 是否有正在上传的照片 */
    uploading: { type: Boolean, value: false },
  },
  methods: {
    onAdd(this: WithData<{ photos: GridPhoto[]; editable: boolean }>) {
      this.triggerEvent('add');
    },

    onPhotoTap(this: WithData<{ photos: GridPhoto[]; editable: boolean }>, e: WechatMiniprogram.CustomEvent) {
      const index = Number(e.currentTarget.dataset.index);
      const photos = this.data.photos as GridPhoto[];
      if (!this.data.editable) {
        const ready = photos.filter((p) => p.status === 'done');
        wx.previewImage({
          current: photos[index].url,
          urls: ready.map((p) => p.url),
        });
        return;
      }
      wx.showActionSheet({
        itemList: orderActions,
        success: (res) => {
          if (res.tapIndex === 0) this.triggerEvent('move', { from: index, to: 0 });
          else if (res.tapIndex === 1) this.triggerEvent('move', { from: index, to: index - 1 });
          else if (res.tapIndex === 2) this.triggerEvent('move', { from: index, to: index + 1 });
          else if (res.tapIndex === 3) this.triggerEvent('remove', { index });
        },
      });
    },
  },
});
