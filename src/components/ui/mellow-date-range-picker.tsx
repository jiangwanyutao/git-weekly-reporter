import { useMemo, useState } from 'react';
import { zhCN } from 'date-fns/locale';
import { CalendarIcon, CheckIcon, ChevronDownIcon } from '@animateicons/react/lucide';
import { KETTU_MENU_HEADER, kettuMenuItemClass } from '@/components/ui/kettu-menu';
import type { DateRange } from 'react-day-picker';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatLocalIsoDate, getMondayOfDate, parseLocalIsoDate } from '@/lib/weekly-overview';
import { cn } from '@/lib/utils';

export interface MellowDateRangeValue {
  start: string;
  end: string;
}

interface PresetItem {
  id: string;
  label: string;
  getRange: (today: Date) => MellowDateRangeValue;
}

function addDays(d: Date, delta: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta, 12, 0, 0, 0);
}

function diffDaysInclusive(a: Date, b: Date): number {
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round(Math.abs(utcB - utcA) / 86400000) + 1;
}

// 参考 Mellow UI date-range-picker 的快捷预设栏，按本地周一起点计算工作日周期
const DEFAULT_PRESETS: PresetItem[] = [
  {
    id: 'this-week',
    label: '本周',
    getRange: (today) => {
      const mon = getMondayOfDate(today);
      return { start: formatLocalIsoDate(mon), end: formatLocalIsoDate(addDays(mon, 4)) };
    },
  },
  {
    id: 'last-week',
    label: '上周',
    getRange: (today) => {
      const mon = addDays(getMondayOfDate(today), -7);
      return { start: formatLocalIsoDate(mon), end: formatLocalIsoDate(addDays(mon, 4)) };
    },
  },
  {
    id: 'last-7',
    label: '近 7 天',
    getRange: (today) => ({
      start: formatLocalIsoDate(addDays(today, -6)),
      end: formatLocalIsoDate(today),
    }),
  },
  {
    id: 'last-14',
    label: '近 14 天',
    getRange: (today) => ({
      start: formatLocalIsoDate(addDays(today, -13)),
      end: formatLocalIsoDate(today),
    }),
  },
  {
    id: 'this-month',
    label: '本月',
    getRange: (today) => ({
      start: formatLocalIsoDate(new Date(today.getFullYear(), today.getMonth(), 1, 12)),
      end: formatLocalIsoDate(today),
    }),
  },
];

export interface MellowDateRangePickerProps {
  start: string;
  end: string;
  onChange: (next: MellowDateRangeValue) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  variant?: 'agent' | 'classic';
  triggerClassName?: string;
  triggerDataAttr?: Record<string, string>;
}

/**
 * 改编自 Mellow UI date-range-picker，基于项目现有 Tailwind 3.4 + Radix Popover + Calendar 实现。
 * 左侧提供常用周报周期预设，右侧提供非原生单月日历点选起止日期。
 */
