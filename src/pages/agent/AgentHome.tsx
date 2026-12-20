import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpIcon,
  ChevronDownIcon,
  FileTextIcon,
  FolderIcon,
  MicIcon,
  PlusIcon,
  SquareIcon,
  UserIcon,
  XIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import dayjs from 'dayjs';
import { MellowDateRangePicker } from '@/components/ui/mellow-date-range-picker';
import { getActiveProvider } from '@/lib/glm';
import { cn } from '@/lib/utils';
import { PROMPT_TEMPLATES } from '@/store/prompt-templates';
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
  const [openMenu, setOpenMenu] = useState<'none' | 'date' | 'projects' | 'template' | 'author' | 'model'>('none');
  const [listening, setListening] = useState(false);
  // 持久化协议里 projectIds=[] 代表「全部启用项目」，这里单独标记用户主动点击「全不选」后的 0 选状态
  const [projectsExplicitNone, setProjectsExplicitNone] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);
  const listeningRef = useRef(false);

  useEffect(() => {
    const close = () => setOpenMenu('none');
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
  const allTemplates = useMemo(
    () => [...PROMPT_TEMPLATES, ...(settings.customTemplates ?? [])],
    [settings.customTemplates],
  );
  const currentTemplate = allTemplates.find((t) => t.id === contextConfig.templateId) ?? allTemplates[0];
  const enabledProjectIds = useMemo(() => enabledProjects.map((p) => p.id), [enabledProjects]);
  const selectedProjectIdSet = useMemo(() => {
    if (projectsExplicitNone) return new Set<string>();
    if (contextConfig.projectIds.length === 0) return new Set(enabledProjectIds);
    const enabledSet = new Set(enabledProjectIds);
    return new Set(contextConfig.projectIds.filter((id) => enabledSet.has(id)));
  }, [projectsExplicitNone, contextConfig.projectIds, enabledProjectIds]);
  const selectedProjectsCount = selectedProjectIdSet.size;
  const allProjectsSelected =
    enabledProjects.length > 0 && selectedProjectsCount === enabledProjects.length;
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
    if (enabledProjects.length > 0 && selectedProjectsCount === 0) {
      toast.error('请至少选择一个参与项目', {
        description: '当前未勾选任何项目，请在下方「0 个项目」菜单中勾选后再发送',
      });
      setOpenMenu('projects');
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

  const toggleAllProjects = () => {
    if (enabledProjects.length === 0) return;
    if (allProjectsSelected) {
      setProjectsExplicitNone(true);
      onUpdateContext({ projectIds: [] });
    } else {
      setProjectsExplicitNone(false);
      onUpdateContext({ projectIds: [] });
    }
  };

  const toggleProjectId = (id: string) => {
    const nextSet = new Set(selectedProjectIdSet);
    if (nextSet.has(id)) {
      nextSet.delete(id);
    } else {
      nextSet.add(id);
    }
    const next = enabledProjectIds.filter((pid) => nextSet.has(pid));
    if (next.length === 0) {
      setProjectsExplicitNone(true);
      onUpdateContext({ projectIds: [] });
    } else if (next.length === enabledProjectIds.length) {
      setProjectsExplicitNone(false);
      onUpdateContext({ projectIds: [] });
    } else {
      setProjectsExplicitNone(false);
      onUpdateContext({ projectIds: next });
    }
  };

  return (
    <div
      data-agent-home
      className="ag-home-responsive flex flex-1 flex-col items-center justify-center overflow-y-auto bg-[var(--ag-surface)] px-6 pb-12 pt-6"
    >
      <h2 className="ag-rise ag-home-greet m-0 mb-1.5 text-center font-[var(--ag-serif)] text-[34px] font-normal leading-[1.25] tracking-[-0.01em] text-[var(--ag-ink)]">
        {greeting}
      </h2>
      <p className="ag-rise ag-home-sub m-0 mb-7 text-center text-[13px] text-[var(--ag-ink2)]">
        本周 {enabledProjects.length} 个项目
        {weekCommitCount !== null ? `共 ${weekCommitCount} 条提交` : '正在统计提交'}
        ，要我做什么？
      </p>

      {/* 居中输入框 */}
      <div
        data-home-prompt
        className="ag-rise w-full max-w-[720px] rounded-[14px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] shadow-[0_2px_10px_rgba(21,23,28,.06)] focus-within:border-[rgba(255,98,51,.5)]"
      >
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-2.5 pt-2">
            {attachments.map((att) => (
              <span
                key={att.id}
                className="inline-flex h-[30px] items-center gap-1.5 rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-surface)] pl-1.5 pr-1 text-xs text-[var(--ag-ink)]"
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
          data-home-textarea
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="例如：生成本周周报，或按项目汇总本月提交"
          className="block min-h-[60px] w-full resize-none border-0 bg-transparent px-4 pb-1.5 pt-3.5 text-[13.5px] leading-normal text-[var(--ag-ink)] outline-none placeholder:text-[var(--ag-ink3)]"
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
            data-home-attach
            aria-label="添加附件"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-xs text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
          >
            <PlusIcon size={15} />
          </button>

          <button
            type="button"
            data-home-voice
            aria-label="按住说话"
            aria-pressed={listening}
            onClick={toggleVoice}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-xs hover:bg-[var(--ag-wash)]',
              listening ? 'text-[var(--ag-cutaway-text)]' : 'text-[var(--ag-ink2)]',
            )}
          >
            {listening ? <SquareIcon size={13} /> : <MicIcon size={14} />}
          </button>

          <span className="flex-1" />

          {/* 模型切换 */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              data-home-model
              title={activeProvider ? `${activeProvider.name} · ${activeProvider.model}` : '未配置模型'}
              onClick={() => setOpenMenu((m) => (m === 'model' ? 'none' : 'model'))}
              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[7px] px-2 text-xs text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
            >
              <span className="max-w-[200px] truncate max-[1039px]:max-w-[150px]">
                {activeProvider ? `${activeProvider.name} · ${activeProvider.model}` : '未配置模型'}
              </span>
              <ChevronDownIcon size={13} className="shrink-0" />
            </button>
            {openMenu === 'model' && (
              <div
                data-tray-menu="model"
                className="no-scrollbar ag-pop absolute bottom-9 right-0 z-30 max-h-[240px] min-w-[240px] overflow-y-auto rounded-[14px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] p-1.5 shadow-[var(--ag-shadow)]"
              >
                <div className="px-2 py-1 text-[11px] font-semibold text-[var(--ag-ink3)]">
                  生成周报的模型
                </div>
                {settings.providers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onChangeProvider(p.id);
                      setOpenMenu('none');
                    }}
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
              </div>
            )}
          </div>

          <button
            type="button"
            data-home-think
            aria-pressed={contextConfig.thinkingLevel === 'off'}
            onClick={cycleThinking}
            className={cn(
              'inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-[7px] px-2 text-xs hover:bg-[var(--ag-wash)]',
              contextConfig.thinkingLevel === 'off'
                ? 'text-[var(--ag-accent-text)]'
                : 'text-[var(--ag-ink2)]',
            )}
          >
            {contextConfig.thinkingLevel === 'off' ? '思考已关闭' : '思考已开启'}
          </button>

          <button
            type="button"
            data-home-send
            aria-label="发送"
            onClick={submit}
            className="grid h-[30px] w-[30px] place-items-center rounded-[9px] bg-[var(--ag-action)] text-white transition-colors hover:bg-[var(--ag-action-hover)]"
          >
            <ArrowUpIcon size={15} />
          </button>
        </div>

        {/* 底部本次周报条件托盘：统一高度、图标与展开态，960~1200+ 单行不换行不溢出 */}
        <div
          data-home-tray
          className="flex flex-nowrap items-center gap-1.5 rounded-b-[13px] border-t border-[var(--ag-hair)] bg-[var(--ag-card)] px-2.5 py-2"
        >
          {/* 非原生日期范围选择器（参考 Mellow date-range-picker，使用 Radix Popover 独立管理开关） */}
          <MellowDateRangePicker
            variant="agent"
            start={contextConfig.dateStart}
            end={contextConfig.dateEnd}
            onOpenChange={(nextOpen) => {
              if (nextOpen) setOpenMenu('none');
            }}
            onChange={({ start, end }) =>
              onUpdateContext({ dateStart: start, dateEnd: end })
            }
          />

          {/* 项目选择 */}
          <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              data-tray-projects
              aria-expanded={openMenu === 'projects'}
              aria-haspopup="menu"
              onClick={() => setOpenMenu((m) => (m === 'projects' ? 'none' : 'projects'))}
              className={cn(
                'inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs transition-colors',
                openMenu === 'projects'
                  ? 'border-[var(--ag-canopy)] bg-[var(--ag-card-on)] font-medium text-[var(--ag-accent-text)]'
                  : 'border-[var(--ag-hair)] bg-[var(--ag-surface)] text-[var(--ag-ink2)] hover:border-[var(--ag-hair-strong)] hover:text-[var(--ag-ink)]',
              )}
            >
              <FolderIcon size={13} className="shrink-0" />
              <span>{selectedProjectsCount} 个项目</span>
              <ChevronDownIcon
                size={11}
                className={cn('shrink-0 opacity-60 transition-transform', openMenu === 'projects' && 'rotate-180')}
              />
            </button>
            {openMenu === 'projects' && (
              <div
                data-tray-menu="projects"
                className="ag-pop absolute left-0 top-8 z-30 flex max-h-[240px] w-[260px] flex-col overflow-hidden rounded-[12px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] shadow-[var(--ag-shadow)]"
              >
                <div
                  data-tray-projects-header
                  className="flex shrink-0 items-center justify-between border-b border-[var(--ag-hair)] px-3 py-2 text-[11px] font-semibold text-[var(--ag-ink3)]"
                >
                  <span>选择参与项目</span>
                  <button
                    type="button"
                    data-tray-projects-toggle-all
                    disabled={enabledProjects.length === 0}
                    onClick={toggleAllProjects}
                    className="text-[var(--ag-accent-text)] hover:underline disabled:opacity-40"
                  >
                    {allProjectsSelected ? '全不选' : '全选'}
                  </button>
                </div>
                <div
                  data-tray-projects-list
                  className="no-scrollbar min-h-0 flex-1 overflow-y-auto p-1.5"
                >
                  {enabledProjects.length === 0 ? (
                    <div className="px-2 py-3 text-center text-xs text-[var(--ag-ink3)]">
                      暂无已启用项目
                    </div>
                  ) : (
                    enabledProjects.map((p) => {
                      const checked = selectedProjectIdSet.has(p.id);
                      return (
                        <label
                          key={p.id}
                          className="flex cursor-pointer items-center gap-2 rounded-[7px] px-2 py-1.5 text-xs text-[var(--ag-ink)] hover:bg-[var(--ag-wash)]"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleProjectId(p.id)}
                            className="accent-[var(--ag-action)]"
                          />
                          <span className="truncate">{p.alias || p.name}</span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 模板选择 */}
          <div className="relative min-w-0 max-w-[196px]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              data-tray-template
              aria-expanded={openMenu === 'template'}
              aria-haspopup="menu"
              title={currentTemplate?.name || '默认模板'}
              onClick={() => setOpenMenu((m) => (m === 'template' ? 'none' : 'template'))}
              className={cn(
                'inline-flex h-7 w-full min-w-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs transition-colors',
                openMenu === 'template'
                  ? 'border-[var(--ag-canopy)] bg-[var(--ag-card-on)] font-medium text-[var(--ag-accent-text)]'
                  : 'border-[var(--ag-hair)] bg-[var(--ag-surface)] text-[var(--ag-ink2)] hover:border-[var(--ag-hair-strong)] hover:text-[var(--ag-ink)]',
              )}
            >
              <FileTextIcon size={13} className="shrink-0" />
              <span className="min-w-0 truncate">{currentTemplate?.name || '默认模板'}</span>
              <ChevronDownIcon
                size={11}
                className={cn('shrink-0 opacity-60 transition-transform', openMenu === 'template' && 'rotate-180')}
              />
            </button>
            {openMenu === 'template' && (
              <div
                data-tray-menu="template"
                className="no-scrollbar ag-pop absolute left-0 top-8 z-30 max-h-[220px] w-[248px] overflow-y-auto rounded-[12px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] p-1.5 shadow-[var(--ag-shadow)]"
              >
                {allTemplates.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onUpdateContext({ templateId: t.id });
                      setOpenMenu('none');
                    }}
                    className={cn(
                      'block w-full truncate rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--ag-wash)]',
                      t.id === contextConfig.templateId
                        ? 'bg-[var(--ag-card-on)] font-semibold text-[var(--ag-accent-text)]'
                        : 'text-[var(--ag-ink)]',
                    )}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 作者选择 */}
          <div className="relative min-w-0 max-w-[148px]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              data-tray-author
              aria-expanded={openMenu === 'author'}
              aria-haspopup="menu"
              title={`作者：${contextConfig.authorName || '全部作者'}`}
              onClick={() => setOpenMenu((m) => (m === 'author' ? 'none' : 'author'))}
              className={cn(
                'inline-flex h-7 w-full min-w-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs transition-colors',
                openMenu === 'author'
                  ? 'border-[var(--ag-canopy)] bg-[var(--ag-card-on)] font-medium text-[var(--ag-accent-text)]'
                  : 'border-[var(--ag-hair)] bg-[var(--ag-surface)] text-[var(--ag-ink2)] hover:border-[var(--ag-hair-strong)] hover:text-[var(--ag-ink)]',
              )}
            >
              <UserIcon size={13} className="shrink-0" />
              <span className="min-w-0 truncate">{contextConfig.authorName || '全部作者'}</span>
              <ChevronDownIcon
                size={11}
                className={cn('shrink-0 opacity-60 transition-transform', openMenu === 'author' && 'rotate-180')}
              />
            </button>
            {openMenu === 'author' && (
              <div
                data-tray-menu="author"
                className="no-scrollbar ag-pop absolute right-0 top-8 z-30 max-h-[200px] w-[210px] overflow-y-auto rounded-[12px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] p-1.5 shadow-[var(--ag-shadow)]"
              >
                <button
                  type="button"
                  onClick={() => {
                    onUpdateContext({ authorName: '' });
                    setOpenMenu('none');
                  }}
                  className={cn(
                    'block w-full truncate rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--ag-wash)]',
                    !contextConfig.authorName
                      ? 'bg-[var(--ag-card-on)] font-semibold text-[var(--ag-accent-text)]'
                      : 'text-[var(--ag-ink)]',
                  )}
                >
                  全部作者
                </button>
                {authors.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => {
                      onUpdateContext({ authorName: a });
                      setOpenMenu('none');
                    }}
                    className={cn(
                      'block w-full truncate rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--ag-wash)]',
                      contextConfig.authorName === a
                        ? 'bg-[var(--ag-card-on)] font-semibold text-[var(--ag-accent-text)]'
                        : 'text-[var(--ag-ink)]',
                    )}
                  >
                    {a}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 建议按钮 */}
      <div className="ag-home-suggestions mt-[22px] flex max-w-[680px] flex-wrap justify-center gap-2">
        {HOME_SUGGESTIONS.map((label) => (
          <button
            key={label}
            type="button"
            data-home-suggestion={label}
            onClick={() => {
              setText(label);
              textareaRef.current?.focus();
            }}
            className="inline-flex h-[34px] items-center rounded-full border border-[var(--ag-hair)] bg-[var(--ag-surface)] px-3.5 text-[12.5px] text-[var(--ag-ink2)] transition-colors hover:border-[var(--ag-hair-strong)] hover:bg-[var(--ag-card)] hover:text-[var(--ag-ink)]"
          >
            {label}
          </button>
        ))}
      </div>

      {/* 3 个真实统计数字 */}
      <div className="ag-home-stats mt-[30px] grid w-full max-w-[680px] grid-cols-3 gap-2.5">
        <div className="rounded-[12px] border border-[var(--ag-hair)] px-3.5 py-3">
          <b data-home-stat-commits className="block font-[var(--ag-serif)] text-[22px] font-medium text-[var(--ag-ink)]">
            {weekCommitCount ?? '…'}
          </b>
          <span className="text-xs text-[var(--ag-ink3)]">本周提交</span>
        </div>
        <div className="rounded-[12px] border border-[var(--ag-hair)] px-3.5 py-3">
          <b data-home-stat-projects className="block font-[var(--ag-serif)] text-[22px] font-medium text-[var(--ag-ink)]">
            {activeProjectCount}
          </b>
          <span className="text-xs text-[var(--ag-ink3)]">参与项目</span>
        </div>
        <div className="rounded-[12px] border border-[var(--ag-hair)] px-3.5 py-3">
          <b data-home-stat-last className="block font-[var(--ag-serif)] text-[22px] font-medium text-[var(--ag-ink)]">
            {lastReportDate}
          </b>
          <span className="text-xs text-[var(--ag-ink3)]">上次生成周报</span>
        </div>
      </div>
    </div>
  );
}
