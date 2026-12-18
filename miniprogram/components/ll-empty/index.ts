Component({
  properties: {
    /** 预设的视觉类型：compass 尚未开始探索；cloud 服务不可用；search 没有搜索结果 */
    preset: { type: String, value: 'compass' },
    title: { type: String, value: '' },
    desc: { type: String, value: '' },
    /** 操作按钮文字，为空时不显示 */
    action: { type: String, value: '' },
    /** 紧凑模式：用于抽屉等小空间 */
    compact: { type: Boolean, value: false },
  },
  methods: {
    onAction(this: WechatMiniprogram.Component.TrivialInstance) {
      this.triggerEvent('action');
    },
  },
});
