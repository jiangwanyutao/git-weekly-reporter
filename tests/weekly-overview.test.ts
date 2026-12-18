import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildYearWeeklyOverview,
  computeWeekLevel,
  getAllMondaysInYear,
  getMondayOfDate,
  getReportWeekKey,
  getReportWeekYear,
  parseLocalIsoDate,
} from '../src/lib/weekly-overview.ts';
import type { Report } from '../src/types/index.ts';

function makeReport(overrides: Partial<Report> & { id: string }): Report {
  return {
    createdAt: new Date(2026, 11, 18, 10, 0, 0).getTime(),
    dateRange: { start: '2026-12-14', end: '2026-12-18' },
    content: '**【测试项目】**\n1. **功能上线：** 完成交付。',
    status: 'generated',
    totalCommits: 10,
    ...overrides,
  };
}

test('weekly-overview: 周一作为一周起点，不依赖 dayjs.startOf(week)，周日归属上一周一', () => {
  // 2026-11-08 是周日 -> 属于 2026-11-02（周一）这一周
  const sunReport = makeReport({
    id: 'r-sun',
    dateRange: { start: '2026-11-08', end: '2026-11-08' },
  });
  assert.equal(getReportWeekKey(sunReport), '2026-11-02');

  // 2026-11-09 是周一 -> 属于 2026-11-09 这一周
  const monReport = makeReport({
    id: 'r-mon',
    dateRange: { start: '2026-11-09', end: '2026-11-13' },
  });
  assert.equal(getReportWeekKey(monReport), '2026-11-09');

  // 2026-08-03（周一）与 2026-08-04（周二）归入同一周
  const dMon = parseLocalIsoDate('2026-08-03')!;
  const dTue = parseLocalIsoDate('2026-08-04')!;
  assert.equal(getMondayOfDate(dMon).getTime(), getMondayOfDate(dTue).getTime());

  // 跨年周：2026-01-01 是周四，周一为 2025-12-29，按 ISO 周历归属 2026 年第 1 周
  const newYearReport = makeReport({
    id: 'r-ny',
    dateRange: { start: '2026-01-01', end: '2026-01-02' },
  });
  assert.equal(getReportWeekKey(newYearReport), '2025-12-29');
  assert.equal(getReportWeekYear(newYearReport), 2026);
  assert.equal(getAllMondaysInYear(2026).length, 53);
  assert.equal(getAllMondaysInYear(2025).length, 52);
});

test('weekly-overview: 缺少 dateRange.start 时回退到 createdAt，且一周多份周报按时间倒序排列', () => {
  const older = makeReport({
    id: 'r-old',
    createdAt: new Date(2026, 11, 16, 9, 0, 0).getTime(),
    dateRange: { start: '', end: '' },
    totalCommits: 5,
  });
  const newer = makeReport({
    id: 'r-new',
    createdAt: new Date(2026, 11, 18, 18, 0, 0).getTime(),
    dateRange: { start: '2026-12-14', end: '2026-12-18' },
    totalCommits: 20,
  });
  const prevYear = makeReport({
    id: 'r-2025',
    createdAt: new Date(2025, 5, 10, 10, 0, 0).getTime(),
    dateRange: { start: '2025-06-09', end: '2025-06-13' },
    totalCommits: 12,
  });

  // older 虽无 dateRange.start，createdAt=2026-12-16（周三）应归入 2026-12-14 这一周
  assert.equal(getReportWeekKey(older), '2026-12-14');

  const overview2026 = buildYearWeeklyOverview([older, newer, prevYear], 2026, new Date(2026, 11, 18));
  assert.equal(overview2026.totalWeeks, 53);
  assert.equal(overview2026.coveredWeeks, 1);
  assert.equal(overview2026.yearReportCount, 2);
  assert.equal(overview2026.totalReportsAll, 3);
  assert.equal(overview2026.latestReportDate, '2026-12-18');
  assert.deepEqual(overview2026.availableYears, [2026, 2025]);

  const w = overview2026.weeks.find((item) => item.weekKey === '2026-12-14')!;
  assert.ok(w);
  assert.equal(w.reportCount, 2);
  assert.equal(w.totalCommits, 25);
  assert.deepEqual(w.reports.map((r) => r.id), ['r-new', 'r-old']);
  assert.equal(w.level, 4);

  // 12 个月分组总周数与 weeks 长度完全一致
  assert.equal(
    overview2026.months.reduce((n, m) => n + m.weeks.length, 0),
    overview2026.totalWeeks,
  );
  assert.equal(computeWeekLevel(0, 10), 0);
  assert.equal(computeWeekLevel(1, 1), 2);
  assert.equal(computeWeekLevel(1, 10), 1);
  assert.equal(computeWeekLevel(10, 10), 4);
});
