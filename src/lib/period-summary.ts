import type { AppSettings, Report, ReportKind } from '../types/index.ts';
import { getActiveProvider, streamModelText } from './glm.ts';
import {
  formatLocalIsoDate,
  getReportAnchorDate,
  getReportWeekKey,
} from './weekly-overview.ts';
import {
  MONTHLY_SUMMARY_TEMPLATE_ID,
  PROMPT_TEMPLATES,
  YEARLY_SUMMARY_TEMPLATE_ID,
} from '../store/prompt-templates.ts';

export type SummaryPeriod =
  | { kind: 'monthly'; year: number; month: number } // month: 1..12
  | { kind: 'yearly'; year: number };

export interface AvailableMonthPeriod {
  year: number;
  month: number; // 1..12
  key: string;   // YYYY-MM
  label: string; // YYYY 年 M 月
  weekCount: number;
}

export interface AvailableYearPeriod {
  year: number;
  label: string; // YYYY 年
  weekCount: number;
}

export interface PeriodSummaryResult {
  report: Report;
  sourceReports: Report[];
  compressedByMonth: boolean;
  compressedMonthCount: number;
  durationMs: number;
  reasoning: string;
}

/** 超过该字符上限时，年度总结先按月压缩成月度要点再二次汇总 */
export const DEFAULT_SUMMARY_MAX_INPUT_CHARS = 36_000;

export function getReportKind(report: Pick<Report, 'kind'>): ReportKind {
  if (report.kind === 'monthly' || report.kind === 'yearly') return report.kind;
  return 'weekly';
}

export function isWeeklyReport(report: Pick<Report, 'kind'>): boolean {
  return getReportKind(report) === 'weekly';
}

export function reportKindLabel(kind: ReportKind): string {
  if (kind === 'monthly') return '月度总结';
  if (kind === 'yearly') return '年度总结';
  return '周报';
}

