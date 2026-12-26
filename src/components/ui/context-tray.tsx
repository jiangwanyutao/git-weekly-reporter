import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  CheckIcon,
  ChevronDownIcon,
  FileTextIcon,
  FolderIcon,
  UserIcon,
} from '@animateicons/react/lucide';
import { GlideHighlight } from '@/components/ui/glide-highlight';
import {
  KETTU_MENU_HEADER,
  KETTU_MENU_PANEL,
  KETTU_MENU_SEP,
  kettuMenuItemClass,
} from '@/components/ui/kettu-menu';
import { MellowDateRangePicker } from '@/components/ui/mellow-date-range-picker';
import { cn } from '@/lib/utils';
import { PROMPT_TEMPLATES } from '@/store/prompt-templates';
import type { AppSettings, ConversationContextConfig, Project } from '@/types';

interface ContextTrayProps {
  settings: AppSettings;
  enabledProjects: Project[];
  authors: string[];
  contextConfig: ConversationContextConfig;
  onUpdateContext: (patch: Partial<ConversationContextConfig>) => void;
  /** 弹出方向：首页向下展开，对话底栏向上展开 */
  menuPlacement?: 'up' | 'down';
  /** 右侧附加区域（例如对话页的上下文占比饼图） */
  trailing?: ReactNode;
  className?: string;
}

/**
 * Kettu 风格底部可交互条件托盘：
 * 支持在首页与对话中途随时切换「日期范围」「参与项目」「周报模板」「作者」。
 */
