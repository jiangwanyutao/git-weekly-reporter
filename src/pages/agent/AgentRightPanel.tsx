import { useMemo, useState } from 'react';
import {
  ChevronRightIcon,
  FileIcon,
  FilePlusIcon,
  FolderIcon,
  PanelRightIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import { AgentReportContent } from './AgentReportCard';
import type { AgentConversation, FileChange, Report } from '@/types';
import { cn } from '@/lib/utils';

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
  conversation: AgentConversation | null;
  report: Report | null;
  templateName: string;
  onClose: () => void;
  onViewDetail: (reportId: string) => void;
}

export function AgentRightPanel({
  open,
  overlay = false,
  conversation,
  report,
  templateName,
  onClose,
  onViewDetail,
}: AgentRightPanelProps) {
  const [activeTab, setActiveTab] = useState<'report' | 'files'>('report');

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

  if (!open) return null;

  const handleCopy = () => {
    if (!report) return;
    navigator.clipboard.writeText(report.content).then(
      () => toast.success('已复制周报正文'),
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
    <>
      {overlay && (
        <div
          data-agent-panel-scrim
          onClick={onClose}
          className="absolute inset-0 z-30 rounded-[12px] bg-[rgba(15,17,22,.28)] dark:bg-[rgba(0,0,0,.52)]"
        />
      )}
      <aside
        data-agent-right-panel
        data-overlay={overlay ? 'true' : 'false'}
        className={cn(
          'flex shrink-0 flex-col overflow-hidden rounded-[12px] border border-[var(--ag-hair)] bg-[var(--ag-surface)]',
          overlay
            ? 'absolute bottom-0 right-0 top-0 z-40 w-[min(336px,calc(100%-24px))] shadow-[var(--ag-shadow)]'
            : 'w-[336px]',
        )}
      >
      <div className="flex h-[46px] shrink-0 items-center gap-1 border-b border-[var(--ag-hair)] pl-2.5 pr-2">
        <div
          role="tablist"
          aria-label="右侧面板标签"
          className="inline-flex rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-card)] p-0.5"
        >
          {(
            [
              ['report', '本次周报'],
              ['files', '涉及改动'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              data-right-tab={id}
              aria-selected={activeTab === id}
              onClick={() => setActiveTab(id)}
              className={cn(
                'h-6 rounded-[6px] px-2.5 text-[11.5px] font-semibold transition-colors',
                activeTab === id
                  ? 'bg-[var(--ag-surface)] text-[var(--ag-ink)] shadow-[0_0_0_.5px_var(--ag-hair-strong),0_1px_2px_rgba(0,0,0,.06)]'
                  : 'text-[var(--ag-ink2)] hover:text-[var(--ag-ink)]',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onClose}
          aria-label="收起右侧面板"
          className="grid h-[30px] w-[30px] place-items-center rounded-[7px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
        >
          <PanelRightIcon size={15} />
        </button>
      </div>

      {activeTab === 'report' ? (
        <div data-right-panel-body="report" className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-3">
          <section>
            <h3 className="mb-1.5 text-[11px] font-semibold text-[var(--ag-ink3)]">范围</h3>
            <div className="flex items-center justify-between py-1.5 text-[12.5px]">
              <span className="text-[var(--ag-ink2)]">时间</span>
              <span className="text-[var(--ag-ink)]">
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
              <span className="text-[var(--ag-ink)]">{report?.templateName || templateName}</span>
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
          </section>

          <section>
            <div className="mb-1.5 flex items-center gap-1.5">
              <h3 className="m-0 text-[11px] font-semibold text-[var(--ag-ink3)]">周报正文</h3>
              <span className="flex-1" />
              {report && (
                <>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex h-[26px] items-center rounded-[7px] px-2 text-xs font-semibold text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
                  >
                    复制
                  </button>
                  <button
                    type="button"
                    onClick={() => onViewDetail(report.id)}
                    className="inline-flex h-[26px] items-center rounded-[7px] px-2 text-xs font-semibold text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
                  >
                    查看详情
                  </button>
                </>
              )}
            </div>
            {report ? (
              <AgentReportContent content={report.content} citations={report.citations} compact />
            ) : (
              <p className="text-xs text-[var(--ag-ink3)]">本次对话还没有生成周报。</p>
            )}
          </section>
        </div>
      ) : (
        <div data-right-panel-body="files" className="flex flex-1 flex-col gap-3 overflow-y-auto p-3">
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
    </aside>
    </>
  );
}
