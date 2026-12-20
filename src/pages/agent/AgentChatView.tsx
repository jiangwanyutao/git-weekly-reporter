import { useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  CircleAlertIcon,
  CopyIcon,
  LinkIcon,
  PencilIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SendIcon,
  ThumbsUpIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import { HoverCopyButton } from '@/components/HoverCopyButton';
import { MessageActions } from '@/components/ai-elements/message';
import { AgentThinkingBlock } from '@/components/ai-elements/reasoning';
import { AgentToolTrace } from '@/components/ai-elements/tool';
import { copyText } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import type {
  AgentConversation,
  AgentMessage,
  Report,
} from '@/types';
import { AgentReportCard } from './AgentReportCard';

interface AgentChatViewProps {
  conversation: AgentConversation;
  reportsById: Map<string, Report>;
  onEditUserMessage: (text: string) => void;
  onRegenerate: (messageId: string) => void;
  onSyncNotion: (reportId: string) => void;
  onFillDingTalk: (reportId: string) => void;
  onFeedback: (messageId: string) => void;
  onRestoreCheckpoint: (reportId: string, snapshot: string) => void;
  onSelectQuestionnaire: (messageId: string, optionLabel: string) => void;
  onPickSuggestion: (text: string) => void;
  onViewReportDetail: (reportId: string) => void;
  onOpenReportInRightPanel: (reportId: string) => void;
  onOpenReportInClassic: (reportId: string) => void;
}

export function AgentChatView({
  conversation,
  reportsById,
  onEditUserMessage,
  onRegenerate,
  onSyncNotion,
  onFillDingTalk,
  onFeedback,
  onRestoreCheckpoint,
  onSelectQuestionnaire,
  onPickSuggestion,
  onViewReportDetail,
  onOpenReportInRightPanel,
  onOpenReportInClassic,
}: AgentChatViewProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [conversation.messages.length, conversation.updatedAt]);

  const renderAssistantMessage = (msg: AgentMessage) => {
    const report = msg.reportCard ? reportsById.get(msg.reportCard.reportId) : undefined;
    const assistantCopyText = msg.text || report?.content || '';
    const showReasoning = Boolean(
      msg.reasoning && (msg.reasoning.streaming || msg.reasoning.content.trim().length > 0),
    );

    return (
      <div key={msg.id} data-agent-msg="assistant" className="group/ai flex flex-col gap-2">
        {/* 思考过程（Mellow thinking-loader / text-shimmer / thinking-state 风格） */}
        {showReasoning && msg.reasoning && (
          <AgentThinkingBlock
            content={msg.reasoning.content}
            streaming={Boolean(msg.reasoning.streaming)}
            durationSec={msg.reasoning.durationSec}
            note={msg.reasoning.note}
          />
        )}

        {/* 工具调用（shadcn AI Elements Tool Trace 结构，运行中标题带流光） */}
        {msg.tools?.map((tool) => (
          <AgentToolTrace
            key={tool.id}
            name={tool.name}
            title={tool.title}
            status={tool.status}
            duration={tool.duration}
            terminalOutput={tool.terminalOutput}
            paramsJson={tool.paramsJson}
            resultJson={tool.resultJson}
            thumbnailDataUrl={tool.thumbnailDataUrl}
          />
        ))}

        {/* 提交归并摘要也复用统一 Trace 行组件 */}
        {msg.chainOfThought && (
          <AgentToolTrace
            name="chain_of_thought"
            dataAttrName="chain-of-thought"
            customLabel={msg.chainOfThought.summary}
            duration={msg.chainOfThought.stepCountLabel}
            status="done"
            subSteps={msg.chainOfThought.steps}
          />
        )}

        {msg.reportCard && report && (
          <AgentReportCard
            report={report}
            rangeLabel={msg.reportCard.rangeLabel}
            onOpenRightPanel={() => onOpenReportInRightPanel(report.id)}
            onOpenClassic={() => onOpenReportInClassic(report.id)}
            onFillDingTalk={() => onFillDingTalk(report.id)}
          />
        )}

        {msg.queriedReports && (
          <div
            data-agent-queried-reports
            className="overflow-hidden rounded-[12px] border border-[var(--ag-hair)] bg-[var(--ag-surface)]"
          >
            <div className="flex items-center gap-2 border-b border-[var(--ag-hair)] bg-[var(--ag-card)] px-3.5 py-2">
              <b className="text-[12.5px] font-semibold text-[var(--ag-ink)]">
                {msg.queriedReports.querySummary}
              </b>
              <span className="ml-auto text-[11px] text-[var(--ag-ink3)]">
                {msg.queriedReports.total > msg.queriedReports.items.length
                  ? `显示 ${msg.queriedReports.items.length} / 共 ${msg.queriedReports.total} 份`
                  : `共 ${msg.queriedReports.items.length} 份`}
              </span>
            </div>
            {msg.queriedReports.items.length === 0 ? (
              <div className="px-3.5 py-3 text-[12.5px] text-[var(--ag-ink3)]">
                {msg.queriedReports.emptyHint || '没有找到符合条件的周报'}
              </div>
            ) : (
              <ul className="m-0 divide-y divide-[var(--ag-hair)] p-0 list-none">
                {msg.queriedReports.items.map((item) => {
                  const fullReport = reportsById.get(item.reportId);
                  return (
                    <li
                      key={item.reportId}
                      data-queried-report-item={item.reportId}
                      className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-[12.5px]"
                    >
                      <span className="font-medium text-[var(--ag-ink)]">
                        {item.dateStart} 至 {item.dateEnd}
                      </span>
                      <span className="inline-flex h-5 items-center rounded-[6px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 text-[11px] text-[var(--ag-ink2)]">
                        {item.templateName}
                      </span>
                      <span className="text-[11.5px] text-[var(--ag-ink3)]">
                        {item.itemCount} 条
                      </span>
                      <span className="flex-1" />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-queried-report-view={item.reportId}
                          disabled={!fullReport}
                          onClick={() => fullReport && onViewReportDetail(fullReport.id)}
                          className="inline-flex h-[26px] items-center rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-2.5 text-xs font-medium text-[var(--ag-ink)] hover:bg-[var(--ag-card)] disabled:opacity-40"
                        >
                          查看详情
                        </button>
                        <button
                          type="button"
                          data-queried-report-copy={item.reportId}
                          disabled={!fullReport}
                          onClick={() => {
                            if (!fullReport) {
                              toast.error('该周报已不存在');
                              return;
                            }
                            copyText(fullReport.content, '周报');
                          }}
                          className="inline-flex h-[26px] items-center gap-1 rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-2.5 text-xs font-medium text-[var(--ag-ink)] hover:bg-[var(--ag-card)] disabled:opacity-40"
                        >
                          <CopyIcon size={12} />
                          复制
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {msg.sources && (
          <details data-agent-sources className="group">
            <summary className="inline-flex h-6 cursor-pointer list-none items-center gap-1.5 text-xs text-[var(--ag-ink2)] hover:text-[var(--ag-ink)]">
              <LinkIcon size={14} />
              <span>
                依据 {msg.sources.projectCount} 个仓库的 {msg.sources.commitCount} 条提交
              </span>
            </summary>
            <ul className="m-0 mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
              {msg.sources.byProject.map((item) => (
                <li
                  key={item.name}
                  className="inline-flex h-[26px] items-center rounded-[8px] bg-[var(--ag-card)] px-2.5 text-xs text-[var(--ag-ink2)]"
                >
                  {item.name} · {item.count}
                </li>
              ))}
            </ul>
          </details>
        )}

        {msg.text && (
          <div className="prose prose-sm dark:prose-invert max-w-none text-[13.5px] leading-relaxed text-[var(--ag-ink)]">
            <ReactMarkdown>{msg.text}</ReactMarkdown>
          </div>
        )}

        {msg.questionnaire && (
          <div
            data-agent-questionnaire
            className="flex flex-col gap-2 rounded-[10px] border border-[var(--ag-hair-strong)] p-3"
          >
            <b className="text-[13px] font-semibold text-[var(--ag-ink)]">
              {msg.questionnaire.question}
            </b>
            {msg.questionnaire.options.map((opt) => {
              const checked = msg.questionnaire?.selected === opt.label;
              const resolved = Boolean(msg.questionnaire?.resolved);
              return (
                <label
                  key={opt.label}
                  className={cn(
                    'flex items-center gap-2.5 rounded-[8px] border px-2.5 py-2 text-[12.5px] transition-colors',
                    resolved ? 'cursor-default' : 'cursor-pointer',
                    checked
                      ? 'border-[var(--ag-canopy)] bg-[var(--ag-card-on)]'
                      : resolved
                        ? 'pointer-events-none border-[var(--ag-hair)] opacity-50'
                        : 'border-[var(--ag-hair)] hover:bg-[var(--ag-card)]',
                  )}
                >
                  <input
                    type="radio"
                    name={`quest-${msg.questionnaire?.id}`}
                    checked={checked}
                    disabled={resolved}
                    onChange={() => onSelectQuestionnaire(msg.id, opt.label)}
                    className="m-0 accent-[var(--ag-action)]"
                  />
                  <span className="text-[var(--ag-ink)]">{opt.label}</span>
                  {opt.hint && (
                    <small className="ml-auto text-[11px] text-[var(--ag-ink3)]">{opt.hint}</small>
                  )}
                </label>
              );
            })}
          </div>
        )}

        {msg.stackTraces?.map((st, idx) => (
          <details
            key={idx}
            open
            data-agent-stack-trace
            className="overflow-hidden rounded-[10px] border border-[rgba(227,54,90,.35)]"
          >
            <summary className="flex cursor-pointer list-none items-center gap-2 bg-[rgba(227,54,90,.06)] px-3 py-2 text-[12.5px]">
              <CircleAlertIcon size={14} className="shrink-0 text-[var(--ag-cutaway)]" />
              <b className="font-semibold text-[var(--ag-cutaway-text)]">{st.title}</b>
              {st.subtitle && <span className="text-[var(--ag-ink3)]">{st.subtitle}</span>}
            </summary>
            <ol className="m-0 list-none px-3 pb-2.5 pt-2 font-mono text-[11px] leading-[1.7] text-[var(--ag-ink2)]">
              {st.frames.map((frame, fIdx) => (
                <li key={fIdx} className="break-all">
                  {frame}
                </li>
              ))}
            </ol>
          </details>
        ))}

        <MessageActions
          data-msg-actions="assistant"
          className="gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/ai:opacity-100"
        >
          {assistantCopyText && (
            <HoverCopyButton
              text={assistantCopyText}
              label={msg.text ? '回复' : '周报'}
              ariaLabel="复制这一条"
              title="复制消息"
              variant="inline"
              themeVariant="agent"
              iconSize={14}
              dataAttrs={{
                'data-msg-copy': 'assistant',
                'data-msg-id': msg.id,
              }}
            />
          )}
          <button
            type="button"
            aria-label="重新生成"
            title="重新生成"
            onClick={() => onRegenerate(msg.id)}
            className="grid h-[26px] w-[26px] place-items-center rounded-[7px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
          >
            <RefreshCwIcon size={14} />
          </button>
          {report && (
            <button
              type="button"
              aria-label="同步到 Notion"
              title="同步到 Notion"
              onClick={() => onSyncNotion(report.id)}
              className="grid h-[26px] w-[26px] place-items-center rounded-[7px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
            >
              <SendIcon size={14} />
            </button>
          )}
          <button
            type="button"
            aria-label="有帮助"
            title="有帮助"
            onClick={() => onFeedback(msg.id)}
            className={cn(
              'grid h-[26px] w-[26px] place-items-center rounded-[7px] hover:bg-[var(--ag-wash)]',
              msg.feedback === 'up' ? 'text-[var(--ag-accent-text)]' : 'text-[var(--ag-ink2)]',
            )}
          >
            <ThumbsUpIcon size={14} />
          </button>
        </MessageActions>

        {msg.checkpoint && (
          <div
            data-agent-checkpoint
            className="flex items-center gap-2 text-[11.5px] text-[var(--ag-ink3)] before:h-px before:flex-1 before:bg-[var(--ag-hair)] after:h-px after:flex-1 after:bg-[var(--ag-hair)]"
          >
            <button
              type="button"
              onClick={() =>
                onRestoreCheckpoint(msg.checkpoint!.reportId, msg.checkpoint!.contentSnapshot)
              }
              className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--ag-hair)] px-2.5 text-[11.5px] text-[var(--ag-ink2)] hover:bg-[var(--ag-card)] hover:text-[var(--ag-ink)]"
            >
              <RotateCcwIcon size={12} />
              {msg.checkpoint.label}
            </button>
          </div>
        )}

        {msg.suggestions && msg.suggestions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {msg.suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onPickSuggestion(s)}
                className="inline-flex h-[34px] items-center rounded-full border border-[var(--ag-hair)] bg-[var(--ag-surface)] px-3.5 text-[12.5px] text-[var(--ag-ink2)] transition-colors hover:border-[var(--ag-hair-strong)] hover:bg-[var(--ag-card)] hover:text-[var(--ag-ink)]"
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div data-agent-transcript className="flex-1 overflow-y-auto px-6 pb-[170px] pt-[22px]">
      <div className="mx-auto flex w-full max-w-[740px] flex-col gap-4">
        {conversation.messages.map((msg) => {
          if (msg.role === 'user') {
            return (
              <div
                key={msg.id}
                data-agent-msg="user"
                className="group/user relative max-w-[80%] self-end"
              >
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
                    {msg.attachments.map((att) => (
                      <span
                        key={att.id}
                        className="inline-flex h-[34px] items-center gap-2 rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-surface)] pl-1.5 pr-2.5 text-xs text-[var(--ag-ink)]"
                      >
                        <span className="grid h-[22px] min-w-[30px] place-items-center rounded-[6px] bg-[var(--ag-canopy-soft)] px-1 text-[11px] font-bold text-[var(--ag-accent-text)]">
                          {att.ext}
                        </span>
                        <span>{att.name}</span>
                      </span>
                    ))}
                  </div>
                )}
                <div className="ag-pop rounded-[14px] bg-[var(--ag-card)] px-3.5 py-2.5 text-[13.5px] font-medium leading-normal text-[var(--ag-ink)]">
                  {msg.text}
                </div>
                <MessageActions
                  data-msg-actions="user"
                  className="mt-1 justify-end gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/user:opacity-100"
                >
                  <button
                    type="button"
                    aria-label="编辑"
                    title="编辑"
                    onClick={() => onEditUserMessage(msg.text || '')}
                    className="grid h-[26px] w-[26px] place-items-center rounded-[7px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
                  >
                    <PencilIcon size={13} />
                  </button>
                  {msg.text && (
                    <HoverCopyButton
                      text={msg.text}
                      label="消息"
                      ariaLabel="复制这一条"
                      title="复制消息"
                      variant="inline"
                      themeVariant="agent"
                      iconSize={13}
                      dataAttrs={{
                        'data-msg-copy': 'user',
                        'data-msg-id': msg.id,
                      }}
                    />
                  )}
                </MessageActions>
              </div>
            );
          }

          return renderAssistantMessage(msg);
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
