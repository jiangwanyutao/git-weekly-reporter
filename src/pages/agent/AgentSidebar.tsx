import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FileTextIcon,
  MoonIcon,
  PanelLeftIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
  SunIcon,
  TrashIcon,
} from '@animateicons/react/lucide';
import { GlideHighlight } from '@/components/ui/glide-highlight';
import { TurnDots } from '@/components/ui/turn-dots';
import { handleWindowDrag, isMacPlatform } from '@/components/ui/window-controls';
import { useTheme } from '@/hooks/use-theme';
import { groupConversations } from '@/lib/agent/conversations';
import { cn } from '@/lib/utils';
import type { AgentConversation, AppSettings } from '@/types';

export type AgentViewId = 'chat' | 'history';

interface AgentSidebarProps {
  activeView: AgentViewId;
  showingHome: boolean;
  conversations: AgentConversation[];
  activeConversationId: string | null;
  reportCount: number;
  settings: AppSettings;
  collapsed: boolean;
  drawerOpen: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onToggleCollapse: () => void;
  onCloseDrawer: () => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (conv: AgentConversation, nextTitle: string) => void;
  onTogglePinConversation: (conv: AgentConversation) => void;
  onRequestDeleteConversation: (conv: AgentConversation) => void;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
  onOpenCommandPalette: () => void;
}

