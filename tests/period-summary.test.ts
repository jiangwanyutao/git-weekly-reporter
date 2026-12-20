import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLongestConsecutiveWeeks,
  computePeriodReportData,
  computeProjectRanking,
  extractWeeklyReportItems,
  formatReportDisplayTitle,
  getAvailableSummaryPeriods,
  getEmptyPeriodMessage,
  getPeriodDateRange,
  getPeriodTitle,
  getReportKind,
  inferPeriodFromReport,
  isWeeklyReport,
  parsePeriodSummaryContent,
  PERIOD_REQUIRED_SECTIONS,
  PeriodSourceMissingError,
  prepareSummaryInput,
  resolvePeriodSourceReports,
  selectPeriodWeeklyReports,
} from '../src/lib/period-summary.ts';
import { buildYearWeeklyOverview } from '../src/lib/weekly-overview.ts';
import { filterAgentHistoryReports } from '../src/lib/agent/history-filter.ts';
import { parseAgentPlan, PlanValidationError } from '../src/lib/agent/planner.ts';
import {
  MONTHLY_SUMMARY_TEMPLATE_ID,
  PROMPT_TEMPLATES,
  YEARLY_SUMMARY_TEMPLATE_ID,
} from '../src/store/prompt-templates.ts';
import type { Report } from '../src/types/index.ts';

function makeReport(overrides: Partial<Report> & { id: string }): Report {
  return {
    createdAt: new Date(2026, 11, 18, 10, 0, 0).getTime(),
    dateRange: { start: '2026-12-14', end: '2026-12-18' },
    content: '**【测试项目】**\n1. **功能上线：** 完成交付。',
    status: 'generated',
    projects: ['测试项目'],
    totalCommits: 10,
    ...overrides,
  };
}

