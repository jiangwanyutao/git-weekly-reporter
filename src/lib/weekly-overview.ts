import type { Report } from '@/types';

export type WeekIntensityLevel = 0 | 1 | 2 | 3 | 4;

export interface WeekBucket {
  /** 该周周一的本地日期 YYYY-MM-DD，作为唯一键 */
  weekKey: string;
  /** 本年度内第几周（1..53） */
  weekNumber: number;
  /** 周一日期 YYYY-MM-DD */
  startIso: string;
  /** 周日日期 YYYY-MM-DD */
  endIso: string;
  /** 归属月份 0..11（以该周周四所在月份为准，保证每月 4~5 周且无跨年错位） */
  month: number;
  /** 该周内所有周报（按 createdAt 倒序） */
  reports: Report[];
  reportCount: number;
  totalCommits: number;
  /** 5 档色阶（0=无周报，1~4=按该周份数相对强度分档） */
  level: WeekIntensityLevel;
}

export interface MonthWeekGroup {
  month: number; // 0..11
  label: string; // '1月'..'12月'
  weeks: WeekBucket[];
}

export interface YearWeeklyOverview {
  year: number;
  weeks: WeekBucket[];
  months: MonthWeekGroup[];
  totalWeeks: number;
  coveredWeeks: number;
  coveragePct: number;
  yearReportCount: number;
  totalReportsAll: number;
  latestReportDate: string | null;
  availableYears: number[];
}

const MONTH_LABELS = [
  '1月', '2月', '3月', '4月', '5月', '6月',
  '7月', '8月', '9月', '10月', '11月', '12月',
];

/** 严格按本地日历解析 YYYY-MM-DD，避免 new Date('YYYY-MM-DD') 的 UTC 时区偏移 */
export function parseLocalIsoDate(iso: string | undefined | null): Date | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

export function formatLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addLocalDays(d: Date, delta: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta, 12, 0, 0, 0);
}

/** 固定以周一为一周起点（不依赖 dayjs.startOf('week')），返回该日期所在周的周一 */
export function getMondayOfDate(d: Date): Date {
  const offset = (d.getDay() + 6) % 7;
  return addLocalDays(d, -offset);
}

/** 获取一周所属的 ISO 周历年份（以该周周四所在年份为准，避免跨年周重复或遗漏） */
export function getWeekYear(monday: Date): number {
  const thursday = addLocalDays(monday, 3);
  return thursday.getFullYear();
}

/** 获取单份周报的锚定日期：优先 dateRange.start，缺失或无效时回退到 createdAt */
export function getReportAnchorDate(report: Report): Date {
  const parsed = parseLocalIsoDate(report.dateRange?.start);
  if (parsed) return parsed;
  const created = new Date(report.createdAt);
  if (!Number.isNaN(created.getTime())) {
    return new Date(created.getFullYear(), created.getMonth(), created.getDate(), 12, 0, 0, 0);
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
}

/** 返回周报归属周的周一 ISO 键 YYYY-MM-DD */
export function getReportWeekKey(report: Report): string {
  return formatLocalIsoDate(getMondayOfDate(getReportAnchorDate(report)));
}

/** 返回周报归属周的周历年份 */
export function getReportWeekYear(report: Report): number {
  return getWeekYear(getMondayOfDate(getReportAnchorDate(report)));
}

/** 改编自 Mellow activity-heatmap 的 5 档色阶计算 */
export function computeWeekLevel(reportCount: number, maxReportCount: number): WeekIntensityLevel {
  if (reportCount <= 0 || maxReportCount <= 0) return 0;
  if (maxReportCount === 1) return 2;
  if (reportCount === 1) return 1;
  const ratio = reportCount / maxReportCount;
  if (ratio <= 0.4) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

/** 生成指定年份的所有周一至周日周次（52 或 53 周） */
export function getAllMondaysInYear(year: number): Date[] {
  const jan4 = new Date(year, 0, 4, 12, 0, 0, 0);
  const firstMonday = getMondayOfDate(jan4);
  const mondays: Date[] = [];
  let cursor = firstMonday;
  while (getWeekYear(cursor) === year) {
    mondays.push(cursor);
    cursor = addLocalDays(cursor, 7);
  }
  return mondays;
}

/** 构建按周查看的总览数据（周一起点、按周四定月、支持年份切换与统计指标） */
export function buildYearWeeklyOverview(
  reports: Report[],
  year: number,
  now: Date = new Date(),
): YearWeeklyOverview {
  // 周活跃热力图只统计周报（缺省 kind 按 weekly 处理），排除月度/年度总结
  const weeklyReports = reports.filter((r) => (r.kind ?? 'weekly') === 'weekly');
  const byWeekKey = new Map<string, Report[]>();
  const yearSet = new Set<number>([now.getFullYear(), year]);
  let latestCreatedAt = -1;
  let latestReportDate: string | null = null;

  for (const report of weeklyReports) {
    const anchor = getReportAnchorDate(report);
    const monday = getMondayOfDate(anchor);
    const weekKey = formatLocalIsoDate(monday);
    yearSet.add(getWeekYear(monday));

    const list = byWeekKey.get(weekKey);
    if (list) list.push(report);
    else byWeekKey.set(weekKey, [report]);

    if (report.createdAt > latestCreatedAt) {
      latestCreatedAt = report.createdAt;
      latestReportDate = formatLocalIsoDate(
        parseLocalIsoDate(report.dateRange?.end) ?? anchor,
      );
    }
  }

  for (const list of byWeekKey.values()) {
    list.sort((a, b) => b.createdAt - a.createdAt);
  }

  const mondays = getAllMondaysInYear(year);
  let maxReportCount = 0;
  for (const monday of mondays) {
    const count = byWeekKey.get(formatLocalIsoDate(monday))?.length ?? 0;
    if (count > maxReportCount) maxReportCount = count;
  }

  const weeks: WeekBucket[] = mondays.map((monday, idx) => {
    const startIso = formatLocalIsoDate(monday);
    const endIso = formatLocalIsoDate(addLocalDays(monday, 6));
    const thursday = addLocalDays(monday, 3);
    const weekReports = byWeekKey.get(startIso) ?? [];
    const totalCommits = weekReports.reduce((sum, r) => sum + (r.totalCommits ?? 0), 0);
    return {
      weekKey: startIso,
      weekNumber: idx + 1,
      startIso,
      endIso,
      month: thursday.getMonth(),
      reports: weekReports,
      reportCount: weekReports.length,
      totalCommits,
      level: computeWeekLevel(weekReports.length, maxReportCount),
    };
  });

  const months: MonthWeekGroup[] = Array.from({ length: 12 }, (_, m) => ({
    month: m,
    label: MONTH_LABELS[m],
    weeks: weeks.filter((w) => w.month === m),
  }));

  const coveredWeeks = weeks.filter((w) => w.reportCount > 0).length;
  const yearReportCount = weeks.reduce((sum, w) => sum + w.reportCount, 0);
  const coveragePct = weeks.length > 0 ? Math.round((coveredWeeks / weeks.length) * 100) : 0;
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);

  return {
    year,
    weeks,
    months,
    totalWeeks: weeks.length,
    coveredWeeks,
    coveragePct,
    yearReportCount,
    totalReportsAll: weeklyReports.length,
    latestReportDate,
    availableYears,
  };
}
