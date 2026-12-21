import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ListChecksIcon,
  MicIcon,
  PlusIcon,
  SquareIcon,
  XIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import { formatTokenCount } from '@/lib/agent/conversations';
import { getActiveProvider } from '@/lib/glm';
import { cn } from '@/lib/utils';
import type {
  AppSettings,
  ChatAttachment,
  ContextTokenEstimate,
  PlanStepItem,
  ThinkingLevel,
} from '@/types';

export interface ActiveDockPlan {
  messageId: string;
  title: string;
  steps: PlanStepItem[];
  running: boolean;
}

interface AgentPromptDockProps {
  settings: AppSettings;
  thinkingLevel: ThinkingLevel;
  running: boolean;
  tokenEstimate: ContextTokenEstimate;
  activePlan?: ActiveDockPlan | null;
  draftText: string;
  onDraftChange: (text: string) => void;
  onChangeProvider: (providerId: string) => void;
  onChangeThinking: (level: ThinkingLevel) => void;
  onSend: (text: string, attachments: ChatAttachment[]) => void;
  onStop: () => void;
}

const THINK_OPTIONS: { value: ThinkingLevel; label: string; hint?: string }[] = [
  { value: 'off', label: '关闭', hint: '提交多时推荐' },
  { value: 'low', label: '低' },
  { value: 'high', label: '高' },
];

