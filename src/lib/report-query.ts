import type { Report } from '../types/index.ts';

export const DEFAULT_REPORT_QUERY_LIMIT = 10;
export const MAX_REPORT_QUERY_LIMIT = 50;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// 校验 YYYY-MM-DD 格式及真实日历日期（如拒绝 2026-02-30）
export function validateIsoDate(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`参数 ${fieldName} 不能为空，格式应为 YYYY-MM-DD`);
  }
  const text = value.trim();
  const match = text.match(DATE_RE);
  if (!match) {
    throw new Error(`参数 ${fieldName} 格式不对（收到「${text}」），应为 YYYY-MM-DD`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`参数 ${fieldName} 不是有效的日期（收到「${text}」）`);
  }
  return text;
}

export function validateIsoDateRange(args: Record<string, unknown>): { since: string; until: string } {
  const since = validateIsoDate(args.since, 'since');
  const until = validateIsoDate(args.until, 'until');
  if (since > until) {
    throw new Error(`起始日期 since（${since}）不能晚于结束日期 until（${until}）`);
  }
  return { since, until };
}

// 提取 YYYY-MM-DD 用于区间重叠比较（兼容可能携带时间后缀的历史数据）
export function normalizeReportDate(raw: string | undefined): string {
  return typeof raw === 'string' ? raw.trim().slice(0, 10) : '';
}

export interface QueryReportsParams {
  date?: unknown;
  since?: unknown;
  until?: unknown;
  limit?: unknown;
  includeSummaries?: boolean;
}

function diffIsoDays(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  return Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86_400_000);
}

export interface QueryReportsResult {
  reports: Report[];
  total: number;
  limit: number;
  queryStart: string | null;
  queryEnd: string | null;
  emptyHint: string;
}

// 共用的历史周报查询纯函数（MCP list_reports 与 Agent query_reports 共同调用）
export function queryReports(
  rawReports: Report[] | undefined,
  params: QueryReportsParams,
): QueryReportsResult {
  const hasDate = params.date !== undefined;
  const hasSince = params.since !== undefined;
  const hasUntil = params.until !== undefined;
  if (hasDate && (hasSince || hasUntil)) {
    throw new Error('参数 date 不能与 since 或 until 同时传入，请只用其中一种方式查询');
  }

  let queryStart: string | null = null;
  let queryEnd: string | null = null;
  let emptyHint = '当前还没有保存任何周报';

  if (hasDate) {
    const day = validateIsoDate(params.date, 'date');
    queryStart = day;
    queryEnd = day;
    emptyHint = `未找到覆盖 ${day} 的已保存周报`;
  } else if (hasSince && hasUntil) {
    const range = validateIsoDateRange({ since: params.since, until: params.until });
    queryStart = range.since;
    queryEnd = range.until;
    emptyHint = `未找到与 ${range.since} 至 ${range.until} 有重叠的已保存周报`;
  } else if (hasSince) {
    queryStart = validateIsoDate(params.since, 'since');
    emptyHint = `未找到结束日期在 ${queryStart} 及之后的已保存周报`;
  } else if (hasUntil) {
    queryEnd = validateIsoDate(params.until, 'until');
    emptyHint = `未找到开始日期在 ${queryEnd} 及之前的已保存周报`;
  }

  let limit = DEFAULT_REPORT_QUERY_LIMIT;
  if (params.limit !== undefined) {
    if (typeof params.limit !== 'number' || !Number.isInteger(params.limit) || params.limit < 1) {
      throw new Error('参数 limit 必须是正整数（默认 10，最大 50）');
    }
    limit = Math.min(params.limit, MAX_REPORT_QUERY_LIMIT);
  }

  // 查询单日或短周期（<=20 天，如单周/近两周周报）时，默认过滤掉横跨整月/整年的月度与年度总结，避免挤占周报槽位
  const excludePeriodSummaries =
    Boolean(queryStart && queryEnd && diffIsoDays(queryStart, queryEnd) <= 20) &&
    !params.includeSummaries;

  const reports = Array.isArray(rawReports) ? rawReports : [];
  const matched = reports.filter((report) => {
    if (excludePeriodSummaries && (report.kind === 'monthly' || report.kind === 'yearly')) {
      return false;
    }
    if (!queryStart && !queryEnd) return true;
    const rStart = normalizeReportDate(report.dateRange?.start);
    const rEnd = normalizeReportDate(report.dateRange?.end);
    if (!rStart || !rEnd) return false;
    if (queryEnd && rStart > queryEnd) return false;
    if (queryStart && rEnd < queryStart) return false;
    return true;
  });

  // 按 dateRange.end 倒序，同一周期按 createdAt 倒序
  matched.sort((a, b) => {
    const endDiff = normalizeReportDate(b.dateRange?.end).localeCompare(
      normalizeReportDate(a.dateRange?.end),
    );
    if (endDiff !== 0) return endDiff;
    return (b.createdAt ?? 0) - (a.createdAt ?? 0);
  });

  return {
    reports: matched.slice(0, limit),
    total: matched.length,
    limit,
    queryStart,
    queryEnd,
    emptyHint,
  };
}
