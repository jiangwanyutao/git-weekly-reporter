import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  XIcon,
} from '@animateicons/react/lucide';
import dayjs from 'dayjs';
import {
  buildYearWeeklyOverview,
  getReportWeekKey,
  getReportWeekYear,
  type WeekBucket,
  type WeekIntensityLevel,
} from '@/lib/weekly-overview';
import { cn } from '@/lib/utils';
import type { Report } from '@/types';

interface TooltipState {
  week: WeekBucket;
  x: number;
  y: number;
  align: 'start' | 'center' | 'end';
}

export interface WeeklyActivityHeatmapProps {
  reports: Report[];
  selectedReportId: string | null;
  onSelectReport: (report: Report) => void;
  /** 可选：通知外部同步当前选中的周次（例如高亮或清理状态） */
  selectedWeekKey?: string | null;
  onSelectedWeekChange?: (weekKey: string | null) => void;
  /** 可选：放在总览顶栏的操作按钮（如月度总结 / 年度总结） */
  headerActions?: ReactNode;
  themeVariant: 'classic' | 'agent';
  className?: string;
}

// 5 档色阶（经典模式使用 shadcn 主色变量，Agent 模式使用 --ag-canopy 色阶）
function cellLevelClass(level: WeekIntensityLevel, variant: 'classic' | 'agent'): string {
  if (variant === 'agent') {
    switch (level) {
      case 0:
        return 'bg-[var(--ag-sunken)] border-[var(--ag-hair)]';
      case 1:
        return 'bg-[#ff6233]/25 border-[#ff6233]/35';
      case 2:
        return 'bg-[#ff6233]/45 border-[#ff6233]/55';
      case 3:
        return 'bg-[#ff6233]/75 border-[#e34a1c]/80';
      case 4:
        return 'bg-[var(--ag-action)] border-[var(--ag-action)]';
    }
  }
  switch (level) {
    case 0:
      return 'bg-muted/80 border-border/70';
    case 1:
      return 'bg-primary/20 border-primary/30';
    case 2:
      return 'bg-primary/45 border-primary/55';
    case 3:
      return 'bg-primary/75 border-primary/80';
    case 4:
      return 'bg-primary border-primary';
  }
}

/**
 * 改编自 Mellow UI `activity-heatmap` + `usage-meter`，适配 Tailwind 3.4 与本项目双主题 CSS 变量。
 * 每格代表一个自然周（周一至周日），按 12 个月排列，支持年份切换、悬浮提示、点击打开当周周报及一周多份周报切换。
 */