export function AgentPromptDock({
  settings,
  thinkingLevel,
  running,
  tokenEstimate,
  activePlan,
  draftText,
  onDraftChange,
  onChangeProvider,
  onChangeThinking,
  onSend,
  onStop,
}: AgentPromptDockProps) {
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [modelOpen, setModelOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [planExpanded, setPlanExpanded] = useState(false);
  const prevPlanRunningRef = useRef<boolean | undefined>(undefined);
  const prevPlanMsgRef = useRef<string | undefined>(undefined);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);

  // 新一轮多步计划开始时保持精简细条；全部步骤完成后自动收起
  useEffect(() => {
    if (!activePlan) {
      setPlanExpanded(false);
      prevPlanRunningRef.current = undefined;
      prevPlanMsgRef.current = undefined;
      return;
    }
    if (prevPlanMsgRef.current !== activePlan.messageId) {
      setPlanExpanded(false);
      prevPlanMsgRef.current = activePlan.messageId;
    } else if (prevPlanRunningRef.current && !activePlan.running) {
      setPlanExpanded(false);
    }
    prevPlanRunningRef.current = activePlan.running;
  }, [activePlan]);

  useEffect(() => {
    const close = () => setModelOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  // 输入多行内容时自动撑高输入框（最高 148px），清空后自动恢复单行高度
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(148, Math.max(44, ta.scrollHeight))}px`;
  }, [draftText]);

  const activeProvider = getActiveProvider(settings);
  const totalTokens =
    tokenEstimate.commitsAndContext +
    tokenEstimate.output +
    tokenEstimate.reasoning;
  const pct = Math.min(100, Math.round((totalTokens / Math.max(1, tokenEstimate.limit)) * 100));
  const thinkLabel = THINK_OPTIONS.find((o) => o.value === thinkingLevel)?.label ?? '关闭';

  const handleFilePick = (files: FileList | null) => {
    if (!files) return;
    Array.from(files).forEach((file) => {
      const ext = (file.name.split('.').pop() || 'FILE').toUpperCase().slice(0, 4);
      const id = crypto.randomUUID();
      if (file.type.startsWith('text/') || /\.(md|txt|json|csv|log)$/i.test(file.name)) {
        void file.text().then((content) => {
          setAttachments((prev) => [
            ...prev,
            { id, name: file.name, ext, size: file.size, contentPreview: content.slice(0, 1200) },
          ]);
        });
      } else {
        setAttachments((prev) => [...prev, { id, name: file.name, ext, size: file.size }]);
      }
    });
  };

  const toggleVoice = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      toast.error('语音输入不可用', { description: '当前运行环境不支持浏览器 SpeechRecognition 接口' });
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    try {
      const rec = new SR();
      rec.lang = 'zh-CN';
      rec.onstart = () => setListening(true);
      rec.onend = () => setListening(false);
      rec.onerror = (ev: any) => {
        setListening(false);
        toast.error('语音输入失败', { description: `语音识别错误：${ev?.error || '未知错误'}` });
      };
      rec.onresult = (ev: any) => {
        let out = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          if (ev.results[i].isFinal) out += ev.results[i][0]?.transcript ?? '';
        }
        if (out.trim()) {
          onDraftChange(draftText ? `${draftText} ${out.trim()}` : out.trim());
          textareaRef.current?.focus();
        }
      };
      recognitionRef.current = rec;
      rec.start();
    } catch (error) {
      setListening(false);
      toast.error('无法启动语音输入', {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const submit = () => {
    const trimmed = draftText.trim();
    if (!trimmed) {
      textareaRef.current?.focus();
      return;
    }
    onSend(trimmed, attachments);
    onDraftChange('');
    setAttachments([]);
  };

  const planDone = activePlan ? activePlan.steps.filter((s) => s.status === 'done').length : 0;
  const planTotal = activePlan?.steps.length ?? 0;
  const planHasFailed = activePlan ? activePlan.steps.some((s) => s.status === 'failed') : false;
  const currentStep = activePlan
    ? activePlan.steps.find((s) => s.status === 'running') ??
      activePlan.steps.find((s) => s.status === 'failed') ??
      activePlan.steps.find((s) => s.status === 'pending') ??
      activePlan.steps[activePlan.steps.length - 1]
    : null;
  const planPct = planTotal > 0 ? Math.round((planDone / planTotal) * 100) : 0;

  return (
    <div
      data-agent-dock
      className="pointer-events-none absolute bottom-0 left-0 right-0 z-10 flex flex-col items-center bg-gradient-to-b from-transparent via-[var(--ag-surface)]/92 to-[var(--ag-surface)] px-6 pb-4 pt-7"
    >
      {/* 多步执行计划条：贴在输入框正上方，可折叠展开，完成后自动收起 */}
      {activePlan && planTotal >= 2 && (
        <div
          data-dock-plan-bar
          data-dock-plan-expanded={planExpanded ? 'true' : 'false'}
          data-dock-plan-steps={planTotal}
          className="pointer-events-auto mb-0 w-full max-w-[760px] px-2.5"
        >
          <div className="overflow-hidden rounded-t-[11px] border border-b-0 border-[var(--ag-hair-strong)] bg-[var(--ag-card)] shadow-[0_-2px_8px_rgba(21,23,28,.03)]">
            <button
              type="button"
              data-dock-plan-toggle
              aria-expanded={planExpanded}
              onClick={() => setPlanExpanded((v) => !v)}
              className="flex h-8 w-full items-center gap-2 px-3 text-left text-xs transition-colors hover:bg-[var(--ag-wash)]"
            >
              <ListChecksIcon
                size={13}
                className={cn(
                  'shrink-0',
                  planHasFailed
                    ? 'text-[var(--ag-cutaway)]'
                    : activePlan.running
                      ? 'text-[var(--ag-canopy)]'
                      : 'text-[var(--ag-landed)]',
                )}
              />
              <span className="shrink-0 font-semibold tabular-nums text-[var(--ag-ink)]">
                计划 {planDone}/{planTotal}
              </span>
              <span className="text-[var(--ag-ink3)]">·</span>
              <span
                className={cn(
                  'min-w-0 flex-1 truncate',
                  activePlan.running
                    ? 'ag-shimmer font-medium'
                    : planHasFailed
                      ? 'text-[var(--ag-cutaway-text)]'
                      : 'text-[var(--ag-ink2)]',
                )}
              >
                {activePlan.running
                  ? currentStep?.label || '执行中…'
                  : planHasFailed
                    ? currentStep?.label || '执行中断'
                    : '全部步骤已完成'}
              </span>
              <span
                aria-hidden="true"
                className="h-1 w-12 shrink-0 overflow-hidden rounded-full bg-[var(--ag-sunken)]"
              >
                <span
                  className={cn(
                    'block h-full rounded-full transition-[width] duration-300',
                    planHasFailed
                      ? 'bg-[var(--ag-cutaway)]'
                      : activePlan.running
                        ? 'bg-[var(--ag-canopy)]'
                        : 'bg-[var(--ag-landed)]',
                  )}
                  style={{ width: `${Math.max(planPct, activePlan.running ? 14 : 0)}%` }}
                />
              </span>
              <ChevronDownIcon
                size={13}
                className={cn(
                  'shrink-0 text-[var(--ag-ink3)] transition-transform',
                  planExpanded && 'rotate-180',
                )}
              />
            </button>

            {planExpanded && (
              <ul
                data-dock-plan-list
                className="no-scrollbar m-0 flex max-h-[168px] list-none flex-col gap-1 overflow-y-auto border-t border-[var(--ag-hair)] bg-[var(--ag-surface)] px-3 py-2"
              >
                {activePlan.steps.map((step) => (
                  <li
                    key={step.id}
                    className={cn(
                      'flex items-center gap-2 text-[12px]',
                      step.status === 'done' &&
                        'text-[var(--ag-ink3)] line-through decoration-[var(--ag-hair-strong)]',
                      step.status === 'running' && 'font-semibold text-[var(--ag-ink)]',
                      step.status === 'failed' && 'text-[var(--ag-cutaway-text)]',
                      step.status === 'pending' && 'text-[var(--ag-ink2)]',
                    )}
                  >
                    <span
                      className={cn(
                        'grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[4px] border-[1.5px]',
                        step.status === 'done' &&
                          'border-[var(--ag-landed)] bg-[var(--ag-landed)] text-white',
                        step.status === 'running' && 'border-[var(--ag-canopy)]',
                        step.status === 'failed' &&
                          'border-[var(--ag-cutaway)] text-[var(--ag-cutaway)]',
                        step.status === 'pending' && 'border-[var(--ag-hair-strong)]',
                      )}
                    >
                      {step.status === 'done' && <CheckIcon size={10} />}
                      {step.status === 'running' && (
                        <span className="h-1.5 w-1.5 rounded-[2px] bg-[var(--ag-canopy)] ag-breathe" />
                      )}
                      {step.status === 'failed' && <XIcon size={9} />}
                    </span>
                    <span className="truncate">{step.label}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="pointer-events-auto w-full max-w-[760px] rounded-[16px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] shadow-[0_6px_24px_rgba(21,23,28,.07),0_1px_3px_rgba(21,23,28,.04)] transition-[border-color,box-shadow] focus-within:border-[rgba(255,98,51,.55)] focus-within:shadow-[0_8px_28px_rgba(21,23,28,.09),0_0_0_3px_rgba(255,98,51,.1)]">
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-2.5 pt-2">
            {attachments.map((att) => (
              <span
                key={att.id}
                className="inline-flex h-[30px] items-center gap-1.5 rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-surface)] pl-1.5 pr-1 text-xs"
              >
                <span className="grid h-5 min-w-[26px] place-items-center rounded-[5px] bg-[var(--ag-canopy-soft)] px-1 text-[10px] font-bold text-[var(--ag-accent-text)]">
                  {att.ext}
                </span>
                <span className="max-w-[160px] truncate">{att.name}</span>
                <button
                  type="button"
                  aria-label="移除附件"
                  onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                  className="grid h-5 w-5 place-items-center rounded hover:bg-[var(--ag-wash)]"
                >
                  <XIcon size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          data-dock-textarea
          rows={1}
          value={draftText}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (!running) submit();
            }
          }}
          placeholder="输入指令（如：生成本周周报、查看本周周报、填到钉钉）…"
          className="block max-h-[148px] min-h-[44px] w-full resize-none overflow-y-auto border-0 bg-transparent px-4 pb-1.5 pt-3 text-[13.5px] leading-[1.5] text-[var(--ag-ink)] outline-none placeholder:text-[var(--ag-ink3)]"
        />

        <div className="flex items-center gap-0.5 px-1.5 pb-1.5 pl-2 pt-1">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              handleFilePick(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            aria-label="添加附件"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-7 items-center rounded-[7px] px-2 text-xs text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
          >
            <PlusIcon size={15} />
          </button>

          <button
            type="button"
            aria-label="按住说话"
            aria-pressed={listening}
            onClick={toggleVoice}
            className={cn(
              'inline-flex h-7 items-center rounded-[7px] px-2 text-xs hover:bg-[var(--ag-wash)]',
              listening ? 'text-[var(--ag-cutaway-text)]' : 'text-[var(--ag-ink2)]',
            )}
          >
            {listening ? <SquareIcon size={13} /> : <MicIcon size={14} />}
          </button>

          <span className="flex-1" />

          {/* Model Selector */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              data-dock-model-btn
              aria-haspopup="menu"
              aria-expanded={modelOpen}
              title={activeProvider ? `${activeProvider.model} · 思考${thinkLabel}` : '未配置模型'}
              onClick={() => setModelOpen((v) => !v)}
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[7px] px-2 text-xs text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
            >
              <span className="max-w-[190px] truncate max-[1039px]:max-w-[140px]">
                {activeProvider ? `${activeProvider.model} · 思考${thinkLabel}` : '未配置模型'}
              </span>
              <ChevronDownIcon size={13} className="shrink-0" />
            </button>
            {modelOpen && (
              <div
                role="menu"
                data-dock-menu="model"
                className="no-scrollbar ag-pop absolute bottom-9 right-0 z-30 max-h-[280px] min-w-[260px] overflow-y-auto rounded-[14px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] p-1.5 shadow-[var(--ag-shadow)]"
              >
                <div className="px-2 py-1 text-[11px] font-semibold text-[var(--ag-ink3)]">
                  生成周报的模型
                </div>
                {settings.providers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onChangeProvider(p.id)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] text-[var(--ag-ink)] hover:bg-[var(--ag-wash)]',
                      p.id === settings.activeProviderId && 'font-semibold text-[var(--ag-accent-text)]',
                    )}
                  >
                    <span className="truncate">
                      {p.name} · {p.model}
                    </span>
                  </button>
                ))}
                <hr className="my-1 border-t border-[var(--ag-hair)]" />
                <div className="px-2 py-1 text-[11px] font-semibold text-[var(--ag-ink3)]">
                  思考强度
                </div>
                {THINK_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChangeThinking(opt.value)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] text-[var(--ag-ink)] hover:bg-[var(--ag-wash)]',
                      thinkingLevel === opt.value && 'font-semibold text-[var(--ag-accent-text)]',
                    )}
                  >
                    <span>{opt.label}</span>
                    {opt.hint && (
                      <small className="ml-auto text-[11px] text-[var(--ag-ink3)]">{opt.hint}</small>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Context 用量（按字符估算，明确标明「估算」） */}
          <div className="ag-ctx relative">
            <button
              type="button"
              data-dock-context
              aria-label="上下文用量（估算）"
              className="inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2 text-xs text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
            >
              <span
                className="relative h-4 w-4 rounded-full"
                style={{
                  background: `conic-gradient(var(--ag-canopy) 0 ${pct}%, var(--ag-card) ${pct}% 100%)`,
                }}
              >
                <span className="absolute inset-[3px] rounded-full bg-[var(--ag-surface)]" />
              </span>
              <span>{pct}%</span>
            </button>
            <div className="ag-ctx-card ag-pop absolute bottom-9 right-0 z-30 hidden w-[260px] rounded-[14px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] p-3 text-left text-xs shadow-[var(--ag-shadow)]">
              <div className="mb-1.5 flex items-center justify-between">
                <b className="font-semibold text-[var(--ag-ink)]">上下文（估算）</b>
                <span className="font-mono text-[11px] text-[var(--ag-ink2)]">
                  {formatTokenCount(totalTokens)} / {formatTokenCount(tokenEstimate.limit)}
                </span>
              </div>
              <div className="mb-2 h-1 overflow-hidden rounded bg-[var(--ag-card)]">
                <span
                  className="block h-full rounded bg-[var(--ag-canopy)]"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="flex justify-between py-0.5 text-[var(--ag-ink2)]">
                <span>提交记录和背景</span>
                <span className="font-mono">{formatTokenCount(tokenEstimate.commitsAndContext)}</span>
              </div>
              <div className="flex justify-between py-0.5 text-[var(--ag-ink2)]">
                <span>输出</span>
                <span className="font-mono">{formatTokenCount(tokenEstimate.output)}</span>
              </div>
              <div className="flex justify-between py-0.5 text-[var(--ag-ink2)]">
                <span>思考</span>
                <span className="font-mono">{formatTokenCount(tokenEstimate.reasoning)}</span>
              </div>
            </div>
          </div>

          {running ? (
            <button
              type="button"
              data-dock-stop
              aria-label="停止"
              onClick={onStop}
              className="grid h-[30px] w-[30px] place-items-center rounded-[9px] bg-[var(--ag-ink)] text-[var(--ag-surface)]"
            >
              <SquareIcon size={13} />
            </button>
          ) : (
            <button
              type="button"
              data-dock-send
              aria-label="发送"
              onClick={submit}
              className="grid h-[30px] w-[30px] place-items-center rounded-[9px] bg-[var(--ag-action)] text-white hover:bg-[var(--ag-action-hover)]"
            >
              <ArrowUpIcon size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