export function ContextTray({
  settings,
  enabledProjects,
  authors,
  contextConfig,
  onUpdateContext,
  menuPlacement = 'up',
  trailing,
  className,
}: ContextTrayProps) {
  const [openMenu, setOpenMenu] = useState<'none' | 'projects' | 'template' | 'author'>('none');
  const [projectsExplicitNone, setProjectsExplicitNone] = useState(false);

  useEffect(() => {
    const close = () => setOpenMenu('none');
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const safeConfig = useMemo<ConversationContextConfig>(
    () => ({
      dateStart: contextConfig?.dateStart || '',
      dateEnd: contextConfig?.dateEnd || '',
      projectIds: Array.isArray(contextConfig?.projectIds) ? contextConfig.projectIds : [],
      templateId: contextConfig?.templateId || settings.promptTemplateId || PROMPT_TEMPLATES[0].id,
      authorName: contextConfig?.authorName ?? settings.authorName ?? '',
      thinkingLevel: contextConfig?.thinkingLevel ?? 'off',
    }),
    [contextConfig, settings.promptTemplateId, settings.authorName],
  );

  const allTemplates = useMemo(
    () => [...PROMPT_TEMPLATES, ...(settings.customTemplates ?? [])],
    [settings.customTemplates],
  );
  const currentTemplate =
    allTemplates.find((t) => t.id === safeConfig.templateId) ?? allTemplates[0];

  const enabledProjectIds = useMemo(() => enabledProjects.map((p) => p.id), [enabledProjects]);
  const selectedProjectIdSet = useMemo(() => {
    if (projectsExplicitNone) return new Set<string>();
    if (safeConfig.projectIds.length === 0) return new Set(enabledProjectIds);
    const enabledSet = new Set(enabledProjectIds);
    return new Set(safeConfig.projectIds.filter((id) => enabledSet.has(id)));
  }, [projectsExplicitNone, safeConfig.projectIds, enabledProjectIds]);

  const selectedProjectsCount = selectedProjectIdSet.size;
  const allProjectsSelected =
    enabledProjects.length > 0 && selectedProjectsCount === enabledProjects.length;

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
    if (nextSet.has(id)) nextSet.delete(id);
    else nextSet.add(id);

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

  const popPosCls = menuPlacement === 'up' ? 'bottom-8' : 'top-8';
  const chipCls = (active: boolean) =>
    cn(
      'inline-flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] px-2 text-[12px] transition-colors',
      active
        ? 'bg-[var(--ag-raised)] font-medium text-[var(--ag-ink-strong)] shadow-[var(--ag-raised-shadow)]'
        : 'text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink-strong)]',
    );

  return (
    <div
      data-context-tray
      className={cn('flex flex-nowrap items-center gap-1 px-2.5 py-1.5', className)}
    >
      {/* 日期范围 */}
      <MellowDateRangePicker
        variant="agent"
        start={safeConfig.dateStart}
        end={safeConfig.dateEnd}
        onOpenChange={(nextOpen) => {
          if (nextOpen) setOpenMenu('none');
        }}
        onChange={({ start, end }) => onUpdateContext({ dateStart: start, dateEnd: end })}
      />

      {/* 项目多选 */}
      <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          data-tray-projects
          aria-expanded={openMenu === 'projects'}
          aria-haspopup="menu"
          onClick={() => setOpenMenu((m) => (m === 'projects' ? 'none' : 'projects'))}
          className={chipCls(openMenu === 'projects')}
        >
          <FolderIcon size={13} className="shrink-0 text-[var(--ag-sky)]" />
          <span>{selectedProjectsCount} 个项目</span>
          <ChevronDownIcon
            size={11}
            className={cn(
              'shrink-0 opacity-55 transition-transform',
              openMenu === 'projects' && 'rotate-180',
            )}
          />
        </button>
        {openMenu === 'projects' && (
          <div
            data-tray-menu="projects"
            className={cn(
              KETTU_MENU_PANEL,
              'absolute left-0 z-30 flex max-h-[260px] w-[248px] flex-col overflow-hidden',
              popPosCls,
            )}
          >
            <div className={KETTU_MENU_HEADER}>
              <span>参与项目</span>
              <button
                type="button"
                disabled={enabledProjects.length === 0}
                onClick={toggleAllProjects}
                className="text-[11px] font-medium text-[var(--ag-ink2)] transition-colors hover:text-[var(--ag-ink-strong)] disabled:opacity-40"
              >
                {allProjectsSelected ? '全不选' : '全选'}
              </button>
            </div>
            <div className={KETTU_MENU_SEP} />
            <GlideHighlight vertical className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
              {enabledProjects.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-[12.5px] text-[var(--ag-ink3)]">
                  暂无已启用项目
                </div>
              ) : (
                enabledProjects.map((p) => {
                  const checked = selectedProjectIdSet.has(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-glide-item
                      onClick={() => toggleProjectId(p.id)}
                      className={kettuMenuItemClass(checked)}
                    >
                      <span className="min-w-0 flex-1 truncate">{p.alias || p.name}</span>
                      {checked && <CheckIcon size={13} className="shrink-0 text-[var(--ag-sky)]" />}
                    </button>
                  );
                })
              )}
            </GlideHighlight>
          </div>
        )}
      </div>

      {/* 周报模板 */}
      <div className="relative min-w-0 max-w-[190px]" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          data-tray-template
          aria-expanded={openMenu === 'template'}
          aria-haspopup="menu"
          title={currentTemplate?.name || '默认模板'}
          onClick={() => setOpenMenu((m) => (m === 'template' ? 'none' : 'template'))}
          className={cn(chipCls(openMenu === 'template'), 'w-full min-w-0')}
        >
          <FileTextIcon size={13} className="shrink-0 opacity-75" />
          <span className="min-w-0 truncate">{currentTemplate?.name || '默认模板'}</span>
          <ChevronDownIcon
            size={11}
            className={cn(
              'shrink-0 opacity-55 transition-transform',
              openMenu === 'template' && 'rotate-180',
            )}
          />
        </button>
        {openMenu === 'template' && (
          <div
            data-tray-menu="template"
            className={cn(
              KETTU_MENU_PANEL,
              'absolute left-0 z-30 max-h-[260px] w-[248px] overflow-y-auto',
              popPosCls,
            )}
          >
            <div className={KETTU_MENU_HEADER}>
              <span>周报模板</span>
            </div>
            <div className={KETTU_MENU_SEP} />
            <GlideHighlight vertical>
              {allTemplates.map((t) => {
                const selected = t.id === safeConfig.templateId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    data-glide-item
                    onClick={() => {
                      onUpdateContext({ templateId: t.id });
                      setOpenMenu('none');
                    }}
                    className={kettuMenuItemClass(selected)}
                  >
                    <span className="min-w-0 flex-1 truncate">{t.name}</span>
                    {selected && <CheckIcon size={13} className="shrink-0 text-[var(--ag-sky)]" />}
                  </button>
                );
              })}
            </GlideHighlight>
          </div>
        )}
      </div>

      {/* 作者筛选 */}
      <div className="relative min-w-0 max-w-[140px]" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          data-tray-author
          aria-expanded={openMenu === 'author'}
          aria-haspopup="menu"
          title={`作者：${safeConfig.authorName || '全部作者'}`}
          onClick={() => setOpenMenu((m) => (m === 'author' ? 'none' : 'author'))}
          className={cn(chipCls(openMenu === 'author'), 'w-full min-w-0')}
        >
          <UserIcon size={13} className="shrink-0 opacity-75" />
          <span className="min-w-0 truncate">{safeConfig.authorName || '全部作者'}</span>
          <ChevronDownIcon
            size={11}
            className={cn(
              'shrink-0 opacity-55 transition-transform',
              openMenu === 'author' && 'rotate-180',
            )}
          />
        </button>
        {openMenu === 'author' && (
          <div
            data-tray-menu="author"
            className={cn(
              KETTU_MENU_PANEL,
              'absolute right-0 z-30 max-h-[260px] w-[220px] overflow-y-auto',
              popPosCls,
            )}
          >
            <div className={KETTU_MENU_HEADER}>
              <span>提交作者</span>
            </div>
            <div className={KETTU_MENU_SEP} />
            <GlideHighlight vertical>
              <button
                type="button"
                data-glide-item
                onClick={() => {
                  onUpdateContext({ authorName: '' });
                  setOpenMenu('none');
                }}
                className={kettuMenuItemClass(!safeConfig.authorName)}
              >
                <span className="min-w-0 flex-1 truncate">全部作者</span>
                {!safeConfig.authorName && <CheckIcon size={13} className="shrink-0 text-[var(--ag-sky)]" />}
              </button>
              {authors.map((a) => {
                const selected = safeConfig.authorName === a;
                return (
                  <button
                    key={a}
                    type="button"
                    data-glide-item
                    onClick={() => {
                      onUpdateContext({ authorName: a });
                      setOpenMenu('none');
                    }}
                    className={kettuMenuItemClass(selected)}
                  >
                    <span className="min-w-0 flex-1 truncate">{a}</span>
                    {selected && <CheckIcon size={13} className="shrink-0 text-[var(--ag-sky)]" />}
                  </button>
                );
              })}
            </GlideHighlight>
          </div>
        )}
      </div>

      {trailing && (
        <>
          <span className="flex-1" />
          {trailing}
        </>
      )}
    </div>
  );
}
