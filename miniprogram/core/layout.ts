/** 屏幕布局信息：状态栏、导航栏、底部安全区 */
export interface Layout {
  statusBarHeight: number;
  /** 自定义导航栏的内容区高度 */
  navBarHeight: number;
  /** 底部安全区高度（iPhone 的 Home 指示条） */
  safeBottom: number;
  windowHeight: number;
}

export function getLayout(): Layout {
  const win = wx.getWindowInfo();
  let navBarHeight = 44;
  try {
    const rect = wx.getMenuButtonBoundingClientRect();
    if (rect && rect.height) navBarHeight = (rect.top - win.statusBarHeight) * 2 + rect.height;
  } catch (e) {
    // 部分机型取不到胶囊按钮位置，使用默认高度
  }
  const safeBottom = win.safeArea ? Math.max(0, win.windowHeight - win.safeArea.bottom) : 0;
  return { statusBarHeight: win.statusBarHeight, navBarHeight, safeBottom, windowHeight: win.windowHeight };
}
