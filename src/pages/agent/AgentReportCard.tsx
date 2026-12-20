import { useMemo } from 'react';
import { ArrowUpRightIcon, FileTextIcon, PanelRightIcon, SendIcon } from '@animateicons/react/lucide';
import { ReportContent } from '@/components/ReportContent';
import { PeriodReportView } from '@/components/period-report';
import { extractReportTrailingSections, parseReportGroups } from '@/lib/agent/citations';
import { isWeeklyReport } from '@/lib/period-summary';
import type { InlineCitationInfo, Report, ReportKind } from '@/types';

export function AgentReportContent({
  content,
  kind = 'weekly',
  citations,
  limit = Infinity,
  compact = false,
  copyable = true,
}: {
  content: string;
  kind?: ReportKind;
  citations?: Record<string, InlineCitationInfo>;
  limit?: number;
  compact?: boolean;
  copyable?: boolean;
}) {
  return (
    <ReportContent
      content={content}
      kind={kind}
      citations={citations}
      limit={limit}
      compact={compact}
      copyable={copyable}
      themeVariant="agent"
    />
  );
}

const CHAT_CARD_LIMIT = 3;

export function AgentReportCard({
  report,
  rangeLabel,
  onOpenRightPanel,
  onOpenClassic,
  onFillDingTalk,
}: {
  report: Report;
  rangeLabel: string;
  onOpenRightPanel: () => void;
  onOpenClassic: () => void;
  onFillDingTalk?: () => void;
}) {
  const groups = useMemo(() => parseReportGroups(report.content), [report.content]);
  const hasTrailing = useMemo(
    () => extractReportTrailingSections(report.content).length > 0,
    [report.content],
  );
  const totalItems = useMemo(
    () => groups.reduce((sum, g) => sum + g.items.length, 0),
    [groups],
  );
  const remaining = Math.max(0, totalItems - CHAT_CARD_LIMIT);

  return (
    <div
      data-agent-report-card={report.id}
      data-report-card-count={totalItems}
      className="rounded-[10px] border border-[var(--ag-hair)] bg-[var(--ag-surface)]"
    >
      <div className="flex items-center gap-2 border-b border-[var(--ag-hair)] px-3 py-[9px]">
        <FileTextIcon size={15} className="shrink-0 text-[var(--ag-ink2)]" />
        <b className="truncate text-[13px] font-semibold text-[var(--ag-ink)]">{rangeLabel}</b>
        {totalItems > 0 && (
          <span className="inline-flex h-5 items-center rounded-[6px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 text-[11px] font-semibold text-[var(--ag-ink2)]">
            {totalItems} 条
          </span>
        )}
        <span className="flex-1" />
        {onFillDingTalk && isWeeklyReport(report) && (
          <button
            type="button"
            data-report-fill-dingtalk
            onClick={onFillDingTalk}
            className="inline-flex h-[26px] items-center gap-1 whitespace-nowrap rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-2 text-xs font-medium text-[var(--ag-ink)] transition-colors hover:bg-[var(--ag-wash)]"
          >
            <SendIcon size={12} />
            填到钉钉
          </button>
        )}
        <button
          type="button"
          data-report-open-right
          onClick={onOpenRightPanel}
          className="inline-flex h-[26px] items-center gap-1 whitespace-nowrap rounded-[7px] px-2 text-xs font-semibold text-[var(--ag-accent-text)] transition-colors hover:bg-[var(--ag-wash)]"
        >
          <PanelRightIcon size={13} />
          在右侧查看
        </button>
        <button
          type="button"
          data-report-classic-btn
          onClick={onOpenClassic}
          aria-label="在经典模式的历史周报里打开"
          title="在经典模式的历史周报里打开"
          className="grid h-[30px] w-[30px] place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
        >
          <ArrowUpRightIcon size={15} />
        </button>
      </div>

      {isWeeklyReport(report) ? (
        <div className="px-3.5 pb-3 pt-2.5">
          <AgentReportContent
            content={report.content}
            kind={report.kind}
            citations={report.citations}
            limit={CHAT_CARD_LIMIT}
            compact
          />
          {(remaining > 0 || hasTrailing) && (
            <button
              type="button"
              data-report-card-more
              onClick={onOpenRightPanel}
              className="mt-2 inline-flex h-6 items-center rounded-[7px] px-2 text-xs font-medium text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
            >
              {remaining > 0
                ? `还有 ${remaining} 条，在右侧「周报」查看完整内容`
                : '在右侧「周报」查看完整内容'}
            </button>
          )}
        </div>
      ) : (
        <div className="h-[460px] overflow-hidden rounded-b-[10px]">
          <PeriodReportView
            report={report}
            themeVariant="agent"
            compact
          />
        </div>
      )}
    </div>
  );
}
