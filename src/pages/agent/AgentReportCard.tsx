import { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { ArrowUpRightIcon, FileTextIcon } from '@animateicons/react/lucide';
import { extractReportTrailingSections, parseReportGroups } from '@/lib/agent/citations';
import type { InlineCitationInfo, Report } from '@/types';

// 渲染单条正文：支持 **加粗** 片段和紧跟在末尾的 Inline Citation 悬停卡片
function renderItemInline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[var(--ag-ink)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function AgentReportContent({
  content,
  citations,
  limit = Infinity,
  compact = false,
}: {
  content: string;
  citations?: Record<string, InlineCitationInfo>;
  limit?: number;
  compact?: boolean;
}) {
  const groups = useMemo(() => parseReportGroups(content), [content]);
  const trailing = useMemo(() => extractReportTrailingSections(content), [content]);

  if (groups.length === 0) {
    return (
      <div className="prose prose-sm dark:prose-invert max-w-none text-[var(--ag-ink)]">
        <ReactMarkdown>{content}</ReactMarkdown>
      </div>
    );
  }

  let runningIndex = 0;

  return (
    <div className={compact ? 'text-[12.5px] leading-[1.65]' : 'text-[13.5px] leading-[1.75]'}>
      {groups.map((group) => {
        const groupStart = runningIndex + 1;
        const renderedItems = group.items.map((item) => {
          runningIndex += 1;
          const hidden = runningIndex > limit;
          const cite = citations?.[item.key];
          return (
            <li key={item.key} hidden={hidden} className="mt-1 first:mt-0 text-[var(--ag-ink)]">
              {renderItemInline(item.text)}
              {cite && (
                <span
                  tabIndex={0}
                  data-inline-citation={cite.label}
                  className="ag-cite relative ml-1 inline-flex h-[18px] cursor-default items-center rounded-full border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 align-[1px] font-mono text-[11px] font-semibold text-[var(--ag-ink2)] focus:outline-none focus:ring-2 focus:ring-[var(--ag-sky)]"
                >
                  {cite.label}
                  <span
                    role="tooltip"
                    className="ag-cite-card ag-pop absolute left-0 top-[22px] z-20 hidden w-[280px] whitespace-normal rounded-[14px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-3 py-2.5 text-left font-sans text-xs font-normal leading-relaxed text-[var(--ag-ink)] shadow-[var(--ag-shadow)]"
                  >
                    <b className="block font-semibold">{cite.title}</b>
                    <small className="mt-1 block font-mono text-[11px] text-[var(--ag-ink3)]">
                      {cite.meta}
                    </small>
                  </span>
                </span>
              )}
            </li>
          );
        });
        const allHidden = groupStart > limit;
        return (
          <div key={group.name} hidden={allHidden} className="mt-3 first:mt-0">
            <h3 className="mb-1 text-[13px] font-semibold text-[var(--ag-ink)]">
              【{group.name}】
            </h3>
            <ol start={groupStart} className="m-0 list-decimal pl-5">
              {renderedItems}
            </ol>
          </div>
        );
      })}
      {limit === Infinity && trailing && (
        <div
          data-report-trailing
          className="prose prose-sm dark:prose-invert mt-4 max-w-none border-t border-[var(--ag-hair)] pt-3 text-[var(--ag-ink)] [&_h1]:text-[13px] [&_h2]:text-[13px] [&_h3]:text-[13px] [&_ol]:my-1.5 [&_p]:my-1.5 [&_ul]:my-1.5"
        >
          <ReactMarkdown>{trailing.replace(/(?<!\n)\n(?!\n)/g, '  \n')}</ReactMarkdown>
        </div>
      )}
    </div>
  );
}

const CHAT_CARD_LIMIT = 4;

export function AgentReportCard({
  report,
  rangeLabel,
  onViewDetail,
  onOpenClassic,
}: {
  report: Report;
  rangeLabel: string;
  onViewDetail: () => void;
  onOpenClassic: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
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
  const canExpand = remaining > 0 || hasTrailing;

  return (
    <div
      data-agent-report-card={report.id}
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
        <button
          type="button"
          data-report-detail-btn
          onClick={onViewDetail}
          className="inline-flex h-[26px] items-center rounded-[7px] px-2 text-xs font-semibold text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
        >
          查看详情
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

      <div className="px-3.5 pb-3 pt-2.5">
        <AgentReportContent
          content={report.content}
          citations={report.citations}
          limit={expanded ? Infinity : CHAT_CARD_LIMIT}
          compact
        />
        {canExpand && (
          <button
            type="button"
            data-report-expand-btn
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="mt-1.5 inline-flex h-6 items-center rounded-[7px] px-2 text-xs font-semibold text-[var(--ag-accent-text)] transition-colors hover:bg-[var(--ag-wash)]"
          >
            {expanded
              ? '收起'
              : remaining > 0
                ? `展开其余 ${remaining} 条`
                : '展开完整内容'}
          </button>
        )}
      </div>
    </div>
  );
}
