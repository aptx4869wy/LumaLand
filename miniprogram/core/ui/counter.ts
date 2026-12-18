/**
 * 数字递增动画：用于统计数值的平滑变化。
 * 只在数值真正变化时播放，避免进入页面时从 0 开始的多余动效。
 * 返回停止函数，页面卸载时应调用以清理计时器。
 */
export function countUp(from: number, to: number, duration: number, onTick: (value: number) => void): () => void {
  if (from === to) {
    onTick(to);
    return () => undefined;
  }
  const start = Date.now();
  const timer = setInterval(() => {
    const t = Math.min(1, (Date.now() - start) / duration);
    const eased = 1 - (1 - t) ** 3;
    onTick(Math.round(from + (to - from) * eased));
    if (t >= 1) clearInterval(timer);
  }, 32);
  return () => clearInterval(timer);
}