export function getPeriodDateRange(period: SummaryPeriod): { start: string; end: string } {
  if (period.kind === 'monthly') {
    const mm = String(period.month).padStart(2, '0');
    const lastDay = new Date(period.year, period.month, 0).getDate();
    return {
      start: `${period.year}-${mm}-01`,
      end: `${period.year}-${mm}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  return {
    start: `${period.year}-01-01`,
    end: `${period.year}-12-31`,
  };
}

export function getPeriodTitle(period: SummaryPeriod): string {
  if (period.kind === 'monthly') {
    return `月度总结 · ${period.year} 年 ${period.month} 月`;
  }
  return `年度总结 · ${period.year} 年`;
}

export function getEmptyPeriodMessage(period: SummaryPeriod): string {
  return period.kind === 'monthly' ? '这个月还没有周报' : '这一年还没有周报';
}

/** 根据报告类型生成统一标题（用于列表与详情页抬头） */
export function formatReportDisplayTitle(report: Report): string {
  const kind = getReportKind(report);
  const start = report.dateRange?.start ?? '';
  const end = report.dateRange?.end ?? '';
  if (kind === 'monthly') {
    const m = /^(\d{4})-(\d{2})/.exec(start);
    if (m) return `月度总结 · ${Number(m[1])} 年 ${Number(m[2])} 月`;
    const anchor = getReportAnchorDate(report);
    return `月度总结 · ${anchor.getFullYear()} 年 ${anchor.getMonth() + 1} 月`;
  }
  if (kind === 'yearly') {
    const m = /^(\d{4})/.exec(start);
    if (m) return `年度总结 · ${Number(m[1])} 年`;
    return `年度总结 · ${getReportAnchorDate(report).getFullYear()} 年`;
  }
  if (start && end) {
    return `${start} 至 ${end.slice(5)}`;
  }
  return start || end || formatLocalIsoDate(getReportAnchorDate(report));
}

/**
 * 筛选指定月份/年份内的周报：
 * 1. 只取 status === 'generated' 且非月度/年度总结的周报；
 * 2. 归属月份/年份按 getReportAnchorDate（优先 dateRange.start，缺失回退 createdAt）判断；
 * 3. 同一周（getReportWeekKey）有多份时只保留 createdAt 最大的最新一份；
 * 4. 返回按周时间正序排列的结果。
 */
export function selectPeriodWeeklyReports(
  reports: Report[],
  period: SummaryPeriod,
): Report[] {
  const dedupByWeek = new Map<string, Report>();

  for (const report of reports) {
    if (report.status !== 'generated') continue;
    if (!isWeeklyReport(report)) continue;

    const anchor = getReportAnchorDate(report);
    const anchorYear = anchor.getFullYear();
    const anchorMonth = anchor.getMonth() + 1;

    if (period.kind === 'monthly') {
      if (anchorYear !== period.year || anchorMonth !== period.month) continue;
    } else {
      if (anchorYear !== period.year) continue;
    }

    const weekKey = getReportWeekKey(report);
    const existing = dedupByWeek.get(weekKey);
    if (!existing || report.createdAt > existing.createdAt) {
      dedupByWeek.set(weekKey, report);
    }
  }

  return Array.from(dedupByWeek.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, report]) => report);
}

/** 统计所有有周报的月份与年份（同周去重后计数，按时间倒序） */
export function getAvailableSummaryPeriods(reports: Report[]): {
  months: AvailableMonthPeriod[];
  years: AvailableYearPeriod[];
} {
  const monthWeeks = new Map<string, { year: number; month: number; weeks: Set<string> }>();
  const yearWeeks = new Map<number, Set<string>>();

  for (const report of reports) {
    if (report.status !== 'generated') continue;
    if (!isWeeklyReport(report)) continue;

    const anchor = getReportAnchorDate(report);
    const year = anchor.getFullYear();
    const month = anchor.getMonth() + 1;
    const weekKey = getReportWeekKey(report);

    const mKey = `${year}-${String(month).padStart(2, '0')}`;
    let mEntry = monthWeeks.get(mKey);
    if (!mEntry) {
      mEntry = { year, month, weeks: new Set() };
      monthWeeks.set(mKey, mEntry);
    }
    mEntry.weeks.add(weekKey);

    let ySet = yearWeeks.get(year);
    if (!ySet) {
      ySet = new Set();
      yearWeeks.set(year, ySet);
    }
    ySet.add(weekKey);
  }

  const months: AvailableMonthPeriod[] = Array.from(monthWeeks.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, info]) => ({
      year: info.year,
      month: info.month,
      key,
      label: `${info.year} 年 ${info.month} 月`,
      weekCount: info.weeks.size,
    }));

  const years: AvailableYearPeriod[] = Array.from(yearWeeks.entries())
    .sort(([a], [b]) => b - a)
    .map(([year, set]) => ({
      year,
      label: `${year} 年`,
      weekCount: set.size,
    }));

  return { months, years };
}

/** 汇总来源周报的项目列表与累计提交数 */
export function aggregatePeriodMeta(sourceReports: Report[]): {
  projects: string[];
  totalCommits: number;
  weekCount: number;
} {
  const projectSet = new Set<string>();
  let totalCommits = 0;
  for (const r of sourceReports) {
    for (const p of r.projects ?? []) {
      const trimmed = p.trim();
      if (trimmed) projectSet.add(trimmed);
    }
    if (typeof r.totalCommits === 'number' && Number.isFinite(r.totalCommits)) {
      totalCommits += r.totalCommits;
    }
  }
  return {
    projects: Array.from(projectSet),
    totalCommits,
    weekCount: sourceReports.length,
  };
}

function formatSingleWeeklyBlock(report: Report, index: number): string {
  const start = report.dateRange?.start?.slice(5) || formatLocalIsoDate(getReportAnchorDate(report)).slice(5);
  const end = report.dateRange?.end?.slice(5) || start;
  const rangeText = `${start} 至 ${end}`;
  const projectsText = report.projects?.length ? report.projects.join('、') : '未标项目';
  const commitsText = report.totalCommits !== undefined ? `${report.totalCommits} 条提交` : '提交数未记录';
  return [
    `### 第 ${index + 1} 周（${rangeText}）`,
    `涉及项目：${projectsText} | 提交数：${commitsText}`,
    '',
    report.content.trim(),
  ].join('\n');
}

/** 将筛选后的周报拼装成喂给模型的文本块 */
export function formatWeeklyReportsForSummary(
  sourceReports: Report[],
  period: SummaryPeriod,
): string {
  const meta = aggregatePeriodMeta(sourceReports);
  const periodDesc =
    period.kind === 'monthly' ? `${period.year} 年 ${period.month} 月` : `${period.year} 年`;
  const header = [
    `统计周期：${periodDesc}`,
    `有效周报份数（同周已去重）：${meta.weekCount} 周`,
    `涉及项目（${meta.projects.length} 个）：${meta.projects.join('、') || '无'}`,
    `累计提交数：${meta.totalCommits} 条`,
  ].join('\n');

  const body = sourceReports.map((r, idx) => formatSingleWeeklyBlock(r, idx)).join('\n\n---\n\n');
  return `${header}\n\n---\n\n${body}`;
}

export type MonthCompressor = (
  year: number,
  month: number,
  monthReports: Report[],
) => Promise<string>;

/**
 * 准备输入给最终汇总模型的材料：
 * - 长度未超过 maxInputChars 时直接返回完整周报文本；
 * - 年度总结超过 maxInputChars 时，先按月归组并逐月压缩成月度要点再拼接。
 */
export async function prepareSummaryInput(
  sourceReports: Report[],
  period: SummaryPeriod,
  options?: {
    maxInputChars?: number;
    compressMonth?: MonthCompressor;
    concurrency?: number;
    onCompressProgress?: (month: number, index: number, total: number) => void;
  },
): Promise<{
  inputText: string;
  compressedByMonth: boolean;
  compressedMonthCount: number;
}> {
  const maxChars = options?.maxInputChars ?? DEFAULT_SUMMARY_MAX_INPUT_CHARS;
  const direct = formatWeeklyReportsForSummary(sourceReports, period);
  if (period.kind !== 'yearly' || direct.length <= maxChars || !options?.compressMonth) {
    return {
      inputText: direct,
      compressedByMonth: false,
      compressedMonthCount: 0,
    };
  }

  // 按归属月份分组（1..12 升序）
  const byMonth = new Map<number, Report[]>();
  for (const r of sourceReports) {
    const m = getReportAnchorDate(r).getMonth() + 1;
    const list = byMonth.get(m);
    if (list) list.push(r);
    else byMonth.set(m, [r]);
  }
  const monthEntries = Array.from(byMonth.entries()).sort(([a], [b]) => a - b);
  const compressedParts: string[] = new Array(monthEntries.length);
  const workerLimit = Math.max(1, Math.min(options.concurrency ?? 1, monthEntries.length));
  let cursor = 0;
  let finished = 0;

  const worker = async () => {
    while (cursor < monthEntries.length) {
      const idx = cursor++;
      const [month, monthReports] = monthEntries[idx];
      const digest = await options.compressMonth!(period.year, month, monthReports);
      const meta = aggregatePeriodMeta(monthReports);
      compressedParts[idx] = [
        `### ${period.year} 年 ${month} 月（共 ${meta.weekCount} 周 · ${meta.totalCommits} 条提交 · 项目：${meta.projects.join('、') || '无'}）`,
        digest.trim(),
      ].join('\n');
      finished++;
      options.onCompressProgress?.(month, finished, monthEntries.length);
    }
  };
  await Promise.all(Array.from({ length: workerLimit }, () => worker()));

  const allMeta = aggregatePeriodMeta(sourceReports);
  const header = [
    `统计周期：${period.year} 年（因全年周报较长，已按 ${monthEntries.length} 个有记录月份先压缩为月度要点）`,
    `有效周报份数（同周已去重）：${allMeta.weekCount} 周`,
    `涉及项目（${allMeta.projects.length} 个）：${allMeta.projects.join('、') || '无'}`,
    `累计提交数：${allMeta.totalCommits} 条`,
  ].join('\n');

  return {
    inputText: `${header}\n\n---\n\n${compressedParts.join('\n\n---\n\n')}`,
    compressedByMonth: true,
    compressedMonthCount: monthEntries.length,
  };
}

function resolveSummaryTemplateContent(period: SummaryPeriod, settings: AppSettings): string {
  const targetId =
    period.kind === 'monthly' ? MONTHLY_SUMMARY_TEMPLATE_ID : YEARLY_SUMMARY_TEMPLATE_ID;
  const fromCustom = (settings.customTemplates ?? []).find((t) => t.id === targetId);
  if (fromCustom?.content) return fromCustom.content;
  const builtin = PROMPT_TEMPLATES.find((t) => t.id === targetId);
  if (!builtin) {
    throw new Error(`找不到内置总结模板（${targetId}）`);
  }
  return builtin.content;
}

function injectSummaryInput(template: string, inputText: string): string {
  if (template.includes('{{commits}}')) {
    return template.replace('{{commits}}', () => inputText);
  }
  if (template.includes('{{reports}}')) {
    return template.replace('{{reports}}', () => inputText);
  }
  return `${template.trim()}\n\n${inputText}`;
}

/**
 * 流式生成月度总结或年度总结（基于已保存周报，不重新拉取 Git 提交）。
 */
export async function generatePeriodSummary(params: {
  reports: Report[];
  period: SummaryPeriod;
  settings: AppSettings;
  conversationId?: string;
  maxInputChars?: number;
  signal?: AbortSignal;
  onStage?: (stageText: string) => void;
  onStream?: (chunk: string) => void;
  onReasoning?: (reasoning: string) => void;
}): Promise<PeriodSummaryResult> {
  const {
    reports,
    period,
    settings,
    conversationId,
    maxInputChars,
    signal,
    onStage,
    onStream,
    onReasoning,
  } = params;

  const sourceReports = selectPeriodWeeklyReports(reports, period);
  if (sourceReports.length === 0) {
    throw new Error(getEmptyPeriodMessage(period));
  }

  const provider = getActiveProvider(settings);
  if (!provider) {
    throw new Error('未配置任何模型提供商，请先在设置页添加');
  }

  const t0 = Date.now();
  onStage?.(`已读取 ${sourceReports.length} 份周报，准备汇总`);

  const compressMonth: MonthCompressor = async (year, month, monthReports) => {
    const monthBlock = formatWeeklyReportsForSummary(monthReports, {
      kind: 'monthly',
      year,
      month,
    });
    const compressPrompt = `请把 ${year} 年 ${month} 月的以下周报压缩成精炼的月度要点（严格控制在 300~500 字以内），按项目归纳关键成果与真实数据，只保留事实，绝不编造，不要寒暄：\n\n${monthBlock}`;
    const res = await streamModelText(settings, compressPrompt, {
      maxTokens: 8192,
      disableThinking: true,
      signal,
      mockResponse: `${year} 年 ${month} 月完成 ${monthReports.length} 周开发与交付。`,
    });
    return res.content.trim();
  };

  const prepared = await prepareSummaryInput(sourceReports, period, {
    maxInputChars,
    compressMonth,
    concurrency: 4,
    onCompressProgress: (month, idx, total) => {
      onStage?.(`周报较多，正在按月压缩要点（已完成 ${idx}/${total} · ${month} 月）`);
    },
  });

  const templateContent = resolveSummaryTemplateContent(period, settings);
  const finalPrompt = injectSummaryInput(templateContent, prepared.inputText);
  const meta = aggregatePeriodMeta(sourceReports);
  const title = getPeriodTitle(period);

  onStage?.(`正在流式生成${period.kind === 'monthly' ? '月度总结' : '年度总结'}…`);

  const mockResponse = [
    '## 关键词',
    `**关键词：** ${period.kind === 'monthly' ? '稳步推进' : '持续交付'}`,
    `**解读：** ${title}稳步完成 ${meta.weekCount} 周核心交付与多项目演进。`,
    '',
    '## 高光时刻',
    ...(meta.projects.length > 0
      ? meta.projects.slice(0, 6).map((p, idx) => `${idx + 1}. **${p} 关键进展：** 完成周期内核心功能迭代与稳定交付。`)
      : ['1. **核心任务交付：** 完成周期内既定目标与稳定性优化。']),
    '',
    '## 下阶段重点',
    '1. **深化核心能力：** 围绕高频使用场景继续打磨体验与性能。',
    '2. **持续收口优化：** 跟进未闭环事项并提升整体交付质量。',
    '',
    '## 正文',
    '',
    `**${period.kind === 'monthly' ? '月度概况' : '年度概况'}：**`,
    `${title}，共汇总 ${meta.weekCount} 周周报、涉及 ${meta.projects.length} 个项目、累计 ${meta.totalCommits} 条提交。`,
    '',
    `**主要成果（按项目）：**`,
    '',
    ...(meta.projects.length > 0
      ? meta.projects.map((p) => `**【${p}】**\n1. **阶段性推进：** 完成多周迭代与交付。`)
      : ['**【综合工作】**\n1. **阶段性推进：** 完成周期内交付。']),
  ].join('\n');

  // 汇总已写好的周报属于归纳写作，关闭多余思考可避免深度推理模型打转并显著提速
  const streamed = await streamModelText(settings, finalPrompt, {
    maxTokens: 16384,
    disableThinking: true,
    onStream,
    onReasoning,
    signal,
    mockResponse,
  });

  const finalContent = streamed.content.trim();
  if (!finalContent) {
    throw new Error('模型没有返回有效总结内容，本次不保存');
  }

  const report: Report = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    kind: period.kind,
    dateRange: getPeriodDateRange(period),
    content: finalContent,
    status: 'generated',
    projects: meta.projects,
    totalCommits: meta.totalCommits,
    templateId:
      period.kind === 'monthly' ? MONTHLY_SUMMARY_TEMPLATE_ID : YEARLY_SUMMARY_TEMPLATE_ID,
    templateName: period.kind === 'monthly' ? '月度总结' : '年度总结',
    sourceReportIds: sourceReports.map((r) => r.id),
    ...(conversationId ? { conversationId } : {}),
  };

  return {
    report,
    sourceReports,
    compressedByMonth: prepared.compressedByMonth,
    compressedMonthCount: prepared.compressedMonthCount,
    durationMs: Date.now() - t0,
    reasoning: streamed.reasoning,
  };
}

