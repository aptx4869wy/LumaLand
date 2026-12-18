import { WithData } from "../../core/ui/component-types";

Component({
  options: { multipleSlots: false },
  properties: {
    /** primary 实心主按钮；secondary 浅色底；ghost 描边；danger 危险操作；text 纯文字 */
    type: { type: String, value: 'primary' },
    size: { type: String, value: 'md' },
    block: { type: Boolean, value: false },
    loading: { type: Boolean, value: false },
    disabled: { type: Boolean, value: false },
    icon: { type: String, value: '' },
    iconSize: { type: Number, value: 18 },
    /** 透传给原生 button 的 open-type（如 chooseAvatar） */
    openType: { type: String, value: '' },
    formType: { type: String, value: '' },
  },
  methods: {
    onTap(this: WithData<{ loading: boolean; disabled: boolean }>) {
      if (this.data.loading || this.data.disabled) return;
      // 使用自定义事件名 press，避免与原生 tap 冒泡重复触发
      this.triggerEvent('press');
    },
    /** 透传原生事件（如 chooseavatar） */
    onNative(this: WithData<{ loading: boolean; disabled: boolean }>, e: WechatMiniprogram.CustomEvent) {
      this.triggerEvent(e.type, e.detail);
    },
  },
});
