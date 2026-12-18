/** 日期格式：YYYY-MM-DD（按设备本地时区） */
export function toDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const today = (): string => toDateInput(new Date());

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** “2024-05-01” → “2024 年 5 月 1 日 · 周三” */
export function formatVisitedAt(value: string, withWeekday = true): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!m) return value ?? '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  let text = `${m[1]} 年 ${Number(m[2])} 月 ${Number(m[3])} 日`;
  if (withWeekday && !Number.isNaN(d.getTime())) text += ` · ${WEEKDAYS[d.getDay()]}`;
  return text;
}

/** “2024-05-01” → “5 月 1 日” */
export function formatMonthDay(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  return m ? `${Number(m[2])} 月 ${Number(m[3])} 日` : value ?? '';
}

export const yearOf = (value: string): number => Number(value.slice(0, 4)) || 0;

/** 两个日期之间的年数跨度，用于“探索时间跨度” */
export function yearsBetween(first: string, last: string): number {
  const a = new Date(first).getTime();
  const b = new Date(last).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.round((b - a) / (365.25 * 24 * 3600 * 1000) * 10) / 10);
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** “YYYY-MM-DD” → 当地零点的时间戳；无法解析时返回 NaN */
function dayTime(value: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!m) return NaN;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
}

/** 两个日期相差的天数（b - a）；任一无法解析时返回 0 */
export function daysBetween(a: string, b: string): number {
  const x = dayTime(a);
  const y = dayTime(b);
  if (Number.isNaN(x) || Number.isNaN(y)) return 0;
  return Math.round((y - x) / 86400000);
}

/** 在 YYYY-MM-DD 上加若干天，返回新的 YYYY-MM-DD（用于时光机滑杆换算日期） */
export function addDays(value: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!m) return value ?? '';
  // 按日期分量做加减，跨夏令时也不会偏移一天
  return toDateInput(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
}
