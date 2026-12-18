/** 返回上一页；如果当前已是首个页面（分享、扫码直接进入），回到地图首页 */
export function back(): void {
  if (getCurrentPages().length > 1) {
    wx.navigateBack();
    return;
  }
  wx.switchTab({ url: '/pages/map/index' });
}
