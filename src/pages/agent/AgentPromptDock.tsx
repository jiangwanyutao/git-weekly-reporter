import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ListChecksIcon,
  MicIcon,
  PlusIcon,
  SquareIcon,
  XIcon,
} from '@animateicons/react/lucide';
import { ContextTray } from '@/components/ui/context-tray';
import { GlideHighlight } from '@/components/ui/glide-highlight';
import {
  KETTU_MENU_HEADER,
  KETTU_MENU_PANEL,
  KETTU_MENU_SEP,
  kettuMenuItemClass,
} from '@/components/ui/kettu-menu';
import { toast } from '@/components/ui/toaster';
import { formatTokenCount } from '@/lib/agent/conversations';
import { getActiveProvider } from '@/lib/glm';
import { springs } from '@/lib/motion';
import { cn } from '@/lib/utils';
import type {
  AppSettings,
  ChatAttachment,
  ContextTokenEstimate,
  ConversationContextConfig,
  PlanStepItem,
  Project,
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
  enabledProjects: Project[];
  authors: string[];
  contextConfig: ConversationContextConfig;
  thinkingLevel: ThinkingLevel;
  running: boolean;
  tokenEstimate: ContextTokenEstimate;
  activePlan?: ActiveDockPlan | null;
  tabGhostSuggestion?: string;
  showScrollBottom?: boolean;
  onScrollToBottom?: () => void;
  draftText: string;
  onDraftChange: (text: string) => void;
  onUpdateContext: (patch: Partial<ConversationContextConfig>) => void;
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
  enabledProjects,
  authors,
  contextConfig,
  thinkingLevel,
  running,
  tokenEstimate,
  activePlan,
  tabGhostSuggestion = '帮我精简周报条目并同步到 Notion',
  showScrollBottom = false,
  onScrollToBottom,
  draftText,
  onDraftChange,
  onUpdateContext,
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

  const canSend = draftText.trim().length > 0;

  return (
    <div
      data-agent-dock
      className="pointer-events-none absolute bottom-0 left-0 right-0 z-10 flex flex-col items-center bg-gradient-to-b from-transparent via-[var(--ag-surface)]/92 to-[var(--ag-surface)] px-5 pb-3.5 pt-7"
    >
      {/* 回到底部悬浮圆按钮：直接挂在输入坞与计划条正上方，自动随高度浮动永不重叠 */}
      <AnimatePresence>
        {showScrollBottom && onScrollToBottom && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.92 }}
            transition={springs.card}
            className="mb-2.5 flex justify-center"
          >
            <button
              type="button"
              data-scroll-to-bottom
              title="回到底部"
              aria-label="回到底部"
              onClick={onScrollToBottom}
              className="pointer-events-auto grid h-8 w-8 place-items-center rounded-full border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)]/95 text-[var(--ag-ink)] shadow-[var(--ag-shadow)] backdrop-blur-sm transition-colors hover:bg-[var(--ag-card)] hover:text-[var(--ag-ink-strong)]"
            >
              <ArrowDownIcon size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 多步执行计划条：贴在外托盘上方 */}
      {activePlan && planTotal >= 2 && (
        <div
          data-dock-plan-bar
          data-dock-plan-expanded={planExpanded ? 'true' : 'false'}
          data-dock-plan-steps={planTotal}
          className="pointer-events-auto mb-0 w-full max-w-[760px] px-3.5"
        >
          <div className="overflow-hidden rounded-t-[11px] border border-b-0 border-[var(--ag-hair-strong)] bg-[var(--ag-card)]">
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

      {/* Kettu 双层嵌套 Composer：浅灰外托盘 + 内层悬浮白输入卡 */}
      <div className="pointer-events-auto w-full max-w-[760px] rounded-[18px] bg-[var(--ag-card)] p-[5px] shadow-[inset_0_0_0_0.5px_var(--ag-hair-strong)]">
        <div className="rounded-[13px] bg-[var(--ag-surface)] shadow-[var(--ag-sheet-shadow)] transition-shadow focus-within:shadow-[0_0_0_1px_var(--ag-hair-strong),0_2px_10px_rgba(0,0,0,0.04)]">
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
              {attachments.map((att) => (
                <span
                  key={att.id}
                  className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] border border-[var(--ag-hair)] bg-[var(--ag-card)] pl-1.5 pr-1 text-xs"
                >
                  <span className="grid h-4 min-w-[24px] place-items-center rounded-[4px] bg-[var(--ag-canopy-soft)] px-1 text-[9.5px] font-bold text-[var(--ag-accent-text)]">
                    {att.ext}
                  </span>
                  <span className="max-w-[160px] truncate">{att.name}</span>
                  <button
                    type="button"
                    aria-label="移除附件"
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                    className="grid h-4 w-4 place-items-center rounded hover:bg-[var(--ag-wash)]"
                  >
                    <XIcon size={10} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* 输入框 + Kettu 风格 Tab 幽灵补全提示 */}
          <div className="relative">
            {!draftText && !running && tabGhostSuggestion && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-3.5 pt-3 text-[13.5px] leading-[1.5] text-[var(--ag-ink3)]/80"
              >
                <span className="truncate">{tabGhostSuggestion}</span>
                <kbd className="shrink-0 rounded-[5px] border border-[var(--ag-hair-strong)] bg-[var(--ag-card)] px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-[var(--ag-ink3)]">
                  Tab
                </kbd>
              </div>
            )}
            <textarea
              ref={textareaRef}
              data-dock-textarea
              rows={1}
              value={draftText}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Tab' && !draftText && !running && tabGhostSuggestion) {
                  e.preventDefault();
                  onDraftChange(tabGhostSuggestion);
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (!running) submit();
                }
              }}
              placeholder={running ? '正在执行当前任务…' : ''}
              className="block max-h-[148px] min-h-[44px] w-full resize-none overflow-y-auto border-0 bg-transparent px-3.5 pb-1.5 pt-3 text-[13.5px] leading-[1.5] text-[var(--ag-ink-strong)] outline-none placeholder:text-[var(--ag-ink3)]"
            />
          </div>

          <div className="flex items-center gap-0.5 px-2 pb-2 pt-0.5">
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
              title="添加附件"
              onClick={() => fileInputRef.current?.click()}
              className="grid h-7 w-7 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink-strong)]"
            >
              <PlusIcon size={15} />
            </button>

            <button
              type="button"
              aria-label="语音输入"
              title="语音输入"
              aria-pressed={listening}
              onClick={toggleVoice}
              className={cn(
                'grid h-7 w-7 place-items-center rounded-[7px] transition-colors hover:bg-[var(--ag-wash)]',
                listening ? 'text-[var(--ag-cutaway-text)]' : 'text-[var(--ag-ink2)] hover:text-[var(--ag-ink-strong)]',
              )}
            >
              {listening ? <SquareIcon size={12} /> : <MicIcon size={14} />}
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
                className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[7px] px-2 text-[12px] text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink-strong)]"
              >
                <span className="max-w-[190px] truncate max-[1039px]:max-w-[140px]">
                  {activeProvider ? `${activeProvider.model} · 思考${thinkLabel}` : '未配置模型'}
                </span>
                <ChevronDownIcon size={12} className="shrink-0 opacity-60" />
              </button>
              {modelOpen && (
                <div
                  role="menu"
                  data-dock-menu="model"
                  className={cn(
                    KETTU_MENU_PANEL,
                    'absolute bottom-9 right-0 z-30 max-h-[290px] w-[264px] overflow-y-auto',
                  )}
                >
                  <div className={KETTU_MENU_HEADER}>
                    <span>生成周报的模型</span>
                  </div>
                  <div className={KETTU_MENU_SEP} />
                  <GlideHighlight vertical>
                    {settings.providers.map((p) => {
                      const selected = p.id === settings.activeProviderId;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          data-glide-item
                          onClick={() => onChangeProvider(p.id)}
                          className={kettuMenuItemClass(selected)}
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {p.name} · {p.model}
                          </span>
                          {selected && <CheckIcon size={13} className="shrink-0 text-[var(--ag-sky)]" />}
                        </button>
                      );
                    })}
                  </GlideHighlight>
                  <div className={KETTU_MENU_SEP} />
                  <div className={KETTU_MENU_HEADER}>
                    <span>思考强度</span>
                  </div>
                  <GlideHighlight vertical>
                    {THINK_OPTIONS.map((opt) => {
                      const selected = thinkingLevel === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          data-glide-item
                          onClick={() => onChangeThinking(opt.value)}
                          className={kettuMenuItemClass(selected)}
                        >
                          <span>{opt.label}</span>
                          {opt.hint && (
                            <small className="ml-auto text-[11px] text-[var(--ag-ink3)]">{opt.hint}</small>
                          )}
                          {selected && (
                            <CheckIcon
                              size={13}
                              className={cn('shrink-0 text-[var(--ag-sky)]', !opt.hint && 'ml-auto')}
                            />
                          )}
                        </button>
                      );
                    })}
                  </GlideHighlight>
                </div>
              )}
            </div>

            {running ? (
              <button
                type="button"
                data-dock-stop
                aria-label="停止"
                onClick={onStop}
                className="ml-1 grid h-[28px] w-[28px] place-items-center rounded-full bg-[var(--ag-action)] text-[var(--ag-action-ink)] transition-transform active:scale-95 hover:bg-[var(--ag-action-hover)]"
              >
                <SquareIcon size={11} />
              </button>
            ) : (
              <button
                type="button"
                data-dock-send
                aria-label="发送"
                onClick={submit}
                className={cn(
                  'ml-1 grid h-[28px] w-[28px] place-items-center rounded-full transition-all active:scale-95',
                  canSend
                    ? 'bg-[var(--ag-action)] text-[var(--ag-action-ink)] hover:bg-[var(--ag-action-hover)]'
                    : 'bg-[var(--ag-selected)] text-[var(--ag-ink3)] hover:text-[var(--ag-ink)]',
                )}
              >
                <ArrowUpIcon size={14} />
              </button>
            )}
          </div>
        </div>

        {/* 外托盘底部：可交互条件切换（日期 / 项目 / 模板 / 作者）+ 右侧上下文占比饼图 */}
        <ContextTray
          settings={settings}
          enabledProjects={enabledProjects}
          authors={authors}
          contextConfig={contextConfig}
          onUpdateContext={onUpdateContext}
          menuPlacement="up"
          className="px-1.5 pb-0.5 pt-1.5"
          trailing={
            <div className="ag-ctx relative shrink-0">
              <button
                type="button"
                data-dock-context
                aria-label="上下文用量（估算）"
                className="inline-flex h-[26px] items-center gap-1.5 rounded-[7px] px-2 text-[11.5px] tabular-nums text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink-strong)]"
              >
                <span
                  className="relative h-3.5 w-3.5 rounded-full"
                  style={{
                    background: `conic-gradient(var(--ag-landed) 0 ${pct}%, var(--ag-selected) ${pct}% 100%)`,
                  }}
                >
                  <span className="absolute inset-[2.5px] rounded-full bg-[var(--ag-card)]" />
                </span>
                <span>{pct}%</span>
              </button>
              <div className="ag-ctx-card ag-pop absolute bottom-8 right-0 z-30 hidden w-[250px] rounded-[12px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] p-3 text-left text-xs shadow-[var(--ag-shadow)]">
                <div className="mb-1.5 flex items-center justify-between">
                  <b className="font-semibold text-[var(--ag-ink-strong)]">上下文（估算）</b>
                  <span className="font-mono text-[11px] text-[var(--ag-ink2)]">
                    {formatTokenCount(totalTokens)} / {formatTokenCount(tokenEstimate.limit)}
                  </span>
                </div>
                <div className="mb-2 h-1 overflow-hidden rounded bg-[var(--ag-card)]">
                  <span
                    className="block h-full rounded bg-[var(--ag-landed)]"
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
          }
        />
      </div>
    </div>
  );
}