test('period-summary: 月份/年份筛选（含跨月周按归属日期）、同周去重、排除总结与非 generated', () => {
  const rCrossMonth = makeReport({
    id: 'w-nov-cross',
    // 跨月周：11-30 至 12-04，归属日期（dateRange.start）在 11 月
    dateRange: { start: '2026-11-30', end: '2026-12-04' },
    createdAt: new Date(2026, 11, 4, 18, 0, 0).getTime(),
  });
  const rDecOld = makeReport({
    id: 'w-dec-old',
    dateRange: { start: '2026-12-14', end: '2026-12-18' },
    createdAt: new Date(2026, 11, 18, 9, 0, 0).getTime(),
    totalCommits: 20,
  });
  const rDecNew = makeReport({
    id: 'w-dec-new',
    // 同周（2026-12-15 周二，与 12-14 同一周一），createdAt 更新，应胜出
    dateRange: { start: '2026-12-15', end: '2026-12-18' },
    createdAt: new Date(2026, 11, 18, 19, 0, 0).getTime(),
    totalCommits: 25,
  });
  const rDecOtherWeek = makeReport({
    id: 'w-dec-w1',
    dateRange: { start: '2026-12-07', end: '2026-12-11' },
    createdAt: new Date(2026, 11, 11, 18, 0, 0).getTime(),
  });
  const rDraft = makeReport({
    id: 'w-draft',
    status: 'draft',
    dateRange: { start: '2026-12-21', end: '2026-12-25' },
  });
  const rMonthly = makeReport({
    id: 'm-dec',
    kind: 'monthly',
    dateRange: { start: '2026-12-01', end: '2026-12-31' },
  });
  const rYearly = makeReport({
    id: 'y-2026',
    kind: 'yearly',
    dateRange: { start: '2026-01-01', end: '2026-12-31' },
  });

  const all = [rCrossMonth, rDecOld, rDecNew, rDecOtherWeek, rDraft, rMonthly, rYearly];

  // 11 月：包含跨月周（start=11-30），排除 12 月
  const nov = selectPeriodWeeklyReports(all, { kind: 'monthly', year: 2026, month: 11 });
  assert.deepEqual(nov.map((r) => r.id), ['w-nov-cross']);

  // 12 月：按周升序（12-07 在前、12-14 最新版在后），排除 draft/monthly/yearly 与旧版同周
  const dec = selectPeriodWeeklyReports(all, { kind: 'monthly', year: 2026, month: 12 });
  assert.deepEqual(dec.map((r) => r.id), ['w-dec-w1', 'w-dec-new']);

  // 2026 全年：去重后共 3 周
  const y2026 = selectPeriodWeeklyReports(all, { kind: 'yearly', year: 2026 });
  assert.deepEqual(y2026.map((r) => r.id), ['w-nov-cross', 'w-dec-w1', 'w-dec-new']);

  // 空范围
  assert.deepEqual(selectPeriodWeeklyReports(all, { kind: 'monthly', year: 2026, month: 1 }), []);
  assert.deepEqual(selectPeriodWeeklyReports(all, { kind: 'yearly', year: 2024 }), []);
  assert.equal(getEmptyPeriodMessage({ kind: 'monthly', year: 2026, month: 1 }), '这个月还没有周报');
  assert.equal(getEmptyPeriodMessage({ kind: 'yearly', year: 2024 }), '这一年还没有周报');

  // 可用月份/年份统计只统计有周报的周期
  const avail = getAvailableSummaryPeriods(all);
  assert.deepEqual(avail.months.map((m) => `${m.key}:${m.weekCount}`), ['2026-12:2', '2026-11:1']);
  assert.deepEqual(avail.years.map((y) => `${y.year}:${y.weekCount}`), ['2026:3']);

  // 周活跃热力图只统计 weekly，排除 monthly/yearly
  const heatmap = buildYearWeeklyOverview(all, 2026, new Date(2026, 11, 18));
  assert.equal(heatmap.totalReportsAll, 5); // 仅 5 份 weekly（不含 m-dec、y-2026）
  assert.equal(heatmap.coveredWeeks, 4);

  // kind 缺省兼容与历史筛选
  assert.equal(getReportKind(rDecNew), 'weekly');
  assert.equal(isWeeklyReport(rDecNew), true);
  assert.equal(isWeeklyReport(rMonthly), false);
  assert.equal(getReportKind(rMonthly), 'monthly');
  assert.equal(getReportKind(rYearly), 'yearly');
  assert.equal(formatReportDisplayTitle(rMonthly), '月度总结 · 2026 年 12 月');
  assert.equal(formatReportDisplayTitle(rYearly), '年度总结 · 2026 年');
  assert.deepEqual(getPeriodDateRange({ kind: 'monthly', year: 2026, month: 2 }), {
    start: '2026-02-01',
    end: '2026-02-28',
  });
  assert.equal(getPeriodTitle({ kind: 'monthly', year: 2026, month: 12 }), '月度总结 · 2026 年 12 月');

  // 历史按类型筛选
  const now = new Date(2026, 11, 18);
  assert.deepEqual(
    filterAgentHistoryReports(all, '', 'all', now, 'monthly').map((r) => r.id),
    ['m-dec'],
  );
  assert.deepEqual(
    filterAgentHistoryReports(all, '', 'all', now, 'yearly').map((r) => r.id),
    ['y-2026'],
  );
  assert.equal(filterAgentHistoryReports(all, '', 'all', now, 'weekly').length, 5);
});

