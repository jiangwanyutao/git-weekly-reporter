import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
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
import dayjs from 'dayjs';
import { getActiveProvider } from '@/lib/glm';
import { cn } from '@/lib/utils';
import type {
  AppSettings,
  ChatAttachment,
  ConversationContextConfig,
  Project,
  Report,
  ThinkingLevel,
} from '@/types';

const HOME_SUGGESTIONS = [
  '生成本周周报',
  '生成上周周报',
  '同步到 Notion',
  '按项目汇总本月工作',
];

const GHOST_PROMPT = '生成本周周报';

function greetingByHour(hour: number): string {
  if (hour < 6) return '夜深了';
  if (hour < 12) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

interface AgentHomeProps {
  settings: AppSettings;
  enabledProjects: Project[];
  reports: Report[];
  weekCommitCount: number | null;
  activeProjectCount: number;
  authors: string[];
  contextConfig: ConversationContextConfig;
  onUpdateContext: (patch: Partial<ConversationContextConfig>) => void;
  onChangeProvider: (providerId: string) => void;
  onSend: (text: string, attachments: ChatAttachment[]) => void;
}

export function AgentHome({
  settings,
  enabledProjects,
  reports,
  weekCommitCount,
  activeProjectCount,
  authors,
  contextConfig,
  onUpdateContext,
  onChangeProvider,
  onSend,
}: AgentHomeProps) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [modelOpen, setModelOpen] = useState(false);
  const [listening, setListening] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);
  const listeningRef = useRef(false);

  useEffect(() => {
    const close = () => setModelOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  useEffect(() => {
    return () => {
      if (listeningRef.current && recognitionRef.current) {
        listeningRef.current = false;
        recognitionRef.current.stop();
      }
    };
  }, []);

  const activeProvider = getActiveProvider(settings);
  const lastReportDate = reports.length > 0 ? dayjs(reports[0].createdAt).format('MM-DD') : '—';
  const greeting = `${greetingByHour(new Date().getHours())}，${settings.authorName.trim() || '欢迎回来'}`;

  const handleFilePick = (files: FileList | null) => {
    if (!files || files.length === 0) return;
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
      listeningRef.current = false;
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    try {
      const rec = new SR();
      rec.lang = 'zh-CN';
      rec.continuous = false;
      rec.interimResults = false;
      rec.onstart = () => {
        listeningRef.current = true;
        setListening(true);
      };
      rec.onend = () => {
        listeningRef.current = false;
        setListening(false);
      };
      rec.onerror = (ev: any) => {
        listeningRef.current = false;
        setListening(false);
        toast.error('语音输入失败', { description: `语音识别错误：${ev?.error || '未知错误'}` });
      };
      rec.onresult = (ev: any) => {
        let out = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          if (ev.results[i].isFinal) out += ev.results[i][0]?.transcript ?? '';
        }
        if (out.trim()) {
          setText((prev) => (prev ? `${prev} ${out.trim()}` : out.trim()));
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
    const trimmed = text.trim();
    if (!trimmed) {
      textareaRef.current?.focus();
      return;
    }
    onSend(trimmed, attachments);
    setText('');
    setAttachments([]);
  };

  const cycleThinking = () => {
    const next: ThinkingLevel = contextConfig.thinkingLevel === 'off' ? 'low' : 'off';
    onUpdateContext({ thinkingLevel: next });
  };

  const canSend = text.trim().length > 0;

  return (
    <div
      data-agent-home
      className="ag-home-responsive flex flex-1 flex-col items-center justify-start overflow-y-auto bg-[var(--ag-surface)] px-6 pb-12 pt-[max(52px,15vh)]"
    >
      {/* Kettu 新会话头部：干净无衬线标题 + 克制副标题 */}
      <h2 className="ag-rise ag-home-greet m-0 mb-1.5 text-center text-[27px] font-medium leading-[1.28] tracking-[-0.02em] text-[var(--ag-ink-strong)]">
        {greeting}
      </h2>
      <p className="ag-rise ag-home-sub m-0 mb-6 text-center text-[13px] text-[var(--ag-ink2)]">
        本周 {enabledProjects.length} 个项目
        {weekCommitCount !== null ? `共 ${weekCommitCount} 条提交` : '正在统计提交'}
        ，按 Tab 可快速填入指令
      </p>

      {/* Kettu 同款双层嵌套 Composer：浅灰外托盘 + 内层悬浮白输入卡 */}
      <div
        data-home-prompt
        className="ag-rise w-full max-w-[720px] rounded-[18px] bg-[var(--ag-card)] p-[5px] shadow-[inset_0_0_0_0.5px_var(--ag-hair-strong)]"
      >
        <div className="rounded-[13px] bg-[var(--ag-surface)] shadow-[var(--ag-sheet-shadow)] transition-shadow focus-within:shadow-[0_0_0_1px_var(--ag-hair-strong),0_2px_10px_rgba(0,0,0,0.04)]">
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
              {attachments.map((att) => (
                <span
                  key={att.id}
                  className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] border border-[var(--ag-hair)] bg-[var(--ag-card)] pl-1.5 pr-1 text-xs text-[var(--ag-ink)]"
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

          {/* 输入框 + Kettu Tab 幽灵补全 */}
          <div className="relative">
            {!text && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-4 pt-3.5 text-[13.5px] leading-normal text-[var(--ag-ink3)]/80"
              >
                <span>{GHOST_PROMPT}</span>
                <kbd className="rounded-[5px] border border-[var(--ag-hair-strong)] bg-[var(--ag-card)] px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-[var(--ag-ink3)]">
                  Tab
                </kbd>
              </div>
            )}
            <textarea
              ref={textareaRef}
              data-home-textarea
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Tab' && !text) {
                  e.preventDefault();
                  setText(GHOST_PROMPT);
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              className="block min-h-[62px] w-full resize-none border-0 bg-transparent px-4 pb-1.5 pt-3.5 text-[13.5px] leading-normal text-[var(--ag-ink-strong)] outline-none"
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
              data-home-attach
              aria-label="添加附件"
              title="添加附件"
              onClick={() => fileInputRef.current?.click()}
              className="grid h-7 w-7 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink-strong)]"
            >
              <PlusIcon size={15} />
            </button>

            <button
              type="button"
              data-home-voice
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

            {/* 模型切换 */}
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                data-home-model
                title={activeProvider ? `${activeProvider.name} · ${activeProvider.model}` : '未配置模型'}
                onClick={() => setModelOpen((v) => !v)}
                className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[7px] px-2 text-[12px] text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink-strong)]"
              >
                <span className="max-w-[200px] truncate max-[1039px]:max-w-[150px]">
                  {activeProvider ? `${activeProvider.name} · ${activeProvider.model}` : '未配置模型'}
                </span>
                <ChevronDownIcon size={12} className="shrink-0 opacity-60" />
              </button>
              {modelOpen && (
                <div
                  data-tray-menu="model"
                  className={cn(
                    KETTU_MENU_PANEL,
                    'absolute bottom-9 right-0 z-30 max-h-[260px] w-[264px] overflow-y-auto',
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
                          onClick={() => {
                            onChangeProvider(p.id);
                            setModelOpen(false);
                          }}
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
                </div>
              )}
            </div>

            <button
              type="button"
              data-home-think
              aria-pressed={contextConfig.thinkingLevel !== 'off'}
              onClick={cycleThinking}
              className={cn(
                'inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-[7px] px-2 text-[12px] transition-colors hover:bg-[var(--ag-wash)]',
                contextConfig.thinkingLevel !== 'off'
                  ? 'font-medium text-[var(--ag-ink-strong)]'
                  : 'text-[var(--ag-ink2)]',
              )}
            >
              {contextConfig.thinkingLevel === 'off' ? '思考关闭' : '思考开启'}
            </button>

            <button
              type="button"
              data-home-send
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
          </div>
        </div>

        {/* 外托盘底部：与对话页完全统一的可交互条件托盘 */}
        <ContextTray
          settings={settings}
          enabledProjects={enabledProjects}
          authors={authors}
          contextConfig={contextConfig}
          onUpdateContext={onUpdateContext}
          menuPlacement="down"
          className="px-1.5 pb-0.5 pt-1.5"
        />
      </div>

      {/* 快捷指令建议 */}
      <div className="ag-home-suggestions mt-5 flex max-w-[680px] flex-wrap justify-center gap-1.5">
        {HOME_SUGGESTIONS.map((label) => (
          <button
            key={label}
            type="button"
            data-home-suggestion={label}
            onClick={() => {
              setText(label);
              textareaRef.current?.focus();
            }}
            className="inline-flex h-[32px] items-center rounded-full border border-[var(--ag-hair)] bg-[var(--ag-surface)] px-3.5 text-[12.5px] text-[var(--ag-ink2)] transition-colors hover:border-[var(--ag-hair-strong)] hover:bg-[var(--ag-card)] hover:text-[var(--ag-ink-strong)]"
          >
            {label}
          </button>
        ))}
      </div>

      {/* 3 个真实统计数字 */}
      <div className="ag-home-stats mt-7 grid w-full max-w-[680px] grid-cols-3 gap-2.5">
        <div className="rounded-[12px] border border-[var(--ag-hair)] bg-[var(--ag-card)]/45 px-3.5 py-3">
          <b data-home-stat-commits className="block text-[20px] font-semibold tabular-nums text-[var(--ag-ink-strong)]">
            {weekCommitCount ?? '…'}
          </b>
          <span className="text-[11.5px] text-[var(--ag-ink3)]">本周提交</span>
        </div>
        <div className="rounded-[12px] border border-[var(--ag-hair)] bg-[var(--ag-card)]/45 px-3.5 py-3">
          <b data-home-stat-projects className="block text-[20px] font-semibold tabular-nums text-[var(--ag-ink-strong)]">
            {activeProjectCount}
          </b>
          <span className="text-[11.5px] text-[var(--ag-ink3)]">参与项目</span>
        </div>
        <div className="rounded-[12px] border border-[var(--ag-hair)] bg-[var(--ag-card)]/45 px-3.5 py-3">
          <b data-home-stat-last className="block text-[20px] font-semibold tabular-nums text-[var(--ag-ink-strong)]">
            {lastReportDate}
          </b>
          <span className="text-[11.5px] text-[var(--ag-ink3)]">上次生成周报</span>
        </div>
      </div>
    </div>
  );
}