// ---------------------------------------------------------------------------
// 报告式月度 / 年度总结：结构解析 + 基于已保存周报的统计计算
// ---------------------------------------------------------------------------

export const PERIOD_REQUIRED_SECTIONS = ['关键词', '高光时刻', '下阶段重点', '正文'] as const;
export type PeriodSectionKey = (typeof PERIOD_REQUIRED_SECTIONS)[number];

export interface PeriodStructuredItem {
  title: string;
  detail: string;
  copyText: string;
}

export interface ParsedPeriodSummary {
  keyword: string;
  keywordExplanation: string;
  highlights: PeriodStructuredItem[];
  nextStageItems: PeriodStructuredItem[];
  nextStageMarkdown: string;
  bodyMarkdown: string;
  missingSections: PeriodSectionKey[];
  isLegacyFormat: boolean;
}

export class PeriodSourceMissingError extends Error {
  missingIds: string[];

  constructor(missingIds: string[], message?: string) {
    super(
      message ??
        (missingIds.length > 0
          ? `找不到来源周报（缺失 ${missingIds.length} 份）：${missingIds.join('、')}`
          : '这份总结未记录来源周报（sourceReportIds 为空），无法计算统计数据'),
    );
    this.name = 'PeriodSourceMissingError';
    this.missingIds = missingIds;
  }
}