test('period-summary: 年度周报总长度超限时先按月压缩再汇总，内置模板存在', async () => {
  const longBody = '1. **重点交付：** 完成大版本架构升级与核心链路稳定性治理。'.repeat(20);
  const reports: Report[] = [
    makeReport({ id: 'm3-1', dateRange: { start: '2026-03-16', end: '2026-03-20' }, content: longBody }),
    makeReport({ id: 'm3-2', dateRange: { start: '2026-03-23', end: '2026-03-27' }, content: longBody }),
    makeReport({ id: 'm6-1', dateRange: { start: '2026-06-08', end: '2026-06-12' }, content: longBody }),
    makeReport({ id: 'm12-1', dateRange: { start: '2026-12-14', end: '2026-12-18' }, content: longBody }),
  ];

  const compressedMonths: string[] = [];
  const prepared = await prepareSummaryInput(reports, { kind: 'yearly', year: 2026 }, {
    maxInputChars: 500,
    compressMonth: async (year, month, monthReports) => {
      compressedMonths.push(`${year}-${month}:${monthReports.length}`);
      return `${month}月核心要点（${monthReports.length}周）`;
    },
  });

  assert.equal(prepared.compressedByMonth, true);
  assert.equal(prepared.compressedMonthCount, 3);
  assert.deepEqual(compressedMonths, ['2026-3:2', '2026-6:1', '2026-12:1']);
  assert.ok(prepared.inputText.includes('2026 年 3 月'));
  assert.ok(prepared.inputText.includes('3月核心要点（2周）'));
  assert.ok(prepared.inputText.includes('12月核心要点（1周）'));

  // 未超限时不做压缩
  const direct = await prepareSummaryInput(reports, { kind: 'yearly', year: 2026 }, {
    maxInputChars: 100_000,
    compressMonth: async () => {
      throw new Error('不应触发按月压缩');
    },
  });
  assert.equal(direct.compressedByMonth, false);

  // 两份内置总结模板存在且包含占位变量
  const monthlyTpl = PROMPT_TEMPLATES.find((t) => t.id === MONTHLY_SUMMARY_TEMPLATE_ID);
  const yearlyTpl = PROMPT_TEMPLATES.find((t) => t.id === YEARLY_SUMMARY_TEMPLATE_ID);
  assert.ok(monthlyTpl && monthlyTpl.content.includes('{{commits}}'));
  assert.ok(yearlyTpl && yearlyTpl.content.includes('{{commits}}'));
});

test('planner: 正确解析与校验 summarize_period 月度与年度动作', () => {
  const monthlyPlan = parseAgentPlan(
    JSON.stringify({
      summary: '生成 11 月月度总结',
      steps: [{ action: 'summarize_period', title: '生成 2026 年 11 月总结', period: 'monthly', year: 2026, month: 11 }],
    }),
  );
  assert.equal(monthlyPlan.steps.length, 1);
  assert.deepEqual(monthlyPlan.steps[0], {
    action: 'summarize_period',
    title: '生成 2026 年 11 月总结',
    period: 'monthly',
    year: 2026,
    month: 11,
  });

  const yearlyPlan = parseAgentPlan(
    JSON.stringify({
      summary: '生成今年年度总结',
      steps: [{ action: 'summarize_period', period: 'yearly', year: 2026 }],
    }),
  );
  assert.deepEqual(yearlyPlan.steps[0], {
    action: 'summarize_period',
    title: undefined,
    period: 'yearly',
    year: 2026,
  });

  // 月度缺少 month 应抛出校验错误
  assert.throws(
    () =>
      parseAgentPlan(
        JSON.stringify({
          summary: '非法月度总结',
          steps: [{ action: 'summarize_period', period: 'monthly', year: 2026 }],
        }),
      ),
    PlanValidationError,
  );
});

