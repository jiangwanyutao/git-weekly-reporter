import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileTextIcon, PanelRightIcon } from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import dayjs from 'dayjs';
import { estimateConversationContext, findConversationReportIds } from '@/lib/agent/conversations';
import { getScheduleTriggerSlot } from '@/lib/agent/scheduler';
import { fetchGitLogs, getProjectAuthors } from '@/lib/git';
import { desktopClient, isTauriDesktop } from '@/lib/computer';
import { getVisionProvider } from '@/lib/glm';
import { syncReportToNotion } from '@/lib/notion';
import { getReportKind } from '@/lib/period-summary';
import { filterEnabledProjects } from '@/lib/projects';
import { runReportGenerationPipeline } from '@/lib/report-generator';
import { Checkbox } from '@/components/ui/mellow';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/store';
import { PROMPT_TEMPLATES } from '@/store/prompt-templates';
import SettingsPage from '@/pages/Settings';
import type {
  AgentConversation,
  ChatAttachment,
  ConversationContextConfig,
  Report,
  ThinkingLevel,
} from '@/types';
import { AgentChatView } from './AgentChatView';
import { AgentHistoryView } from './AgentHistoryView';
import { AgentHome } from './AgentHome';
import { AgentPromptDock, type ActiveDockPlan } from './AgentPromptDock';
import { AgentRightPanel, type RightPanelTab } from './AgentRightPanel';
import { AgentSidebar, type AgentViewId } from './AgentSidebar';
import { useAgentExecutor } from './useAgentExecutor';

function defaultWeekRange(): { start: string; end: string } {
  const now = dayjs();
  const monday = now.subtract((now.day() + 6) % 7, 'day');
  return {
    start: monday.format('YYYY-MM-DD'),
    end: monday.add(4, 'day').format('YYYY-MM-DD'),
  };
}

