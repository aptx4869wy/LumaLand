import { hasIcon, iconMask } from '../../core/ui/icons';

Component({
  options: { virtualHost: true },
  properties: {
    /** 图标名，见 core/ui/icons.ts */
    name: { type: String, value: 'other' },
    /** 边长，逻辑像素 */
    size: { type: Number, value: 20 },
    /** 颜色，默认跟随文字颜色 */
    color: { type: String, value: '' },
  },
  data: {
    mask: '',
  },
  observers: {
    name(this: WechatMiniprogram.Component.TrivialInstance, name: string) {
      if (!hasIcon(name)) console.warn(`[ll-icon] 未定义的图标: ${name}`);
      this.setData({ mask: iconMask(name) });
    },
  },
});
