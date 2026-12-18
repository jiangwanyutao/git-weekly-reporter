import { useEffect, useMemo, useState } from 'react';
import {
  EllipsisIcon,
  FileTextIcon,
  PanelLeftIcon,
  PlusIcon,
  SettingsIcon,
  TrashIcon,
} from '@animateicons/react/lucide';
import { groupConversations } from '@/lib/agent/conversations';
import { cn } from '@/lib/utils';
import type { AgentConversation, AppSettings } from '@/types';

export type AgentViewId = 'chat' | 'history' | 'settings';

interface AgentSidebarProps {
  activeView: AgentViewId;
  showingHome: boolean;
  conversations: AgentConversation[];
  activeConversationId: string | null;
  reportCount: number;
  settings: AppSettings;
  collapsed: boolean;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  onCloseDrawer: () => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onRequestDeleteConversation: (conv: AgentConversation) => void;
  onOpenView: (view: AgentViewId) => void;
}

const DOT_CLASS: Record<AgentConversation['status'], string> = {
  working: 'bg-[var(--ag-canopy)] ag-breathe',
  waiting: 'bg-[var(--ag-hold)]',
  done: 'bg-[var(--ag-landed)]',
  error: 'bg-[var(--ag-cutaway)]',
  idle: 'bg-[var(--ag-ink3)]',
};

const DOT_TITLE: Record<AgentConversation['status'], string> = {
  working: '进行中',
  waiting: '等你确认',
  done: '完成',
  error: '失败',
  idle: '空闲',
};

