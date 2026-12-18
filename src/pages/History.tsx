
import { useAppStore } from '@/store';
import { Report } from '@/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  SearchIcon,
  DownloadIcon,
  CopyIcon,
  BotIcon,
  SendIcon,
  TrashIcon,
  ClockIcon,
  GitCommitHorizontalIcon,
  GitBranchIcon,
  FolderIcon,
  CheckIcon,
  LoaderCircleIcon,
  FileTextIcon,
  ServerIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import dayjs from 'dayjs';
import { buildAgentHandoffPrompt } from '@/lib/agent-handoff';
import { syncReportToNotion } from '@/lib/notion';
import { useMcpRuntimeStore } from '@/store/mcp-runtime';

// dayjs 的插件与 locale 统一在 src/main.tsx 里初始化。
// 曾经放在这里，导致 import 本页就把全局 weekStart 改成周一，
// 把 Dashboard 的「本周一~本周五」算成了周二~周六。

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import { Input } from "@/components/ui/input"
import { DatePickerWithRange } from '@/components/ui/date-range-picker';
import { WeeklyActivityHeatmap } from '@/components/ui/weekly-activity-heatmap';
import { DateRange } from "react-day-picker";
import { cn } from "@/lib/utils"

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

type Scope = 'all' | 'month';

// 列表摘要：去掉标题行和 Markdown 标记，只留正文开头
function excerpt(content: string) {
  // 去掉标题行与「周报周期」抬头，只留正文
  return content.replace(/^(#.*|\**周报周期.*)$/gm, '').replace(/[*`>_]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export default function HistoryPage() {
  const { reports, deleteReport, settings } = useAppStore();
  const mcpStatus = useMcpRuntimeStore((s) => s.status);
  const mcpLanIp = useMcpRuntimeStore((s) => s.lanIp);
  const [searchParams, setSearchParams] = useSearchParams();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAgentId, setCopiedAgentId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get('report'));
  const [pendingDelete, setPendingDelete] = useState<Report | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [scope, setScope] = useState<Scope>('all');
  const [dateRange, setDateRange] = useState<DateRange | undefined>();
  const [syncingReportId, setSyncingReportId] = useState<string | null>(null);
  const exportTitle = isTauri ? "导出当前列表到本地文件" : "导出当前列表（浏览器下载）";

  // 响应从通知条「查看」跳转过来时指定的周报 ID
  const reportParam = searchParams.get('report');
  useEffect(() => {
    if (!reportParam) return;
    setSelectedId(reportParam);
    setSearchParams({}, { replace: true });
  }, [reportParam, setSearchParams]);

  const handleDelete = () => {
    if (!pendingDelete) return;
    deleteReport(pendingDelete.id);
    if (selectedId === pendingDelete.id) {
      setSelectedId(null);
    }
    setPendingDelete(null);
    toast.success("已删除", { description: "周报记录已移除" });
  };

  const handleCopy = async (report: Report) => {
    try {
      await navigator.clipboard.writeText(report.content);
      setCopiedId(report.id);
      setTimeout(() => setCopiedId(null), 2000);
      toast.success("复制成功", { description: "周报 Markdown 已复制到剪贴板" });
    } catch (err) {
      toast.error("复制失败", { description: "无法访问剪贴板" });
    }
  };

  // 复制给外部智能体（携带 Skill 地址、周报 ID 与 MCP 接入信息）
  const handleCopyForAgent = async (report: Report) => {
    const result = buildAgentHandoffPrompt(report, settings.mcp, {
      mcpUrl: mcpStatus?.running ? mcpStatus.url : null,
      lanIp: mcpLanIp,
    });
    if (!result.ok) {
      toast.error("MCP 服务未启用", { description: result.error });
      return;
    }
    try {
      await navigator.clipboard.writeText(result.prompt);
      setCopiedAgentId(report.id);
      setTimeout(() => setCopiedAgentId((cur) => (cur === report.id ? null : cur)), 2000);
      toast.success("复制成功", { description: "智能体提示词已复制到剪贴板" });
    } catch (err) {
      console.error('[HistoryPage] 复制给智能体失败:', err);
      toast.error("复制失败", { description: "无法访问剪贴板" });
    }
  };

  const handleExportAll = async () => {
    if (filteredReports.length === 0) {
      toast.error("导出失败", { description: "当前没有可导出的周报" });
      return;
    }
    try {
      const suggestedName = `周报导出_${dayjs().format('YYYYMMDD_HHmm')}.json`;
      const payload = JSON.stringify(filteredReports, null, 2);

      if (!isTauri) {
        const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = suggestedName;
        anchor.click();
        URL.revokeObjectURL(url);
        toast.success("导出成功", { description: `浏览器已下载 ${filteredReports.length} 份周报` });
        return;
      }

      const path = await save({
        defaultPath: suggestedName,
        filters: [{ name: 'JSON', extensions: ['json'] }]
      });
      if (path) {
        await writeTextFile(path, payload);
        toast.success("导出成功", { description: `已保存 ${filteredReports.length} 份周报` });
      }
    } catch (error) {
      console.error('Export failed:', error);
      toast.error("导出失败", { description: "保存文件时出错" });
    }
  };

  const handleSyncToNotion = async (report: Report) => {
    if (syncingReportId) return;

    if (!settings.notionApiKey.trim() || !settings.notionParentPageId.trim()) {
      toast.error("Notion 配置不完整", {
        description: "请先在系统配置中填写 Notion Token 和目标页面后保存",
      });
      return;
    }

    setSyncingReportId(report.id);
    try {
      const result = await syncReportToNotion(report, settings);
      const syncDescription = settings.notionSyncMode === 'subpage'
        ? '周报已创建为 Notion 子页面'
        : '周报已追加到 Notion 文档正文';
      toast.success("同步成功", {
        description: result.url ? syncDescription : "周报已完成 Notion 同步",
      });
    } catch (error: any) {
      toast.error("同步失败", {
        description: error.message || "Notion 同步失败",
      });
    } finally {
      setSyncingReportId(null);
    }
  };

  // 过滤逻辑
  const filteredReports = useMemo(() => {
    return reports.filter(report => {
      // 1. 搜索过滤
      const matchesSearch = searchQuery
        ? report.content.toLowerCase().includes(searchQuery.toLowerCase()) ||
        dayjs(report.createdAt).format('YYYY-MM-DD').includes(searchQuery)
        : true;

      // 2. 本月：按生成时间落在当前自然月
      const matchesScope = scope === 'month' ? dayjs(report.createdAt).isSame(dayjs(), 'month') : true;

      // 3. 日期范围过滤 (基于生成时间)
      let matchesDate = true;
      if (dateRange?.from) {
        const reportDate = dayjs(report.createdAt);
        const fromDate = dayjs(dateRange.from).startOf('day');
        const toDate = dateRange.to ? dayjs(dateRange.to).endOf('day') : fromDate.endOf('day');

        matchesDate = !reportDate.isBefore(fromDate) && !reportDate.isAfter(toDate);
      }

      return matchesSearch && matchesScope && matchesDate;
    }).sort((a, b) => b.createdAt - a.createdAt); // 默认按时间倒序
  }, [reports, searchQuery, scope, dateRange]);

  const selectedReport = useMemo(() =>
    reports.find(r => r.id === selectedId) || filteredReports[0] || null,
    [reports, selectedId, filteredReports]);

  const rangeLabel = (r: Report) => `${dayjs(r.dateRange.start).format('YYYY-MM-DD')} 至 ${dayjs(r.dateRange.end).format('MM-DD')}`;

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden px-6 py-5 max-[1119px]:gap-3 max-[1119px]:px-4 max-[1119px]:py-3.5">
      {/* 页头 */}
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">历史周报</h1>
          <p className="page-subtitle">共 {reports.length} 份 · 本地保存，可导出 JSON</p>
        </div>
        <Button variant="outline" onClick={handleExportAll} title={exportTitle}>
          <DownloadIcon size={16} />
          导出全部
        </Button>
      </div>

      {/* 按周查看的总览（共用 WeeklyActivityHeatmap，经典主题） */}
      <WeeklyActivityHeatmap
        reports={reports}
        selectedReportId={selectedReport?.id ?? null}
        onSelectReport={(report) => setSelectedId(report.id)}
        themeVariant="classic"
      />

      <div className="grid min-h-0 flex-1 grid-cols-[340px_minmax(0,1fr)] gap-4 max-[1119px]:grid-cols-[280px_minmax(0,1fr)] max-[1119px]:gap-3">
        {/* 左侧列表 */}
        <div className="flex min-h-0 flex-col rounded-[10px] border border-border bg-card shadow-sm">
          <div className="flex shrink-0 flex-col gap-2 border-b border-border px-3.5 py-3">
            <div className="relative">
              <SearchIcon size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="搜索周报内容…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 pl-8 text-[13px]"
              />
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex h-8 items-center rounded-md border border-border bg-muted p-[3px]">
                {(
                  [
                    ['all', '全部'],
                    ['month', '本月'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setScope(key)}
                    className={cn(
                      'h-full rounded-[5px] px-3 text-[13px] font-medium text-muted-foreground transition-colors',
                      scope === key && 'bg-card text-foreground shadow-sm'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <DatePickerWithRange
                date={dateRange}
                setDate={setDateRange}
                className="ml-auto min-w-0 flex-1 [&_button]:h-8 [&_button]:w-full [&_button]:max-w-full [&_button]:overflow-hidden [&_button]:px-2.5 [&_button]:text-xs"
              />
            </div>
          </div>

          <ScrollArea className="min-h-0 flex-1">
            {filteredReports.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground">
                <FileTextIcon size={28} className="opacity-40" />
                <p className="text-sm">{reports.length === 0 ? '还没有生成过周报' : '没有找到相关周报'}</p>
              </div>
            ) : (
              filteredReports.map((report) => {
                const isSelected = selectedReport?.id === report.id;
                return (
                  <div
                    key={report.id}
                    role="button"
                    tabIndex={0}
                    className={cn(
                      'relative cursor-pointer border-b border-border px-3.5 py-3 transition-colors hover:bg-muted/60',
                      isSelected &&
                        'bg-accent hover:bg-accent before:absolute before:bottom-2 before:left-0 before:top-2 before:w-[3px] before:rounded-r before:bg-primary'
                    )}
                    onClick={() => setSelectedId(report.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(report.id);
                      }
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <b className="truncate text-[13px] font-semibold tabular-nums">{rangeLabel(report)}</b>
                      <span className="shrink-0 text-[11px] text-muted-foreground">{dayjs(report.createdAt).fromNow()}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{excerpt(report.content)}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {report.source?.kind === 'mcp' && (
                        <span
                          data-report-mcp-badge
                          className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
                        >
                          MCP
                        </span>
                      )}
                      {report.totalCommits !== undefined && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          <GitCommitHorizontalIcon size={11} /> {report.totalCommits}
                        </span>
                      )}
                      {report.projects && report.projects.length > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          <FolderIcon size={11} /> {report.projects.length} 项目
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </ScrollArea>
        </div>

        {/* 右侧详情 */}
        <div
          data-hist-detail
          data-hist-selected-id={selectedReport?.id ?? ''}
          className="hist-detail-container flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-border bg-card shadow-sm"
        >
          {selectedReport ? (
            <>
              <div className="flex shrink-0 flex-wrap items-start gap-x-3 gap-y-2 border-b border-border px-[18px] py-4">
                <div className="min-w-[160px] flex-1">
                  <h2 className="text-[15px] font-semibold tabular-nums">{rangeLabel(selectedReport)} 周报</h2>
                  <div className="mt-1.5 flex flex-wrap gap-3.5 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <ClockIcon size={13} /> 生成于 {dayjs(selectedReport.createdAt).format('MM-DD HH:mm')}
                    </span>
                    {selectedReport.source?.kind === 'mcp' && (
                      <span data-report-mcp-source className="inline-flex items-center gap-1">
                        <ServerIcon size={13} /> 来源 {selectedReport.source.client}（MCP）
                      </span>
                    )}
                    {selectedReport.totalCommits !== undefined && (
                      <span className="inline-flex items-center gap-1">
                        <GitCommitHorizontalIcon size={13} /> {selectedReport.totalCommits} 提交
                      </span>
                    )}
                    {selectedReport.projects && selectedReport.projects.length > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <FolderIcon size={13} /> {selectedReport.projects.join('、')}
                      </span>
                    )}
                    {selectedReport.branches && selectedReport.branches.length > 0 && (
                      <span className="inline-flex items-center gap-1 break-all">
                        <GitBranchIcon size={13} className="shrink-0" /> {selectedReport.branches.join(', ')}
                      </span>
                    )}
                  </div>
                </div>
                <div
                  data-hist-actions
                  className="hist-actions-classic ml-auto flex shrink-0 flex-nowrap items-center gap-1.5"
                >
                  <Button
                    variant="outline"
                    size="sm"
                    data-hist-act="copy"
                    className="hist-act-btn-classic whitespace-nowrap"
                    title="复制周报 Markdown"
                    aria-label="复制"
                    onClick={() => handleCopy(selectedReport)}
                  >
                    {copiedId === selectedReport.id ? <CheckIcon size={14} className="text-success" /> : <CopyIcon size={14} />}
                    <span className="hist-btn-label">复制</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    data-hist-act="copy-agent"
                    className="hist-act-btn-classic whitespace-nowrap"
                    title="复制给智能体（通过 MCP 读取并填入钉钉周报）"
                    aria-label="复制给智能体"
                    onClick={() => void handleCopyForAgent(selectedReport)}
                  >
                    {copiedAgentId === selectedReport.id ? <CheckIcon size={14} className="text-success" /> : <BotIcon size={14} />}
                    <span className="hist-btn-label">复制给智能体</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    data-hist-act="notion"
                    className="hist-act-btn-classic whitespace-nowrap"
                    title="手动同步到 Notion"
                    aria-label="同步 Notion"
                    disabled={!!syncingReportId}
                    onClick={() => void handleSyncToNotion(selectedReport)}
                  >
                    {syncingReportId === selectedReport.id ? <LoaderCircleIcon size={14} className="animate-spin" /> : <SendIcon size={14} />}
                    <span className="hist-btn-label">同步 Notion</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="shrink-0 text-destructive hover:text-destructive"
                    onClick={() => setPendingDelete(selectedReport)}
                    title="删除"
                    aria-label="删除这份周报"
                  >
                    <TrashIcon size={16} />
                  </Button>
                </div>
              </div>
              <ScrollArea className="min-h-0 flex-1">
                <div className="px-7 py-5">
                  <div className="report-md">
                    <ReactMarkdown>{selectedReport.content}</ReactMarkdown>
                  </div>
                </div>
              </ScrollArea>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 text-center text-muted-foreground">
              <FileTextIcon size={40} className="opacity-30" />
              <p className="text-sm">在左侧选择一份周报查看</p>
            </div>
          )}
        </div>
      </div>
      <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>删除历史周报</DialogTitle>
            <DialogDescription>确定删除{pendingDelete ? `「${rangeLabel(pendingDelete)}」` : ''}这份周报？删除后无法恢复。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" autoFocus onClick={() => setPendingDelete(null)}>取消</Button>
            <Button variant="destructive" onClick={handleDelete}>删除周报</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
