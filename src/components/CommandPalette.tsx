import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  FileTextIcon,
  MessageSquareIcon,
  MoonIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
  SunIcon,
} from '@animateicons/react/lucide';
import { useTheme } from '@/hooks/use-theme';
import { springs } from '@/lib/motion';
import { cn } from '@/lib/utils';
import type { AgentConversation, Report } from '@/types';

interface CommandItem {
  id: string;
  group: '快捷操作' | '最近对话' | '历史周报';
  label: string;
  meta?: string;
  icon: 'new' | 'history' | 'settings' | 'theme' | 'chat' | 'report';
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  conversations: AgentConversation[];
  reports: Report[];
  onNewChat: () => void;
  onOpenHistory: (reportId?: string) => void;
  onOpenSettings: () => void;
  onSelectConversation: (convId: string) => void;
}

export function CommandPalette({
  open,
  onClose,
  conversations,
  reports,
  onNewChat,
  onOpenHistory,
  onOpenSettings,
  onSelectConversation,
}: CommandPaletteProps) {
  const { theme, setTheme } = useTheme();
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const prefersDark =
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const allItems = useMemo<CommandItem[]>(() => {
    const actions: CommandItem[] = [
      {
        id: 'act-new',
        group: '快捷操作',
        label: '新建对话',
        meta: 'Ctrl+N',
        icon: 'new',
        run: () => {
          onNewChat();
          onClose();
        },
      },
      {
        id: 'act-history',
        group: '快捷操作',
        label: '打开历史周报',
        meta: `${reports.length} 份`,
        icon: 'history',
        run: () => {
          onOpenHistory();
          onClose();
        },
      },
      {
        id: 'act-settings',
        group: '快捷操作',
        label: '打开设置',
        meta: 'Ctrl+,',
        icon: 'settings',
        run: () => {
          onOpenSettings();
          onClose();
        },
      },
      {
        id: 'act-theme',
        group: '快捷操作',
        label: isDark ? '切换到浅色主题' : '切换到深色主题',
        meta: isDark ? 'Light' : 'Dark',
        icon: 'theme',
        run: () => {
          setTheme(isDark ? 'light' : 'dark');
          onClose();
        },
      },
    ];

    const convItems: CommandItem[] = conversations.slice(0, 12).map((c) => ({
      id: `conv-${c.id}`,
      group: '最近对话',
      label: c.title,
      meta: c.contextConfig.dateStart ? `${c.contextConfig.dateStart.slice(5)} ~ ${c.contextConfig.dateEnd.slice(5)}` : undefined,
      icon: 'chat',
      run: () => {
        onSelectConversation(c.id);
        onClose();
      },
    }));

    const reportItems: CommandItem[] = reports.slice(0, 12).map((r) => ({
      id: `rep-${r.id}`,
      group: '历史周报',
      label: `${r.dateRange.start} 至 ${r.dateRange.end}${r.templateName ? ` · ${r.templateName}` : ''}`,
      meta: r.totalCommits ? `${r.totalCommits} 次提交` : undefined,
      icon: 'report',
      run: () => {
        onOpenHistory(r.id);
        onClose();
      },
    }));

    return [...actions, ...convItems, ...reportItems];
  }, [conversations, reports, isDark, onNewChat, onOpenHistory, onOpenSettings, onSelectConversation, onClose, setTheme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 14);
    return allItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.meta && item.meta.toLowerCase().includes(q)) ||
        item.group.toLowerCase().includes(q),
    );
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIdx((i) => (filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === 'Enter' && filtered[selectedIdx]) {
        e.preventDefault();
        filtered[selectedIdx].run();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, filtered, selectedIdx, onClose]);

  const renderIcon = (icon: CommandItem['icon']) => {
    switch (icon) {
      case 'new':
        return <SquarePenIcon size={14} />;
      case 'history':
      case 'report':
        return <FileTextIcon size={14} />;
      case 'settings':
        return <SettingsIcon size={14} />;
      case 'theme':
        return isDark ? <SunIcon size={14} /> : <MoonIcon size={14} />;
      case 'chat':
      default:
        return <MessageSquareIcon size={14} />;
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] flex items-start justify-center pt-[13vh]">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={onClose}
            className="fixed inset-0 bg-[var(--ag-scrim)] backdrop-blur-[2px]"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="全局命令面板"
            data-command-palette
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={springs.card}
            className="relative z-10 flex w-[min(560px,calc(100vw-32px))] flex-col overflow-hidden rounded-[14px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] shadow-[var(--ag-modal-shadow)]"
          >
            <div className="flex h-12 items-center gap-2.5 border-b border-[var(--ag-hair)] px-4">
              <SearchIcon size={15} className="shrink-0 text-[var(--ag-ink3)]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索对话、周报或快捷命令…"
                className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--ag-ink-strong)] outline-none placeholder:text-[var(--ag-ink3)]"
              />
              <kbd className="rounded-[5px] border border-[var(--ag-hair-strong)] bg-[var(--ag-card)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--ag-ink3)]">
                Esc
              </kbd>
            </div>

            <div className="no-scrollbar max-h-[340px] overflow-y-auto p-1.5">
              {filtered.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--ag-ink3)]">
                  没有找到匹配结果
                </div>
              ) : (
                filtered.map((item, idx) => {
                  const prevGroup = idx > 0 ? filtered[idx - 1].group : null;
                  const active = idx === selectedIdx;
                  return (
                    <div key={item.id}>
                      {item.group !== prevGroup && (
                        <div className="px-2.5 pb-1 pt-2 text-[11px] font-semibold text-[var(--ag-ink3)]">
                          {item.group}
                        </div>
                      )}
                      <button
                        type="button"
                        onMouseEnter={() => setSelectedIdx(idx)}
                        onClick={item.run}
                        className={cn(
                          'flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[13px] transition-colors',
                          active
                            ? 'bg-[var(--ag-selected)] font-medium text-[var(--ag-ink-strong)]'
                            : 'text-[var(--ag-ink)] hover:bg-[var(--ag-wash)]',
                        )}
                      >
                        <span className="shrink-0 text-[var(--ag-ink2)]">{renderIcon(item.icon)}</span>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.meta && (
                          <span className="shrink-0 font-mono text-[11px] text-[var(--ag-ink3)]">
                            {item.meta}
                          </span>
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center gap-3 border-t border-[var(--ag-hair)] bg-[var(--ag-card)]/60 px-3.5 py-1.5 text-[11px] text-[var(--ag-ink3)]">
              <span>↑↓ 选择</span>
              <span>↵ 执行</span>
              <span>Esc 关闭</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