export function AgentSidebar({
  activeView,
  showingHome,
  conversations,
  activeConversationId,
  reportCount,
  settings,
  collapsed,
  drawerOpen,
  onToggleDrawer,
  onCloseDrawer,
  onNewChat,
  onSelectConversation,
  onRequestDeleteConversation,
  onOpenView,
}: AgentSidebarProps) {
  const groups = useMemo(() => groupConversations(conversations), [conversations]);
  const [openMenu, setOpenMenu] = useState<{
    conv: AgentConversation;
    top: number;
    left: number;
  } | null>(null);
  const authorDisplay = settings.authorName.trim() || '未设置作者';
  const avatarText = authorDisplay.slice(0, 1);
  const isIconOnly = collapsed && !drawerOpen;
  const isOverlayDrawer = collapsed && drawerOpen;

  useEffect(() => {
    if (!openMenu) return;
    const close = () => setOpenMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  return (
    <>
      {isOverlayDrawer && (
        <div
          data-agent-side-scrim
          onClick={onCloseDrawer}
          className="absolute inset-0 z-30 bg-[rgba(15,17,22,.28)] dark:bg-[rgba(0,0,0,.52)]"
        />
      )}
      <aside
        data-agent-sidebar
        data-collapsed={isIconOnly ? 'true' : 'false'}
        className={cn(
          'flex min-h-0 shrink-0 flex-col gap-2 transition-[width] duration-150',
          isIconOnly
            ? 'w-[56px] items-center gap-1.5 px-2 py-1.5'
            : isOverlayDrawer
              ? 'absolute bottom-1.5 left-0 top-0 z-40 w-[256px] border-r border-[var(--ag-hair-strong)] bg-[var(--ag-sunken)] px-2 pb-2 pl-2.5 pt-0.5 shadow-[var(--ag-shadow)]'
              : 'w-[256px] px-2 pb-2 pl-2.5 pt-0.5',
        )}
      >
        <div
          className={cn(
            'flex h-[34px] items-center gap-2.5 text-[15px] font-semibold text-[var(--ag-ink)]',
            isIconOnly ? 'justify-center px-0' : 'px-1.5',
          )}
          title="AI 周报"
        >
          <span className="ag-drop h-[22px] w-[22px] shadow-[0_2px_5px_rgba(21,23,28,.18)]" />
          {!isIconOnly && <span>AI 周报</span>}
          {isOverlayDrawer && (
            <button
              type="button"
              data-agent-side-toggle
              aria-label="收起对话侧栏"
              aria-expanded={true}
              title="收起对话列表"
              onClick={onCloseDrawer}
              className="ml-auto grid h-7 w-7 place-items-center rounded-[7px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
            >
              <PanelLeftIcon size={15} />
            </button>
          )}
        </div>

        {isIconOnly && (
          <button
            type="button"
            data-agent-side-toggle
            aria-label="展开对话侧栏"
            aria-expanded={false}
            title="展开对话列表"
            onClick={onToggleDrawer}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[8px] text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
          >
            <PanelLeftIcon size={16} />
          </button>
        )}

        <button
          type="button"
          data-agent-new-chat
          title="新对话 (Ctrl+N)"
          aria-label="新对话"
          onClick={onNewChat}
          className={cn(
            'flex shrink-0 items-center rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-surface)] text-[13px] font-semibold text-[var(--ag-ink)] transition-colors hover:border-[var(--ag-hair-strong)]',
            isIconOnly ? 'h-[34px] w-[38px] justify-center px-0' : 'h-[34px] gap-2 px-2.5',
          )}
        >
          <PlusIcon size={15} />
          {!isIconOnly && (
            <>
              <span>新对话</span>
              <span className="ml-auto rounded-[6px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ag-ink2)]">
                Ctrl N
              </span>
            </>
          )}
        </button>

        <nav className={cn('flex flex-col gap-0.5', isIconOnly && 'w-full items-center gap-1')}>
          <button
            type="button"
            data-agent-nav="history"
            title={`历史周报（${reportCount}）`}
            aria-label={`历史周报（${reportCount}）`}
            aria-current={activeView === 'history' ? 'page' : undefined}
            onClick={() => onOpenView('history')}
            className={cn(
              'relative flex items-center rounded-[8px] text-left text-[13px] transition-colors',
              isIconOnly ? 'h-9 w-[38px] justify-center px-0' : 'h-8 w-full gap-2.5 px-2.5',
              activeView === 'history'
                ? 'bg-[var(--ag-wash)] font-semibold text-[var(--ag-ink)]'
                : 'text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)]',
            )}
          >
            <FileTextIcon size={15} />
            {!isIconOnly && <span>历史周报</span>}
            <span
              data-agent-history-count
              className={cn(
                isIconOnly
                  ? 'absolute right-0.5 top-0.5 rounded-full bg-[var(--ag-canopy-soft)] px-1 text-[9.5px] leading-[14px] font-semibold text-[var(--ag-accent-text)]'
                  : 'ml-auto text-[11px] text-[var(--ag-ink3)]',
              )}
            >
              {reportCount}
            </span>
          </button>

          <button
            type="button"
            data-agent-nav="settings"
            title="设置"
            aria-label="设置"
            aria-current={activeView === 'settings' ? 'page' : undefined}
            onClick={() => onOpenView('settings')}
            className={cn(
              'flex items-center rounded-[8px] text-left text-[13px] transition-colors',
              isIconOnly ? 'h-9 w-[38px] justify-center px-0' : 'h-8 w-full gap-2.5 px-2.5',
              activeView === 'settings'
                ? 'bg-[var(--ag-wash)] font-semibold text-[var(--ag-ink)]'
                : 'text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)]',
            )}
          >
            <SettingsIcon size={15} />
            {!isIconOnly && <span>设置</span>}
          </button>
        </nav>

        {/* 对话列表：今天 / 本周 / 更早（收起图标栏态下隐藏，通过顶部按钮浮层展开） */}
        {!isIconOnly && (
          <div
            data-agent-chat-list
            onScroll={() => {
              if (openMenu) setOpenMenu(null);
            }}
            className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto"
          >
            {groups.map((group) => (
              <div key={group.label}>
                <div className="px-2.5 pb-1 pt-2.5 text-[11px] font-semibold text-[var(--ag-ink3)]">
                  {group.label}
                </div>
                {group.items.map((conv) => {
                  const selected = activeView === 'chat' && !showingHome && conv.id === activeConversationId;
                  const menuActive = openMenu?.conv.id === conv.id;
                  return (
                    <div key={conv.id} className="group/conv relative flex items-center">
                      <button
                        type="button"
                        data-agent-conv-item={conv.id}
                        title={conv.title}
                        aria-current={selected ? 'page' : undefined}
                        onClick={() => onSelectConversation(conv.id)}
                        className={cn(
                          'flex h-8 w-full min-w-0 items-center gap-2.5 rounded-[8px] pl-2.5 pr-8 text-left text-[13px] transition-colors',
                          selected
                            ? 'bg-[var(--ag-wash)] font-semibold text-[var(--ag-ink)]'
                            : 'text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)]',
                        )}
                      >
                        <span
                          className={cn('h-[7px] w-[7px] shrink-0 rounded-full', DOT_CLASS[conv.status])}
                          title={DOT_TITLE[conv.status]}
                        />
                        <span className="truncate">{conv.title}</span>
                      </button>
                      <button
                        type="button"
                        data-agent-conv-more={conv.id}
                        aria-label="更多"
                        title="更多"
                        aria-haspopup="menu"
                        aria-expanded={menuActive}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (menuActive) {
                            setOpenMenu(null);
                            return;
                          }
                          const rect = e.currentTarget.getBoundingClientRect();
                          const menuWidth = 128;
                          const menuHeight = 40;
                          const top =
                            rect.bottom + 4 + menuHeight > window.innerHeight
                              ? Math.max(8, rect.top - menuHeight - 4)
                              : rect.bottom + 4;
                          const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
                          setOpenMenu({ conv, top, left });
                        }}
                        className={cn(
                          'absolute right-1 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-[6px] text-[var(--ag-ink2)] transition-opacity hover:bg-[var(--ag-card)] hover:text-[var(--ag-ink)]',
                          menuActive
                            ? 'opacity-100'
                            : 'opacity-0 focus-visible:opacity-100 group-hover/conv:opacity-100',
                        )}
                      >
                        <EllipsisIcon size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {openMenu && (
          <div
            role="menu"
            data-agent-conv-menu={openMenu.conv.id}
            style={{ top: openMenu.top, left: openMenu.left }}
            onClick={(e) => e.stopPropagation()}
            className="ag-pop fixed z-50 w-[128px] rounded-[10px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] p-1 shadow-[var(--ag-shadow)]"
          >
            <button
              type="button"
              role="menuitem"
              data-agent-conv-delete={openMenu.conv.id}
              onClick={() => {
                const target = openMenu.conv;
                setOpenMenu(null);
                onRequestDeleteConversation(target);
              }}
              className="flex h-8 w-full items-center gap-2 rounded-[7px] px-2.5 text-left text-[12.5px] font-medium text-[var(--ag-cutaway-text)] transition-colors hover:bg-[var(--ag-wash)]"
            >
              <TrashIcon size={13} />
              <span>删除对话</span>
            </button>
          </div>
        )}

        {/* 底部用户与版本号 */}
        <button
          type="button"
          title={`${authorDisplay} · v${__APP_VERSION__}`}
          aria-label={`${authorDisplay} · v${__APP_VERSION__}`}
          onClick={() => onOpenView('settings')}
          className={cn(
            'flex items-center rounded-[10px] text-left transition-colors hover:bg-[var(--ag-wash)]',
            isIconOnly ? 'mt-auto h-[38px] w-[38px] justify-center p-0' : 'gap-2.5 p-2',
          )}
        >
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--ag-canopy-soft)] text-xs font-bold text-[var(--ag-accent-text)]">
            {avatarText}
          </span>
          {!isIconOnly && (
            <span className="min-w-0 flex-1">
              <b className="block truncate text-[12.5px] font-semibold text-[var(--ag-ink)]">
                {authorDisplay}
              </b>
              <small className="block text-[11px] text-[var(--ag-ink3)]">v{__APP_VERSION__}</small>
            </span>
          )}
        </button>
      </aside>
    </>
  );
}
