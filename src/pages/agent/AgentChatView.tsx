import { useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CopyIcon,
  LightbulbIcon,
  LinkIcon,
  PencilIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SendIcon,
  ThumbsUpIcon,
  XIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import { cn } from '@/lib/utils';
import type {
  AgentConversation,
  AgentMessage,
  Report,
} from '@/types';
import { AgentReportCard } from './AgentReportCard';

function AgentStatusIcon({ status }: { status: 'ok' | 'err' | 'run' }) {
  if (status === 'run') {
    return (
      <span className="grid h-[18px] w-[18px] shrink-0 place-items-center">
        <span className="h-[11px] w-[11px] animate-spin rounded-full border-2 border-[var(--ag-hair-strong)] border-t-[var(--ag-canopy)]" />
      </span>
    );
  }
  if (status === 'ok') {
    return (
      <span className="grid h-[18px] w-[18px] shrink-0 place-items-center text-[var(--ag-landed)]">
        <CheckIcon size={14} />
      </span>
    );
  }
  return (
    <span className="grid h-[18px] w-[18px] shrink-0 place-items-center text-[var(--ag-cutaway)]">
      <CircleAlertIcon size={14} />
    </span>
  );
}

interface AgentChatViewProps {
  conversation: AgentConversation;
  reportsById: Map<string, Report>;
  onEditUserMessage: (text: string) => void;
  onRegenerate: (messageId: string) => void;
  onSyncNotion: (reportId: string) => void;
  onFeedback: (messageId: string) => void;
  onRestoreCheckpoint: (reportId: string, snapshot: string) => void;
  onSelectQuestionnaire: (messageId: string, optionLabel: string) => void;
  onPickSuggestion: (text: string) => void;
  onViewReportDetail: (reportId: string) => void;
  onOpenReportInClassic: (reportId: string) => void;
}

export function AgentChatView({
  conversation,
  reportsById,
  onEditUserMessage,
  onRegenerate,
  onSyncNotion,
  onFeedback,
  onRestoreCheckpoint,
  onSelectQuestionnaire,
  onPickSuggestion,
  onViewReportDetail,
  onOpenReportInClassic,
}: AgentChatViewProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [conversation.messages.length, conversation.updatedAt]);

  const copyText = (text: string, label = '内容') => {
    navigator.clipboard.writeText(text).then(
      () => toast.success(`已复制${label}`),
      () => toast.error('复制失败', { description: '无法访问剪贴板' }),
    );
  };

  const renderAssistantMessage = (msg: AgentMessage) => {
    const report = msg.reportCard ? reportsById.get(msg.reportCard.reportId) : undefined;
    const planDone = msg.plan ? msg.plan.steps.filter((s) => s.status === 'done').length : 0;
    const planTotal = msg.plan?.steps.length ?? 0;
    const planPct = planTotal > 0 ? Math.round((planDone / planTotal) * 100) : 0;

    return (
      <div key={msg.id} data-agent-msg="assistant" className="group/ai flex flex-col gap-2.5">
        {msg.plan && (
          <div data-agent-plan className="rounded-[10px] border border-[var(--ag-hair)] bg-[var(--ag-surface)]">
            <div className="flex items-center gap-2 px-3 py-2.5">
              <b className="text-[13px] font-semibold text-[var(--ag-ink)]">{msg.plan.title}</b>
              <small className="text-[11px] text-[var(--ag-ink3)]">
                {planDone} / {planTotal} 完成
              </small>
              <span className="flex-1" />
              {msg.plan.running && <span className="ag-shimmer text-xs">执行中</span>}
            </div>
            <div className="px-3 pb-2">
              <div className="h-1 overflow-hidden rounded bg-[var(--ag-card)]">
                <span
                  className="block h-full rounded bg-[var(--ag-canopy)] transition-[width] duration-300"
                  style={{ width: `${planPct}%` }}
                />
              </div>
            </div>
            <ul className="m-0 flex list-none flex-col gap-1.5 px-3 pb-3 pt-0.5">
              {msg.plan.steps.map((step) => (
                <li
                  key={step.id}
                  className={cn(
                    'flex items-start gap-2 text-[12.5px]',
                    step.status === 'done' &&
                      'text-[var(--ag-ink3)] line-through decoration-[var(--ag-hair-strong)]',
                    step.status === 'running' && 'font-semibold text-[var(--ag-ink)]',
                    step.status === 'failed' && 'text-[var(--ag-cutaway-text)]',
                    step.status === 'pending' && 'text-[var(--ag-ink2)]',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[5px] border-[1.5px]',
                      step.status === 'done' && 'border-[var(--ag-landed)] bg-[var(--ag-landed)] text-white',
                      step.status === 'running' && 'border-[var(--ag-canopy)]',
                      step.status === 'failed' && 'border-[var(--ag-cutaway)] text-[var(--ag-cutaway)]',
                      step.status === 'pending' && 'border-[var(--ag-hair-strong)]',
                    )}
                  >
                    {step.status === 'done' && <CheckIcon size={11} />}
                    {step.status === 'running' && (
                      <span className="h-1.5 w-1.5 rounded-[2px] bg-[var(--ag-canopy)] ag-breathe" />
                    )}
                    {step.status === 'failed' && <XIcon size={10} />}
                  </span>
                  <span>{step.label}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {msg.tools?.map((tool) => (
          <details key={tool.id} data-agent-tool={tool.name} className="group flex flex-col gap-0.5">
            <summary className="flex min-h-[28px] cursor-pointer list-none items-center gap-2 rounded-[8px] px-2 py-1 text-[12.5px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)]">
              <AgentStatusIcon
                status={tool.status === 'running' ? 'run' : tool.status === 'failed' ? 'err' : 'ok'}
              />
              <span>
                {tool.status === 'running' ? '正在运行 ' : '已运行 '}
                <b className="font-semibold text-[var(--ag-ink)]">{tool.name}</b>
                {tool.title ? ` · ${tool.title}` : ''}
              </span>
              {tool.duration && (
                <span className="ml-auto font-mono text-[11px] text-[var(--ag-ink3)]">
                  {tool.duration}
                </span>
              )}
              <ChevronRightIcon
                size={14}
                className="shrink-0 text-[var(--ag-ink3)] transition-transform group-open:rotate-90"
              />
            </summary>
            <div className="mb-1.5 ml-[34px] mt-0.5">
              {tool.terminalOutput && (
                <pre
                  data-agent-terminal
                  className="max-h-[220px] overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words rounded-[10px] bg-[#15171c] px-3 py-2.5 font-mono text-[11px] leading-[1.65] text-[#d8dbe2]"
                >
                  {tool.terminalOutput}
                </pre>
              )}
              {(tool.paramsJson || tool.resultJson) && (
                <pre className="m-0 max-h-[180px] overflow-auto whitespace-pre-wrap rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-sunken)] px-2.5 py-2 font-mono text-[11px] leading-[1.6] text-[var(--ag-ink2)]">
                  {tool.paramsJson ? `参数 ${tool.paramsJson}\n` : ''}
                  {tool.resultJson ? `结果 ${tool.resultJson}` : ''}
                </pre>
              )}
            </div>
          </details>
        ))}

        {msg.chainOfThought && (
          <details data-agent-cot className="group flex flex-col gap-0.5">
            <summary className="flex min-h-[28px] cursor-pointer list-none items-center gap-2 rounded-[8px] px-2 py-1 text-[12.5px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)]">
              <AgentStatusIcon status="ok" />
              <span className="text-[var(--ag-ink)]">{msg.chainOfThought.summary}</span>
              <span className="ml-auto font-mono text-[11px] text-[var(--ag-ink3)]">
                {msg.chainOfThought.stepCountLabel}
              </span>
              <ChevronRightIcon
                size={14}
                className="shrink-0 text-[var(--ag-ink3)] transition-transform group-open:rotate-90"
              />
            </summary>
            <div className="mb-1.5 ml-[34px] mt-0.5 flex flex-col gap-0.5">
              {msg.chainOfThought.steps.map((s, idx) => (
                <div
                  key={idx}
                  className="flex min-h-[26px] items-center gap-2 rounded-[8px] px-2 py-0.5 text-[12.5px] text-[var(--ag-ink2)]"
                >
                  <span
                    className={cn(
                      'h-2 w-2 shrink-0 rounded-full',
                      s.status === 'failed'
                        ? 'bg-[var(--ag-cutaway)]'
                        : s.status === 'running'
                          ? 'bg-[var(--ag-canopy)] ag-breathe'
                          : 'bg-[var(--ag-landed)]',
                    )}
                  />
                  <span>{s.label}</span>
                  {s.badge && (
                    <span className="inline-flex h-5 items-center rounded-[6px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 text-[11px] font-semibold text-[var(--ag-ink2)]">
                      {s.badge}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </details>
        )}

        {msg.reasoning && msg.reasoning.content.trim().length > 0 && (
          <details data-agent-reasoning className="group">
            <summary className="inline-flex h-[26px] cursor-pointer list-none items-center gap-1.5 px-0.5 text-[12.5px] text-[var(--ag-ink2)] hover:text-[var(--ag-ink)]">
              <LightbulbIcon size={14} />
              <span>
                {msg.reasoning.streaming
                  ? '正在思考…'
                  : `已思考 ${msg.reasoning.durationSec ?? 1} 秒`}
              </span>
              <ChevronRightIcon
                size={12}
                className="text-[var(--ag-ink3)] transition-transform group-open:rotate-90"
              />
              {msg.reasoning.note && (
                <span className="ml-1 inline-flex h-5 items-center rounded-[6px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 text-[11px] font-semibold text-[var(--ag-ink2)]">
                  {msg.reasoning.note}
                </span>
              )}
            </summary>
            <div className="ml-[22px] mt-1 max-w-[68ch] whitespace-pre-wrap text-[12.5px] leading-[1.65] text-[var(--ag-ink2)]">
              {msg.reasoning.content}
            </div>
          </details>
        )}

        {msg.reportCard && report && (
          <AgentReportCard
            report={report}
            rangeLabel={msg.reportCard.rangeLabel}
            onViewDetail={() => onViewReportDetail(report.id)}
            onOpenClassic={() => onOpenReportInClassic(report.id)}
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
              <AgentStatusIcon status="err" />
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

        <div className="flex gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/ai:opacity-100">
          <button
            type="button"
            aria-label="复制"
            title="复制"
            onClick={() => copyText(report?.content || msg.text || '', report ? '周报' : '回复')}
            className="grid h-[26px] w-[26px] place-items-center rounded-[7px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
          >
            <CopyIcon size={14} />
          </button>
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
        </div>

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
                <div className="mt-1 flex justify-end gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/user:opacity-100">
                  <button
                    type="button"
                    aria-label="编辑"
                    title="编辑"
                    onClick={() => onEditUserMessage(msg.text || '')}
                    className="grid h-[26px] w-[26px] place-items-center rounded-[7px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
                  >
                    <PencilIcon size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label="复制"
                    title="复制"
                    onClick={() => copyText(msg.text || '', '消息')}
                    className="grid h-[26px] w-[26px] place-items-center rounded-[7px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
                  >
                    <CopyIcon size={13} />
                  </button>
                </div>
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
