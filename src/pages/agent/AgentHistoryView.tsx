import { useEffect, useMemo, useState } from 'react';
import {
  BotIcon,
  CalendarDaysIcon,
  CalendarRangeIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  SearchIcon,
  SendIcon,
  TrashIcon,
} from '@animateicons/react/lucide';
import { toast } from '@/components/ui/toaster';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import dayjs from 'dayjs';
import { buildAgentHandoffPrompt } from '@/lib/agent-handoff';
import {
  filterAgentHistoryReports,
  reportExcerpt,
  type HistoryScope,
} from '@/lib/agent/history-filter';
import { syncReportToNotion } from '@/lib/notion';
import {
  formatReportDisplayTitle,
  getReportKind,
  isWeeklyReport,
  reportKindLabel,
} from '@/lib/period-summary';
import { PeriodSummaryDialog } from '@/components/PeriodSummaryDialog';
import { PeriodReportView } from '@/components/period-report';
import { SegmentedControl } from '@/components/ui/mellow';
import { WeeklyActivityHeatmap } from '@/components/ui/weekly-activity-heatmap';
import { WindowControls, handleWindowDrag } from '@/components/ui/window-controls';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/store';
import { useMcpRuntimeStore } from '@/store/mcp-runtime';
import type { Report, ReportKind } from '@/types';
import { AgentReportContent } from './AgentReportCard';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

interface AgentHistoryViewProps {
  initialReportId?: string | null;
  onOpenConversation: (conversationId: string) => void;
}

function formatRangeTitle(r: Report): string {
  return formatReportDisplayTitle(r);
}

function reportStatusBadge(r: Report): { cls: string; text: string } {
  if (r.status === 'failed') {
    return { cls: 'bg-[rgba(227,54,90,.12)] text-[var(--ag-cutaway-text)]', text: '失败' };
  }
  return { cls: 'bg-[rgba(31,169,113,.14)] text-[var(--ag-ok-text)]', text: '完成' };
}

const KIND_HEADER_TITLE: Record<ReportKind, string> = {
  weekly: '历史周报',
  monthly: '月度总结',
  yearly: '年度总结',
};

const KIND_EMPTY_TEXT: Record<ReportKind, string> = {
  weekly: '还没有生成过周报',
  monthly: '还没有月度总结',
  yearly: '还没有年度总结',
};

