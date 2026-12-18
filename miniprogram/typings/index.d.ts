/// <reference types="miniprogram-api-typings" />

interface IAppOption {
  onLaunch?: (options: WechatMiniprogram.App.LaunchShowOption) => void;
  onShow?: (options: WechatMiniprogram.App.LaunchShowOption) => void;
  onHide?: () => void;
  onError?: (error: string) => void;
  globalData?: Record<string, unknown>;
}
