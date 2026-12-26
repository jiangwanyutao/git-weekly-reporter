import { useCallback, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BotIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  FileCodeIcon,
  FileIcon,
  FilePlusIcon,
  FileTextIcon,
  FolderIcon,
  InfoIcon,
  PanelRightIcon,
  SendIcon,
} from '@animateicons/react/lucide';
import { GlideHighlight } from '@/components/ui/glide-highlight';
import { toast } from '@/components/ui/toaster';
import { buildAgentHandoffPrompt } from '@/lib/agent-handoff';
import { parseReportGroups } from '@/lib/agent/citations';
import { springs } from '@/lib/motion';
import { isWeeklyReport } from '@/lib/period-summary';
import { PeriodReportView } from '@/components/period-report';
import { useMcpRuntimeStore } from '@/store/mcp-runtime';
import { AgentReportContent } from './AgentReportCard';
import type { AgentConversation, AppSettings, FileChange, Report } from '@/types';
import { cn } from '@/lib/utils';

export type RightPanelTab = 'report' | 'overview' | 'files';

interface TreeNode {
  name: string;
  children: Map<string, TreeNode>;
  file?: FileChange;
}

function buildDirectoryTree(files: FileChange[]): TreeNode {
  const root: TreeNode = { name: '', children: new Map() };
  for (const file of files) {
    const segments = file.path.replace(/\\/g, '/').split('/').filter(Boolean);
    let node = root;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      let next = node.children.get(seg);
      if (!next) {
        next = { name: seg, children: new Map() };
        node.children.set(seg, next);
      }
      if (i === segments.length - 1) {
        next.file = file;
      }
      node = next;
    }
  }
  return root;
}