export interface PeriodBigMetric {
  key: 'commits' | 'weeks' | 'projects' | 'items';
  label: string;
  value: number;
  unit: string;
  interpretation: string;
}

export interface PeriodBusiestWeek {
  reportId: string;
  dateRange: { start: string; end: string };
  commits: number;
  projects: string[];
  topItems: PeriodStructuredItem[];
}

export interface PeriodRhythmBar {
  key: string;
  label: string;
  subLabel?: string;
  commits: number;
  weekCount: number;
  isPeak: boolean;
}

export interface PeriodRhythmData {
  mode: 'monthly' | 'yearly';
  bars: PeriodRhythmBar[];
  peakLabel: string;
  peakCommits: number;
  longestStreakWeeks: number;
  activeUnitCount: number;
}

export interface PeriodProjectRankItem {
  name: string;
  commits: number;
  weeksAppeared: number;
  sharePercent: number;
}

export interface PeriodReportViewData {
  kind: 'monthly' | 'yearly';
  period: SummaryPeriod;
  cover: {
    title: string;
    subtitle: string;
    authorName: string;
    dateRangeText: string;
    periodRangeText: string;
  };
  metrics: PeriodBigMetric[];
  totals: {
    totalCommits: number;
    weekCount: number;
    projectCount: number;
    workItemCount: number;
  };
  busiestWeek: PeriodBusiestWeek;
  rhythm: PeriodRhythmData;
  topProjects: PeriodProjectRankItem[];
  parsed: ParsedPeriodSummary;
  sourceReports: Report[];
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitTitleAndDetail(rawItem: string): PeriodStructuredItem {
  const cleaned = stripInlineMarkdown(
    rawItem.replace(/^\s*(?:\d+[.)、]\s*|[-*•]\s+)/, '').trim(),
  );
  // 匹配「短标题：说明」或「短标题: 说明」
  const colonMatch = /^([^：:]{1,40})[：:]\s*(.+)$/.exec(cleaned);
  if (colonMatch) {
    const title = colonMatch[1].trim();
    const detail = colonMatch[2].trim();
    return {
      title,
      detail,
      copyText: `${title}：${detail}`,
    };
  }
  return {
    title: '',
    detail: cleaned,
    copyText: cleaned,
  };
}

