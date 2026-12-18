/**
 * 统一图标系统。
 * 全部为 24 网格的线条图标：描边 1.75、圆头、圆角，通过 CSS mask 以单色渲染，颜色跟随文字。
 */
const PATHS: Record<string, string> = {
  // 操作
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7',
  'chevron-right': 'M9 5l7 7-7 7',
  'chevron-down': 'M5 9l7 7 7-7',
  'arrow-left': 'M19 12H5M11 6l-6 6 6 6',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.5 16.5L21 21',
  locate: 'M12 3v3M12 18v3M3 12h3M18 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  pin: 'M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10zM12 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  camera: 'M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM12 10a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  trash: 'M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6',
  edit: 'M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3zM14.5 7.5l3 3',
  refresh: 'M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4',
  filter: 'M4 6h16M7 12h10M10 18h4',
  'zoom-in': 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.5 16.5L21 21M8 11h6M11 8v6',
  'zoom-out': 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.5 16.5L21 21M8 11h6',
  more: 'M5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM19 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  share: 'M12 15V3M8 7l4-4 4 4M5 12v8h14v-8',
  list: 'M8 6h12M8 12h12M8 18h12M4 5a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM4 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM4 17a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M16.5 8.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  sort: 'M4 8h16M7 12h10M10 16h4',
  play: 'M8.5 5.8v12.4L19 12z',
  pause: 'M9 5.5v13M15 5.5v13',

  // 地图与导航
  map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  route: 'M5 19c0-5 7-4 7-7s7-2 7-7M5 17.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM19 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  compass: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3.5 2',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  me: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20c1-4 4-6 7.5-6s6.5 2 7.5 6',

  // 状态
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c-3 3-3 15 0 18M12 3c3 3 3 15 0 18',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6zM12 14v3',
  star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z',
  // 实心图标：名称以 -fill 结尾，整体填充
  'star-fill': 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z',
  calendar: 'M4 6h16v14H4zM4 10h16M8 4v4M16 4v4',
  tag: 'M4 4h7l9 9-7 7-9-9zM8.5 7.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 7.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  warning: 'M12 3l9.5 17h-19zM12 9v5M12 17.5a1 1 0 1 0 0 1 1 1 0 0 0 0-1z',
  'cloud-off': 'M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 8.5a3.5 3.5 0 0 1-.5 9.5zM4 4l16 16',

  // 地点分类
  scenic: 'M2 18L8 8l4 6.5L14.5 11 22 18zM17 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  nature: 'M5 19C5 9 11 4 20 4c0 9-5 15-15 15zM5 19c2-5 5-8 10-10',
  food: 'M4 11h16a8 8 0 0 1-16 0zM8 7c0-1 1-1 1-2M12 7c0-1 1-1 1-2M16 7c0-1 1-1 1-2',
  restaurant: 'M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10M17 3c-2 1-2.5 4-2.5 6.5 0 1.5 1 2.5 2.5 2.5V21',
  hotel: 'M3 7v13M3 15h18v5M3 12h18v3M7 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  mall: 'M5 8h14l1 13H4zM8.5 8V6.5a3.5 3.5 0 0 1 7 0V8',
  fun: 'M3 8a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2.5a1.5 1.5 0 0 0 0 3V16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2.5a1.5 1.5 0 0 0 0-3zM14 7v10',
  other: 'M12 3l9 9-9 9-9-9zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
};

export type IconName = keyof typeof PATHS;

export function iconNames(): string[] {
  return Object.keys(PATHS);
}

export function hasIcon(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(PATHS, name);
}

/** 生成可作为 CSS mask-image 的数据地址 */
export function iconMask(name: string): string {
  const d = hasIcon(name) ? PATHS[name] : PATHS.other;
  const solid = name.endsWith('-fill');
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='${solid ? '#000' : 'none'}' stroke='#000' ` +
    `stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'><path d='${d}'/></svg>`;
  // 单引号不会被 encodeURIComponent 转义，放进 url('…') 会截断，这里手动转义
  return `data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}`;
}