function renderTreeNodes(node: TreeNode, prefix: string) {
  const entries = Array.from(node.children.values()).sort((a, b) => {
    const aIsDir = a.children.size > 0 && !a.file;
    const bIsDir = b.children.size > 0 && !b.file;
    if (aIsDir !== bIsDir) return aIsDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return entries.map((entry) => {
    const key = `${prefix}/${entry.name}`;
    if (entry.children.size > 0 && !entry.file) {
      return (
        <li key={key}>
          <details open>
            <summary className="flex h-[26px] cursor-pointer list-none items-center gap-1.5 rounded-[6px] px-1.5 text-[12.5px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)]">
              <ChevronRightIcon size={12} className="shrink-0 text-[var(--ag-ink3)]" />
              <FolderIcon size={14} className="shrink-0" />
              <span className="truncate">{entry.name}</span>
            </summary>
            <ul className="m-0 list-none pl-4">{renderTreeNodes(entry, key)}</ul>
          </details>
        </li>
      );
    }
    const f = entry.file;
    return (
      <li key={key}>
        <span
          title={f?.status === 'added' ? '新增文件' : f?.status === 'deleted' ? '删除文件' : '修改文件'}
          className="flex h-[26px] items-center gap-1.5 rounded-[6px] px-1.5 text-[12.5px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)]"
        >
          {f?.status === 'added' ? (
            <FilePlusIcon size={14} className="shrink-0 text-[var(--ag-ok-text)]" />
          ) : (
            <FileIcon size={14} className="shrink-0 text-[var(--ag-hold-deep)]" />
          )}
          <span className="truncate">{entry.name}</span>
          {f && (
            <span className="ml-auto shrink-0 font-mono text-[11px] text-[var(--ag-ink3)]">
              {f.added > 0 ? `+${f.added}` : ''}
              {f.added > 0 && f.deleted > 0 ? ' ' : ''}
              {f.deleted > 0 ? `−${f.deleted}` : ''}
            </span>
          )}
        </span>
      </li>
    );
  });
}

interface AgentRightPanelProps {
  open: boolean;
  overlay?: boolean;
  activeTab: RightPanelTab;
  onTabChange: (tab: RightPanelTab) => void;
  conversation: AgentConversation | null;
  report: Report | null;
  settings: AppSettings;
  templateName: string;
  onClose: () => void;
  onViewDetail: (reportId: string) => void;
  onFillDingTalk?: (reportId: string) => void;
}

export function AgentRightPanel({
  open,
  overlay = false,
  activeTab,
  onTabChange,
  conversation,
  report,
  settings,
  templateName,
  onClose,
  onViewDetail,
  onFillDingTalk,
}: AgentRightPanelProps) {
  const mcpStatus = useMcpRuntimeStore((s) => s.status);
  const mcpLanIp = useMcpRuntimeStore((s) => s.lanIp);
  const [copiedReport, setCopiedReport] = useState(false);
  const [copiedAgent, setCopiedAgent] = useState(false);
  const [panelWidth, setPanelWidth] = useState(372);
  const [resizing, setResizing] = useState(false);
  const dragStartRef = useRef<{ x: number; width: number } | null>(null);

  const handleResizeStart = useCallback(
    (e: React.MouseEvent) => {
      if (overlay) return;
      e.preventDefault();
      dragStartRef.current = { x: e.clientX, width: panelWidth };
      setResizing(true);
      const onMove = (ev: MouseEvent) => {
        if (!dragStartRef.current) return;
        const delta = dragStartRef.current.x - ev.clientX;
        const next = Math.min(560, Math.max(300, dragStartRef.current.width + delta));
        setPanelWidth(next);
      };
      const onUp = () => {
        dragStartRef.current = null;
        setResizing(false);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [overlay, panelWidth],
  );

  const reportItemCount = useMemo(
    () =>
      report
        ? parseReportGroups(report.content).reduce((sum, g) => sum + g.items.length, 0)
        : 0,
    [report],
  );

  const filesByProject = useMemo(() => {
    const map = new Map<string, FileChange[]>();
    for (const f of conversation?.changedFiles ?? []) {
      const list = map.get(f.project) ?? [];
      list.push(f);
      map.set(f.project, list);
    }
    return Array.from(map.entries());
  }, [conversation?.changedFiles]);

  const commitCountByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of conversation?.commits ?? []) {
      map.set(c.project, (map.get(c.project) ?? 0) + 1);
    }
    return map;
  }, [conversation?.commits]);

  const handleCopy = () => {
    if (!report) return;
    navigator.clipboard.writeText(report.content).then(
      () => {
        setCopiedReport(true);
        window.setTimeout(() => setCopiedReport(false), 1600);
        toast.success('已复制周报正文');
      },
      () => toast.error('复制失败', { description: '没有允许读写剪贴板' }),
    );
  };

  const handleCopyForAgent = () => {
    if (!report) return;
    const result = buildAgentHandoffPrompt(report, settings.mcp, {
      mcpUrl: mcpStatus?.running ? mcpStatus.url : null,
      lanIp: mcpLanIp,
    });
    if (!result.ok) {
      toast.error('MCP 服务未启用', { description: result.error });
      return;
    }
    navigator.clipboard.writeText(result.prompt).then(
      () => {
        setCopiedAgent(true);
        window.setTimeout(() => setCopiedAgent(false), 1600);
        toast.success('已复制给智能体', { description: '智能体提示词已复制到剪贴板' });
      },
      () => toast.error('复制失败', { description: '没有允许读写剪贴板' }),
    );
  };

  const thinkingLabel =
    conversation?.contextConfig.thinkingLevel === 'high'
      ? '高'
      : conversation?.contextConfig.thinkingLevel === 'low'
        ? '低'
        : '已关闭';

  return (
    <AnimatePresence initial={false}>
      {open && (
        <>
          {overlay && (
            <motion.div
              key="right-panel-scrim"
              data-agent-panel-scrim
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={onClose}
              className="absolute inset-0 z-30 rounded-[12px] bg-[var(--ag-scrim)] backdrop-blur-[1px]"
            />
          )}
          <motion.aside
            key="right-panel-sheet"
            data-agent-right-panel
            data-overlay={overlay ? 'true' : 'false'}
            data-active-tab={activeTab}
            initial={overlay ? { opacity: 0, x: 24 } : { opacity: 0, width: 0, x: 16 }}
            animate={overlay ? { opacity: 1, x: 0 } : { opacity: 1, width: panelWidth, x: 0 }}
            exit={overlay ? { opacity: 0, x: 24 } : { opacity: 0, width: 0, x: 16 }}
            transition={resizing ? { duration: 0 } : springs.panel}
            className={cn(
              'relative flex shrink-0 flex-col overflow-hidden rounded-[12px] border border-[var(--ag-hair)] bg-[var(--ag-surface)] shadow-[var(--ag-sheet-shadow)]',
              overlay
                ? 'absolute bottom-0 right-0 top-0 z-40 w-[min(372px,calc(100%-24px))] shadow-[var(--ag-shadow)]'
                : '',
            )}
          >
            {/* 左侧边缘拖拽调宽手柄 */}
            {!overlay && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="调整右侧面板宽度"
                onMouseDown={handleResizeStart}
                className={cn(
                  'absolute bottom-2 left-0 top-2 z-20 w-1.5 cursor-col-resize rounded-full transition-colors hover:bg-[var(--ag-canopy)]/35',
                  resizing && 'bg-[var(--ag-canopy)]/50',
                )}
              />
            )}
      <div className="flex h-[44px] shrink-0 items-center gap-1 border-b border-[var(--ag-hair)] bg-[var(--ag-surface)] px-2.5 select-none">
        <GlideHighlight className="gap-0.5">
          {(
            [
              { id: 'report', label: '周报', Icon: FileTextIcon },
              { id: 'overview', label: '概况', Icon: InfoIcon },
              { id: 'files', label: '涉及改动', Icon: FileCodeIcon },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                data-glide-item={!active ? '' : undefined}
                data-right-tab={id}
                aria-pressed={active}
                onClick={() => onTabChange(id)}
                className={cn(
                  'relative inline-flex h-[28px] items-center gap-1.5 whitespace-nowrap rounded-[7px] px-2.5 text-[12.5px] transition-colors',
                  active
                    ? 'font-medium text-[var(--ag-ink-strong)]'
                    : 'text-[var(--ag-ink2)] hover:text-[var(--ag-ink-strong)]',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="right-panel-tab-bg"
                    transition={springs.panel}
                    className="absolute inset-0 rounded-[7px] bg-[var(--ag-card)] shadow-[inset_0_0_0_0.5px_var(--ag-hair-strong)]"
                  />
                )}
                <Icon size={13} className="relative z-10 shrink-0 opacity-80" />
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </GlideHighlight>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onClose}
          aria-label="收起右侧面板"
          title="收起右侧面板"
          className="grid h-7 w-7 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink-strong)]"
        >
          <PanelRightIcon size={14} />
        </button>
      </div>

      {activeTab === 'report' ? (
        <div
          data-right-panel-body="report"
          data-right-report-id={report?.id ?? ''}
          data-right-report-items={reportItemCount}
          className="flex min-h-0 flex-1 flex-col"
        >
          {report ? (
            <>
              <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--ag-hair)] bg-[var(--ag-card)]/60 px-2.5 py-2">
                <button
                  type="button"
                  data-right-report-copy
                  onClick={handleCopy}
                  className={cn(
                    'inline-flex h-[26px] items-center gap-1 whitespace-nowrap rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-2 text-xs font-medium text-[var(--ag-ink)] transition-colors hover:bg-[var(--ag-wash)]',
                    copiedReport && 'text-[var(--ag-ok-text)]',
                  )}
                >
                  {copiedReport ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                  {copiedReport ? '已复制' : '复制'}
                </button>
                {isWeeklyReport(report) && (
                  <button
                    type="button"
                    data-right-report-copy-agent
                    onClick={handleCopyForAgent}
                    className={cn(
                      'inline-flex h-[26px] items-center gap-1 whitespace-nowrap rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-2 text-xs font-medium text-[var(--ag-ink)] transition-colors hover:bg-[var(--ag-wash)]',
                      copiedAgent && 'text-[var(--ag-ok-text)]',
                    )}
                  >
                    {copiedAgent ? <CheckIcon size={12} /> : <BotIcon size={12} />}
                    {copiedAgent ? '已复制' : '复制给智能体'}
                  </button>
                )}
                {onFillDingTalk && isWeeklyReport(report) && (
                  <button
                    type="button"
                    data-right-report-fill-dingtalk
                    onClick={() => onFillDingTalk(report.id)}
                    className="inline-flex h-[26px] items-center gap-1 whitespace-nowrap rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-2 text-xs font-medium text-[var(--ag-ink)] transition-colors hover:bg-[var(--ag-wash)]"
                  >
                    <SendIcon size={12} />
                    填到钉钉
                  </button>
                )}
                <button
                  type="button"
                  data-right-report-detail
                  onClick={() => onViewDetail(report.id)}
                  className="ml-auto inline-flex h-[26px] items-center whitespace-nowrap rounded-[7px] px-2 text-xs font-semibold text-[var(--ag-accent-text)] transition-colors hover:bg-[var(--ag-wash)]"
                >
                  查看详情
                </button>
              </div>
              {isWeeklyReport(report) ? (
                <div className="no-scrollbar flex-1 overflow-y-auto p-3.5">
                  <AgentReportContent
                    content={report.content}
                    kind={report.kind}
                    citations={report.citations}
                    compact
                  />
                </div>
              ) : (
                <div className="min-h-0 flex-1 overflow-hidden">
                  <PeriodReportView
                    report={report}
                    themeVariant="agent"
                    compact
                    onRegenerated={(next) => onViewDetail(next.id)}
                  />
                </div>
              )}
            </>
          ) : (
            <div
              data-right-report-empty
              className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-[var(--ag-ink3)]"
            >
              <FileTextIcon size={26} className="opacity-40" />
              <p className="m-0 leading-relaxed">
                本次对话还没有生成周报。发送「生成本周周报」后，完整正文会显示在这里。
              </p>
            </div>
          )}
        </div>
      ) : activeTab === 'overview' ? (
        <div data-right-panel-body="overview" className="no-scrollbar flex flex-1 flex-col gap-3.5 overflow-y-auto p-3">
          <section>
            <h3 className="mb-1.5 text-[11px] font-semibold text-[var(--ag-ink3)]">范围</h3>
            <div className="flex items-center justify-between py-1.5 text-[12.5px]">
              <span className="text-[var(--ag-ink2)]">时间</span>
              <span className="tabular-nums text-[var(--ag-ink)]">
                {conversation
                  ? `${conversation.contextConfig.dateStart.slice(5)} 至 ${conversation.contextConfig.dateEnd.slice(5)}`
                  : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-[var(--ag-hair)] py-1.5 text-[12.5px]">
              <span className="text-[var(--ag-ink2)]">作者</span>
              <span className="text-[var(--ag-ink)]">
                {conversation?.contextConfig.authorName || '全部作者'}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-[var(--ag-hair)] py-1.5 text-[12.5px]">
              <span className="text-[var(--ag-ink2)]">模板</span>
              <span className="truncate pl-3 text-[var(--ag-ink)]">{report?.templateName || templateName}</span>
            </div>
            <div className="flex items-center justify-between border-t border-[var(--ag-hair)] py-1.5 text-[12.5px]">
              <span className="text-[var(--ag-ink2)]">思考</span>
              <span className="inline-flex h-5 items-center rounded-[6px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 text-[11px] font-semibold text-[var(--ag-ink2)]">
                {thinkingLabel}
              </span>
            </div>
          </section>

          <section>
            <h3 className="mb-1.5 text-[11px] font-semibold text-[var(--ag-ink3)]">输出</h3>
            <div className="flex items-center justify-between py-1.5 text-[12.5px]">
              <span className="text-[var(--ag-ink2)]">Notion</span>
              <span className={report?.notionSynced ? 'text-[var(--ag-ok-text)]' : 'text-[var(--ag-ink3)]'}>
                {report?.notionSynced ? '已同步' : '未同步'}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-[var(--ag-hair)] py-1.5 text-[12.5px]">
              <span className="text-[var(--ag-ink2)]">历史记录</span>
              <span className={report ? 'text-[var(--ag-ok-text)]' : 'text-[var(--ag-ink3)]'}>
                {report ? '已保存' : '未生成'}
              </span>
            </div>
            {report && (
              <div className="flex items-center justify-between border-t border-[var(--ag-hair)] py-1.5 text-[12.5px]">
                <span className="text-[var(--ag-ink2)]">周报条目</span>
                <span className="tabular-nums text-[var(--ag-ink)]">{reportItemCount} 条</span>
              </div>
            )}
          </section>
        </div>
      ) : (
        <div data-right-panel-body="files" className="no-scrollbar flex flex-1 flex-col gap-3 overflow-y-auto p-3">
          <section>
            <h3 className="mb-1.5 text-[11px] font-semibold text-[var(--ag-ink3)]">
              本次周报涉及的项目和文件
            </h3>
            {filesByProject.length === 0 ? (
              <p className="text-xs text-[var(--ag-ink3)]">
                读取提交记录后，这里会按项目展示改动的文件与增删行数。
              </p>
            ) : (
              <ul className="m-0 list-none p-0 text-[12.5px]">
                {filesByProject.map(([projectName, files], idx) => {
                  const tree = buildDirectoryTree(files);
                  const commitCount = commitCountByProject.get(projectName);
                  return (
                    <li key={projectName}>
                      <details open={idx === 0}>
                        <summary className="flex h-[26px] cursor-pointer list-none items-center gap-1.5 rounded-[6px] px-1.5 text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)]">
                          <ChevronRightIcon size={12} className="shrink-0 text-[var(--ag-ink3)]" />
                          <FolderIcon size={14} className="shrink-0" />
                          <span className="truncate font-medium text-[var(--ag-ink)]">{projectName}</span>
                          <span className="ml-auto text-[11px] text-[var(--ag-ink3)]">
                            {commitCount ?? files.length}
                          </span>
                        </summary>
                        <ul className="m-0 list-none pl-4">{renderTreeNodes(tree, projectName)}</ul>
                      </details>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
