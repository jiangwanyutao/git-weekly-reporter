import { useEffect, useMemo, useState } from 'react';
import {
  GitBranchIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
  UserIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import { countProjectStatus, isProjectEnabled } from '@/lib/projects';
import { cn } from '@/lib/utils';
import type { Project } from '@/types';
import { ProjectEditDialog } from './ProjectEditDialog';
import {
  ConfirmDialog,
  SETTINGS_BTN_GHOST,
  SETTINGS_BTN_SM,
  SETTINGS_CARD,
  SETTINGS_INPUT,
  SettingsChip,
  SettingsSwitch,
  tileInitial,
  tileToneStyle,
  toneIndex,
} from './shared';

type ProjectFilter = 'all' | 'on' | 'off';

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
  onAddProjects,
  scanning,
  externalEditProjectId,
  onExternalEditHandled,
}: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ProjectFilter>('all');
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ project: Project; index: number } | null>(null);

  useEffect(() => {
    if (!externalEditProjectId) return;
    const target = projects.find((p) => p.id === externalEditProjectId);
    if (target) setEditingProject(target);
    onExternalEditHandled();
  }, [externalEditProjectId, projects, onExternalEditHandled]);

  const counts = useMemo(() => countProjectStatus(projects), [projects]);

  const visibleProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      const enabled = isProjectEnabled(p);
      if (filter === 'on' && !enabled) return false;
      if (filter === 'off' && enabled) return false;
      if (!q) return true;
      return `${p.name} ${p.alias ?? ''} ${p.path}`.toLowerCase().includes(q);
    });
  }, [projects, query, filter]);

  const branchLabel = (p: Project) => {
    const mode = p.branchMode ?? 'all';
    if (mode === 'current') return '仅当前分支';
    if (mode === 'specific') return p.branch ? `分支 ${p.branch}` : '指定分支';
    return '全部分支';
  };

  const authorLabel = (p: Project) => {
    const mode = p.authorMode ?? 'inherit';
    if (mode === 'all') return '全部作者';
    if (mode === 'specific') return p.author ? `作者 ${p.author}` : '指定作者';
    return `跟随全局 · ${authorName.trim() || '所有人'}`;
  };

  const handleToggleProject = (project: Project) => {
    const wasEnabled = isProjectEnabled(project);
    const nextEnabled = !wasEnabled;
    const name = projectDisplayName(project);
    onUpdateProject(project.id, { enabled: nextEnabled });
    toast.success(nextEnabled ? `已启用「${name}」` : `已停用「${name}」`, {
      description: nextEnabled ? '生成周报时会统计这个项目' : '生成周报时会跳过这个项目',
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

  return (
    <div className="max-w-[1180px]">
      <div className="sp-projects-toolbar mb-3.5 flex flex-wrap items-center gap-2.5">
        <label className="sp-proj-search relative w-[260px]">
          <SearchIcon
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--sp-ink-3)]"
          />
          <input
            className={cn(SETTINGS_INPUT, 'pl-[34px]')}
            placeholder="搜索项目名、别名或路径"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>

        <div className="inline-flex gap-0.5 rounded-[10px] bg-[var(--sp-sunken)] p-[3px]">
          {(
            [
              ['all', `全部 ${counts.total}`],
              ['on', `启用 ${counts.enabled}`],
              ['off', `停用 ${counts.disabled}`],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              className={cn(
                'h-[30px] rounded-[8px] px-3 text-xs font-medium transition-all',
                filter === value
                  ? 'bg-[var(--sp-surface)] text-[var(--sp-primary-ink)] shadow-[0_1px_2px_rgb(40_30_120/0.12)]'
                  : 'text-[var(--sp-ink-2)] hover:text-[var(--sp-ink)]',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="sp-proj-author ml-auto flex items-center gap-2 rounded-[11px] border border-[var(--sp-line)] bg-[var(--sp-surface)] py-1 pl-3 pr-1">
          <UserIcon size={15} className="shrink-0 text-[var(--sp-ink-3)]" />
          <span className="whitespace-nowrap text-[13px] font-medium text-[var(--sp-ink)]">统计作者</span>
          <input
            aria-label="统计作者"
            className={cn(SETTINGS_INPUT, 'h-[30px] w-[160px]')}
            value={authorName}
            onChange={(e) => onAuthorNameChange(e.target.value)}
            placeholder="留空统计所有人"
          />
        </div>
      </div>

      <div className="sp-projects-grid grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-[14px]">
        {visibleProjects.length === 0 && (query.trim() || filter !== 'all') ? (
          <div className={cn(SETTINGS_CARD, 'col-span-full py-12 text-center text-[13px] text-[var(--sp-ink-3)]')}>
            {query.trim()
              ? `没有找到包含「${query.trim()}」的项目`
              : filter === 'on'
                ? '当前没有已启用的项目'
                : '当前没有已停用的项目'}
          </div>
        ) : (
          <>
            {visibleProjects.map((project) => {
              const enabled = isProjectEnabled(project);
              const name = projectDisplayName(project);
              const tone = toneIndex(project.id || project.name);
              const authorCustom = (project.authorMode ?? 'inherit') !== 'inherit';
              const projectIndex = projects.findIndex((item) => item.id === project.id);

              return (
                <article
                  key={project.id}
                  data-project-card={project.id}
                  className={cn(
                    SETTINGS_CARD,
                    'flex flex-col gap-3 p-4 transition-colors hover:border-[var(--sp-line-2)]',
                    !enabled && 'bg-[var(--sp-surface-2)] shadow-none',
                  )}
                >
                  <div className="flex items-start gap-3">
                    <span
                      style={tileToneStyle(tone)}
                      className={cn(
                        'grid h-10 w-10 shrink-0 place-items-center rounded-[11px] text-[15px] font-bold',
                        !enabled && 'opacity-55',
                      )}
                    >
                      {tileInitial(name)}
                    </span>
                    <div className={cn('min-w-0 flex-1', !enabled && 'opacity-55')}>
                      <b title={name} className="block truncate text-[14px] font-semibold text-[var(--sp-ink)]">
                        {name}
                      </b>
                      <small title={project.path} className="block truncate font-mono text-xs text-[var(--sp-ink-3)]">
                        {project.path}
                      </small>
                    </div>
                    <SettingsSwitch
                      checked={enabled}
                      onCheckedChange={() => handleToggleProject(project)}
                      ariaLabel={`${enabled ? '停用' : '启用'}${name}`}
                    />
                  </div>

                  <div className={cn('flex flex-wrap gap-1.5', !enabled && 'opacity-55')}>
                    <SettingsChip>
                      <GitBranchIcon size={12} />
                      {branchLabel(project)}
                    </SettingsChip>
                    <SettingsChip tone={authorCustom ? 'pri' : 'default'}>
                      <UserIcon size={12} />
                      {authorLabel(project)}
                    </SettingsChip>
                  </div>

                  <div className="mt-auto flex items-center gap-1 border-t border-[var(--sp-line)] pt-2.5">
                    <span
                      title={enabled ? '生成周报时统计' : '已停用，生成时跳过'}
                      className={cn(
                        'mr-auto flex min-w-0 items-center gap-1.5 text-xs',
                        enabled ? 'text-[var(--sp-ok)]' : 'text-[var(--sp-ink-3)]',
                      )}
                    >
                      <span className={cn('h-2 w-2 shrink-0 rounded-full', enabled ? 'bg-[var(--sp-ok)]' : 'bg-[var(--sp-line-2)]')} />
                      <span className="truncate">{enabled ? '生成周报时统计' : '已停用，生成时跳过'}</span>
                    </span>
                    <button
                      type="button"
                      className={cn(SETTINGS_BTN_GHOST, SETTINGS_BTN_SM)}
                      onClick={() => setEditingProject(project)}
                    >
                      <PencilIcon size={13} />
                      编辑
                    </button>
                    <button
                      type="button"
                      aria-label={`移除${name}`}
                      title="移除"
                      className={cn(SETTINGS_BTN_GHOST, SETTINGS_BTN_SM, 'w-7 px-0 hover:text-[var(--sp-bad)]')}
                      onClick={() => setPendingDelete({ project, index: projectIndex })}
                    >
                      <TrashIcon size={14} />
                    </button>
                  </div>
                </article>
              );
            })}

            <button
              type="button"
              disabled={scanning}
              onClick={onAddProjects}
              className="flex min-h-[150px] flex-col items-center justify-center gap-1.5 rounded-[14px] border-[1.5px] border-dashed border-[var(--sp-line-2)] bg-transparent text-[var(--sp-ink-2)] transition-colors hover:border-[var(--sp-primary)] hover:bg-[var(--sp-primary-soft)] hover:text-[var(--sp-primary-ink)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-[var(--sp-primary-soft)] text-[var(--sp-primary-ink)]">
                <PlusIcon size={18} />
              </span>
              <b className="text-[13px] font-semibold">{scanning ? '扫描中…' : '添加项目'}</b>
              <small className="text-xs text-[var(--sp-ink-3)]">选择本机的 Git 仓库文件夹</small>
            </button>
          </>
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