function parseListItemsFromSection(sectionText: string): PeriodStructuredItem[] {
  const lines = sectionText.replace(/\r\n/g, '\n').split('\n');
  const rawItems: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // 顶层编号或顶层无序列表
    if (/^\d+[.)、]\s+/.test(trimmed) || /^[-*•]\s+/.test(line)) {
      rawItems.push(trimmed);
    } else if (/^\s{2,}[-*•]\s+/.test(line) && rawItems.length > 0) {
      // 缩进子条目拼入上一条
      rawItems[rawItems.length - 1] += ` ${trimmed.replace(/^[-*•]\s+/, '')}`;
    } else if (rawItems.length > 0 && !trimmed.startsWith('#') && !trimmed.startsWith('>')) {
      rawItems[rawItems.length - 1] += ` ${trimmed}`;
    }
  }

  return rawItems
    .map(splitTitleAndDetail)
    .filter((item) => item.copyText.length > 0);
}

/**
 * 解析月度/年度总结 Markdown 中的固定结构段落：
 * `## 关键词`、`## 高光时刻`、`## 下阶段重点`、`## 正文`。
 * 缺任一必填段即判定为旧格式（`isLegacyFormat = true`）。
 */
export function parsePeriodSummaryContent(content: string): ParsedPeriodSummary {
  const normalized = content.replace(/\r\n/g, '\n');
  const headingRegex = /^##\s+(关键词|高光时刻|下阶段重点|正文)[：:]?\s*$/gm;
  const matches: Array<{ key: PeriodSectionKey; start: number; bodyStart: number }> = [];

  let m: RegExpExecArray | null;
  while ((m = headingRegex.exec(normalized)) !== null) {
    matches.push({
      key: m[1] as PeriodSectionKey,
      start: m.index,
      bodyStart: m.index + m[0].length,
    });
  }

  const sectionMap = new Map<PeriodSectionKey, string>();
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].start : normalized.length;
    const rawBody = normalized.slice(cur.bodyStart, nextStart).trim();
    if (rawBody) {
      sectionMap.set(cur.key, rawBody);
    }
  }

  const missingSections: PeriodSectionKey[] = [];
  for (const key of PERIOD_REQUIRED_SECTIONS) {
    if (!sectionMap.has(key)) {
      missingSections.push(key);
    }
  }

  // 解析关键词 + 一句话说明
  let keyword = '';
  let keywordExplanation = '';
  const kwSection = sectionMap.get('关键词') ?? '';
  if (kwSection) {
    const lines = kwSection
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length > 0) {
      const firstClean = stripInlineMarkdown(lines[0]).replace(/^[-*•]\s*/, '');
      const kwPrefix = /^(?:年度|月度)?关键词[：:]\s*(.+)$/.exec(firstClean);
      if (kwPrefix) {
        const rest = kwPrefix[1].trim();
        // 支持单行「关键词：稳健 —— 说明」或两行结构
        const inlineSep = /^([^\s——\-：:]{2,12})\s*(?:——|—|-|[：:])\s*(.+)$/.exec(rest);
        if (inlineSep && lines.length === 1) {
          keyword = inlineSep[1].trim();
          keywordExplanation = inlineSep[2].trim();
        } else {
          keyword = rest;
        }
      } else {
        const boldColon = /^([^：:]{2,12})[：:]\s*(.+)$/.exec(firstClean);
        if (boldColon && lines.length === 1) {
          keyword = boldColon[1].trim();
          keywordExplanation = boldColon[2].trim();
        } else {
          keyword = firstClean;
        }
      }
      if (!keywordExplanation && lines.length > 1) {
        keywordExplanation = lines
          .slice(1)
          .map((l) =>
            stripInlineMarkdown(l)
              .replace(/^[-*•]\s*/, '')
              .replace(/^(?:解读|说明|理由|关键词解读)[：:]\s*/, ''),
          )
          .filter(Boolean)
          .join(' ');
      }
    }
  }
  keyword = keyword.replace(/^[「『"“']|[」』"”']$/g, '').trim();

  const highlights = parseListItemsFromSection(sectionMap.get('高光时刻') ?? '');
  const nextStageMarkdown = sectionMap.get('下阶段重点') ?? '';
  const nextStageItems = parseListItemsFromSection(nextStageMarkdown);
  const bodyMarkdown = sectionMap.get('正文') ?? normalized.trim();

  if (!keyword && !missingSections.includes('关键词')) {
    missingSections.push('关键词');
  }
  if (highlights.length === 0 && !missingSections.includes('高光时刻')) {
    missingSections.push('高光时刻');
  }

  return {
    keyword,
    keywordExplanation,
    highlights,
    nextStageItems,
    nextStageMarkdown,
    bodyMarkdown,
    missingSections,
    isLegacyFormat: missingSections.length > 0,
  };
}

/**
 * 从单份周报 Markdown 中提取顶层工作条目（兼容 `1. ...` 数字编号与旧版 `* ...` / `- ...` 顶层列表）。
 * 忽略周报周期、项目耗时、总工时、下周工作说明等非本周工作条目。
 */
export function extractWeeklyReportItems(content: string): PeriodStructuredItem[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const items: string[] = [];
  let inTrailingSection = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // 遇到下周计划 / 耗时统计等尾部区块时停止收集本周条目
    if (
      /^(?:>?\s*\*{0,2}|#{1,4}\s*)(?:下周工作|下周计划|本周工作耗时|项目耗时|总工时)/.test(trimmed)
    ) {
      inTrailingSection = true;
      continue;
    }
    if (inTrailingSection) continue;

    // 跳过引用行、标题、纯项目名标题
    if (trimmed.startsWith('>') || trimmed.startsWith('#')) continue;
    if (/^\*\*【[^】]+】\*\*$/.test(trimmed)) continue;

    // 匹配顶层数字编号（不缩进或最多 1 空格）或顶层无序列表（不缩进）
    const isTopNumbered = /^\s{0,1}\d+[.)、]\s+/.test(line);
    const isTopBullet = /^[-*•]\s+/.test(line);
    if (!isTopNumbered && !isTopBullet) {
      // 旧版周报常见「* **短标题：**」换行后跟缩进子条目：将子条目拼入上一条作为详情（不额外增加条目数）
      const isSubBullet = /^\s{2,}[-*•]\s+/.test(line);
      if (isSubBullet && items.length > 0) {
        const subText = stripInlineMarkdown(trimmed.replace(/^[-*•]\s+/, ''));
        if (subText) {
          const prev = items[items.length - 1];
          const sep = /[：:]$/.test(stripInlineMarkdown(prev)) ? ' ' : '；';
          items[items.length - 1] = `${prev}${sep}${subText}`;
        }
      }
      continue;
    }

    const plain = stripInlineMarkdown(trimmed.replace(/^(?:\d+[.)、]\s+|[-*•]\s+)/, ''));
    if (!plain) continue;
    if (/^(?:周报周期|汇报人|日期范围|项目耗时|总工时|下周工作)/.test(plain)) continue;

    items.push(trimmed);
  }

  return items.map(splitTitleAndDetail).filter((it) => it.copyText.length > 0);
}

