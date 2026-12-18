import dayjs from 'dayjs';
import { matchReportCitations, parseReportGroups } from '@/lib/agent/citations';
import { requestRewriteReport } from '@/lib/agent/planner';
import { queryReports } from '@/lib/report-query';
import { useAppStore } from '@/store';
import type {
  AgentMessage,
  AppSettings,
  CommitLog,
  QueriedReportsBlock,
  Report,
  ToolCallBlock,
} from '@/types';

// 执行 query_reports 步骤并组装卡片与工具展示数据
export function runQueryReportsStep(
  step: { date?: string; since?: string; until?: string; limit?: number },
  stepIdx: number,
  allReports: Report[],
  resolveTemplateName: (r: Report) => string,
): {
  matchedReports: Report[];
  toolBlock: ToolCallBlock;
  queriedReports: QueriedReportsBlock;
} {
  const t0 = Date.now();
  const res = queryReports(allReports, {
    date: step.date,
    since: step.since,
    until: step.until,
    limit: step.limit,
  });
  const querySummary = step.date
    ? `覆盖 ${step.date} 的周报`
    : step.since && step.until
      ? `${step.since} 至 ${step.until} 的周报`
      : step.since
        ? `${step.since} 之后的周报`
        : step.until
          ? `${step.until} 之前的周报`
          : '最近保存的周报';

  const items = res.reports.map((r) => ({
    reportId: r.id,
    dateStart: r.dateRange.start,
    dateEnd: r.dateRange.end,
    templateName: resolveTemplateName(r),
    itemCount: parseReportGroups(r.content).reduce((n, g) => n + g.items.length, 0),
  }));
  const durText = `${Math.max(1, Date.now() - t0)}ms`;

  return {
    matchedReports: res.reports,
    toolBlock: {
      id: `query-reports-${stepIdx}`,
      name: 'query_reports',
      title: `${querySummary}（${items.length} 份）`,
      status: 'done',
      duration: durText,
      paramsJson: JSON.stringify({
        ...(step.date ? { date: step.date } : {}),
        ...(step.since ? { since: step.since } : {}),
        ...(step.until ? { until: step.until } : {}),
        ...(step.limit ? { limit: step.limit } : {}),
      }),
      resultJson: JSON.stringify({ count: items.length, total: res.total }),
    },
    queriedReports: {
      querySummary,
      total: res.total,
      items,
      ...(items.length === 0 ? { emptyHint: res.emptyHint } : {}),
    },
  };
}

// 执行 rewrite_report 步骤：流式改写当前周报并保存为新版本
export async function runRewriteReportStep(params: {
  convId: string;
  assistantMsgId: string;
  stepIdx: number;
  instruction: string;
  latestReport: Report;
  fetchedCommits: CommitLog[];
  effectiveSettings: AppSettings;
  signal: AbortSignal;
  patchMessage: (convId: string, msgId: string, updater: (msg: AgentMessage) => AgentMessage) => void;
}): Promise<Report> {
  const {
    convId,
    assistantMsgId,
    stepIdx,
    instruction,
    latestReport,
    fetchedCommits,
    effectiveSettings,
    signal,
    patchMessage,
  } = params;

  const toolId = `rewrite-${stepIdx}`;
  const rewriteStart = Date.now();
  patchMessage(convId, assistantMsgId, (m) => ({
    ...m,
    tools: [
      ...(m.tools ?? []),
      {
        id: toolId,
        name: 'rewrite_report',
        title: instruction.slice(0, 36),
        status: 'running',
      },
    ],
  }));

  const rewritten = await requestRewriteReport(
    effectiveSettings,
    latestReport.content,
    instruction,
    signal,
    (chunk) => {
      patchMessage(convId, assistantMsgId, (m) => ({ ...m, text: chunk }));
    },
    (chunk) => {
      if (!chunk.trim()) return;
      patchMessage(convId, assistantMsgId, (m) => ({
        ...m,
        reasoning: {
          content: chunk,
          streaming: true,
          durationSec: Math.max(1, Math.round((Date.now() - rewriteStart) / 1000)),
        },
      }));
    },
  );

  const citations =
    fetchedCommits.length > 0
      ? matchReportCitations(rewritten.content, fetchedCommits)
      : latestReport.citations;
  const newReport: Report = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    dateRange: { ...latestReport.dateRange },
    content: rewritten.content,
    status: 'generated',
    projects: latestReport.projects,
    branches: latestReport.branches,
    totalCommits: latestReport.totalCommits,
    templateId: latestReport.templateId,
    templateName: latestReport.templateName,
    conversationId: convId,
    citations,
  };
  useAppStore.getState().addReport(newReport);

  const groups = parseReportGroups(newReport.content);
  const itemCount = groups.reduce((n, g) => n + g.items.length, 0);
  const rangeShort = `${newReport.dateRange.start.slice(5)} 至 ${newReport.dateRange.end.slice(5)}`;
  const durText = `${Math.max(1, Math.round((Date.now() - rewriteStart) / 1000))}s`;

  patchMessage(convId, assistantMsgId, (m) => ({
    ...m,
    text: undefined,
    reasoning: rewritten.reasoning.trim()
      ? {
          content: rewritten.reasoning,
          streaming: false,
          durationSec: Math.max(1, Math.round((Date.now() - rewriteStart) / 1000)),
        }
      : undefined,
    tools: m.tools?.map((t) =>
      t.id === toolId
        ? {
            ...t,
            status: 'done',
            duration: durText,
            paramsJson: JSON.stringify({ instruction }),
            resultJson: JSON.stringify({ chars: newReport.content.length, items: itemCount }),
          }
        : t,
    ),
    reportCard: {
      reportId: newReport.id,
      rangeLabel: `周报改写 · ${rangeShort}`,
      itemCount,
    },
    checkpoint: {
      label: `改写版本 · ${dayjs().format('HH:mm')} · 回到这里`,
      reportId: newReport.id,
      contentSnapshot: newReport.content,
    },
  }));

  useAppStore.getState().updateConversation(convId, (c) => ({
    ...c,
    reportId: newReport.id,
    draftReportContent: newReport.content,
  }));

  return newReport;
}
