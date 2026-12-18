import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpIcon,
  ChevronDownIcon,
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
  ThinkingLevel,
} from '@/types';

interface AgentPromptDockProps {
  settings: AppSettings;
  thinkingLevel: ThinkingLevel;
  running: boolean;
  tokenEstimate: ContextTokenEstimate;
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
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    const close = () => setModelOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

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

  return (
    <div
      data-agent-dock
      className="pointer-events-none absolute bottom-0 left-0 right-0 flex flex-col items-center bg-gradient-to-b from-transparent via-[var(--ag-surface)] to-[var(--ag-surface)] px-6 pb-3.5 pt-6"
    >
      <div className="pointer-events-auto w-full max-w-[740px] rounded-[14px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] shadow-[0_2px_10px_rgba(21,23,28,.06)] focus-within:border-[rgba(255,98,51,.5)]">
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
          placeholder="回复，或让它停下来"
          className="block min-h-[44px] w-full resize-none border-0 bg-transparent px-3.5 pb-1 pt-2.5 text-[13.5px] leading-normal text-[var(--ag-ink)] outline-none placeholder:text-[var(--ag-ink3)]"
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