export function AgentHistoryView({ initialReportId, onOpenConversation }: AgentHistoryViewProps) {
  const { reports, conversations, settings, deleteReport, updateReport } = useAppStore();
  const mcpStatus = useMcpRuntimeStore((s) => s.status);
  const mcpLanIp = useMcpRuntimeStore((s) => s.lanIp);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<HistoryScope>('all');
  const [kindFilter, setKindFilter] = useState<ReportKind>(() => {
    if (initialReportId) {
      const target = reports.find((r) => r.id === initialReportId);
      if (target) return getReportKind(target);
    }
    return 'weekly';
  });
  const [summaryDialog, setSummaryDialog] = useState<{ open: boolean; mode: 'monthly' | 'yearly' }>({
    open: false,
    mode: 'monthly',
  });
  const [selectedId, setSelectedId] = useState<string | null>(initialReportId ?? null);
  const [pendingDelete, setPendingDelete] = useState<Report | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAgentId, setCopiedAgentId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  useEffect(() => {
    if (initialReportId) {
      const target = reports.find((r) => r.id === initialReportId);
      if (target) {
        setKindFilter(getReportKind(target));
      }
      setSelectedId(initialReportId);
      setQuery('');
      setScope('all');
    }
  }, [initialReportId]);

  useEffect(() => {
    if (!pendingDelete) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingDelete(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingDelete]);

  const kindTotal = useMemo(
    () => reports.filter((r) => getReportKind(r) === kindFilter).length,
    [reports, kindFilter],
  );

  const filtered = useMemo(
    () => filterAgentHistoryReports(reports, query, scope, undefined, kindFilter),
    [reports, query, scope, kindFilter],
  );

  const selected = useMemo(
    () =>
      filtered.find((r) => r.id === selectedId) ??
      filtered[0] ??
      null,
    [filtered, selectedId],
  );

  const linkedConversationId = useMemo(() => {
    if (!selected) return null;
    if (selected.conversationId && conversations.some((c) => c.id === selected.conversationId)) {
      return selected.conversationId;
    }
    const found = conversations.find((c) => c.reportId === selected.id);
    return found?.id ?? null;
  }, [selected, conversations]);

  const handleCopy = async (r: Report) => {
    try {
      await navigator.clipboard.writeText(r.content);
      setCopiedId(r.id);
      setTimeout(() => setCopiedId((cur) => (cur === r.id ? null : cur)), 1600);
      toast.success('已复制', { description: '周报正文已复制到剪贴板' });
    } catch (error) {
      console.error('[AgentHistoryView] 复制周报正文失败:', error);
      toast.error('复制失败', { description: '无法访问剪贴板' });
    }
  };

  // 复制给外部智能体（携带 Skill 地址、周报 ID 与 MCP 接入信息）
  const handleCopyForAgent = async (r: Report) => {
    const result = buildAgentHandoffPrompt(r, settings.mcp, {
      mcpUrl: mcpStatus?.running ? mcpStatus.url : null,
      lanIp: mcpLanIp,
    });
    if (!result.ok) {
      toast.error('MCP 服务未启用', { description: result.error });
      return;
    }
    try {
      await navigator.clipboard.writeText(result.prompt);
      setCopiedAgentId(r.id);
      setTimeout(() => setCopiedAgentId((cur) => (cur === r.id ? null : cur)), 1600);
      toast.success('已复制给智能体', { description: '智能体提示词已复制到剪贴板' });
    } catch (error) {
      console.error('[AgentHistoryView] 复制给智能体失败:', error);
      toast.error('复制失败', { description: '无法访问剪贴板' });
    }
  };

  const handleExportMarkdown = async (r: Report) => {
    const fileName = `周报_${r.dateRange.start || dayjs(r.createdAt).format('YYYY-MM-DD')}.md`;
    try {
      if (!isTauri) {
        const blob = new Blob([r.content], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
        toast.success('已导出 Markdown', { description: fileName });
        return;
      }
      const targetPath = await save({
        defaultPath: fileName,
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (targetPath) {
        await writeTextFile(targetPath, r.content);
        toast.success('已导出 Markdown', { description: targetPath });
      }
    } catch (error) {
      toast.error('导出 Markdown 失败', {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const handleExportAll = async () => {
    if (filtered.length === 0) {
      toast.error('没有可导出的周报');
      return;
    }
    const fileName = `周报导出_${dayjs().format('YYYYMMDD_HHmm')}.json`;
    const payload = JSON.stringify(filtered, null, 2);
    try {
      if (!isTauri) {
        const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
        toast.success(`已导出 ${filtered.length} 份`);
        return;
      }
      const targetPath = await save({
        defaultPath: fileName,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (targetPath) {
        await writeTextFile(targetPath, payload);
        toast.success(`已导出 ${filtered.length} 份`, { description: targetPath });
      }
    } catch (error) {
      toast.error('导出全部失败', {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const handleSyncNotion = async (r: Report) => {
    if (syncingId) return;
    if (!settings.notionApiKey.trim() || !settings.notionParentPageId.trim()) {
      toast.error('Notion 配置不完整', {
        description: '请先在设置页填写 Notion Integration Token 和目标父页面',
      });
      return;
    }
    setSyncingId(r.id);
    try {
      await syncReportToNotion(r, settings);
      updateReport(r.id, { notionSynced: true });
      toast.success('已同步到 Notion');
    } catch (error) {
      toast.error('Notion 同步失败', {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSyncingId(null);
    }
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    deleteReport(pendingDelete.id);
    if (selectedId === pendingDelete.id) setSelectedId(null);
    setPendingDelete(null);
    toast.success('已删除周报');
  };

  const btnSm =
    'inline-flex h-[26px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-2.5 text-xs font-semibold text-[var(--ag-ink)] transition-colors hover:bg-[var(--ag-card)] disabled:opacity-50';

  return (
    <div data-agent-history-view className="flex min-h-0 flex-1 flex-col">
      {/* 唯一一体化顶栏：窗口拖拽 + 标题数量 + 总结/导出按钮 + 右上角窗口控制 */}
      <div
        onMouseDown={handleWindowDrag}
        className="flex h-[44px] shrink-0 items-center gap-2 border-b border-[var(--ag-hair)] pl-4 pr-2.5 select-none"
      >
        <h1 className="m-0 text-[13.5px] font-semibold text-[var(--ag-ink-strong)]">
          {KIND_HEADER_TITLE[kindFilter]}
        </h1>
        <span
          data-agent-hist-total
          className="inline-flex h-5 items-center rounded-[6px] bg-[var(--ag-card)] px-1.5 text-[11px] font-medium tabular-nums text-[var(--ag-ink2)]"
        >
          {kindTotal}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          data-open-monthly-summary
          onClick={() => setSummaryDialog({ open: true, mode: 'monthly' })}
          className={btnSm}
        >
          <CalendarDaysIcon size={13} />
          月度总结
        </button>
        <button
          type="button"
          data-open-yearly-summary
          onClick={() => setSummaryDialog({ open: true, mode: 'yearly' })}
          className={btnSm}
        >
          <CalendarRangeIcon size={13} />
          年度总结
        </button>
        <button type="button" data-hist-export-all onClick={() => void handleExportAll()} className={btnSm}>
          <DownloadIcon size={13} />
          导出全部
        </button>
        <WindowControls />
      </div>

      {/* 按周查看的总览（共用 WeeklyActivityHeatmap，Agent 主题，仅统计周报） */}
      <div className="shrink-0 border-b border-[var(--ag-hair)] px-3 py-2.5">
        <WeeklyActivityHeatmap
          reports={reports}
          selectedReportId={selected?.id ?? null}
          onSelectReport={(report) => {
            setKindFilter('weekly');
            setSelectedId(report.id);
          }}
          themeVariant="agent"
        />
      </div>

      {/* 主体：左列表 + 右详情（< 1120px 左列表收窄至 268px 给详情腾出阅读宽度） */}
      <div className="grid min-h-0 flex-1 grid-cols-[320px_minmax(0,1fr)] max-[1119px]:grid-cols-[268px_minmax(0,1fr)]">
        <div className="flex min-h-0 flex-col border-r border-[var(--ag-hair)]">
          <div className="flex flex-col gap-2 border-b border-[var(--ag-hair)] p-3">
            <label className="flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--ag-hair-strong)] px-2.5 text-[var(--ag-ink3)] focus-within:border-[rgba(255,98,51,.5)]">
              <SearchIcon size={14} />
              <input
                data-hist-search
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索周报内容…"
                aria-label="搜索周报内容"
                className="min-w-0 flex-1 border-0 bg-transparent text-[13px] text-[var(--ag-ink)] outline-none placeholder:text-[var(--ag-ink3)]"
              />
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <SegmentedControl
                size="sm"
                themeVariant="agent"
                aria-label="时间范围"
                value={scope}
                onValueChange={(val) => setScope(val as HistoryScope)}
                options={[
                  { value: 'all', label: '全部', itemDataAttrs: { 'data-hist-scope': 'all' } },
                  { value: 'month', label: '本月', itemDataAttrs: { 'data-hist-scope': 'month' } },
                ]}
              />
              <SegmentedControl
                size="sm"
                themeVariant="agent"
                aria-label="报告类型"
                value={kindFilter}
                onValueChange={(val) => setKindFilter(val as ReportKind)}
                options={[
                  { value: 'weekly', label: '周报', itemDataAttrs: { 'data-hist-kind': 'weekly' } },
                  { value: 'monthly', label: '月度总结', itemDataAttrs: { 'data-hist-kind': 'monthly' } },
                  { value: 'yearly', label: '年度总结', itemDataAttrs: { 'data-hist-kind': 'yearly' } },
                ]}
              />
            </div>
          </div>

          <div data-hist-items className="no-scrollbar flex-1 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <div className="px-3 py-12 text-center text-[12.5px] text-[var(--ag-ink3)]">
                {kindTotal === 0 ? KIND_EMPTY_TEXT[kindFilter] : '没有找到相关报告'}
              </div>
            ) : (
              filtered.map((r) => {
                const isSel = selected?.id === r.id;
                const badge = reportStatusBadge(r);
                const kind = getReportKind(r);
                return (
                  <button
                    key={r.id}
                    type="button"
                    data-hist-item={r.id}
                    data-report-kind={kind}
                    aria-current={isSel ? 'true' : 'false'}
                    onClick={() => setSelectedId(r.id)}
                    className={cn(
                      'relative mt-0.5 block w-full rounded-[8px] px-3 py-2.5 text-left transition-colors first:mt-0',
                      isSel
                        ? 'bg-[var(--ag-selected)]'
                        : 'hover:bg-[var(--ag-wash)]',
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <b className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--ag-ink)]">
                        {formatRangeTitle(r)}
                      </b>
                      <small className="shrink-0 text-[11px] text-[var(--ag-ink3)]">
                        {dayjs(r.createdAt).fromNow()}
                      </small>
                    </span>
                    <p className="mb-1.5 mt-1 line-clamp-2 text-xs leading-[1.55] text-[var(--ag-ink2)]">
                      {reportExcerpt(r.content)}
                    </p>
                    <span className="flex flex-wrap items-center gap-1">
                      <span
                        data-report-kind-badge={kind}
                        className={cn(
                          'inline-flex h-5 items-center rounded-[6px] px-1.5 text-[11px] font-semibold',
                          kind === 'monthly'
                            ? 'bg-[rgba(94,155,255,.14)] text-[var(--ag-sky)]'
                            : kind === 'yearly'
                              ? 'bg-[rgba(242,166,0,.15)] text-[var(--ag-hold-deep)]'
                              : 'border border-[var(--ag-hair)] bg-[var(--ag-card)] text-[var(--ag-ink2)]',
                        )}
                      >
                        {reportKindLabel(kind)}
                      </span>
                      {r.totalCommits !== undefined && (
                        <span className="inline-flex h-5 items-center rounded-[6px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 text-[11px] font-semibold text-[var(--ag-ink2)]">
                          {r.totalCommits} 提交
                        </span>
                      )}
                      {r.projects && r.projects.length > 0 && (
                        <span className="inline-flex h-5 items-center rounded-[6px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 text-[11px] font-semibold text-[var(--ag-ink2)]">
                          {r.projects.length} 项目
                        </span>
                      )}
                      {r.source?.kind === 'mcp' && (
                        <span className="inline-flex h-5 items-center rounded-[6px] bg-[var(--ag-canopy-soft)] px-1.5 text-[11px] font-semibold text-[var(--ag-accent-text)]">
                          MCP
                        </span>
                      )}
                      <span className="flex-1" />
                      <span
                        className={cn(
                          'inline-flex h-[22px] items-center rounded-full px-2 text-[11px] font-semibold',
                          badge.cls,
                        )}
                      >
                        {badge.text}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* 右侧详情 */}
        <div
          data-hist-detail
          data-hist-selected-id={selected?.id ?? ''}
          className="hist-detail-container flex min-h-0 min-w-0 flex-col"
        >
          {selected ? (
            <>
              <div className="flex shrink-0 flex-col gap-2 border-b border-[var(--ag-hair)] px-6 py-3.5">
                {/* 第 1 行：标题 + 状态 + 操作按钮（互不挤压元信息） */}
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="m-0 text-[15px] font-semibold tracking-[-0.01em] text-[var(--ag-ink-strong)]">
                    {isWeeklyReport(selected) ? `${formatRangeTitle(selected)} 周报` : formatRangeTitle(selected)}
                  </h2>
                  {isWeeklyReport(selected) && (
                    <span
                      className={cn(
                        'inline-flex h-5 items-center rounded-[6px] px-1.5 text-[11px] font-medium',
                        reportStatusBadge(selected).cls,
                      )}
                    >
                      {reportStatusBadge(selected).text}
                    </span>
                  )}
                  <div
                    data-hist-actions
                    className="hist-actions-agent ml-auto flex shrink-0 flex-nowrap items-center justify-end gap-1.5"
                  >
                    {linkedConversationId && (
                      <button
                        type="button"
                        data-hist-act="open-chat"
                        title="打开对应对话"
                        aria-label="打开对话"
                        onClick={() => onOpenConversation(linkedConversationId)}
                        className={cn(btnSm, 'hist-act-btn')}
                      >
                        <ExternalLinkIcon size={13} />
                        <span className="hist-btn-label">打开对话</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-hist-act="copy"
                      title="复制周报正文"
                      aria-label="复制"
                      onClick={() => void handleCopy(selected)}
                      className={cn(btnSm, 'hist-act-btn', copiedId === selected.id && 'text-[var(--ag-ok-text)]')}
                    >
                      {copiedId === selected.id ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                      <span className="hist-btn-label">{copiedId === selected.id ? '已复制' : '复制'}</span>
                    </button>
                    {isWeeklyReport(selected) && (
                      <button
                        type="button"
                        data-hist-act="copy-agent"
                        title="复制给智能体（通过 MCP 读取并填入钉钉周报）"
                        aria-label="复制给智能体"
                        onClick={() => void handleCopyForAgent(selected)}
                        className={cn(btnSm, 'hist-act-btn', copiedAgentId === selected.id && 'text-[var(--ag-ok-text)]')}
                      >
                        {copiedAgentId === selected.id ? <CheckIcon size={13} /> : <BotIcon size={13} />}
                        <span className="hist-btn-label">{copiedAgentId === selected.id ? '已复制' : '给智能体'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-hist-act="notion"
                      title={selected.notionSynced ? 'Notion 已同步，点击重新同步' : '同步到 Notion'}
                      aria-label="同步 Notion"
                      disabled={syncingId === selected.id}
                      onClick={() => void handleSyncNotion(selected)}
                      className={cn(btnSm, 'hist-act-btn', selected.notionSynced && 'text-[var(--ag-ok-text)]')}
                    >
                      {syncingId === selected.id ? (
                        <LoaderCircleIcon size={13} className="animate-spin" />
                      ) : (
                        <SendIcon size={13} />
                      )}
                      <span className="hist-btn-label">
                        {syncingId === selected.id ? '同步中…' : selected.notionSynced ? '已同步 Notion' : 'Notion'}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-hist-act="md"
                      title="导出 Markdown"
                      aria-label="导出 Markdown"
                      onClick={() => void handleExportMarkdown(selected)}
                      className={cn(btnSm, 'hist-act-btn')}
                    >
                      <DownloadIcon size={13} />
                      <span className="hist-btn-label">导出</span>
                    </button>
                    <button
                      type="button"
                      data-hist-act="del"
                      onClick={() => setPendingDelete(selected)}
                      aria-label="删除这份周报"
                      title="删除"
                      className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[7px] text-[var(--ag-cutaway-text)] hover:bg-[var(--ag-wash)]"
                    >
                      <TrashIcon size={14} />
                    </button>
                  </div>
                </div>

                {/* 第 2 行：全宽紧凑元信息条（多分支自动收拢为计数，悬停查看完整列表） */}
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--ag-ink3)]">
                  <span>{dayjs(selected.createdAt).format('MM-DD HH:mm')}</span>
                  {selected.sourceReportIds && selected.sourceReportIds.length > 0 && (
                    <>
                      <span className="opacity-40">·</span>
                      <span>汇总 {selected.sourceReportIds.length} 周</span>
                    </>
                  )}
                  {selected.totalCommits !== undefined && (
                    <>
                      <span className="opacity-40">·</span>
                      <span>{selected.totalCommits} 提交</span>
                    </>
                  )}
                  {selected.projects && selected.projects.length > 0 && (
                    <>
                      <span className="opacity-40">·</span>
                      <span title={selected.projects.join('、')} className="max-w-[260px] truncate">
                        {selected.projects.join('、')}
                      </span>
                    </>
                  )}
                  {selected.branches && selected.branches.length > 0 && (
                    <>
                      <span className="opacity-40">·</span>
                      <span
                        title={`分支：${selected.branches.join(', ')}`}
                        className="cursor-default underline decoration-dotted underline-offset-2"
                      >
                        {selected.branches.length <= 2
                          ? selected.branches.join(', ')
                          : `${selected.branches.length} 个分支`}
                      </span>
                    </>
                  )}
                  {selected.templateName && (
                    <>
                      <span className="opacity-40">·</span>
                      <span>{selected.templateName}</span>
                    </>
                  )}
                  {selected.source?.kind === 'mcp' && (
                    <>
                      <span className="opacity-40">·</span>
                      <span>MCP · {selected.source.client}</span>
                    </>
                  )}
                </div>
              </div>

              {isWeeklyReport(selected) ? (
                <div className="flex-1 overflow-y-auto px-6 pb-8 pt-4">
                  <div className="max-w-[780px]">
                    <AgentReportContent
                      content={selected.content}
                      kind={selected.kind}
                      citations={selected.citations}
                    />
                  </div>
                </div>
              ) : (
                <div className="min-h-0 flex-1 overflow-hidden">
                  <PeriodReportView
                    report={selected}
                    themeVariant="agent"
                    onRegenerated={(next) => {
                      setKindFilter(getReportKind(next));
                      setScope('all');
                      setQuery('');
                      setSelectedId(next.id);
                    }}
                  />
                </div>
              )}
            </>
          ) : (
            <div className="m-auto text-[12.5px] text-[var(--ag-ink3)]">
              在左侧选择一份周报查看
            </div>
          )}
        </div>
      </div>

      {/* 删除确认弹窗 */}
      <PeriodSummaryDialog
        open={summaryDialog.open}
        mode={summaryDialog.mode}
        onOpenChange={(open) => setSummaryDialog((prev) => ({ ...prev, open }))}
        onCreated={(report) => {
          setKindFilter(getReportKind(report));
          setScope('all');
          setQuery('');
          setSelectedId(report.id);
        }}
        themeVariant="agent"
      />

      {pendingDelete && (
        <div
          data-hist-delete-modal
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingDelete(null);
          }}
          className="fixed inset-0 z-50 grid place-items-center bg-[rgba(15,17,22,.38)]"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="agent-del-title"
            className="ag-pop w-[min(400px,calc(100vw-32px))] rounded-[10px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-[18px] pb-3.5 pt-[18px] shadow-[var(--ag-shadow)]"
          >
            <b id="agent-del-title" className="text-sm font-semibold text-[var(--ag-ink)]">
              删除历史周报
            </b>
            <p className="mb-4 mt-1.5 text-[13px] text-[var(--ag-ink2)]">
              确定删除「{formatRangeTitle(pendingDelete)}」这份周报？删除后无法恢复。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-hist-del-cancel
                onClick={() => setPendingDelete(null)}
                className="inline-flex h-7 items-center rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-3 text-xs font-semibold text-[var(--ag-ink)] hover:bg-[var(--ag-card)]"
              >
                取消
              </button>
              <button
                type="button"
                data-hist-del-confirm
                onClick={confirmDelete}
                className="inline-flex h-7 items-center rounded-[7px] bg-[var(--ag-cutaway)] px-3 text-xs font-semibold text-white hover:opacity-90"
              >
                删除周报
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