export function WeeklyActivityHeatmap({
  reports,
  selectedReportId,
  onSelectReport,
  selectedWeekKey: controlledWeekKey,
  onSelectedWeekChange,
  headerActions,
  themeVariant,
  className,
}: WeeklyActivityHeatmapProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  // 默认显示最新一份周报所在年份（无周报时为当前年）
  const defaultYear = useMemo(() => {
    if (reports.length === 0) return new Date().getFullYear();
    let latest = reports[0];
    for (const r of reports) {
      if (r.createdAt > latest.createdAt) latest = r;
    }
    return getReportWeekYear(latest);
  }, [reports]);

  const [year, setYear] = useState<number>(defaultYear);
  const [innerWeekKey, setInnerWeekKey] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const overview = useMemo(() => buildYearWeeklyOverview(reports, year), [reports, year]);

  // 当前选中周报所属周（用于在网格上指示当前正在阅读哪一周）
  const selectedReportWeekKey = useMemo(() => {
    if (!selectedReportId) return null;
    const found = reports.find((r) => r.id === selectedReportId);
    return found ? getReportWeekKey(found) : null;
  }, [reports, selectedReportId]);

  const activeWeekKey =
    controlledWeekKey !== undefined ? controlledWeekKey : (innerWeekKey ?? selectedReportWeekKey);

  // 如果手动选中的那一周已经没有周报了，自动清空
  useEffect(() => {
    if (innerWeekKey && !overview.weeks.some((w) => w.weekKey === innerWeekKey && w.reportCount > 0)) {
      setInnerWeekKey(null);
    }
  }, [innerWeekKey, overview.weeks]);

  const activeWeek = useMemo(
    () => (activeWeekKey ? overview.weeks.find((w) => w.weekKey === activeWeekKey) ?? null : null),
    [overview.weeks, activeWeekKey],
  );

  // 可切换的年份边界：覆盖有周报的最早年份到当前年/最新年份
  const minYear = Math.min(...overview.availableYears);
  const maxYear = Math.max(...overview.availableYears);
  const canGoPrev = year > minYear - 1;
  const canGoNext = year < maxYear;

  const setSelectedWeek = (weekKey: string | null) => {
    if (controlledWeekKey === undefined) setInnerWeekKey(weekKey);
    onSelectedWeekChange?.(weekKey);
  };

  const showTooltipFor = (week: WeekBucket, target: HTMLButtonElement) => {
    const stage = stageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const cellRect = target.getBoundingClientRect();
    const x = cellRect.left - stageRect.left + cellRect.width / 2;
    const y = cellRect.top - stageRect.top;
    const ratio = stageRect.width > 0 ? x / stageRect.width : 0.5;
    const align: TooltipState['align'] = ratio < 0.2 ? 'start' : ratio > 0.8 ? 'end' : 'center';
    setTooltip({ week, x, y, align });
  };

  const handleWeekClick = (week: WeekBucket) => {
    if (week.reportCount === 0) return;
    setSelectedWeek(week.weekKey);
    // 如果当前已选中该周内的某份周报，保持不变；否则打开该周最新一份
    const alreadyInWeek = week.reports.some((r) => r.id === selectedReportId);
    if (!alreadyInWeek) {
      onSelectReport(week.reports[0]);
    }
  };

  const handleCellKeyDown = (event: KeyboardEvent<HTMLButtonElement>, flatIdx: number) => {
    let nextIdx = -1;
    if (event.key === 'ArrowRight') nextIdx = Math.min(overview.weeks.length - 1, flatIdx + 1);
    else if (event.key === 'ArrowLeft') nextIdx = Math.max(0, flatIdx - 1);
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = overview.weeks.length - 1;
    else if (event.key === 'Escape') {
      setTooltip(null);
      return;
    }
    if (nextIdx >= 0 && nextIdx !== flatIdx) {
      event.preventDefault();
      const targetWeek = overview.weeks[nextIdx];
      if (targetWeek) cellRefs.current.get(targetWeek.weekKey)?.focus();
    }
  };

  const isAgent = themeVariant === 'agent';
  const showMultiPicker = activeWeek !== null && activeWeek.reportCount > 1;

  // 为方向键建立 weekKey -> 全局下标映射
  const weekIndexMap = useMemo(() => {
    const m = new Map<string, number>();
    overview.weeks.forEach((w, idx) => m.set(w.weekKey, idx));
    return m;
  }, [overview.weeks]);

  return (
    <section
      data-weekly-overview
      data-week-year={year}
      data-total-weeks={overview.totalWeeks}
      data-covered-weeks={overview.coveredWeeks}
      aria-label={`${year} 年按周总览`}
      className={cn(
        'shrink-0 rounded-[10px] border px-3.5 py-2.5',
        isAgent
          ? 'border-[var(--ag-hair)] bg-[var(--ag-surface)] text-[var(--ag-ink)]'
          : 'border-border bg-card text-foreground shadow-sm',
        className,
      )}
    >
      {/* 顶行：标题 + 年份切换 + 统计数字（参考 Mellow usage-meter）+ 色阶图例 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-[12.5px] font-semibold">按周总览</h2>
          <div
            className={cn(
              'inline-flex h-6 items-center rounded-[7px] border px-0.5 text-xs tabular-nums',
              isAgent
                ? 'border-[var(--ag-hair)] bg-[var(--ag-card)] text-[var(--ag-ink)]'
                : 'border-border bg-muted/60 text-foreground',
            )}
          >
            <button
              type="button"
              data-week-year-prev
              aria-label="上一年"
              disabled={!canGoPrev}
              onClick={() => {
                setYear((y) => y - 1);
                setTooltip(null);
              }}
              className={cn(
                'grid h-5 w-5 place-items-center rounded-[5px] transition-colors disabled:opacity-35',
                isAgent ? 'hover:bg-[var(--ag-wash)]' : 'hover:bg-background',
              )}
            >
              <ChevronLeftIcon size={12} />
            </button>
            <span className="px-1.5 text-[11.5px] font-semibold">{year}</span>
            <button
              type="button"
              data-week-year-next
              aria-label="下一年"
              disabled={!canGoNext}
              onClick={() => {
                setYear((y) => y + 1);
                setTooltip(null);
              }}
              className={cn(
                'grid h-5 w-5 place-items-center rounded-[5px] transition-colors disabled:opacity-35',
                isAgent ? 'hover:bg-[var(--ag-wash)]' : 'hover:bg-background',
              )}
            >
              <ChevronRightIcon size={12} />
            </button>
          </div>
        </div>

        {/* 统计指标（总份数、本年覆盖周数 + usage-meter 进度条、最近一份） */}
        <div
          className={cn(
            'flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] tabular-nums',
            isAgent ? 'text-[var(--ag-ink2)]' : 'text-muted-foreground',
          )}
        >
          <span>
            总计 <strong className={cn('font-semibold', isAgent ? 'text-[var(--ag-ink)]' : 'text-foreground')}>{overview.totalReportsAll}</strong> 份
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span>
              本年覆盖{' '}
              <strong className={cn('font-semibold', isAgent ? 'text-[var(--ag-ink)]' : 'text-foreground')}>
                {overview.coveredWeeks}/{overview.totalWeeks}
              </strong>{' '}
              周
            </span>
            <span
              aria-hidden="true"
              className={cn(
                'inline-block h-1.5 w-12 overflow-hidden rounded-full',
                isAgent ? 'bg-[var(--ag-sunken)]' : 'bg-muted',
              )}
            >
              <span
                className={cn(
                  'block h-full rounded-full transition-all',
                  isAgent ? 'bg-[var(--ag-canopy)]' : 'bg-primary',
                )}
                style={{ width: `${overview.coveragePct}%` }}
              />
            </span>
          </span>
          {overview.latestReportDate && (
            <span className="max-[1020px]:hidden">
              最近 <strong className={cn('font-semibold', isAgent ? 'text-[var(--ag-ink)]' : 'text-foreground')}>{overview.latestReportDate}</strong>
            </span>
          )}
        </div>

        {/* 右侧操作区与 5 档图例 */}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {headerActions && <div className="flex items-center gap-1.5">{headerActions}</div>}
          <div
            aria-label="周报数量图例：从少到多共 5 档"
            className={cn(
              'flex items-center gap-1 text-[11px]',
              isAgent ? 'text-[var(--ag-ink3)]' : 'text-muted-foreground',
            )}
          >
            <span>少</span>
            {([0, 1, 2, 3, 4] as const).map((lvl) => (
              <span
                key={lvl}
                aria-hidden="true"
                className={cn('h-2.5 w-2.5 rounded-[3px] border', cellLevelClass(lvl, themeVariant))}
              />
            ))}
            <span>多</span>
          </div>
        </div>
      </div>

      {/* 12 个月 × 每周热力格子网格（改编自 Mellow activity-heatmap） */}
      <div
        ref={stageRef}
        className="relative mt-2"
        onMouseLeave={() => setTooltip(null)}
      >
        <div
          role="group"
          aria-label={`${year} 年每周周报分布，共 ${overview.totalWeeks} 周`}
          className="grid grid-cols-12 gap-1.5 max-[1060px]:gap-1"
        >
          {overview.months.map((group) => (
            <div key={group.month} className="min-w-0">
              <div
                className={cn(
                  'mb-1 truncate text-[10.5px] font-medium leading-none',
                  isAgent ? 'text-[var(--ag-ink3)]' : 'text-muted-foreground',
                )}
              >
                {group.label}
              </div>
              <div className="flex gap-[3px] max-[1060px]:gap-[2px]">
                {group.weeks.map((week) => {
                  const isSelected = activeWeekKey === week.weekKey;
                  const hasReports = week.reportCount > 0;
                  const flatIdx = weekIndexMap.get(week.weekKey) ?? 0;
                  const ariaLabel = `第 ${week.weekNumber} 周（${week.startIso} 至 ${week.endIso}），${
                    hasReports ? `${week.reportCount} 份周报` : '暂无周报'
                  }`;
                  return (
                    <button
                      key={week.weekKey}
                      ref={(node) => {
                        if (node) cellRefs.current.set(week.weekKey, node);
                        else cellRefs.current.delete(week.weekKey);
                      }}
                      type="button"
                      data-week-cell={week.weekKey}
                      data-week-count={week.reportCount}
                      data-week-level={week.level}
                      data-week-selected={isSelected ? 'true' : undefined}
                      aria-label={ariaLabel}
                      aria-pressed={hasReports ? isSelected : undefined}
                      onMouseEnter={(e) => showTooltipFor(week, e.currentTarget)}
                      onFocus={(e) => showTooltipFor(week, e.currentTarget)}
                      onBlur={() => setTooltip(null)}
                      onKeyDown={(e) => handleCellKeyDown(e, flatIdx)}
                      onClick={() => handleWeekClick(week)}
                      className={cn(
                        'h-[18px] min-w-0 flex-1 rounded-[4px] border transition-all focus:outline-none',
                        cellLevelClass(week.level, themeVariant),
                        hasReports
                          ? 'cursor-pointer hover:-translate-y-[1px] hover:brightness-95'
                          : 'cursor-default opacity-80',
                        isSelected &&
                          (isAgent
                            ? 'ring-2 ring-[var(--ag-action)] ring-offset-1 ring-offset-[var(--ag-surface)]'
                            : 'ring-2 ring-ring ring-offset-1 ring-offset-card'),
                      )}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* 悬浮提示层（自动左右边缘防裁切对齐） */}
        {tooltip && (
          <div
            role="status"
            aria-live="polite"
            data-week-tooltip
            style={{
              left: `${tooltip.x}px`,
              top: `${Math.max(0, tooltip.y - 6)}px`,
            }}
            className={cn(
              'pointer-events-none absolute z-30 -translate-y-full whitespace-nowrap rounded-[8px] border px-2.5 py-1.5 text-[11.5px] shadow-md',
              tooltip.align === 'start'
                ? 'translate-x-0'
                : tooltip.align === 'end'
                  ? '-translate-x-full'
                  : '-translate-x-1/2',
              isAgent
                ? 'border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] text-[var(--ag-ink)] shadow-[var(--ag-shadow)]'
                : 'border-border bg-popover text-popover-foreground',
            )}
          >
            <div className="font-semibold tabular-nums">
              第 {tooltip.week.weekNumber} 周 · {tooltip.week.startIso.slice(5)} 至 {tooltip.week.endIso.slice(5)}
            </div>
            <div className={cn('text-[11px] tabular-nums', isAgent ? 'text-[var(--ag-ink2)]' : 'text-muted-foreground')}>
              {tooltip.week.reportCount > 0
                ? `${tooltip.week.reportCount} 份周报${tooltip.week.totalCommits > 0 ? ` · ${tooltip.week.totalCommits} 提交` : ''}`
                : '暂无周报'}
            </div>
          </div>
        )}
      </div>

      {/* 当周多份周报切换栏：一周有多份周报时列出供自由选择 */}
      {showMultiPicker && activeWeek && (
        <div
          data-week-report-picker={activeWeek.weekKey}
          className={cn(
            'mt-2 flex items-center gap-1.5 border-t pt-2',
            isAgent ? 'border-[var(--ag-hair)]' : 'border-border',
          )}
        >
          <span
            className={cn(
              'shrink-0 text-[11px] font-medium tabular-nums',
              isAgent ? 'text-[var(--ag-ink3)]' : 'text-muted-foreground',
            )}
          >
            {activeWeek.startIso.slice(5)}~{activeWeek.endIso.slice(5)}（{activeWeek.reportCount} 份）：
          </span>
          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {activeWeek.reports.map((rep, idx) => {
              const isCur = rep.id === selectedReportId;
              const timeLabel = dayjs(rep.createdAt).format('MM-DD HH:mm');
              const tplShort = rep.templateName ? ` · ${rep.templateName}` : '';
              return (
                <button
                  key={rep.id}
                  type="button"
                  data-week-report-option={rep.id}
                  aria-pressed={isCur}
                  onClick={() => onSelectReport(rep)}
                  className={cn(
                    'inline-flex h-6 shrink-0 items-center gap-1 rounded-[6px] border px-2 text-[11px] tabular-nums transition-colors',
                    isAgent
                      ? isCur
                        ? 'border-[var(--ag-canopy)] bg-[var(--ag-card-on)] font-semibold text-[var(--ag-accent-text)]'
                        : 'border-[var(--ag-hair)] bg-[var(--ag-card)] text-[var(--ag-ink2)] hover:text-[var(--ag-ink)]'
                      : isCur
                        ? 'border-primary bg-accent font-semibold text-accent-foreground'
                        : 'border-border bg-muted/50 text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span>#{idx + 1}</span>
                  <span>{timeLabel}{tplShort}</span>
                  {rep.source?.kind === 'mcp' && <span className="opacity-75">MCP</span>}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-label="收起当周周报列表"
            title="收起"
            onClick={() => setSelectedWeek(null)}
            className={cn(
              'grid h-5 w-5 shrink-0 place-items-center rounded-[5px]',
              isAgent
                ? 'text-[var(--ag-ink3)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <XIcon size={12} />
          </button>
        </div>
      )}
    </section>
  );
}
