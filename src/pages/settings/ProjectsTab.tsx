import { useEffect, useMemo, useState } from 'react';
import {
  ChevronRightIcon,
  SearchIcon,
  TrashIcon,
} from '@animateicons/react/lucide';
import { toast } from '@/components/ui/toaster';
import { countProjectStatus, isProjectEnabled } from '@/lib/projects';
import { cn } from '@/lib/utils';
import type { Project } from '@/types';
import { ProjectEditDialog } from './ProjectEditDialog';
import {
  ConfirmDialog,
  SETTINGS_CARD,
  SETTINGS_INPUT,
  SettingsSwitch,
  tileInitial,
  tileToneStyle,
  toneIndex,
} from './shared';

interface Props {
  projects: Project[];
  authorName: string;
  onAuthorNameChange: (value: string) => void;
  onUpdateProject: (id: string, data: Partial<Project>) => void;
  onRemoveProject: (id: string) => void;
  onRestoreProject: (project: Project, index?: number) => void;
  onAddProjects: () => void;
  scanning: boolean;
  externalEditProjectId: string | null;
  onExternalEditHandled: () => void;
}

const projectDisplayName = (p: Project) => p.alias?.trim() || p.name;

export function ProjectsTab({
  projects,
  authorName,
  onAuthorNameChange,
  onUpdateProject,
  onRemoveProject,
  onRestoreProject,
  externalEditProjectId,
  onExternalEditHandled,
}: Props) {
  const [query, setQuery] = useState('');
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ project: Project; index: number } | null>(null);

  useEffect(() => {
    if (!externalEditProjectId) return;
    const target = projects.find((p) => p.id === externalEditProjectId);
    if (target) setEditingProject(target);
    onExternalEditHandled();
  }, [externalEditProjectId, projects, onExternalEditHandled]);

  const counts = useMemo(() => countProjectStatus(projects), [projects]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) =>
      `${p.name} ${p.alias ?? ''} ${p.path}`.toLowerCase().includes(q),
    );
  }, [projects, query]);

  const enabledList = useMemo(() => filtered.filter((p) => isProjectEnabled(p)), [filtered]);
  const disabledList = useMemo(() => filtered.filter((p) => !isProjectEnabled(p)), [filtered]);

  const metaLine = (p: Project) => {
    const branch =
      p.branchMode === 'current'
        ? '当前分支'
        : p.branchMode === 'specific' && p.branch
          ? p.branch
          : '全部分支';
    const author =
      p.authorMode === 'all'
        ? '全部作者'
        : p.authorMode === 'specific' && p.author
          ? p.author
          : '';
    return [branch, author, p.path].filter(Boolean).join(' · ');
  };

  const handleToggleProject = (project: Project) => {
    const wasEnabled = isProjectEnabled(project);
    const nextEnabled = !wasEnabled;
    const name = projectDisplayName(project);
    onUpdateProject(project.id, { enabled: nextEnabled });
    toast.success(nextEnabled ? `已启用「${name}」` : `已停用「${name}」`, {
      action: {
        label: '撤销',
        onClick: () => onUpdateProject(project.id, { enabled: wasEnabled }),
      },
    });
  };

  const handleConfirmRemove = () => {
    if (!pendingDelete) return;
    const { project, index } = pendingDelete;
    const name = projectDisplayName(project);
    onRemoveProject(project.id);
    toast.success(`已移除「${name}」`, {
      action: {
        label: '撤销',
        onClick: () => onRestoreProject(project, index),
      },
    });
  };

  const renderCompactCard = (project: Project) => {
    const enabled = isProjectEnabled(project);
    const name = projectDisplayName(project);
    const tone = toneIndex(project.id || project.name);
    const projectIndex = projects.findIndex((item) => item.id === project.id);

    return (
      <div
        key={project.id}
        data-project-card={project.id}
        role="button"
        tabIndex={0}
        onClick={() => setEditingProject(project)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setEditingProject(project);
          }
        }}
        className={cn(
          SETTINGS_CARD,
          'group/card flex h-[66px] cursor-pointer items-center gap-3 px-3.5 transition-colors hover:border-[var(--sp-line-2)] hover:bg-[var(--sp-surface-2)]/50 focus-visible:outline-none focus-visible:shadow-[var(--sp-ring)]',
          !enabled && 'opacity-70',
        )}
      >
        <span
          style={tileToneStyle(tone)}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] text-[12.5px] font-semibold"
        >
          {tileInitial(name)}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <b title={name} className="truncate text-[13px] font-semibold text-[var(--sp-ink)]">
              {name}
            </b>
          </div>
          <small
            title={metaLine(project)}
            className="mt-0.5 block truncate text-[11.5px] text-[var(--sp-ink-3)]"
          >
            {metaLine(project)}
          </small>
        </div>

        <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            aria-label={`移除${name}`}
            title="移除项目"
            onClick={() => setPendingDelete({ project, index: projectIndex })}
            className="grid h-7 w-7 place-items-center rounded-[7px] text-[var(--sp-ink-3)] opacity-0 transition-all hover:bg-[var(--sp-bad-soft)] hover:text-[var(--sp-bad)] group-hover/card:opacity-100 focus-visible:opacity-100"
          >
            <TrashIcon size={13} />
          </button>
          <SettingsSwitch
            checked={enabled}
            onCheckedChange={() => handleToggleProject(project)}
            ariaLabel={`${enabled ? '停用' : '启用'}${name}`}
          />
          <ChevronRightIcon size={13} className="text-[var(--sp-ink-3)] opacity-50" />
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      {/* 单行紧凑固定工具栏：左侧搜索项目，右侧设置全局默认作者，释放 80%+ 空间给下方项目列表 */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-[var(--sp-line)] pb-3">
        <label className="relative min-w-[180px] flex-1 max-w-[300px]">
          <SearchIcon
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sp-ink-3)]"
          />
          <input
            className={cn(SETTINGS_INPUT, 'h-8 pl-8 text-[12.5px]')}
            placeholder={`搜索 ${counts.total} 个项目…`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>

        <div className="ml-auto flex items-center gap-2">
          <label htmlFor="global-author-input" className="whitespace-nowrap text-[12px] text-[var(--sp-ink-2)]">
            默认统计作者
          </label>
          <input
            id="global-author-input"
            aria-label="统计作者"
            className={cn(SETTINGS_INPUT, 'h-8 w-[176px] text-[12.5px]')}
            value={authorName}
            onChange={(e) => onAuthorNameChange(e.target.value)}
            placeholder="留空统计所有人"
          />
        </div>
      </div>

      {/* 下方宽敞项目卡片列表独立局部滚动 */}
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-12 pr-0.5 pt-1">
        {enabledList.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="text-[12px] font-medium text-[var(--sp-ink-3)]">
              已启用 · {enabledList.length}
            </h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {enabledList.map(renderCompactCard)}
            </div>
          </section>
        )}

        {query.trim() && enabledList.length === 0 && disabledList.length === 0 && (
          <div className={cn(SETTINGS_CARD, 'py-8 text-center text-[12.5px] text-[var(--sp-ink-3)]')}>
            没有找到包含「{query.trim()}」的项目
          </div>
        )}

        {/* 已停用分组（仅存在时展示） */}
        {disabledList.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="text-[12px] font-medium text-[var(--sp-ink-3)]">
              已停用 · {disabledList.length}
            </h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {disabledList.map(renderCompactCard)}
            </div>
          </section>
        )}
      </div>

      <ProjectEditDialog
        project={editingProject}
        globalAuthorName={authorName}
        onClose={() => setEditingProject(null)}
        onSave={onUpdateProject}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete ? `移除「${projectDisplayName(pendingDelete.project)}」？` : ''}
        description="只从列表里移除，不会删除本机文件和已生成的周报"
        confirmLabel="移除"
        onOpenChange={(open) => !open && setPendingDelete(null)}
        onConfirm={handleConfirmRemove}
      />
    </div>
  );
}