export function MellowDateRangePicker({
  start,
  end,
  onChange,
  open: openProp,
  onOpenChange,
  variant = 'agent',
  triggerClassName,
}: MellowDateRangePickerProps) {
  const [innerOpen, setInnerOpen] = useState(false);
  const open = openProp !== undefined ? openProp : innerOpen;
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setInnerOpen(next);
    onOpenChange?.(next);
  };

  // 打开面板时维护草稿，点选完首尾日期后再提交并收起
  const [draft, setDraft] = useState<DateRange | undefined>(() => ({
    from: parseLocalIsoDate(start) ?? undefined,
    to: parseLocalIsoDate(end) ?? undefined,
  }));

  const [today] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0);
  });

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setDraft({
        from: parseLocalIsoDate(start) ?? undefined,
        to: parseLocalIsoDate(end) ?? undefined,
      });
    }
    setOpen(next);
  };

  const presetMatches = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const p of DEFAULT_PRESETS) {
      const r = p.getRange(today);
      map.set(p.id, r.start === start && r.end === end);
    }
    return map;
  }, [start, end, today]);

  const handleCalendarSelect = (next: DateRange | undefined) => {
    setDraft(next);
    if (next?.from && next?.to) {
      const fromIso = formatLocalIsoDate(next.from);
      const toIso = formatLocalIsoDate(next.to);
      if (fromIso <= toIso) {
        onChange({ start: fromIso, end: toIso });
      } else {
        onChange({ start: toIso, end: fromIso });
      }
      setOpen(false);
    }
  };

  const handlePresetClick = (preset: PresetItem) => {
    const range = preset.getRange(today);
    setDraft({
      from: parseLocalIsoDate(range.start) ?? undefined,
      to: parseLocalIsoDate(range.end) ?? undefined,
    });
    onChange(range);
    setOpen(false);
  };

  const dayCount = useMemo(() => {
    const a = draft?.from ?? parseLocalIsoDate(start);
    const b = draft?.to ?? parseLocalIsoDate(end);
    if (!a) return 0;
    return b ? diffDaysInclusive(a, b) : 1;
  }, [draft, start, end]);

  const summaryStart = draft?.from ? formatLocalIsoDate(draft.from) : start;
  const summaryEnd = draft?.to ? formatLocalIsoDate(draft.to) : draft?.from ? '选择结束日期' : end;

  const isAgent = variant === 'agent';

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-tray-date
          aria-expanded={open}
          aria-haspopup="dialog"
          className={cn(
            'inline-flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] px-2 text-[12px] transition-colors',
            isAgent
              ? open
                ? 'bg-[var(--ag-raised)] font-medium text-[var(--ag-ink-strong)] shadow-[var(--ag-raised-shadow)]'
                : 'text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink-strong)]'
              : 'border border-border bg-card text-foreground hover:bg-muted',
            triggerClassName,
          )}
        >
          <CalendarIcon size={13} className="shrink-0 opacity-75" />
          <span className="tabular-nums">
            {start ? start.slice(5) : '--'} 至 {end ? end.slice(5) : '--'}
          </span>
          <ChevronDownIcon
            size={11}
            className={cn('shrink-0 opacity-55 transition-transform', open && 'rotate-180')}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={12}
        data-mellow-date-range-panel
        className={cn(
          'w-auto overflow-hidden p-0 shadow-lg',
          isAgent
            ? 'rounded-[12px] border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] text-[var(--ag-ink)] shadow-[var(--ag-shadow)]'
            : 'rounded-[10px] border-border bg-popover text-popover-foreground',
        )}
      >
        {/* 顶部日期范围摘要条 */}
        <div
          className={cn(
            'flex items-center justify-between gap-3 border-b px-3 py-2 text-xs',
            isAgent ? 'border-[var(--ag-hair)] bg-[var(--ag-card)]/65' : 'border-border bg-muted/40',
          )}
        >
          <span className="font-medium tabular-nums text-[var(--ag-ink-strong)]">
            {summaryStart} 至 {summaryEnd}
          </span>
          {dayCount > 0 && (
            <span
              className={cn(
                'rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium tabular-nums',
                isAgent
                  ? 'bg-[var(--ag-selected)] text-[var(--ag-ink-strong)]'
                  : 'bg-accent text-accent-foreground',
              )}
            >
              共 {dayCount} 天
            </span>
          )}
        </div>

        {/* 左侧快捷预设 + 右侧单月日历 */}
        <div className="flex">
          <div
            className={cn(
              'no-scrollbar flex w-[112px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-1.5',
              isAgent ? 'border-[var(--ag-hair)] bg-[var(--ag-card)]/40' : 'border-border bg-muted/20',
            )}
          >
            <div className={KETTU_MENU_HEADER}>
              <span>快捷周期</span>
            </div>
            {DEFAULT_PRESETS.map((preset) => {
              const active = Boolean(presetMatches.get(preset.id));
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-date-preset={preset.id}
                  onClick={() => handlePresetClick(preset)}
                  className={kettuMenuItemClass(active)}
                >
                  <span className="min-w-0 flex-1 truncate">{preset.label}</span>
                  {active && <CheckIcon size={13} className="shrink-0 text-[var(--ag-ink-strong)]" />}
                </button>
              );
            })}
          </div>

          <div className="p-2">
            <Calendar
              mode="range"
              weekStartsOn={1}
              locale={zhCN}
              defaultMonth={draft?.from ?? parseLocalIsoDate(start) ?? today}
              selected={draft}
              onSelect={handleCalendarSelect}
              numberOfMonths={1}
              showOutsideDays={false}
              className={cn(
                'p-1 [--cell-size:1.85rem]',
                isAgent &&
                  'bg-transparent [&_[data-range-end=true]]:bg-[var(--ag-action)] [&_[data-range-end=true]]:text-[var(--ag-action-ink)] [&_[data-range-middle=true]]:bg-[var(--ag-selected)] [&_[data-range-middle=true]]:text-[var(--ag-ink-strong)] [&_[data-range-start=true]]:bg-[var(--ag-action)] [&_[data-range-start=true]]:text-[var(--ag-action-ink)] [&_[data-selected-single=true]]:bg-[var(--ag-action)] [&_[data-selected-single=true]]:text-[var(--ag-action-ink)]',
              )}
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