test('period-summary: 内置月度/年度模板包含固定 4 段二级标题，parsePeriodSummaryContent 区分新旧格式', () => {
  const monthlyTpl = PROMPT_TEMPLATES.find((t) => t.id === MONTHLY_SUMMARY_TEMPLATE_ID);
  const yearlyTpl = PROMPT_TEMPLATES.find((t) => t.id === YEARLY_SUMMARY_TEMPLATE_ID);
  assert.ok(monthlyTpl && yearlyTpl);
  for (const heading of PERIOD_REQUIRED_SECTIONS) {
    assert.ok(monthlyTpl.content.includes(`## ${heading}`), `月度模板缺少 ## ${heading}`);
    assert.ok(yearlyTpl.content.includes(`## ${heading}`), `年度模板缺少 ## ${heading}`);
  }

  const structuredContent = [
    '## 关键词',
    '**关键词：** 稳健交付',
    '**解读：** 全年围绕核心平台持续演进，节奏稳定且质量可控。',
    '',
    '## 高光时刻',
    '1. **智能周报桌面端上线：** 完整落地本地采集、流式生成与历史管理全链路。',
    '2. **多模型协议统一：** 兼容 OpenAI 与 Anthropic 多种模型接口并补齐自动化测试。',
    '',
    '## 下阶段重点',
    '1. **深化数据分析：** 引入更多周期维度可视化与导出能力。',
    '2. **稳定性收口：** 补齐端到端自动化回归。',
    '',
    '## 正文',
    '**年度概况：**',
    '全年交付稳定。',
  ].join('\n');

  const parsedNew = parsePeriodSummaryContent(structuredContent);
  assert.equal(parsedNew.isLegacyFormat, false);
  assert.deepEqual(parsedNew.missingSections, []);
  assert.equal(parsedNew.keyword, '稳健交付');
  assert.equal(parsedNew.keywordExplanation, '全年围绕核心平台持续演进，节奏稳定且质量可控。');
  assert.equal(parsedNew.highlights.length, 2);
  assert.equal(parsedNew.highlights[0].title, '智能周报桌面端上线');
  assert.equal(parsedNew.highlights[0].copyText, '智能周报桌面端上线：完整落地本地采集、流式生成与历史管理全链路。');
  assert.equal(parsedNew.nextStageItems.length, 2);
  assert.ok(parsedNew.bodyMarkdown.includes('年度概况'));

  // 旧格式总结（没有 ## 四段标题）应准确识别为 isLegacyFormat = true
  const legacyContent = '**年度概况：**\n全年完成多个项目。\n\n**主要成果（按项目）：**\n**【项目A】**\n1. **上线：** 完成交付。';
  const parsedLegacy = parsePeriodSummaryContent(legacyContent);
  assert.equal(parsedLegacy.isLegacyFormat, true);
  assert.equal(parsedLegacy.missingSections.length, 4);
  assert.ok(parsedLegacy.bodyMarkdown.includes('全年完成多个项目'));
});

test('period-summary: 兼容数字编号与旧版星号列表条目解析，sourceReportIds 缺失直接抛错', () => {
  const mixedWeekly = [
    '**周报周期：** 2026-03-02 至 2026-03-06',
    '',
    '**【项目A】**',
    '*   **能力建设：** 完成基础引擎升级。',
    '    * 附带子说明不应计为独立顶层条目',
    '*   **界面优化：** 调整列表布局。',
    '',
    '**【项目B】**',
    '1. **接口治理：** 补齐错误码与重试逻辑。',
    '',
    '**下周工作简单说明：** 继续收口项目A',
    '1. 这条属于下周计划不应计入本周条目',
    '> **总工时：** 40',
  ].join('\n');

  const items = extractWeeklyReportItems(mixedWeekly);
  assert.equal(items.length, 3);
  assert.equal(items[0].title, '能力建设');
  assert.equal(items[2].title, '接口治理');

  const w1 = makeReport({ id: 'w-1' });
  const summaryMissing = makeReport({
    id: 'm-missing',
    kind: 'monthly',
    dateRange: { start: '2026-12-01', end: '2026-12-31' },
    sourceReportIds: ['w-1', 'w-not-exist'],
  });
  assert.throws(
    () => resolvePeriodSourceReports(summaryMissing, [w1, summaryMissing]),
    (err: unknown) =>
      err instanceof PeriodSourceMissingError && err.missingIds.includes('w-not-exist'),
  );

  const summaryNoIds = makeReport({
    id: 'm-empty-ids',
    kind: 'monthly',
    dateRange: { start: '2026-12-01', end: '2026-12-31' },
    sourceReportIds: [],
  });
  assert.throws(
    () => resolvePeriodSourceReports(summaryNoIds, [w1, summaryNoIds]),
    PeriodSourceMissingError,
  );
});