/** 从月度/年度总结推断对应的 SummaryPeriod（用于旧格式一键「重新生成」） */
export function inferPeriodFromReport(report: Report): SummaryPeriod {
  const kind = getReportKind(report);
  const start = report.dateRange?.start ?? '';
  if (kind === 'monthly') {
    const m = /^(\d{4})-(\d{2})/.exec(start);
    if (m) {
      return { kind: 'monthly', year: Number(m[1]), month: Number(m[2]) };
    }
    const anchor = getReportAnchorDate(report);
    return { kind: 'monthly', year: anchor.getFullYear(), month: anchor.getMonth() + 1 };
  }
  const y = /^(\d{4})/.exec(start);
  if (y) {
    return { kind: 'yearly', year: Number(y[1]) };
  }
  return { kind: 'yearly', year: getReportAnchorDate(report).getFullYear() };
}

/**
 * 解析总结报告的 `sourceReportIds` 对应的已保存周报。
 * 只要有任一 ID 缺失（或未记录 `sourceReportIds`），直接抛出 `PeriodSourceMissingError`。
 */
export function resolvePeriodSourceReports(report: Report, allReports: Report[]): Report[] {
  const ids = report.sourceReportIds;
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new PeriodSourceMissingError([]);
  }
  const byId = new Map<string, Report>();
  for (const item of allReports) {
    byId.set(item.id, item);
  }

  const missingIds: string[] = [];
  const resolved: Report[] = [];
  for (const id of ids) {
    const found = byId.get(id);
    if (!found) {
      missingIds.push(id);
    } else {
      resolved.push(found);
    }
  }
  if (missingIds.length > 0) {
    throw new PeriodSourceMissingError(missingIds);
  }

  return resolved.sort(
    (a, b) => getReportAnchorDate(a).getTime() - getReportAnchorDate(b).getTime(),
  );
}

/** 从单份周报中按 `**【项目名】**` 统计各项目条目数，用于多项目周报提交数的按条目加权分摊 */
function countItemsByProjectHeading(content: string): Map<string, number> {
  const counts = new Map<string, number>();
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let currentProject: string | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^(?:>?\s*\*{0,2}|#{1,4}\s*)(?:下周工作|下周计划|本周工作耗时|项目耗时|总工时)/.test(trimmed)) {
      break;
    }
    const projMatch = /^\*\*【([^】]+)】\*\*$/.exec(trimmed) ?? /^#{2,4}\s*【([^】]+)】/.exec(trimmed);
    if (projMatch) {
      currentProject = projMatch[1].trim();
      if (!counts.has(currentProject)) counts.set(currentProject, 0);
      continue;
    }
    if (!currentProject) continue;
    if (/^\s{0,1}\d+[.)、]\s+/.test(line) || /^[-*•]\s+/.test(line)) {
      counts.set(currentProject, (counts.get(currentProject) ?? 0) + 1);
    }
  }
  return counts;
}

/** 计算项目排行（只基于已保存周报的 projects、totalCommits 与项目条目权重，保证总提交数守恒） */
export function computeProjectRanking(sourceReports: Report[]): PeriodProjectRankItem[] {
  const stats = new Map<string, { commits: number; weeks: Set<string> }>();

  const addProject = (name: string, commits: number, weekKey: string) => {
    const cur = stats.get(name) ?? { commits: 0, weeks: new Set<string>() };
    cur.commits += commits;
    cur.weeks.add(weekKey);
    stats.set(name, cur);
  };

  for (const r of sourceReports) {
    const weekKey = getReportWeekKey(r);
    const total = typeof r.totalCommits === 'number' && Number.isFinite(r.totalCommits)
      ? Math.max(0, Math.round(r.totalCommits))
      : 0;

    const headingCounts = countItemsByProjectHeading(r.content);
    const rawProjects = (r.projects ?? []).map((p) => p.trim()).filter(Boolean);
    const projectList =
      rawProjects.length > 0 ? Array.from(new Set(rawProjects)) : Array.from(headingCounts.keys());

    if (projectList.length === 0) continue;

    if (projectList.length === 1) {
      addProject(projectList[0], total, weekKey);
      continue;
    }

    // 多项目周报：若所有项目在正文中均有对应条目数则按条目占比分配，否则均分；余数按权重/顺序补齐以保证总提交数严格守恒
    const weights = projectList.map((name) => headingCounts.get(name) ?? 0);
    const allMatched = weights.every((w) => w > 0);
    const weightList = allMatched ? weights : projectList.map(() => 1);
    const weightSum = weightList.reduce((acc, w) => acc + w, 0);

    const exactShares = weightList.map((w) => (total * w) / weightSum);
    const floors = exactShares.map((v) => Math.floor(v));
    let remainder = total - floors.reduce((acc, v) => acc + v, 0);

    const orderByFrac = exactShares
      .map((v, idx) => ({ idx, frac: v - floors[idx] }))
      .sort((a, b) => b.frac - a.frac || a.idx - b.idx);

    for (let i = 0; i < remainder; i++) {
      floors[orderByFrac[i % orderByFrac.length].idx] += 1;
    }

    projectList.forEach((name, idx) => {
      addProject(name, floors[idx], weekKey);
    });
  }

  const grandTotal = Array.from(stats.values()).reduce((sum, s) => sum + s.commits, 0);
  return Array.from(stats.entries())
    .map(([name, info]) => ({
      name,
      commits: info.commits,
      weeksAppeared: info.weeks.size,
      sharePercent: grandTotal > 0 ? Math.round((info.commits / grandTotal) * 100) : 0,
    }))
    .sort((a, b) => b.commits - a.commits || b.weeksAppeared - a.weeksAppeared || a.name.localeCompare(b.name));
}

