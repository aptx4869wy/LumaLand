import { session } from './core/session';

App<IAppOption>({
  onLaunch() {
    session.init();
  },

  onShow() {
    // 从后台回到前台时，若数据超过 60 秒则刷新，保证点亮状态及时更新
    session.resume();
  },
});
