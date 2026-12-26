import type React from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { MinusIcon, SquareIcon, XIcon } from '@animateicons/react/lucide';
import { cn } from '@/lib/utils';

export const isTauriRuntime = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export const isMacPlatform =
  typeof navigator !== 'undefined' && /Macintosh|Mac OS X/.test(navigator.userAgent);

export const handleWindowDrag = (e: React.MouseEvent) => {
  if (e.button !== 0 || !isTauriRuntime) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest('button, a, input, textarea, select, [role="button"], [data-no-drag]')) {
    return;
  }
  void getCurrentWindow().startDragging();
};

export function WindowControls({ className }: { className?: string }) {
  if (!isTauriRuntime || isMacPlatform) return null;
  const win = () => getCurrentWindow();

  const btnCls =
    'grid h-7 w-8 place-items-center rounded-[7px] text-[var(--ag-ink2)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]';

  return (
    <div
      data-window-controls
      data-no-drag
      onMouseDown={(e) => e.stopPropagation()}
      className={cn('ml-1 flex shrink-0 items-center gap-0.5 pl-1', className)}
    >
      <button
        type="button"
        onClick={() => void win().minimize()}
        className={btnCls}
        title="最小化"
        aria-label="最小化"
      >
        <MinusIcon size={13} />
      </button>
      <button
        type="button"
        onClick={() => void win().toggleMaximize()}
        className={btnCls}
        title="最大化"
        aria-label="最大化"
      >
        <SquareIcon size={11} />
      </button>
      <button
        type="button"
        onClick={() => void win().close()}
        className={cn(btnCls, 'hover:bg-[var(--ag-cutaway)] hover:text-white')}
        title="关闭"
        aria-label="关闭"
      >
        <XIcon size={13} />
      </button>
    </div>
  );
}
