import { cn } from '@/lib/utils';

/**
 * 全站 Kettu 下拉菜单统一排版规范（对齐 Kettu 原版）：
 * - 已选中项不涂灰底，保持纯白通透 + 精致蓝色对勾（避免多选全选时连成一坨灰）
 * - 悬停高亮交由外层 GlideHighlight 磁吸滑行底块统一绘制
 */
export const KETTU_MENU_PANEL =
  'no-scrollbar ag-pop rounded-[12px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] p-1.5 shadow-[var(--ag-shadow)]';

export const KETTU_MENU_HEADER =
  'flex items-center justify-between px-2.5 pb-1 pt-1 text-[11px] font-medium tracking-[0.01em] text-[var(--ag-ink3)]';

export const KETTU_MENU_SEP = 'my-1 border-t border-[var(--ag-hair)]';

export function kettuMenuItemClass(selected = false, danger = false) {
  return cn(
    'relative z-10 flex h-8 w-full shrink-0 items-center gap-2 rounded-[7px] px-2.5 text-left text-[12.5px] leading-none transition-colors',
    danger
      ? 'font-medium text-[var(--ag-cutaway-text)]'
      : selected
        ? 'font-medium text-[var(--ag-ink-strong)]'
        : 'text-[var(--ag-ink)] hover:text-[var(--ag-ink-strong)]',
  );
}
