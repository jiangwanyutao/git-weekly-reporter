import { WEEK_LABELS } from './settings-validation.ts';

// 解析 "HH:mm" 时间串；无效时抛错，避免静默回退掩盖错误
export function parseScheduleTime(time: string): { hours: number; minutes: number } {
  const match = time.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) {
    throw new Error(`自动生成时间格式无效：「${time}」，应为 HH:mm`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`自动生成时间超出范围：「${time}」`);
  }
  return { hours, minutes };
}

// 计算下一次自动生成的本地时间（对齐 settings-v2.js 的 nextRun 算法）
export function computeNextAutoGenerate(day: number, time: string, now: Date = new Date()): Date {
  if (!Number.isInteger(day) || day < 0 || day > 6) {
    throw new Error(`自动生成星期无效：${day}（应为 0-6）`);
  }
  const { hours, minutes } = parseScheduleTime(time);
  const next = new Date(now.getTime());
  next.setHours(hours, minutes, 0, 0);
  const add = (day - now.getDay() + 7) % 7;
  const daysToAdd = add === 0 && next.getTime() <= now.getTime() ? 7 : add;
  next.setDate(now.getDate() + daysToAdd);
  return next;
}

// 格式化为设计稿文案：例如 "12-18 周五 17:30"
export function formatNextAutoGenerate(day: number, time: string, now: Date = new Date()): string {
  const next = computeNextAutoGenerate(day, time, now);
  const month = next.getMonth() + 1;
  const date = String(next.getDate()).padStart(2, '0');
  const hh = String(next.getHours()).padStart(2, '0');
  const mm = String(next.getMinutes()).padStart(2, '0');
  return `${month}-${date} ${WEEK_LABELS[next.getDay()]} ${hh}:${mm}`;
}

// 生成当前分钟对应的触发槽位标识；星期或时间格式无效时直接抛错，避免静默跳过定时生成
export function getScheduleTriggerSlot(day: number, time: string, now: Date = new Date()): string | null {
  if (!Number.isInteger(day) || day < 0 || day > 6) {
    throw new Error(`自动生成星期无效：${day}（应为 0-6）`);
  }
  const parsed = parseScheduleTime(time);
  if (now.getDay() !== day) return null;
  if (now.getHours() !== parsed.hours || now.getMinutes() !== parsed.minutes) return null;
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d} ${String(parsed.hours).padStart(2, '0')}:${String(parsed.minutes).padStart(2, '0')}`;
}
