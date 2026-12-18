import { useLayoutEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  MinusIcon,
  MoonIcon,
  PanelLeftIcon,
  SquareIcon,
  SunIcon,
  XIcon,
} from '@animateicons/react/lucide';
import { useTheme } from '@/hooks/use-theme';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/store';
import type { UiMode } from '@/types';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
// macOS 用系统原生边框和红黄绿按钮（见 src-tauri/tauri.macos.conf.json），这里给红黄绿按钮让出左侧位置
const isMac = typeof navigator !== 'undefined' && /Macintosh|Mac OS X/.test(navigator.userAgent);

export const handleWindowDrag = (e: React.MouseEvent) => {
  if (e.button !== 0 || !isTauri) return;
  void getCurrentWindow().startDragging();
};

export function TitleBar() {
  const uiMode = useAppStore((s) => s.uiMode);
  const setUiMode = useAppStore((s) => s.setUiMode);
  const { theme, setTheme } = useTheme();
  const isAgent = uiMode === 'agent';

  const classicBtnRef = useRef<HTMLButtonElement>(null);
  const agentBtnRef = useRef<HTMLButtonElement>(null);
  const [thumbStyle, setThumbStyle] = useState<{ left: number; width: number }>({ left: 2, width: 88 });

  useLayoutEffect(() => {
    const activeEl = uiMode === 'classic' ? classicBtnRef.current : agentBtnRef.current;
    if (!activeEl) return;
    setThumbStyle({ left: activeEl.offsetLeft, width: activeEl.offsetWidth });
  }, [uiMode]);

  const prefersDark =
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);

  const toggleQuickTheme = () => {
    setTheme(isDark ? 'light' : 'dark');
  };

  const switchMode = (next: UiMode) => {
    if (next !== uiMode) setUiMode(next);
  };

  const win = () => getCurrentWindow();
  const winButton = isAgent
    ? 'h-full w-[46px] grid place-items-center text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]'
    : 'h-full w-[46px] grid place-items-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground';

  return (
    <header
      onMouseDown={handleWindowDrag}
      data-titlebar
      data-mode={uiMode}
      className={cn(
        'relative h-10 shrink-0 flex items-center gap-2 pl-4 select-none text-xs transition-colors',
        isAgent
          ? 'bg-[var(--ag-sunken)] text-[var(--ag-ink2)] border-b border-transparent'
          : 'bg-card border-b border-border text-muted-foreground',
        isMac && 'pl-[84px]',
      )}
    >
      <img src="/logo.png" alt="" className="h-[18px] w-[18px] rounded-[5px]" draggable={false} />
      <span>AI周报</span>

      {/* 标题栏正中：经典模式 / Agent 模式 滑块切换 */}
      <div
        role="group"
        aria-label="界面模式"
        data-mode-switch
        onMouseDown={(e) => e.stopPropagation()}
        className={cn(
          'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 inline-flex h-7 p-0.5 border',
          isAgent
            ? 'rounded-[9px] bg-[var(--ag-card)] border-[var(--ag-hair)]'
            : 'rounded-[6px] bg-muted border-border',
        )}
      >
        <span
          aria-hidden="true"
          style={{
            width: `${thumbStyle.width}px`,
            transform: `translateX(${thumbStyle.left}px)`,
            transition: 'transform .28s cubic-bezier(.22,1,.36,1), width .28s cubic-bezier(.22,1,.36,1)',
          }}
          className={cn(
            'pointer-events-none absolute top-0.5 bottom-0.5 left-0 shadow-[0_1px_2px_rgba(0,0,0,.08),0_0_0_.5px_rgba(0,0,0,.06)]',
            isAgent ? 'rounded-[8px] bg-[var(--ag-surface)]' : 'rounded-[5px] bg-card',
          )}
        />
        <button
          ref={classicBtnRef}
          type="button"
          data-mode-btn="classic"
          aria-pressed={uiMode === 'classic'}
          onClick={() => switchMode('classic')}
          className={cn(
            'relative z-10 inline-flex h-full items-center gap-1.5 px-3 text-xs font-medium transition-colors',
            uiMode === 'classic'
              ? isAgent
                ? 'text-[var(--ag-ink)]'
                : 'text-foreground'
              : isAgent
                ? 'text-[var(--ag-ink2)]'
                : 'text-muted-foreground',
          )}
        >
          <PanelLeftIcon size={13} />
          经典模式
        </button>
        <button
          ref={agentBtnRef}
          type="button"
          data-mode-btn="agent"
          aria-pressed={uiMode === 'agent'}
          onClick={() => switchMode('agent')}
          className={cn(
            'relative z-10 inline-flex h-full items-center gap-1.5 px-3 text-xs font-medium transition-colors',
            uiMode === 'agent'
              ? isAgent
                ? 'text-[var(--ag-ink)]'
                : 'text-foreground'
              : isAgent
                ? 'text-[var(--ag-ink2)]'
                : 'text-muted-foreground',
          )}
        >
          <span className="ag-drop h-[11px] w-[11px]" />
          Agent 模式
        </button>
      </div>

      {/* 右侧主题快捷切换与窗口按钮 */}
      <div className="ml-auto flex h-full items-center" onMouseDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          data-theme-toggle
          aria-pressed={isDark}
          title={isDark ? '切换浅色主题' : '切换深色主题'}
          onClick={toggleQuickTheme}
          className={cn(
            'mr-1 inline-flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-xs transition-colors max-[1039px]:w-7 max-[1039px]:justify-center max-[1039px]:px-0',
            isAgent
              ? 'text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )}
        >
          {isDark ? <SunIcon size={13} /> : <MoonIcon size={13} />}
          <span className="max-[1039px]:hidden">{isDark ? '浅色' : '深色'}</span>
        </button>

        {isTauri && !isMac && (
          <>
            <button type="button" onClick={() => void win().minimize()} className={winButton} title="最小化" aria-label="最小化">
              <MinusIcon size={14} />
            </button>
            <button type="button" onClick={() => void win().toggleMaximize()} className={winButton} title="最大化" aria-label="最大化">
              <SquareIcon size={12} />
            </button>
            <button
              type="button"
              onClick={() => void win().close()}
              className={`${winButton} hover:bg-[hsl(0_72%_51%)] hover:text-white`}
              title="关闭"
              aria-label="关闭"
            >
              <XIcon size={14} />
            </button>
          </>
        )}
      </div>
    </header>
  );
}