export function AgentShell() {
  const navigate = useNavigate();
  const {
    projects,
    settings,
    reports,
    conversations,
    activeConversationId,
    setUiMode,
    updateSettings,
    addReport,
    updateReport,
    setActiveConversationId,
    addConversation,
    updateConversation,
    deleteConversation,
  } = useAppStore();

  const enabledProjects = useMemo(() => filterEnabledProjects(projects), [projects]);
  const [activeView, setActiveView] = useState<AgentViewId>('chat');
  const [showingHome, setShowingHome] = useState(() => !activeConversationId);
  const [isNarrowPanel, setIsNarrowPanel] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 1160,
  );
  const [isNarrowSidebar, setIsNarrowSidebar] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 1120,
  );
  const [sideDrawerOpen, setSideDrawerOpen] = useState(false);
  // 右侧面板默认收起，保持主对话区宽敞聚焦；生成新周报或点击「查看周报 / 右侧面板」时按需展开
  const [panelOpen, setPanelOpen] = useState(false);
  const [rightPanelTab, setRightPanelTab] = useState<RightPanelTab>('report');
  const [historyReportId, setHistoryReportId] = useState<string | null>(null);
  const [pendingDeleteConv, setPendingDeleteConv] = useState<AgentConversation | null>(null);
  const [deleteWithReports, setDeleteWithReports] = useState(false);
  const [pendingDingTalkConfirm, setPendingDingTalkConfirm] = useState<{
    reportId: string;
    rangeLabel: string;
    itemCount?: number;
    resolve: (confirmed: boolean) => void;
  } | null>(null);
  const [dockDraft, setDockDraft] = useState('');
  const [weekCommitCount, setWeekCommitCount] = useState<number | null>(null);
  const [activeProjectCount, setActiveProjectCount] = useState(0);
  const [authors, setAuthors] = useState<string[]>([]);

  const week = useMemo(() => defaultWeekRange(), []);
  const [homeContext, setHomeContext] = useState<ConversationContextConfig>(() => ({
    dateStart: week.start,
    dateEnd: week.end,
    projectIds: [],
    templateId: settings.promptTemplateId || PROMPT_TEMPLATES[0].id,
    authorName: settings.authorName || '',
    thinkingLevel: 'off',
  }));

  const executor = useAgentExecutor({
    onReportGenerated: () => {
      // 生成完周报后自动打开右侧面板并切换到「周报」tab
      setPanelOpen(true);
      setRightPanelTab('report');
    },
    requestDingTalkConfirm: (req) =>
      new Promise<boolean>((resolve) => {
        // 打开确认弹窗时立即预热后台桌面自动化进程，用户点确认时脚本已就绪
        if (isTauriDesktop()) {
          void desktopClient.warmup?.().catch(() => {});
        }
        setPendingDingTalkConfirm({ ...req, resolve });
      }),
  });
  const lastAutoSlotRef = useRef<string | null>(null);
  const lastScheduleErrorRef = useRef<string | null>(null);

  // 监听窗口断点：1160px 控制右侧面板并排/浮层，1120px 控制左侧栏展开/图标栏
  useEffect(() => {
    const mqPanel = window.matchMedia('(max-width: 1159px)');
    const mqSide = window.matchMedia('(max-width: 1119px)');
    const onPanelChange = () => {
      const narrow = mqPanel.matches;
      setIsNarrowPanel(narrow);
      if (narrow) setPanelOpen(false);
    };
    const onSideChange = () => {
      const narrow = mqSide.matches;
      setIsNarrowSidebar(narrow);
      if (!narrow) setSideDrawerOpen(false);
    };
    mqPanel.addEventListener('change', onPanelChange);
    mqSide.addEventListener('change', onSideChange);
    return () => {
      mqPanel.removeEventListener('change', onPanelChange);
      mqSide.removeEventListener('change', onSideChange);
    };
  }, []);

  // 加载本周提交统计与可选作者列表（供首页真实展示）
  useEffect(() => {
    let alive = true;
    const loadStats = async () => {
      if (enabledProjects.length === 0) {
        setWeekCommitCount(0);
        setActiveProjectCount(0);
        setAuthors([]);
        return;
      }
      const [logsList, authorLists] = await Promise.all([
        Promise.all(
          enabledProjects.map((p) =>
            fetchGitLogs(p, settings.authorName, `${week.start} 00:00:00`, `${week.end} 23:59:59`),
          ),
        ),
        Promise.all(enabledProjects.map((p) => getProjectAuthors(p.path))),
      ]);
      if (!alive) return;
      const allLogs = logsList.flat();
      setWeekCommitCount(allLogs.length);
      setActiveProjectCount(new Set(allLogs.map((l) => l.project)).size);
      const uniqueAuthors = Array.from(new Set(authorLists.flat().filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'zh-Hans-CN'),
      );
      setAuthors(uniqueAuthors);
    };
    void loadStats();
    return () => {
      alive = false;
    };
  }, [enabledProjects, settings.authorName, week.start, week.end]);

  // 全局快捷键：Ctrl+N 新对话
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setActiveView('chat');
        setShowingHome(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // 自动生成定时器：应用运行中到点后台生成周报，作为一条新对话出现在「今天」分组
  useEffect(() => {
    if (!settings.autoGenerate) return;
    lastScheduleErrorRef.current = null;
    const timer = window.setInterval(async () => {
      const st = useAppStore.getState();
      if (!st.settings.autoGenerate) return;
      let slot: string | null;
      try {
        slot = getScheduleTriggerSlot(
          st.settings.autoGenerateDay,
          st.settings.autoGenerateTime,
        );
        lastScheduleErrorRef.current = null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (lastScheduleErrorRef.current !== msg) {
          lastScheduleErrorRef.current = msg;
          toast.error('自动生成时间格式不对', { description: msg });
        }
        return;
      }
      if (!slot || lastAutoSlotRef.current === slot) return;
      lastAutoSlotRef.current = slot;

      const activeProjects = filterEnabledProjects(st.projects);
      if (activeProjects.length === 0) return;

      const range = defaultWeekRange();
      const convId = crypto.randomUUID();
      const conv: AgentConversation = {
        id: convId,
        title: `定时生成周报 · ${range.start.slice(5)} 至 ${range.end.slice(5)}`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: 'working',
        statusText: '进行中 · 定时后台生成',
        contextConfig: {
          dateStart: range.start,
          dateEnd: range.end,
          projectIds: [],
          templateId: st.settings.promptTemplateId || PROMPT_TEMPLATES[0].id,
          authorName: st.settings.authorName,
          thinkingLevel: 'off',
        },
        messages: [],
      };
      addConversation(conv);

      try {
        const logs = (
          await Promise.all(
            activeProjects.map((p) =>
              fetchGitLogs(p, st.settings.authorName, `${range.start} 00:00:00`, `${range.end} 23:59:59`),
            ),
          )
        ).flat();
        if (logs.length === 0) {
          updateConversation(convId, (c) => ({
            ...c,
            status: 'done',
            statusText: '无提交',
            messages: [
              {
                id: crypto.randomUUID(),
                role: 'assistant',
                createdAt: Date.now(),
                text: `定时生成触发（${slot}），但本周没有读取到新的 Git 提交记录。`,
              },
            ],
          }));
          return;
        }
        const res = await runReportGenerationPipeline({
          settings: st.settings,
          enabledProjects: activeProjects,
          selectedLogs: logs,
          rangeStart: range.start,
          rangeEnd: range.end,
          conversationId: convId,
          addReport,
        });
        updateConversation(convId, (c) => ({
          ...c,
          status: 'done',
          statusText: '完成',
          reportId: res.report.id,
          commits: logs,
          messages: [
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              createdAt: Date.now(),
              reportCard: {
                reportId: res.report.id,
                rangeLabel: `定时周报 · ${range.start.slice(5)} 至 ${range.end.slice(5)}`,
                itemCount: 0,
              },
              text: `已于 ${slot} 自动生成本周周报并保存到历史记录。`,
            },
          ],
        }));
        toast.success('定时周报已生成', { description: '结果已出现在「今天」对话分组' });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        updateConversation(convId, (c) => ({
          ...c,
          status: 'error',
          statusText: '失败',
          messages: [
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              createdAt: Date.now(),
              stackTraces: [{ title: '定时生成周报失败', subtitle: msg, frames: [msg] }],
            },
          ],
        }));
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [settings.autoGenerate, addConversation, addReport, updateConversation]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? conversations[0] ?? null,
    [conversations, activeConversationId],
  );

  const reportsById = useMemo(() => {
    const map = new Map<string, Report>();
    for (const r of reports) map.set(r.id, r);
    return map;
  }, [reports]);

  const activeReport = activeConversation?.reportId
    ? reportsById.get(activeConversation.reportId) ?? null
    : null;

  const activeTemplateName = useMemo(() => {
    const tplId = activeConversation?.contextConfig.templateId || settings.promptTemplateId;
    const all = [...PROMPT_TEMPLATES, ...(settings.customTemplates ?? [])];
    return all.find((t) => t.id === tplId)?.name ?? '默认模板';
  }, [activeConversation?.contextConfig.templateId, settings.promptTemplateId, settings.customTemplates]);

  const tokenEstimate = useMemo(
    () => estimateConversationContext(activeConversation, activeReport?.content ?? ''),
    [activeConversation, activeReport?.content],
  );

  const handleSendFromHome = useCallback(
    (text: string, attachments: ChatAttachment[]) => {
      const convId = crypto.randomUUID();
      const title = text.length > 28 ? `${text.slice(0, 28)}…` : text;
      const newConv: AgentConversation = {
        id: convId,
        title,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: 'working',
        statusText: '进行中',
        contextConfig: { ...homeContext },
        messages: [],
      };
      addConversation(newConv);
      setActiveView('chat');
      setShowingHome(false);
      void executor.runConversationTurn(convId, text, attachments, homeContext);
    },
    [homeContext, addConversation, executor],
  );

  const handleSendInChat = useCallback(
    (text: string, attachments: ChatAttachment[]) => {
      if (!activeConversation) {
        handleSendFromHome(text, attachments);
        return;
      }
      void executor.runConversationTurn(
        activeConversation.id,
        text,
        attachments,
        activeConversation.contextConfig,
      );
    },
    [activeConversation, executor, handleSendFromHome],
  );

  const handleRegenerate = useCallback(
    (assistantMsgId: string) => {
      if (!activeConversation) return;
      const idx = activeConversation.messages.findIndex((m) => m.id === assistantMsgId);
      const prevUser = [...activeConversation.messages.slice(0, idx)]
        .reverse()
        .find((m) => m.role === 'user');
      if (!prevUser?.text) return;
      void executor.runConversationTurn(
        activeConversation.id,
        prevUser.text,
        prevUser.attachments ?? [],
        activeConversation.contextConfig,
      );
    },
    [activeConversation, executor],
  );

  const handleSyncNotionById = useCallback(
    async (reportId: string) => {
      const report = reportsById.get(reportId);
      if (!report) return;
      try {
        await syncReportToNotion(report, settings);
        updateReport(reportId, { notionSynced: true });
        toast.success('已同步到 Notion');
      } catch (err) {
        toast.error('Notion 同步失败', {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [reportsById, settings, updateReport],
  );

  const handleRestoreCheckpoint = useCallback(
    (reportId: string, snapshot: string) => {
      updateReport(reportId, { content: snapshot });
      toast.success('已恢复到周报初稿');
    },
    [updateReport],
  );

  const handleOpenReportInHistory = useCallback((reportId: string) => {
    setHistoryReportId(reportId);
    setActiveView('history');
  }, []);

  const handleOpenReportInClassic = useCallback(
    (reportId: string) => {
      setUiMode('classic');
      navigate(`/history?report=${encodeURIComponent(reportId)}`);
    },
    [setUiMode, navigate],
  );

  const handleOpenConversation = useCallback(
    (convId: string) => {
      setActiveConversationId(convId);
      setActiveView('chat');
      setShowingHome(false);
      setSideDrawerOpen(false);
    },
    [setActiveConversationId],
  );

  const pendingDeleteReportCount = useMemo(
    () =>
      pendingDeleteConv
        ? findConversationReportIds(pendingDeleteConv.id, conversations, reports).size
        : 0,
    [pendingDeleteConv, conversations, reports],
  );

  useEffect(() => {
    if (!pendingDeleteConv) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingDeleteConv(null);
        setDeleteWithReports(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingDeleteConv]);

  useEffect(() => {
    if (!pendingDingTalkConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        pendingDingTalkConfirm.resolve(false);
        setPendingDingTalkConfirm(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingDingTalkConfirm]);

  const visionProvider = useMemo(() => getVisionProvider(settings), [settings]);

  const handleRequestDeleteConversation = useCallback((conv: AgentConversation) => {
    setDeleteWithReports(false);
    setPendingDeleteConv(conv);
  }, []);

  const handleConfirmDeleteConversation = useCallback(() => {
    if (!pendingDeleteConv) return;
    const target = pendingDeleteConv;
    const removeReports = deleteWithReports;
    const isCurrentOpen = activeConversation?.id === target.id || activeConversationId === target.id;

    // 对话正在运行时，先中止执行再删除
    executor.stopConversationExecution(target.id);
    const deletedReportCount = deleteConversation(target.id, { deleteReports: removeReports });
    if (isCurrentOpen) {
      setShowingHome(true);
    }
    setPendingDeleteConv(null);
    setDeleteWithReports(false);

    if (removeReports && deletedReportCount > 0) {
      toast.success(`已删除对话和 ${deletedReportCount} 份周报`);
    } else {
      toast.success('已删除对话');
    }
  }, [
    pendingDeleteConv,
    deleteWithReports,
    activeConversation?.id,
    activeConversationId,
    executor,
    deleteConversation,
  ]);

  const statusPillClass =
    activeConversation?.status === 'working'
      ? 'bg-[var(--ag-canopy-soft)] text-[var(--ag-accent-text)]'
      : activeConversation?.status === 'waiting'
        ? 'bg-[rgba(242,166,0,.14)] text-[var(--ag-hold-deep)]'
        : activeConversation?.status === 'error'
          ? 'bg-[rgba(227,54,90,.12)] text-[var(--ag-cutaway-text)]'
          : 'bg-[rgba(31,169,113,.14)] text-[var(--ag-ok-text)]';

  const activeDockPlan = useMemo<ActiveDockPlan | null>(() => {
    const msgs = activeConversation?.messages;
    if (!msgs || msgs.length === 0) return null;
    // 只在当前最新一轮助手消息存在多步计划（>= 2 步）时显示在输入框上方；进入下一轮自动消失
    const last = msgs[msgs.length - 1];
    if (last.role !== 'assistant' || !last.plan || last.plan.steps.length < 2) return null;
    return {
      messageId: last.id,
      title: last.plan.title,
      steps: last.plan.steps,
      running: last.plan.running,
    };
  }, [activeConversation?.messages]);

  const showRightPanel = activeView === 'chat' && !showingHome && Boolean(activeConversation) && panelOpen;
  const chatHeaderTitle = showingHome || !activeConversation ? '新对话' : activeConversation.title;
  const chatStatusLabel = activeConversation
    ? activeConversation.statusText ||
      (activeConversation.status === 'working'
        ? '进行中'
        : activeConversation.status === 'waiting'
          ? '等待确认'
          : activeConversation.status === 'error'
            ? '失败'
            : '完成')
    : '';

  const weeklyReportCount = useMemo(
    () => reports.filter((r) => getReportKind(r) === 'weekly').length,
    [reports],
  );

  return (
    <div
      data-agent-mode
      className="relative flex min-h-0 flex-1 bg-[var(--ag-sunken)] pb-1.5 pr-1.5 text-[13px] text-[var(--ag-ink)]"
    >
      <AgentSidebar
        activeView={activeView}
        showingHome={showingHome}
        conversations={conversations}
        activeConversationId={activeConversation?.id ?? null}
        reportCount={weeklyReportCount}
        settings={settings}
        collapsed={isNarrowSidebar}
        drawerOpen={sideDrawerOpen}
        onToggleDrawer={() => setSideDrawerOpen((v) => !v)}
        onCloseDrawer={() => setSideDrawerOpen(false)}
        onNewChat={() => {
          setActiveView('chat');
          setShowingHome(true);
          setSideDrawerOpen(false);
        }}
        onSelectConversation={handleOpenConversation}
        onRequestDeleteConversation={handleRequestDeleteConversation}
        onOpenView={(view) => {
          setActiveView(view);
          setSideDrawerOpen(false);
        }}
      />

      <div className="relative flex min-w-0 flex-1 gap-1.5">
        <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-[12px] border border-[var(--ag-hair)] bg-[var(--ag-surface)]">
          {/* 对话台 */}
          {activeView === 'chat' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex h-[48px] min-w-0 shrink-0 items-center gap-2.5 border-b border-[var(--ag-hair)] bg-[var(--ag-surface)]/90 pl-[18px] pr-3 backdrop-blur-sm">
                <h1 title={chatHeaderTitle} className="m-0 min-w-0 truncate text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--ag-ink)]">
                  {chatHeaderTitle}
                </h1>
                {!showingHome && activeConversation && (
                  <span
                    data-agent-status-pill
                    title={chatStatusLabel}
                    className={cn(
                      'inline-flex h-[22px] max-w-[210px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full pl-[8px] pr-[10px] text-[11px] font-semibold max-[1039px]:max-w-[156px]',
                      statusPillClass,
                    )}
                  >
                    <span
                      className={cn(
                        'h-[6.5px] w-[6.5px] shrink-0 rounded-full',
                        activeConversation.status === 'working' && 'bg-[var(--ag-canopy)] ag-breathe',
                        activeConversation.status === 'waiting' && 'bg-[var(--ag-hold)]',
                        activeConversation.status === 'error' && 'bg-[var(--ag-cutaway)]',
                        activeConversation.status !== 'working' &&
                          activeConversation.status !== 'waiting' &&
                          activeConversation.status !== 'error' &&
                          'bg-[var(--ag-landed)]',
                      )}
                    />
                    <span className="truncate">{chatStatusLabel}</span>
                  </span>
                )}
                <span className="flex-1" />
                {!showingHome && activeConversation && !panelOpen && activeReport && (
                  <button
                    type="button"
                    onClick={() => {
                      setPanelOpen(true);
                      setRightPanelTab('report');
                    }}
                    className="inline-flex h-[28px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-2.5 text-xs font-medium text-[var(--ag-ink)] transition-colors hover:border-[var(--ag-hair-strong)] hover:bg-[var(--ag-wash)]"
                  >
                    <FileTextIcon size={13} className="text-[var(--ag-accent-text)]" />
                    <span>查看周报</span>
                  </button>
                )}
                {activeConversation && (
                  <button
                    type="button"
                    data-toggle-home-btn
                    title="切换空白首页与对话"
                    onClick={() => setShowingHome((v) => !v)}
                    className="inline-flex h-[28px] shrink-0 items-center whitespace-nowrap rounded-[7px] px-2.5 text-xs text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
                  >
                    {showingHome ? '回到对话' : '空白首页'}
                  </button>
                )}
                {!showingHome && activeConversation && (
                  <button
                    type="button"
                    data-toggle-panel-btn
                    aria-label="右侧面板"
                    title={panelOpen ? '收起右侧面板' : '展开右侧面板'}
                    aria-expanded={panelOpen}
                    onClick={() => setPanelOpen((v) => !v)}
                    className={cn(
                      'relative grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[8px] transition-colors',
                      panelOpen
                        ? 'bg-[var(--ag-wash)] text-[var(--ag-ink)]'
                        : 'text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]',
                    )}
                  >
                    <PanelRightIcon size={15} />
                    {!panelOpen && activeReport && (
                      <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--ag-canopy)]" />
                    )}
                  </button>
                )}
              </div>

              {showingHome || !activeConversation ? (
                <AgentHome
                  settings={settings}
                  enabledProjects={enabledProjects}
                  reports={reports}
                  weekCommitCount={weekCommitCount}
                  activeProjectCount={activeProjectCount}
                  authors={authors}
                  contextConfig={homeContext}
                  onUpdateContext={(patch) => setHomeContext((prev) => ({ ...prev, ...patch }))}
                  onChangeProvider={(providerId) => updateSettings({ activeProviderId: providerId })}
                  onSend={handleSendFromHome}
                />
              ) : (
                <>
                  <AgentChatView
                    conversation={activeConversation}
                    reportsById={reportsById}
                    onEditUserMessage={(txt) => setDockDraft(txt)}
                    onRegenerate={handleRegenerate}
                    onSyncNotion={(rid) => void handleSyncNotionById(rid)}
                    onFillDingTalk={(rid) =>
                      void executor.runFillDingTalkForReport(activeConversation.id, rid)
                    }
                    onFeedback={(msgId) =>
                      updateConversation(activeConversation.id, (c) => ({
                        ...c,
                        messages: c.messages.map((m) =>
                          m.id === msgId ? { ...m, feedback: m.feedback === 'up' ? null : 'up' } : m,
                        ),
                      }))
                    }
                    onRestoreCheckpoint={handleRestoreCheckpoint}
                    onSelectQuestionnaire={(msgId, opt) =>
                      executor.resolveQuestionnaire(activeConversation.id, msgId, opt)
                    }
                    onPickSuggestion={(txt) => setDockDraft(txt)}
                    onViewReportDetail={handleOpenReportInHistory}
                    onOpenReportInRightPanel={() => {
                      setPanelOpen(true);
                      setRightPanelTab('report');
                    }}
                    onOpenReportInClassic={handleOpenReportInClassic}
                  />

                  <AgentPromptDock
                    settings={settings}
                    thinkingLevel={activeConversation.contextConfig.thinkingLevel}
                    running={activeConversation.status === 'working'}
                    tokenEstimate={tokenEstimate}
                    activePlan={activeDockPlan}
                    draftText={dockDraft}
                    onDraftChange={setDockDraft}
                    onChangeProvider={(providerId) => updateSettings({ activeProviderId: providerId })}
                    onChangeThinking={(level: ThinkingLevel) =>
                      updateConversation(activeConversation.id, (c) => ({
                        ...c,
                        contextConfig: { ...c.contextConfig, thinkingLevel: level },
                      }))
                    }
                    onSend={handleSendInChat}
                    onStop={() => executor.stopCurrentExecution(activeConversation.id)}
                  />
                </>
              )}
            </div>
          )}

          {/* 历史周报 */}
          {activeView === 'history' && (
            <AgentHistoryView
              initialReportId={historyReportId}
              onOpenConversation={handleOpenConversation}
            />
          )}

          {/* Agent 设置（复用真实 SettingsPage，多出自动生成、外观与模式 2 个标签页） */}
          {activeView === 'settings' && (
            <div data-agent-settings-view className="flex min-h-0 flex-1 flex-col">
              <SettingsPage embeddedMode="agent" />
            </div>
          )}
        </section>

        <AgentRightPanel
          open={showRightPanel}
          overlay={isNarrowPanel}
          activeTab={rightPanelTab}
          onTabChange={setRightPanelTab}
          conversation={activeConversation}
          report={activeReport}
          settings={settings}
          templateName={activeTemplateName}
          onClose={() => setPanelOpen(false)}
          onViewDetail={handleOpenReportInHistory}
          onFillDingTalk={
            activeConversation
              ? (rid) => void executor.runFillDingTalkForReport(activeConversation.id, rid)
              : undefined
          }
        />
      </div>

      {/* 自动填写钉钉周报前安全确认弹窗 */}
      {pendingDingTalkConfirm && (
        <div
          data-dingtalk-confirm-modal
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              pendingDingTalkConfirm.resolve(false);
              setPendingDingTalkConfirm(null);
            }
          }}
          className="fixed inset-0 z-50 grid place-items-center bg-[rgba(15,17,22,.38)]"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="agent-dingtalk-confirm-title"
            className="ag-pop w-[min(420px,calc(100vw-32px))] rounded-[10px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-[18px] pb-3.5 pt-[18px] shadow-[var(--ag-shadow)]"
          >
            <b id="agent-dingtalk-confirm-title" className="text-sm font-semibold text-[var(--ag-ink)]">
              自动填写钉钉周报
            </b>
            <p className="mb-2 mt-1.5 text-[13px] leading-relaxed text-[var(--ag-ink)]">
              即将操作钉钉窗口，期间请不要动键鼠，不会提交。
            </p>
            <p className="mb-4 text-xs text-[var(--ag-ink3)]">
              周报周期：{pendingDingTalkConfirm.rangeLabel}
              {pendingDingTalkConfirm.itemCount ? `（共 ${pendingDingTalkConfirm.itemCount} 条）` : ''}
              {visionProvider ? ` · 兜底模型：${visionProvider.name} (${visionProvider.model})` : ''}
              ；默认由本地 UIA + 离线 OCR 极速填表，过程中随时可点击底部停止按钮中断。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-dingtalk-confirm-cancel
                onClick={() => {
                  pendingDingTalkConfirm.resolve(false);
                  setPendingDingTalkConfirm(null);
                }}
                className="inline-flex h-7 items-center rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-3 text-xs font-semibold text-[var(--ag-ink)] hover:bg-[var(--ag-card)]"
              >
                取消
              </button>
              <button
                type="button"
                data-dingtalk-confirm-ok
                onClick={() => {
                  pendingDingTalkConfirm.resolve(true);
                  setPendingDingTalkConfirm(null);
                }}
                className="inline-flex h-7 items-center rounded-[7px] bg-[var(--ag-action)] px-3 text-xs font-semibold text-white hover:bg-[var(--ag-action-hover)]"
              >
                开始填写
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 删除对话确认弹窗 */}
      {pendingDeleteConv && (
        <div
          data-conv-delete-modal
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setPendingDeleteConv(null);
              setDeleteWithReports(false);
            }
          }}
          className="fixed inset-0 z-50 grid place-items-center bg-[rgba(15,17,22,.38)]"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="agent-conv-del-title"
            className="ag-pop w-[min(400px,calc(100vw-32px))] rounded-[10px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-[18px] pb-3.5 pt-[18px] shadow-[var(--ag-shadow)]"
          >
            <b id="agent-conv-del-title" className="text-sm font-semibold text-[var(--ag-ink)]">
              删除这个对话？
            </b>
            <p className="mb-3.5 mt-1.5 text-[13px] text-[var(--ag-ink2)]">
              对话记录会被删除，无法恢复。
            </p>
            {pendingDeleteReportCount > 0 && (
              <Checkbox
                themeVariant="agent"
                tone="danger"
                data-conv-del-reports-checkbox
                checked={deleteWithReports}
                onCheckedChange={(next) => setDeleteWithReports(next === true)}
                label={`同时删除这个对话生成的周报（${pendingDeleteReportCount} 份）`}
                className="mb-4 text-[12.5px]"
              />
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-conv-del-cancel
                onClick={() => {
                  setPendingDeleteConv(null);
                  setDeleteWithReports(false);
                }}
                className="inline-flex h-7 items-center rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-3 text-xs font-semibold text-[var(--ag-ink)] hover:bg-[var(--ag-card)]"
              >
                取消
              </button>
              <button
                type="button"
                data-conv-del-confirm
                onClick={handleConfirmDeleteConversation}
                className="inline-flex h-7 items-center rounded-[7px] bg-[var(--ag-cutaway)] px-3 text-xs font-semibold text-white hover:opacity-90"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
