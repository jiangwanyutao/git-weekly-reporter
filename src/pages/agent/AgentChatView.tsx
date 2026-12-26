import { useCallback, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CopyIcon,
  LinkIcon,
  PencilIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SendIcon,
  ThumbsUpIcon,
} from '@animateicons/react/lucide';
import { toast } from '@/components/ui/toaster';
import { HoverCopyButton } from '@/components/HoverCopyButton';
import { MessageActions } from '@/components/ai-elements/message';
import { AgentThinkingBlock } from '@/components/ai-elements/reasoning';
import { AgentToolTrace } from '@/components/ai-elements/tool';
import { copyText } from '@/lib/clipboard';
import { springs } from '@/lib/motion';
import { isWeeklyReport } from '@/lib/period-summary';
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
  onShowScrollBottomChange?: (show: boolean) => void;
  scrollBottomSignal?: number;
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
  onShowScrollBottomChange,
  scrollBottomSignal = 0,
}: AgentChatViewProps) {
  const transcriptRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const prevConvIdRef = useRef<string>(conversation.id);
  const prevMsgCountRef = useRef<number>(conversation.messages.length);
  const showScrollBottomRef = useRef(false);

  const reportShowScrollBottom = useCallback(
    (next: boolean) => {
      if (showScrollBottomRef.current === next) return;
      showScrollBottomRef.current = next;
      onShowScrollBottomChange?.(next);
    },
    [onShowScrollBottomChange],
  );

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = transcriptRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  useEffect(() => {
    if (scrollBottomSignal === 0) return;
    stickToBottomRef.current = true;
    reportShowScrollBottom(false);
    scrollToBottom('smooth');
  }, [scrollBottomSignal, reportShowScrollBottom, scrollToBottom]);

  const handleTranscriptScroll = useCallback(() => {
    const el = transcriptRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distFromBottom <= 140;
    reportShowScrollBottom(distFromBottom > 180);
  }, [reportShowScrollBottom]);

  // 切换对话或用户发送新消息时：强制滚到真正的 scrollHeight（越过底部悬浮输入坞预留区，不被输入框挡住）
  useEffect(() => {
    const convSwitched = prevConvIdRef.current !== conversation.id;
    const msgAdded = conversation.messages.length > prevMsgCountRef.current;
    prevConvIdRef.current = conversation.id;
    prevMsgCountRef.current = conversation.messages.length;

    if (convSwitched) {
      stickToBottomRef.current = true;
      reportShowScrollBottom(false);
      requestAnimationFrame(() => scrollToBottom('auto'));
      return;
    }

    if (msgAdded) {
      stickToBottomRef.current = true;
      reportShowScrollBottom(false);
      requestAnimationFrame(() =>
        scrollToBottom(conversation.status === 'working' ? 'auto' : 'smooth'),
      );
      return;
    }

    if (stickToBottomRef.current) {
      requestAnimationFrame(() => scrollToBottom('auto'));
    }
  }, [conversation.id, conversation.messages.length, conversation.updatedAt, conversation.status, scrollToBottom, reportShowScrollBottom]);

  // 监听内部内容高度变化（流式正文、工具步骤展开、卡片渲染），粘底态下实时跟到底部
  useEffect(() => {
    const node = contentRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stickToBottomRef.current) {
        scrollToBottom('auto');
      }
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, [conversation.id, scrollToBottom]);

  const renderAssistantMessage = (msg: AgentMessage) => {
    const report = msg.reportCard ? reportsById.get(msg.reportCard.reportId) : undefined;
    const assistantCopyText = msg.text || report?.content || '';
    const showReasoning = Boolean(
      msg.reasoning && (msg.reasoning.streaming || msg.reasoning.content.trim().length > 0),
    );
    const hasToolsGroup = Boolean((msg.tools && msg.tools.length > 0) || msg.chainOfThought);

    return (
      <div key={msg.id} data-agent-msg="assistant" className="group/ai flex flex-col gap-2.5">
        {/* 思考过程（Mellow thinking-loader / text-shimmer / thinking-state 风格） */}
        {showReasoning && msg.reasoning && (
          <AgentThinkingBlock
            content={msg.reasoning.content}
            streaming={Boolean(msg.reasoning.streaming)}
            durationSec={msg.reasoning.durationSec}
            note={msg.reasoning.note}
          />
        )}

        {/* 工具调用与步骤归并：聚合成结构清晰的轻量执行卡片，消除多行散落杂乱感 */}
        {hasToolsGroup && (
          <div className="flex flex-col gap-0.5 rounded-[11px] border border-[var(--ag-hair)] bg-[var(--ag-card)]/60 p-1.5">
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
          </div>
        )}

        {msg.reportCard && report && (
          <AgentReportCard
            report={report}
            rangeLabel={msg.reportCard.rangeLabel}
            onOpenRightPanel={() => onOpenReportInRightPanel(report.id)}
            onOpenHistory={() => onViewReportDetail(report.id)}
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
                      className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-[12.5px] transition-colors hover:bg-[var(--ag-wash)]"
                    >
                      <span className="font-medium tabular-nums text-[var(--ag-ink)]">
                        {item.dateStart} 至 {item.dateEnd}
                      </span>
                      <span className="inline-flex h-5 items-center rounded-[6px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 text-[11px] text-[var(--ag-ink2)]">
                        {item.templateName}
                      </span>
                      <span className="tabular-nums text-[11.5px] text-[var(--ag-ink3)]">
                        {item.itemCount} 条
                      </span>
                      <span className="flex-1" />
                      <div className="flex items-center gap-1.5">
                        {fullReport && isWeeklyReport(fullReport) && (
                          <button
                            type="button"
                            data-queried-report-fill-dingtalk={item.reportId}
                            onClick={() => onFillDingTalk(fullReport.id)}
                            className="inline-flex h-[26px] items-center gap-1 rounded-[7px] border border-[rgba(255,98,51,.28)] bg-[var(--ag-card-on)] px-2.5 text-xs font-semibold text-[var(--ag-accent-text)] transition-colors hover:bg-[var(--ag-canopy-soft)]"
                          >
                            <SendIcon size={12} />
                            填到钉钉
                          </button>
                        )}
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
          <motion.div
            data-agent-questionnaire
            initial={{ opacity: 0, y: 8, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={springs.card}
            className={cn(
              'overflow-hidden rounded-[14px] border bg-[var(--ag-surface)] p-3.5 shadow-[var(--ag-sheet-shadow)]',
              msg.questionnaire.resolved
                ? 'border-[var(--ag-hair)]'
                : 'border-[color-mix(in_srgb,var(--ag-canopy)_32%,var(--ag-hair-strong))]',
            )}
          >
            <div className="mb-2.5 flex items-center gap-2">
              <b className="text-[13.5px] font-semibold text-[var(--ag-ink-strong)]">
                {msg.questionnaire.question}
              </b>
              {!msg.questionnaire.resolved ? (
                <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-[var(--ag-canopy-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--ag-accent-text)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--ag-canopy)]" />
                  等待确认
                </span>
              ) : (
                <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-[var(--ag-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--ag-ink2)]">
                  <CheckIcon size={11} className="text-[var(--ag-landed)]" />
                  已选择
                </span>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              {msg.questionnaire.options.map((opt, idx) => {
                const isSelected = msg.questionnaire?.selected === opt.label;
                const isDisabled = Boolean(msg.questionnaire?.resolved);
                return (
                  <button
                    key={opt.label}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => onSelectQuestionnaire(msg.id, opt.label)}
                    className={cn(
                      'group/opt flex w-full items-start gap-2.5 rounded-[10px] border px-3 py-2.5 text-left transition-all',
                      isSelected
                        ? 'border-[var(--ag-ink-strong)] bg-[var(--ag-card)] shadow-[var(--ag-raised-shadow)]'
                        : isDisabled
                          ? 'border-transparent bg-transparent opacity-55'
                          : 'border-[var(--ag-hair)] bg-[var(--ag-surface)] hover:border-[var(--ag-hair-strong)] hover:bg-[var(--ag-wash)]',
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums transition-colors',
                        isSelected
                          ? 'bg-[var(--ag-action)] text-[var(--ag-action-ink)]'
                          : 'bg-[var(--ag-card)] text-[var(--ag-ink2)] group-hover/opt:bg-[var(--ag-selected)]',
                      )}
                    >
                      {isSelected ? <CheckIcon size={11} /> : idx + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium text-[var(--ag-ink-strong)]">
                        {opt.label}
                      </span>
                      {opt.hint && (
                        <span className="mt-0.5 block text-[12px] leading-snug text-[var(--ag-ink2)]">
                          {opt.hint}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}

        {msg.stackTraces?.map((st, idx) => (
          <details
            key={idx}
            open={!msg.text}
            data-agent-stack-trace
            className="group/trace overflow-hidden rounded-[10px] border border-[rgba(227,54,90,.26)] bg-[rgba(227,54,90,.03)]"
          >
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[12.5px] transition-colors hover:bg-[rgba(227,54,90,.05)]">
              <CircleAlertIcon size={14} className="shrink-0 text-[var(--ag-cutaway)]" />
              <b className="min-w-0 flex-1 truncate font-semibold text-[var(--ag-cutaway-text)]">
                {st.title}
              </b>
              <span className="shrink-0 text-[11px] text-[var(--ag-ink3)]">诊断详情</span>
              <ChevronRightIcon
                size={13}
                className="shrink-0 text-[var(--ag-ink3)] transition-transform group-open/trace:rotate-90"
              />
            </summary>
            <div className="border-t border-[rgba(227,54,90,.16)] px-3 pb-2.5 pt-2">
              {st.subtitle && (
                <div className="mb-1.5 text-xs font-medium text-[var(--ag-ink2)]">{st.subtitle}</div>
              )}
              <ol className="m-0 list-none space-y-0.5 p-0 font-mono text-[11px] leading-[1.65] text-[var(--ag-ink3)]">
                {st.frames.map((frame, fIdx) => (
                  <li key={fIdx} className="break-all">
                    {frame}
                  </li>
                ))}
              </ol>
            </div>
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
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={transcriptRef}
        data-agent-transcript
        onScroll={handleTranscriptScroll}
        className="relative flex-1 overflow-y-auto px-6 pb-[212px] pt-6"
      >
        <div ref={contentRef} className="mx-auto flex w-full max-w-[760px] flex-col gap-6">
          {conversation.messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div
                  key={msg.id}
                  data-agent-msg="user"
                  className="group/user relative max-w-[82%] self-end"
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
                  <div className="ag-pop rounded-[16px] rounded-br-[5px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-4 py-2.5 text-[13.5px] font-medium leading-[1.55] text-[var(--ag-ink)] shadow-[0_1px_2px_rgba(21,23,28,.04)]">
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
        </div>
      </div>
    </div>
  );
}
