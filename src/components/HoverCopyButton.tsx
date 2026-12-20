import { useEffect, useRef, useState } from 'react';
import { CheckIcon, CopyIcon } from '@animateicons/react/lucide';
import { copyText } from '@/lib/clipboard';
import { cn } from '@/lib/utils';

export interface HoverCopyButtonProps {
  text: string;
  label?: string;
  ariaLabel?: string;
  title?: string;
  variant?: 'floating' | 'inline';
  themeVariant?: 'classic' | 'agent';
  iconSize?: number;
  className?: string;
  dataAttrs?: Record<string, string | number | undefined>;
}

/**
 * 悬停/聚焦显隐的单条或消息复制按钮：
 * - floating：绝对定位在条目右侧，不占用正文排版宽度、不改变换行与高度；
 * - inline：嵌入消息操作条（如 Agent 对话页 MessageActions）。
 * 复制成功后使用 Ding toast 提示并短暂切换为对勾图标。
 */
export function HoverCopyButton({
  text,
  label = '该条内容',
  ariaLabel = '复制这一条',
  title,
  variant = 'floating',
  themeVariant = 'classic',
  iconSize,
  className,
  dataAttrs,
}: HoverCopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleClick = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const ok = await copyText(text, label);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1600);
  };

  const isAgent = themeVariant === 'agent';
  const size = iconSize ?? (variant === 'floating' ? 12 : 14);

  const floatingCls = cn(
    'absolute right-0 top-0 z-10 grid h-6 w-6 place-items-center rounded-[6px] border shadow-sm backdrop-blur-sm transition-opacity duration-150',
    'opacity-0 pointer-events-none',
    'group-hover/copy-item:opacity-100 group-hover/copy-item:pointer-events-auto',
    'group-focus-within/copy-item:opacity-100 group-focus-within/copy-item:pointer-events-auto',
    'focus-visible:opacity-100 focus-visible:pointer-events-auto focus-visible:outline-none focus-visible:ring-2',
    copied && 'opacity-100 pointer-events-auto',
    isAgent
      ? 'border-[var(--ag-hair-strong)] bg-[var(--ag-surface)]/95 text-[var(--ag-ink2)] hover:bg-[var(--ag-card)] hover:text-[var(--ag-ink)] focus-visible:ring-[var(--ag-sky)]'
      : 'border-border bg-background/95 text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring',
    copied && (isAgent ? 'text-[var(--ag-accent-text)]' : 'text-success'),
  );

  const inlineCls = cn(
    'grid h-[26px] w-[26px] place-items-center rounded-[7px] transition-colors focus-visible:outline-none focus-visible:ring-2',
    isAgent
      ? 'text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)] focus-visible:ring-[var(--ag-sky)]'
      : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring',
    copied && (isAgent ? 'text-[var(--ag-accent-text)]' : 'text-success'),
  );

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      title={copied ? '已复制' : (title ?? ariaLabel)}
      onClick={(e) => void handleClick(e)}
      className={cn(variant === 'floating' ? floatingCls : inlineCls, className)}
      {...dataAttrs}
    >
      {copied ? <CheckIcon size={size} /> : <CopyIcon size={size} />}
    </button>
  );
}
