import { WithData } from "../../core/ui/component-types";

type SheetThis = WithData<{ state: string; peekHeight: number; drag: number; animating: boolean }>;

const DRAG_THRESHOLD = 18;
/** 甩动判定速度：像素/毫秒 */
const FLICK_VELOCITY = 0.45;

type SheetState = 'closed' | 'peek' | 'open';

/** 拖动过程中的触摸状态（同一时刻只有一个抽屉在响应拖动） */
const touch = { startY: 0, lastY: 0, lastT: 0, velocity: 0, moved: false };

/**
 * 底部抽屉，三种状态：
 *   closed 关闭；peek 只露出 peekHeight 高度的一栏；open 完全展开。
 * 在把手或标题栏上拖动可切换状态，也可通过修改 state 属性直接控制。
 */
Component({
  options: { multipleSlots: true },
  properties: {
    state: { type: String, value: 'closed' },
    title: { type: String, value: '' },
    /** peek 状态下露出的高度（不含底部安全区）；为 0 时在 open 与 closed 之间切换 */
    peekHeight: { type: Number, value: 92 },
    /** 是否显示遮罩：地图页在 peek 状态下不遮挡地图 */
    maskInPeek: { type: Boolean, value: false },
  },
  data: {
    /** 面板的基准位移（CSS 长度表达式） */
    shift: '100%',
    /** 拖动产生的位移（像素） */
    drag: 0,
    /** 拖动中关闭过渡，松手后恢复 */
    animating: true,
  },
  observers: {
    'state, peekHeight'(this: SheetThis, state: SheetState, peekHeight: number) {
      const shift = state === 'closed' ? '100%' : state === 'peek' ? `calc(100% - ${peekHeight}px)` : '0px';
      this.setData({ shift });
    },
  },
  methods: {
    onDragStart(e: WechatMiniprogram.TouchEvent) {
      const y = e.touches[0].clientY;
      touch.startY = y;
      touch.lastY = y;
      touch.lastT = Date.now();
      touch.velocity = 0;
      touch.moved = false;
      this.setData({ animating: false, drag: 0 });
    },

    onDragMove(e: WechatMiniprogram.TouchEvent) {
      const now = Date.now();
      const y = e.touches[0].clientY;
      touch.velocity = (y - touch.lastY) / Math.max(1, now - touch.lastT);
      touch.lastY = y;
      touch.lastT = now;
      const delta = y - touch.startY;
      if (Math.abs(delta) > 6) touch.moved = true;
      const state = this.data.state as SheetState;
      let d = delta;
      // 已在边界上时增加阻尼，给出“到头了”的手感
      if ((state === 'open' && delta < 0) || (state === 'closed' && delta > 0)) d = delta * 0.25;
      const next = Math.round(d);
      if (next !== this.data.drag) this.setData({ drag: next });
    },

    onDragEnd() {
      const state = this.data.state as SheetState;
      const drag = this.data.drag;
      const up = drag < -DRAG_THRESHOLD || touch.velocity < -FLICK_VELOCITY;
      const down = drag > DRAG_THRESHOLD || touch.velocity > FLICK_VELOCITY;
      let next: SheetState = state;
      if (state === 'open' && down) next = this.data.peekHeight > 0 ? 'peek' : 'closed';
      else if (state === 'peek' && up) next = 'open';
      else if (state === 'peek' && down) next = 'closed';
      this.setData({ animating: true, drag: 0 });
      if (next !== state) this.triggerEvent('change', { state: next });
    },

    onMaskTap() {
      if (this.data.state !== 'closed') this.triggerEvent('change', { state: 'closed' });
    },

    onGripTap() {
      // 拖动结束后系统仍可能补发 tap；已经拖动过就不再切换，避免“刚收起又弹开”
      if (touch.moved) {
        touch.moved = false;
        return;
      }
      const state = this.data.state as SheetState;
      const next: SheetState = state === 'open' ? 'closed' : 'open';
      this.setData({ animating: true, drag: 0 });
      this.triggerEvent('change', { state: next });
    },

    /** 阻止触摸事件穿透到下层的地图 */
    noop() {},
  },
});