test('period-summary: computePeriodReportData 精确计算年度与月度全部报告页指标', () => {
  const w1 = makeReport({
    id: 'w-2026-01',
    dateRange: { start: '2026-01-05', end: '2026-01-09' },
    projects: ['Alpha'],
    totalCommits: 40,
    content: '**【Alpha】**\n1. **启动：** 搭建核心框架。\n2. **登录：** 接入认证流程。',
  });
  const w2 = makeReport({
    id: 'w-2026-02',
    dateRange: { start: '2026-01-12', end: '2026-01-16' },
    projects: ['Alpha', 'Beta'],
    totalCommits: 90,
    content: [
      '**【Alpha】**',
      '1. **核心模块：** 完成工作流引擎。',
      '2. **权限控制：** 完成角色隔离。',
      '**【Beta】**',
      '1. **数据面板：** 上线首版看板。',
    ].join('\n'),
  });
  const w3 = makeReport({
    id: 'w-2026-03',
    dateRange: { start: '2026-01-19', end: '2026-01-23' },
    projects: ['Beta'],
    totalCommits: 30,
    content: '**【Beta】**\n1. **导出：** 支持报表导出。',
  });
  const w4 = makeReport({
    id: 'w-2026-05',
    dateRange: { start: '2026-05-11', end: '2026-05-15' },
    projects: ['Gamma'],
    totalCommits: 120,
    content: [
      '**【Gamma】**',
      '1. **架构升级：** 完成引擎迁移。',
      '2. **性能优化：** 首屏耗时减半。',
      '3. **监控补齐：** 接入全链路告警。',
      '4. **文档沉淀：** 输出运维手册。',
    ].join('\n'),
  });

  const yearlyReport = makeReport({
    id: 'y-2026-new',
    kind: 'yearly',
    dateRange: { start: '2026-01-01', end: '2026-12-31' },
    sourceReportIds: [w1.id, w2.id, w3.id, w4.id],
    content: [
      '## 关键词',
      '**关键词：** 突破',
      '**解读：** 三个核心项目齐头并进。',
      '## 高光时刻',
      '1. **Gamma 升级：** 完成全链路架构迁移。',
      '## 下阶段重点',
      '1. **持续演进：** 推进自动化回归。',
      '## 正文',
      '全年工作回顾。',
    ].join('\n'),
  });

  const all = [w1, w2, w3, w4, yearlyReport];
  const data = computePeriodReportData(yearlyReport, all, '江晚正愁余');

  assert.equal(data.cover.title, '2026 年度总结');
  assert.equal(data.cover.authorName, '江晚正愁余');
  assert.equal(data.totals.totalCommits, 280);
  assert.equal(data.totals.weekCount, 4);
  assert.equal(data.totals.projectCount, 3);
  assert.equal(data.totals.workItemCount, 10);
  assert.equal(data.busiestWeek.reportId, 'w-2026-05');
  assert.equal(data.busiestWeek.commits, 120);
  assert.equal(data.busiestWeek.topItems.length, 3);
  assert.equal(data.rhythm.mode, 'yearly');
  assert.equal(data.rhythm.bars.length, 12);
  assert.equal(data.rhythm.peakLabel, '1月'); // 1月 40+90+30=160 > 5月 120
  assert.equal(data.rhythm.peakCommits, 160);
  assert.equal(data.rhythm.longestStreakWeeks, 3);
  assert.equal(computeLongestConsecutiveWeeks([w1, w2, w3, w4]), 3);

  // 项目排行：w2 中 Alpha 2 条、Beta 1 条，90 按 2:1 分摊 -> Alpha +60, Beta +30
  // 总计：Gamma 120 (1周), Alpha 100 (2周), Beta 60 (2周)，总和 280 守恒
  const ranking = computeProjectRanking([w1, w2, w3, w4]);
  assert.deepEqual(
    ranking.map((p) => `${p.name}:${p.commits}:${p.weeksAppeared}`),
    ['Gamma:120:1', 'Alpha:100:2', 'Beta:60:2'],
  );
  assert.equal(
    ranking.reduce((sum, p) => sum + p.commits, 0),
    280,
  );
  assert.deepEqual(inferPeriodFromReport(yearlyReport), { kind: 'yearly', year: 2026 });

  // 月度报告校验
  const monthlyReport = makeReport({
    id: 'm-2026-01',
    kind: 'monthly',
    dateRange: { start: '2026-01-01', end: '2026-01-31' },
    sourceReportIds: [w1.id, w2.id, w3.id],
    content: yearlyReport.content,
  });
  const mData = computePeriodReportData(monthlyReport, [...all, monthlyReport], '江晚正愁余');
  assert.equal(mData.cover.title, '2026 年 1 月 · 月度总结');
  assert.equal(mData.rhythm.mode, 'monthly');
  assert.equal(mData.rhythm.bars.length, 3);
  assert.equal(mData.rhythm.peakLabel, '第 2 周');
  assert.equal(mData.rhythm.peakCommits, 90);
});