function parseWeekMondayTime(weekKey: string): number {
  const [y, m, d] = weekKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getTime();
}

/** 计算最长连续有周报的周数 */
export function computeLongestConsecutiveWeeks(sourceReports: Report[]): number {
  const uniqueWeekKeys = Array.from(new Set(sourceReports.map((r) => getReportWeekKey(r)))).sort();
  if (uniqueWeekKeys.length === 0) return 0;

  let longest = 1;
  let current = 1;
  for (let i = 1; i < uniqueWeekKeys.length; i++) {
    const prev = parseWeekMondayTime(uniqueWeekKeys[i - 1]);
    const curr = parseWeekMondayTime(uniqueWeekKeys[i]);
    const diffDays = Math.round((curr - prev) / 86_400_000);
    if (diffDays === 7) {
      current += 1;
      if (current > longest) longest = current;
    } else {
      current = 1;
    }
  }
  return longest;
}

/**
 * 计算月度/年度报告式界面的全部数据（封面、大数字、最忙一周、节奏柱状图、项目排行、结构化正文）。
 * 所有数据页严格仅从 `sourceReportIds` 指向的已保存周报实时计算；任一来源缺失直接抛错。
 */
export function computePeriodReportData(
  report: Report,
  allReports: Report[],
  authorName?: string,
): PeriodReportViewData {
  const kind = getReportKind(report);
  if (kind !== 'monthly' && kind !== 'yearly') {
    throw new Error('仅支持月度总结与年度总结进入报告式视图');
  }

  const period = inferPeriodFromReport(report);
  const sourceReports = resolvePeriodSourceReports(report, allReports);
  const parsed = parsePeriodSummaryContent(report.content);

  // 总提交数、周报份数、涉及项目数、周报条目总数
  let totalCommits = 0;
  let workItemCount = 0;
  const projectSet = new Set<string>();
  const itemsByReportId = new Map<string, PeriodStructuredItem[]>();

  for (const r of sourceReports) {
    const commits = typeof r.totalCommits === 'number' && Number.isFinite(r.totalCommits)
      ? Math.max(0, Math.round(r.totalCommits))
      : 0;
    totalCommits += commits;

    for (const p of r.projects ?? []) {
      const trimmed = p.trim();
      if (trimmed) projectSet.add(trimmed);
    }

    const items = extractWeeklyReportItems(r.content);
    itemsByReportId.set(r.id, items);
    workItemCount += items.length;
  }

  const weekCount = sourceReports.length;
  const projectRankingAll = computeProjectRanking(sourceReports);
  const projectCount = projectSet.size > 0 ? projectSet.size : projectRankingAll.length;
  const topProjects = projectRankingAll.slice(0, 5);

  // 封面信息
  const firstStart =
    sourceReports[0]?.dateRange?.start || formatLocalIsoDate(getReportAnchorDate(sourceReports[0]));
  const lastEnd =
    sourceReports[sourceReports.length - 1]?.dateRange?.end ||
    sourceReports[sourceReports.length - 1]?.dateRange?.start ||
    formatLocalIsoDate(getReportAnchorDate(sourceReports[sourceReports.length - 1]));

  const coverTitle =
    period.kind === 'yearly'
      ? `${period.year} 年度总结`
      : `${period.year} 年 ${period.month} 月 · 月度总结`;
  const coverSubtitle =
    period.kind === 'yearly' ? 'ANNUAL ENGINEERING REVIEW' : 'MONTHLY ENGINEERING REVIEW';

  // 节奏数据：年度按 12 个月，月度按周
  const longestStreakWeeks = computeLongestConsecutiveWeeks(sourceReports);
  let rhythm: PeriodRhythmData;

  if (period.kind === 'yearly') {
    const monthCommits = new Array<number>(12).fill(0);
    const monthWeeks = new Array<number>(12).fill(0);
    for (const r of sourceReports) {
      const mIdx = getReportAnchorDate(r).getMonth(); // 0..11
      const c = typeof r.totalCommits === 'number' && Number.isFinite(r.totalCommits)
        ? Math.max(0, Math.round(r.totalCommits))
        : 0;
      monthCommits[mIdx] += c;
      monthWeeks[mIdx] += 1;
    }
    const maxCommits = Math.max(...monthCommits, 0);
    const peakIdx = monthCommits.findIndex((c) => c === maxCommits);
    const activeMonthCount = monthWeeks.filter((w) => w > 0).length;

    const bars: PeriodRhythmBar[] = monthCommits.map((commits, idx) => ({
      key: `${period.year}-${String(idx + 1).padStart(2, '0')}`,
      label: `${idx + 1}月`,
      commits,
      weekCount: monthWeeks[idx],
      isPeak: maxCommits > 0 && idx === peakIdx,
    }));

    rhythm = {
      mode: 'yearly',
      bars,
      peakLabel: maxCommits > 0 ? `${peakIdx + 1}月` : '无',
      peakCommits: maxCommits,
      longestStreakWeeks,
      activeUnitCount: activeMonthCount,
    };
  } else {
    const rawBars = sourceReports.map((r, idx) => {
      const commits = typeof r.totalCommits === 'number' && Number.isFinite(r.totalCommits)
        ? Math.max(0, Math.round(r.totalCommits))
        : 0;
      const startShort = (r.dateRange?.start || formatLocalIsoDate(getReportAnchorDate(r))).slice(5);
      const endShort = (r.dateRange?.end || startShort).slice(5);
      return {
        key: getReportWeekKey(r),
        label: `第 ${idx + 1} 周`,
        subLabel: `${startShort} ~ ${endShort}`,
        commits,
        weekCount: 1,
        isPeak: false,
      };
    });
    const maxCommits = Math.max(...rawBars.map((b) => b.commits), 0);
    const peakIdx = rawBars.findIndex((b) => b.commits === maxCommits);
    const bars: PeriodRhythmBar[] = rawBars.map((b, idx) => ({
      ...b,
      isPeak: maxCommits > 0 && idx === peakIdx,
    }));

    rhythm = {
      mode: 'monthly',
      bars,
      peakLabel: peakIdx >= 0 && maxCommits > 0 ? bars[peakIdx].label : '无',
      peakCommits: maxCommits,
      longestStreakWeeks,
      activeUnitCount: rawBars.length,
    };
  }

  // 最忙的一周
  let busiest = sourceReports[0];
  for (const r of sourceReports.slice(1)) {
    const cCur = typeof r.totalCommits === 'number' && Number.isFinite(r.totalCommits) ? r.totalCommits : 0;
    const cBest = typeof busiest.totalCommits === 'number' && Number.isFinite(busiest.totalCommits) ? busiest.totalCommits : 0;
    if (cCur > cBest) {
      busiest = r;
    } else if (cCur === cBest) {
      const itemsCur = itemsByReportId.get(r.id)?.length ?? 0;
      const itemsBest = itemsByReportId.get(busiest.id)?.length ?? 0;
      if (itemsCur > itemsBest || (itemsCur === itemsBest && r.createdAt > busiest.createdAt)) {
        busiest = r;
      }
    }
  }

  const busiestWeek: PeriodBusiestWeek = {
    reportId: busiest.id,
    dateRange: {
      start: busiest.dateRange?.start || formatLocalIsoDate(getReportAnchorDate(busiest)),
      end: busiest.dateRange?.end || busiest.dateRange?.start || formatLocalIsoDate(getReportAnchorDate(busiest)),
    },
    commits: typeof busiest.totalCommits === 'number' && Number.isFinite(busiest.totalCommits)
      ? Math.max(0, Math.round(busiest.totalCommits))
      : 0,
    projects: (busiest.projects ?? []).filter(Boolean),
    topItems: (itemsByReportId.get(busiest.id) ?? []).slice(0, 3),
  };

  // 大数字模板解读
  const avgCommitsPerWeek = weekCount > 0 ? Math.round(totalCommits / weekCount) : 0;
  const avgItemsPerWeek = weekCount > 0 ? (workItemCount / weekCount).toFixed(1) : '0';
  const topProject = topProjects[0];

  const metrics: PeriodBigMetric[] = [
    {
      key: 'commits',
      label: '总提交数',
      value: totalCommits,
      unit: '次',
      interpretation: `平均每周 ${avgCommitsPerWeek} 次提交`,
    },
    {
      key: 'weeks',
      label: '周报份数',
      value: weekCount,
      unit: '周',
      interpretation:
        period.kind === 'yearly'
          ? `覆盖 ${rhythm.activeUnitCount} 个月，最长连续 ${longestStreakWeeks} 周`
          : `本月已沉淀 ${weekCount} 周完整工作记录`,
    },
    {
      key: 'projects',
      label: '涉及项目',
      value: projectCount,
      unit: '个',
      interpretation:
        topProject && projectCount > 1
          ? `主力投入「${topProject.name}」，占比 ${topProject.sharePercent}%`
          : topProject
            ? `专注推进「${topProject.name}」核心交付`
            : '聚焦核心研发任务交付',
    },
    {
      key: 'items',
      label: '周报条目',
      value: workItemCount,
      unit: '条',
      interpretation: `平均每周完成 ${avgItemsPerWeek} 项工作`,
    },
  ];

  return {
    kind,
    period,
    cover: {
      title: coverTitle,
      subtitle: coverSubtitle,
      authorName: authorName?.trim() || '开发者',
      dateRangeText: `${firstStart} 至 ${lastEnd}`,
      periodRangeText: `${report.dateRange?.start || firstStart} 至 ${report.dateRange?.end || lastEnd}`,
    },
    metrics,
    totals: {
      totalCommits,
      weekCount,
      projectCount,
      workItemCount,
    },
    busiestWeek,
    rhythm,
    topProjects,
    parsed,
    sourceReports,
  };
}