const DOT_CLASS: Record<Exclude<AgentConversation['status'], 'working'>, string> = {
  waiting: 'bg-[var(--ag-canopy)]',
  done: 'bg-[var(--ag-landed)]/80',
  error: 'bg-[var(--ag-cutaway)]',
  idle: 'bg-[var(--ag-ink3)]/40',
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
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  onToggleCollapse,
  onCloseDrawer,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onTogglePinConversation,
  onRequestDeleteConversation,
  onOpenHistory,
  onOpenSettings,
  onOpenCommandPalette,
}: AgentSidebarProps) {
  const { theme, setTheme } = useTheme();
  const pinnedConvs = useMemo(
    () => conversations.filter((c) => c.pinned),
    [conversations],
  );
  const unpinnedGroups = useMemo(
    () => groupConversations(conversations.filter((c) => !c.pinned)),
    [conversations],
  );
  const [openMenu, setOpenMenu] = useState<{
    conv: AgentConversation;
    top: number;
    left: number;
  } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const chatListRef = useRef<HTMLDivElement>(null);

  const commitRename = (conv: AgentConversation) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (trimmed && trimmed !== conv.title) {
      onRenameConversation(conv, trimmed);
    }
  };

  const authorDisplay = settings.authorName.trim() || '未设置作者';
  const avatarText = authorDisplay.slice(0, 1).toUpperCase();
  const isIconOnly = collapsed && !drawerOpen;
  const isOverlayDrawer = collapsed && drawerOpen;

  const prefersDark =
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);

  useEffect(() => {
    if (isIconOnly || activeView !== 'chat' || showingHome || !activeConversationId) return;
    const container = chatListRef.current;
    if (!container) return;
    const items = container.querySelectorAll<HTMLElement>('[data-agent-conv-item]');
    for (const el of items) {
      if (el.dataset.agentConvItem === activeConversationId) {
        el.scrollIntoView({ block: 'nearest' });
        break;
      }
    }
  }, [activeConversationId, activeView, showingHome, isIconOnly, pinnedConvs, unpinnedGroups]);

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

  const renderConvRow = (conv: AgentConversation) => {
    const selected =
      activeView === 'chat' && !showingHome && conv.id === activeConversationId;
    const menuActive = openMenu?.conv.id === conv.id;
    const isRenaming = renamingId === conv.id;

    if (isRenaming) {
      return (
        <div key={conv.id} className="px-1 py-0.5">
          <input
            autoFocus
            value={renameDraft}
            maxLength={60}
            aria-label="重命名对话"
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => commitRename(conv)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitRename(conv);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setRenamingId(null);
              }
            }}
            className="h-[30px] w-full rounded-[7px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-2 text-[12.5px] text-[var(--ag-ink-strong)] outline-none shadow-[var(--sp-ring)]"
          />
        </div>
      );
    }

    return (
      <div key={conv.id} className="group/conv relative flex items-center">
        <button
          type="button"
          data-agent-conv-item={conv.id}
          title={conv.title}
          aria-current={selected ? 'page' : undefined}
          onClick={() => onSelectConversation(conv.id)}
          className={cn(
            'flex h-[32px] w-full min-w-0 items-center gap-2 rounded-[8px] pl-2.5 pr-8 text-left text-[12.5px] transition-colors',
            selected
              ? 'bg-[var(--ag-selected)] font-medium text-[var(--ag-ink-strong)]'
              : 'text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink-strong)]',
          )}
        >
          <span className="truncate">{conv.title}</span>
        </button>

        {/* 右侧状态指示器（悬停切换为更多按钮） */}
        <div
          className={cn(
            'pointer-events-none absolute right-2 top-1/2 flex -translate-y-1/2 items-center transition-opacity',
            menuActive ? 'opacity-0' : 'opacity-100 group-hover/conv:opacity-0',
          )}
        >
          {conv.status === 'working' ? (
            <TurnDots size={11} title="进行中" />
          ) : (
            <span
              className={cn('h-[6.5px] w-[6.5px] rounded-full', DOT_CLASS[conv.status])}
              title={DOT_TITLE[conv.status]}
            />
          )}
        </div>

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
            const menuWidth = 136;
            const menuHeight = 112;
            const top =
              rect.bottom + 4 + menuHeight > window.innerHeight
                ? Math.max(8, rect.top - menuHeight - 4)
                : rect.bottom + 4;
            const left = Math.max(
              8,
              Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8),
            );
            setOpenMenu({ conv, top, left });
          }}
          className={cn(
            'absolute right-1 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-[6px] text-[var(--ag-ink2)] transition-opacity hover:bg-[var(--ag-selected)] hover:text-[var(--ag-ink)]',
            menuActive
              ? 'opacity-100'
              : 'opacity-0 focus-visible:opacity-100 group-hover/conv:opacity-100',
          )}
        >
          <EllipsisIcon size={14} />
        </button>
      </div>
    );
  };

  return (
    <>
      {isOverlayDrawer && (
        <div
          data-agent-side-scrim
          onClick={onCloseDrawer}
          className="fixed inset-0 z-30 bg-[var(--ag-scrim)] backdrop-blur-[1px]"
        />
      )}
      <aside
        data-agent-sidebar
        data-collapsed={isIconOnly ? 'true' : 'false'}
        data-drawer={isOverlayDrawer ? 'true' : 'false'}
        className={cn(
          'kettu-arrive-side flex min-h-0 shrink-0 flex-col select-none transition-[width] duration-200 ease-out',
          isIconOnly
            ? 'w-[54px] items-center px-1.5 pb-2 pt-2'
            : isOverlayDrawer
              ? 'fixed bottom-0 left-0 top-0 z-40 w-[248px] border-r border-[var(--ag-hair-strong)] bg-[var(--ag-sunken)] px-2.5 pb-2 pt-2 shadow-[var(--ag-shadow)]'
              : 'w-[244px] px-2.5 pb-2 pt-2',
        )}
      >
        {/* 顶部工具栏：品牌标识 + Kettu 同款滑行高亮工具组（折叠 / 后退 / 前进 / 搜索） */}
        <div
          onMouseDown={handleWindowDrag}
          className={cn(
            'flex h-[38px] shrink-0 items-center',
            isMacPlatform && !isIconOnly && 'pl-[72px]',
            isIconOnly ? 'w-full justify-center' : 'gap-1 px-1',
          )}
        >
          {!isIconOnly && (
            <div className="flex min-w-0 items-center gap-1.5 pr-1">
              <img
                src="/logo.png"
                alt="AI周报"
                draggable={false}
                className="h-[17px] w-[17px] shrink-0 rounded-[4px]"
              />
              <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-[var(--ag-ink-strong)]">
                AI周报
              </span>
            </div>
          )}

          {!isIconOnly && <span className="flex-1" />}

          {isIconOnly ? (
            <button
              type="button"
              data-agent-side-toggle
              aria-label="展开侧边栏"
              title="展开侧边栏"
              onClick={onToggleCollapse}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
            >
              <PanelLeftIcon size={15} />
            </button>
          ) : (
            <GlideHighlight className="gap-0.5">
              <button
                type="button"
                data-glide-item
                data-agent-side-toggle
                aria-label="收起侧边栏"
                title="收起侧边栏"
                onClick={isOverlayDrawer ? onCloseDrawer : onToggleCollapse}
                className="relative z-10 grid h-7 w-7 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:text-[var(--ag-ink-strong)]"
              >
                <PanelLeftIcon size={14} />
              </button>
              <button
                type="button"
                data-glide-item
                disabled={!canGoBack}
                aria-label="后退"
                title="后退"
                onClick={onGoBack}
                className="relative z-10 grid h-7 w-6 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:text-[var(--ag-ink-strong)] disabled:opacity-30"
              >
                <ChevronLeftIcon size={14} />
              </button>
              <button
                type="button"
                data-glide-item
                disabled={!canGoForward}
                aria-label="前进"
                title="前进"
                onClick={onGoForward}
                className="relative z-10 grid h-7 w-6 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:text-[var(--ag-ink-strong)] disabled:opacity-30"
              >
                <ChevronRightIcon size={14} />
              </button>
              <button
                type="button"
                data-glide-item
                data-open-command-palette
                aria-label="全局搜索 (Ctrl+K)"
                title="搜索对话与命令 (Ctrl+K)"
                onClick={onOpenCommandPalette}
                className="relative z-10 grid h-7 w-7 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:text-[var(--ag-ink-strong)]"
              >
                <SearchIcon size={13.5} />
              </button>
            </GlideHighlight>
          )}
        </div>

        {/* 主导航：新对话 & 历史周报 */}
        <nav
          className={cn(
            'mt-1 flex shrink-0 flex-col gap-0.5',
            isIconOnly && 'w-full items-center gap-1',
          )}
        >
          <button
            type="button"
            data-agent-new-chat
            title="新对话 (Ctrl+N)"
            aria-label="新对话"
            onClick={onNewChat}
            className={cn(
              'flex items-center rounded-[8px] text-[13px] transition-colors',
              isIconOnly ? 'h-8 w-9 justify-center' : 'h-[32px] w-full gap-2.5 px-2.5',
              activeView === 'chat' && showingHome
                ? 'bg-[var(--ag-selected)] font-medium text-[var(--ag-ink-strong)]'
                : 'text-[var(--ag-ink)] hover:bg-[var(--ag-wash)]',
            )}
          >
            <SquarePenIcon size={15} className="shrink-0 text-[var(--ag-ink2)]" />
            {!isIconOnly && (
              <>
                <span className="truncate">新对话</span>
                <kbd className="ml-auto font-mono text-[11px] font-medium text-[var(--ag-ink3)]">
                  Ctrl N
                </kbd>
              </>
            )}
          </button>

          <button
            type="button"
            data-agent-nav="history"
            title={`历史周报（${reportCount}）`}
            aria-label={`历史周报（${reportCount}）`}
            aria-current={activeView === 'history' ? 'page' : undefined}
            onClick={onOpenHistory}
            className={cn(
              'relative flex items-center rounded-[8px] text-[13px] transition-colors',
              isIconOnly ? 'h-8 w-9 justify-center' : 'h-[32px] w-full gap-2.5 px-2.5',
              activeView === 'history'
                ? 'bg-[var(--ag-selected)] font-medium text-[var(--ag-ink-strong)]'
                : 'text-[var(--ag-ink)] hover:bg-[var(--ag-wash)]',
            )}
          >
            <FileTextIcon size={15} className="shrink-0 text-[var(--ag-ink2)]" />
            {!isIconOnly && <span className="truncate">历史周报</span>}
            {reportCount > 0 && (
              <span
                data-agent-history-count
                className={cn(
                  isIconOnly
                    ? 'absolute right-0.5 top-0.5 grid h-3.5 min-w-[14px] place-items-center rounded-full bg-[var(--ag-canopy)] px-0.5 text-[9px] font-semibold text-white'
                    : 'ml-auto text-[11px] font-medium tabular-nums text-[var(--ag-ink3)]',
                )}
              >
                {reportCount}
              </span>
            )}
          </button>

          {isIconOnly && (
            <button
              type="button"
              title="搜索 (Ctrl+K)"
              aria-label="搜索"
              onClick={onOpenCommandPalette}
              className="flex h-8 w-9 items-center justify-center rounded-[8px] text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
            >
              <SearchIcon size={15} />
            </button>
          )}
        </nav>

        {/* 对话列表：已置顶 + 时间分组 */}
        {!isIconOnly && (
          <div
            ref={chatListRef}
            data-agent-chat-list
            onScroll={() => {
              if (openMenu) setOpenMenu(null);
            }}
            className="no-scrollbar mt-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto"
          >
            {pinnedConvs.length > 0 && (
              <div data-agent-conv-group="pinned">
                <div className="px-2.5 pb-1 pt-2 text-[11px] font-semibold tracking-[0.01em] text-[var(--ag-ink3)]">
                  已置顶
                </div>
                {pinnedConvs.map(renderConvRow)}
              </div>
            )}

            {unpinnedGroups.map((group) => (
              <div key={group.label} data-agent-conv-group={group.label}>
                <div className="px-2.5 pb-1 pt-2.5 text-[11px] font-semibold tracking-[0.01em] text-[var(--ag-ink3)]">
                  {group.label}
                </div>
                {group.items.map(renderConvRow)}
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
            className="ag-pop fixed z-50 w-[136px] rounded-[10px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] p-1 shadow-[var(--ag-shadow)]"
          >
            <button
              type="button"
              role="menuitem"
              data-agent-conv-rename={openMenu.conv.id}
              onClick={() => {
                const target = openMenu.conv;
                setOpenMenu(null);
                setRenamingId(target.id);
                setRenameDraft(target.title);
              }}
              className="flex h-8 w-full items-center gap-2 rounded-[7px] px-2.5 text-left text-[12.5px] font-medium text-[var(--ag-ink)] transition-colors hover:bg-[var(--ag-wash)]"
            >
              <PencilIcon size={13} />
              <span>重命名</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-agent-conv-pin={openMenu.conv.id}
              onClick={() => {
                const target = openMenu.conv;
                setOpenMenu(null);
                onTogglePinConversation(target);
              }}
              className="flex h-8 w-full items-center gap-2 rounded-[7px] px-2.5 text-left text-[12.5px] font-medium text-[var(--ag-ink)] transition-colors hover:bg-[var(--ag-wash)]"
            >
              {openMenu.conv.pinned ? <PinOffIcon size={13} /> : <PinIcon size={13} />}
              <span>{openMenu.conv.pinned ? '取消置顶' : '置顶对话'}</span>
            </button>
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

        {/* 底部固定栏：用户头像 + 作者名，右侧快捷主题切换 + 设置齿轮 */}
        <div
          data-agent-sidebar-bottom
          className={cn(
            'mt-auto flex shrink-0 items-center pt-2',
            isIconOnly ? 'flex-col gap-1.5' : 'gap-1 px-1',
          )}
        >
          {!isIconOnly && (
            <button
              type="button"
              title={`${authorDisplay} · v${__APP_VERSION__}`}
              onClick={onOpenSettings}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-[8px] px-1.5 py-1.5 text-left transition-colors hover:bg-[var(--ag-wash)]"
            >
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--ag-selected)] text-[11px] font-semibold text-[var(--ag-ink-strong)]">
                {avatarText}
              </span>
              <span className="truncate text-[12.5px] font-medium text-[var(--ag-ink)]">
                {authorDisplay}
              </span>
            </button>
          )}

          <GlideHighlight className={cn(isIconOnly ? 'flex-col gap-1' : 'gap-0.5')}>
            <button
              type="button"
              data-glide-item
              data-theme-toggle
              aria-pressed={isDark}
              title={isDark ? '切换到浅色主题' : '切换到深色主题'}
              aria-label={isDark ? '切换到浅色主题' : '切换到深色主题'}
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              className="relative z-10 grid h-7 w-7 shrink-0 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:text-[var(--ag-ink-strong)]"
            >
              {isDark ? <SunIcon size={14} /> : <MoonIcon size={14} />}
            </button>

            <button
              type="button"
              data-glide-item
              data-agent-nav="settings"
              title="设置 (Ctrl+,)"
              aria-label="设置"
              onClick={onOpenSettings}
              className="relative z-10 grid h-7 w-7 shrink-0 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:text-[var(--ag-ink-strong)]"
            >
              <SettingsIcon size={14} />
            </button>
          </GlideHighlight>
        </div>
      </aside>
    </>
  );
}
