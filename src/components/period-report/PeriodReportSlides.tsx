import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  CalendarDaysIcon,
  CalendarIcon,
  CalendarRangeIcon,
  ChartColumnIcon,
  CheckIcon,
  ChevronDownIcon,
  CompassIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  FlameIcon,
  FolderIcon,
  QuoteIcon,
  StarIcon,
  TrophyIcon,
} from '@animateicons/react/lucide';
import { HoverCopyButton } from '@/components/HoverCopyButton';
import { ReportContent } from '@/components/ReportContent';
import { Button } from '@/components/ui/button';
import { copyText } from '@/lib/clipboard';
import type { PeriodReportViewData } from '@/lib/period-summary';
import { cn } from '@/lib/utils';
import type { Report } from '@/types';
import { AnimatedNumber } from './AnimatedNumber';

export interface SlidePalette {
  isAgent: boolean;
  ink: string;
  ink2: string;
  ink3: string;
  accentText: string;
  accentBg: string;
  accentSoft: string;
  accentBar: string;
  mutedBar: string;
  cardBg: string;
  hairBorder: string;
  pillBg: string;
}

export function getSlidePalette(themeVariant: 'classic' | 'agent'): SlidePalette {
  const isAgent = themeVariant === 'agent';
  if (isAgent) {
    return {
      isAgent: true,
      ink: 'text-[var(--ag-ink)]',
      ink2: 'text-[var(--ag-ink2)]',
      ink3: 'text-[var(--ag-ink3)]',
      accentText: 'text-[var(--ag-accent-text)]',
      accentBg: 'bg-[var(--ag-canopy)] text-white',
      accentSoft: 'bg-[var(--ag-canopy-soft)] text-[var(--ag-accent-text)]',
      accentBar: 'bg-[var(--ag-canopy)]',
      mutedBar: 'bg-[var(--ag-ink)]/15 dark:bg-[var(--ag-ink)]/20',
      cardBg: 'bg-[var(--ag-card)]',
      hairBorder: 'border-[var(--ag-hair)]',
      pillBg: 'bg-[var(--ag-card)] border-[var(--ag-hair)] text-[var(--ag-ink2)]',
    };
  }
  return {
    isAgent: false,
    ink: 'text-foreground',
    ink2: 'text-muted-foreground',
    ink3: 'text-muted-foreground/80',
    accentText: 'text-[var(--sp-primary-ink)]',
    accentBg: 'bg-primary text-primary-foreground',
    accentSoft: 'bg-accent text-accent-foreground',
    accentBar: 'bg-primary',
    mutedBar: 'bg-foreground/12 dark:bg-foreground/18',
    cardBg: 'bg-card',
    hairBorder: 'border-border',
    pillBg: 'bg-muted/60 border-border text-muted-foreground',
  };
}

interface CommonSlideProps {
  data: PeriodReportViewData;
  active: boolean;
  reducedMotion: boolean;
  themeVariant: 'classic' | 'agent';
  palette: SlidePalette;
  compact?: boolean;
}

function enterMotionClass(active: boolean, reducedMotion: boolean, delayClass = '') {
  if (reducedMotion) return 'opacity-100 translate-y-0';
  return cn(
    'transition-all duration-700 ease-out will-change-transform',
    delayClass,
    active ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-5',
  );
}

/** 第 1 页：封面 */
export function CoverSlide({
  data,
  active,
  reducedMotion,
  palette,
  compact = false,
  onScrollNext,
}: CommonSlideProps & { onScrollNext: () => void }) {
  return (
    <div
      className={cn(
        'relative flex h-full w-full flex-col justify-between overflow-hidden',
        compact ? 'px-5 py-6 pr-8' : 'px-8 py-10 sm:px-14 sm:py-12',
      )}
    >
      {/* 柔和氛围底光（纯 CSS 变量，浅/深色自适应） */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full blur-3xl"
        style={{
          background: palette.isAgent
            ? 'radial-gradient(circle, var(--ag-canopy-soft) 0%, transparent 70%)'
            : 'radial-gradient(circle, hsl(var(--primary) / 0.16) 0%, transparent 70%)',
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-28 -left-24 h-72 w-72 rounded-full blur-3xl"
        style={{
          background: palette.isAgent
            ? 'radial-gradient(circle, rgba(94,155,255,0.12) 0%, transparent 72%)'
            : 'radial-gradient(circle, hsl(var(--chart-2) / 0.12) 0%, transparent 72%)',
        }}
      />

      <div className={cn('relative z-10 flex items-center gap-2', enterMotionClass(active, reducedMotion))}>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold tracking-[0.14em] uppercase',
            palette.accentSoft,
          )}
        >
          {data.kind === 'yearly' ? <CalendarRangeIcon size={12} /> : <CalendarDaysIcon size={12} />}
          {data.cover.subtitle}
        </span>
      </div>

      <div className="relative z-10 my-auto max-w-2xl py-6">
        <p
          className={cn(
            'mb-4 text-xs font-medium tracking-[0.12em] uppercase',
            palette.ink3,
            enterMotionClass(active, reducedMotion, 'delay-75'),
          )}
        >
          {data.kind === 'yearly' ? '年度研发足迹报告' : '月度研发足迹报告'}
        </p>
        <h1
          data-period-cover-title
          className={cn(
            'font-bold tracking-tight leading-[1.12]',
            compact ? 'text-3xl' : 'text-4xl sm:text-6xl',
            palette.ink,
            enterMotionClass(active, reducedMotion, 'delay-100'),
          )}
        >
          {data.cover.title}
        </h1>

        <div
          className={cn(
            'mt-8 flex flex-wrap items-center gap-x-8 gap-y-3 border-t pt-6 text-sm',
            palette.hairBorder,
            enterMotionClass(active, reducedMotion, 'delay-150'),
          )}
        >
          <div>
            <div className={cn('text-[11px] uppercase tracking-wider', palette.ink3)}>作者</div>
            <div data-period-cover-author className={cn('mt-1 font-semibold', palette.ink)}>
              {data.cover.authorName}
            </div>
          </div>
          <div className={cn('h-7 w-px', palette.isAgent ? 'bg-[var(--ag-hair)]' : 'bg-border')} />
          <div>
            <div className={cn('text-[11px] uppercase tracking-wider', palette.ink3)}>覆盖周报范围</div>
            <div
              data-period-cover-range
              className={cn('mt-1 inline-flex items-center gap-1.5 font-medium tabular-nums', palette.ink)}
            >
              <CalendarIcon size={14} className={palette.accentText} />
              {data.cover.dateRangeText}
            </div>
          </div>
        </div>
      </div>

      <div className="relative z-10 flex items-center justify-between">
        <span className={cn('text-xs', palette.ink3)}>
          基于 {data.totals.weekCount} 份已保存周报生成
        </span>
        <button
          type="button"
          onClick={onScrollNext}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors',
            palette.pillBg,
            'hover:opacity-90',
          )}
        >
          <span>向下翻页</span>
          <ChevronDownIcon size={14} />
        </button>
      </div>
    </div>
  );
}

/** 第 2 页：大数字（非均分卡片网格，采用主数字聚焦 + 底部三列排版） */
export function BigMetricsSlide({
  data,
  active,
  reducedMotion,
  palette,
  compact = false,
}: CommonSlideProps) {
  const [primaryMetric, ...restMetrics] = data.metrics;

  return (
    <div
      className={cn(
        'flex h-full w-full flex-col justify-center',
        compact ? 'px-5 py-6 pr-8' : 'px-8 py-10 sm:px-14',
      )}
    >
      <div className="mx-auto w-full max-w-3xl">
        <div
          className={cn(
            'text-xs font-semibold uppercase tracking-[0.14em]',
            palette.accentText,
            enterMotionClass(active, reducedMotion),
          )}
        >
          这一阶段的数字印记
        </div>

        {/* 主视觉焦点：总提交数 */}
        {primaryMetric && (
          <div
            data-period-metric={primaryMetric.key}
            className={cn('mt-6 pb-8 border-b', palette.hairBorder, enterMotionClass(active, reducedMotion, 'delay-75'))}
          >
            <div className={cn('text-sm font-medium', palette.ink2)}>{primaryMetric.label}</div>
            <div className="mt-2 flex flex-wrap items-baseline gap-3">
              <AnimatedNumber
                value={primaryMetric.value}
                active={active}
                reducedMotion={reducedMotion}
                className={cn(
                  'font-bold tracking-tight',
                  compact ? 'text-5xl' : 'text-6xl sm:text-7xl',
                  palette.ink,
                )}
              />
              <span className={cn('text-lg font-medium', palette.ink2)}>{primaryMetric.unit}</span>
            </div>
            <p
              data-period-metric-note={primaryMetric.key}
              className={cn('mt-3 inline-flex rounded-full px-3 py-1 text-xs font-medium', palette.accentSoft)}
            >
              {primaryMetric.interpretation}
            </p>
          </div>
        )}

        {/* 三列舒展数字指标 */}
        <div className={cn('grid', compact ? 'mt-5 grid-cols-1 gap-4' : 'mt-8 grid-cols-1 gap-8 sm:grid-cols-3')}>
          {restMetrics.map((m, idx) => (
            <div
              key={m.key}
              data-period-metric={m.key}
              className={cn(
                'flex flex-col',
                enterMotionClass(
                  active,
                  reducedMotion,
                  idx === 0 ? 'delay-100' : idx === 1 ? 'delay-150' : 'delay-200',
                ),
              )}
            >
              <span className={cn('text-xs font-medium', palette.ink3)}>{m.label}</span>
              <div className="mt-2 flex items-baseline gap-1.5">
                <AnimatedNumber
                  value={m.value}
                  active={active}
                  reducedMotion={reducedMotion}
                  className={cn(
                    'font-bold tracking-tight',
                    compact ? 'text-3xl' : 'text-4xl sm:text-5xl',
                    palette.ink,
                  )}
                />
                <span className={cn('text-sm', palette.ink2)}>{m.unit}</span>
              </div>
              <p
                data-period-metric-note={m.key}
                className={cn('mt-2.5 text-xs leading-relaxed', palette.ink2)}
              >
                {m.interpretation}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 第 3 页：最忙的一周 */
export function BusiestWeekSlide({
  data,
  active,
  reducedMotion,
  palette,
  compact = false,
}: CommonSlideProps) {
  const { busiestWeek } = data;

  return (
    <div
      className={cn(
        'flex h-full w-full flex-col justify-center',
        compact ? 'px-5 py-6 pr-8' : 'px-8 py-10 sm:px-14',
      )}
    >
      <div
        className={cn(
          'mx-auto grid w-full max-w-3xl grid-cols-1',
          compact ? 'gap-5' : 'gap-8 md:grid-cols-[minmax(0,250px)_minmax(0,1fr)] md:items-center',
        )}
      >
        {/* 左侧聚焦峰值数字与周期 */}
        <div className={cn('flex flex-col', enterMotionClass(active, reducedMotion))}>
          <div className={cn('inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em]', palette.accentText)}>
            <FlameIcon size={14} />
            最忙的一周
          </div>

          <div className="mt-4 flex items-baseline gap-2">
            <AnimatedNumber
              value={busiestWeek.commits}
              active={active}
              reducedMotion={reducedMotion}
              className={cn('text-6xl font-bold tracking-tight sm:text-7xl', palette.ink)}
            />
            <span className={cn('text-sm font-medium', palette.ink2)}>次提交</span>
          </div>

          <div
            data-period-busiest-range
            className={cn(
              'mt-4 inline-flex w-fit items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium tabular-nums',
              palette.pillBg,
            )}
          >
            <CalendarIcon size={12} />
            {busiestWeek.dateRange.start} 至 {busiestWeek.dateRange.end}
          </div>

          {busiestWeek.projects.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {busiestWeek.projects.slice(0, 4).map((p) => (
                <span
                  key={p}
                  className={cn('rounded-md px-2 py-0.5 text-[11px] font-medium', palette.accentSoft)}
                >
                  {p}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* 右侧该周周报前 3 条 */}
        <div
          className={cn(
            'flex flex-col gap-4 border-t pt-6 md:border-l md:border-t-0 md:pl-8 md:pt-0',
            palette.hairBorder,
            enterMotionClass(active, reducedMotion, 'delay-100'),
          )}
        >
          <div className={cn('text-xs font-medium', palette.ink3)}>
            这一周推进的核心工作（前 {busiestWeek.topItems.length} 条）
          </div>
          {busiestWeek.topItems.length === 0 ? (
            <p className={cn('text-sm', palette.ink2)}>该周周报未解析到条目列表</p>
          ) : (
            <ol className="flex flex-col gap-4">
              {busiestWeek.topItems.map((item, idx) => (
                <li
                  key={`${idx}-${item.copyText.slice(0, 16)}`}
                  data-period-busiest-item={idx}
                  className="flex items-start gap-3"
                >
                  <span
                    className={cn(
                      'mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                      palette.accentSoft,
                    )}
                  >
                    0{idx + 1}
                  </span>
                  <div className="min-w-0 text-sm leading-relaxed">
                    {item.title && (
                      <span className={cn('font-semibold', palette.ink)}>{item.title}：</span>
                    )}
                    <span className={palette.ink2}>{item.detail}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

/** 第 4 页：节奏柱状图（年度 12 月 + 最长连续周数 / 月度按周） */
export function RhythmSlide({
  data,
  active,
  reducedMotion,
  palette,
  compact = false,
}: CommonSlideProps) {
  const { rhythm } = data;
  const maxCommits = Math.max(...rhythm.bars.map((b) => b.commits), 1);

  return (
    <div
      className={cn(
        'flex h-full w-full flex-col justify-center',
        compact ? 'px-5 py-6 pr-8' : 'px-8 py-10 sm:px-14',
      )}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col">
        <div
          className={cn(
            'flex flex-wrap items-end justify-between gap-4',
            enterMotionClass(active, reducedMotion),
          )}
        >
          <div>
            <div className={cn('inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em]', palette.accentText)}>
              <ChartColumnIcon size={14} />
              {rhythm.mode === 'yearly' ? '全年提交节奏' : '本月提交节奏'}
            </div>
            <h2 className={cn('mt-2 text-2xl font-bold tracking-tight sm:text-3xl', palette.ink)}>
              峰值落在{' '}
              <span data-period-rhythm-peak className={palette.accentText}>
                {rhythm.peakLabel}
              </span>
              <span className={cn('ml-2 text-base font-medium tabular-nums', palette.ink2)}>
                （{rhythm.peakCommits.toLocaleString()} 次提交）
              </span>
            </h2>
          </div>

          {rhythm.mode === 'yearly' && (
            <div
              data-period-rhythm-streak
              className={cn('rounded-xl border px-4 py-2.5 text-right', palette.cardBg, palette.hairBorder)}
            >
              <div className={cn('text-[11px]', palette.ink3)}>最长连续有周报</div>
              <div className={cn('mt-0.5 flex items-baseline justify-end gap-1', palette.ink)}>
                <AnimatedNumber
                  value={rhythm.longestStreakWeeks}
                  active={active}
                  reducedMotion={reducedMotion}
                  className="text-2xl font-bold"
                />
                <span className={cn('text-xs', palette.ink2)}>周</span>
              </div>
            </div>
          )}
        </div>

        {/* 柱状图主体（纯 CSS + 进场高度过渡） */}
        <div
          data-period-rhythm-chart
          className={cn(
            'mt-10 flex h-56 items-end gap-2 border-b pb-3 sm:h-64 sm:gap-3',
            palette.hairBorder,
          )}
        >
          {rhythm.bars.map((bar, idx) => {
            const pct = bar.commits > 0 ? Math.max(8, Math.round((bar.commits / maxCommits) * 100)) : 2;
            const targetHeight = active || reducedMotion ? `${pct}%` : '0%';
            return (
              <div
                key={bar.key}
                data-period-rhythm-bar={bar.key}
                data-bar-commits={bar.commits}
                data-bar-peak={bar.isPeak ? 'true' : 'false'}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
              >
                <span
                  className={cn(
                    'text-[11px] font-medium tabular-nums transition-opacity duration-500',
                    bar.isPeak ? cn('font-bold', palette.accentText) : palette.ink3,
                    bar.commits === 0 && 'opacity-40',
                    !active && !reducedMotion && 'opacity-0',
                  )}
                >
                  {bar.commits}
                </span>
                <div className="flex w-full flex-1 items-end justify-center">
                  <div
                    className={cn(
                      'w-full max-w-[38px] rounded-t-md',
                      bar.isPeak ? palette.accentBar : palette.mutedBar,
                      !reducedMotion && 'transition-[height] duration-700 ease-out',
                    )}
                    style={{
                      height: targetHeight,
                      transitionDelay: reducedMotion ? '0ms' : `${Math.min(idx * 35, 360)}ms`,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* X 轴标签 */}
        <div className="mt-2.5 flex gap-2 sm:gap-3">
          {rhythm.bars.map((bar) => (
            <div key={bar.key} className="min-w-0 flex-1 text-center">
              <div
                className={cn(
                  'truncate text-xs tabular-nums',
                  bar.isPeak ? cn('font-semibold', palette.accentText) : palette.ink2,
                )}
              >
                {bar.label}
              </div>
              {bar.subLabel && (
                <div className={cn('mt-0.5 truncate text-[10px] tabular-nums', palette.ink3)}>
                  {bar.subLabel}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 第 5 页：项目排行 Top 5 */
export function ProjectsSlide({
  data,
  active,
  reducedMotion,
  palette,
  compact = false,
}: CommonSlideProps) {
  const maxCommits = Math.max(...data.topProjects.map((p) => p.commits), 1);

  return (
    <div
      className={cn(
        'flex h-full w-full flex-col justify-center',
        compact ? 'px-5 py-6 pr-8' : 'px-8 py-10 sm:px-14',
      )}
    >
      <div className="mx-auto w-full max-w-3xl">
        <div className={enterMotionClass(active, reducedMotion)}>
          <div className={cn('inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em]', palette.accentText)}>
            <TrophyIcon size={14} />
            项目投入排行 Top {Math.max(1, data.topProjects.length)}
          </div>
          <h2 className={cn('mt-2 text-2xl font-bold tracking-tight sm:text-3xl', palette.ink)}>
            主力阵地一目了然
          </h2>
        </div>

        <div className="mt-8 flex flex-col gap-5">
          {data.topProjects.length === 0 ? (
            <p className={cn('text-sm', palette.ink2)}>暂无项目提交统计</p>
          ) : (
            data.topProjects.map((proj, idx) => {
              const widthPct = Math.max(6, Math.round((proj.commits / maxCommits) * 100));
              const isTop1 = idx === 0;
              return (
                <div
                  key={proj.name}
                  data-period-project-row={idx}
                  data-project-name={proj.name}
                  data-project-commits={proj.commits}
                  data-project-weeks={proj.weeksAppeared}
                  className={cn(
                    'flex flex-col gap-2',
                    enterMotionClass(active, reducedMotion, idx === 0 ? 'delay-75' : 'delay-100'),
                  )}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          'w-6 shrink-0 text-sm font-bold tabular-nums',
                          isTop1 ? palette.accentText : palette.ink3,
                        )}
                      >
                        0{idx + 1}
                      </span>
                      <FolderIcon size={14} className={cn('shrink-0', isTop1 ? palette.accentText : palette.ink3)} />
                      <span className={cn('truncate text-sm font-semibold sm:text-base', palette.ink)}>
                        {proj.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-baseline gap-3 text-xs tabular-nums">
                      <span className={palette.ink3}>出现 {proj.weeksAppeared} 周</span>
                      <span className={cn('font-semibold text-sm', isTop1 ? palette.accentText : palette.ink)}>
                        {proj.commits.toLocaleString()} 次提交
                      </span>
                    </div>
                  </div>
                  <div
                    className={cn(
                      'h-2.5 w-full overflow-hidden rounded-full',
                      palette.isAgent ? 'bg-[var(--ag-wash)]' : 'bg-muted',
                    )}
                  >
                    <div
                      className={cn(
                        'h-full rounded-full',
                        isTop1 ? palette.accentBar : palette.mutedBar,
                        !reducedMotion && 'transition-[width] duration-700 ease-out',
                      )}
                      style={{
                        width: active || reducedMotion ? `${widthPct}%` : '0%',
                        transitionDelay: reducedMotion ? '0ms' : `${idx * 70}ms`,
                      }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

/** 第 6 页：高光时刻（每条单独一张卡片，悬停复用共享 HoverCopyButton 复制） */
export function HighlightsSlide({
  data,
  active,
  reducedMotion,
  themeVariant,
  palette,
  compact = false,
}: CommonSlideProps) {
  const highlights = data.parsed.highlights.slice(0, 8);

  return (
    <div
      className={cn(
        'flex h-full w-full flex-col justify-center',
        compact ? 'px-5 py-6 pr-8' : 'px-8 py-10 sm:px-14',
      )}
    >
      <div className="mx-auto flex max-h-full w-full max-w-3xl flex-col">
        <div className={cn('shrink-0', enterMotionClass(active, reducedMotion))}>
          <div className={cn('inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em]', palette.accentText)}>
            <StarIcon size={14} />
            高光时刻
          </div>
          <h2 className={cn('mt-2 text-2xl font-bold tracking-tight sm:text-3xl', palette.ink)}>
            最值得记住的 {highlights.length} 件成果
          </h2>
        </div>

        <div
          className={cn(
            'no-scrollbar mt-6 grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto pr-1',
            !compact && 'sm:grid-cols-2',
          )}
          onWheel={(e) => {
            const el = e.currentTarget;
            if (el.scrollHeight > el.clientHeight) {
              const atTop = el.scrollTop <= 0 && e.deltaY < 0;
              const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && e.deltaY > 0;
              if (!atTop && !atBottom) e.stopPropagation();
            }
          }}
        >
          {highlights.map((item, idx) => (
            <div
              key={`${idx}-${item.copyText.slice(0, 16)}`}
              data-period-highlight-card={idx}
              className={cn(
                'group/copy-item relative flex flex-col justify-between rounded-xl border p-4 transition-colors',
                palette.cardBg,
                palette.hairBorder,
                enterMotionClass(active, reducedMotion, idx < 2 ? 'delay-75' : 'delay-100'),
              )}
            >
              <HoverCopyButton
                text={item.copyText}
                label="该条高光"
                ariaLabel="复制这条高光时刻"
                variant="floating"
                themeVariant={themeVariant}
                className="right-2.5 top-2.5"
                dataAttrs={{
                  'data-period-highlight-copy': idx,
                }}
              />
              <div className="pr-6">
                <div className={cn('text-[11px] font-semibold tabular-nums', palette.accentText)}>
                  0{idx + 1}
                </div>
                {item.title && (
                  <h3 className={cn('mt-1 text-sm font-semibold leading-snug', palette.ink)}>
                    {item.title}
                  </h3>
                )}
                <p className={cn('mt-1 text-xs leading-relaxed', palette.ink2)}>
                  {item.detail}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 第 7 页：关键词（大字留白焦点页） */
export function KeywordSlide({
  data,
  active,
  reducedMotion,
  palette,
  compact = false,
}: CommonSlideProps) {
  return (
    <div
      className={cn(
        'relative flex h-full w-full flex-col items-center justify-center overflow-hidden text-center',
        compact ? 'px-6 py-8 pr-9' : 'px-8 py-12 sm:px-14',
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 h-80 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl"
        style={{
          background: palette.isAgent
            ? 'radial-gradient(circle, var(--ag-canopy-soft) 0%, transparent 68%)'
            : 'radial-gradient(circle, hsl(var(--primary) / 0.14) 0%, transparent 68%)',
        }}
      />

      <div className="relative z-10 flex max-w-2xl flex-col items-center">
        <div
          className={cn(
            'inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.18em]',
            palette.accentText,
            enterMotionClass(active, reducedMotion),
          )}
        >
          <QuoteIcon size={14} />
          {data.kind === 'yearly' ? '年度关键词' : '月度关键词'}
        </div>

        <div
          data-period-keyword
          className={cn(
            'mt-7 font-bold tracking-[0.16em]',
            compact ? 'text-5xl' : 'text-6xl sm:text-7xl',
            palette.ink,
            enterMotionClass(active, reducedMotion, 'delay-75'),
          )}
        >
          {data.parsed.keyword}
        </div>

        <div
          className={cn(
            'my-7 h-0.5 w-14 rounded-full',
            palette.accentBar,
            enterMotionClass(active, reducedMotion, 'delay-100'),
          )}
        />

        {data.parsed.keywordExplanation && (
          <p
            data-period-keyword-explanation
            className={cn(
              'max-w-xl text-base leading-relaxed sm:text-lg',
              palette.ink2,
              enterMotionClass(active, reducedMotion, 'delay-150'),
            )}
          >
            {data.parsed.keywordExplanation}
          </p>
        )}
      </div>
    </div>
  );
}

/** 第 8 页：下阶段重点 */
export function NextStageSlide({
  data,
  active,
  reducedMotion,
  themeVariant,
  palette,
  compact = false,
}: CommonSlideProps) {
  const { nextStageItems, nextStageMarkdown } = data.parsed;

  return (
    <div
      className={cn(
        'flex h-full w-full flex-col justify-center',
        compact ? 'px-5 py-6 pr-8' : 'px-8 py-10 sm:px-14',
      )}
    >
      <div className="mx-auto flex max-h-full w-full max-w-3xl flex-col">
        <div className={cn('shrink-0', enterMotionClass(active, reducedMotion))}>
          <div className={cn('inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em]', palette.accentText)}>
            <CompassIcon size={14} />
            下阶段重点
          </div>
          <h2 className={cn('mt-2 text-2xl font-bold tracking-tight sm:text-3xl', palette.ink)}>
            {data.kind === 'yearly' ? '下一年的核心推进方向' : '下个月的重点推进方向'}
          </h2>
        </div>

        <div className="no-scrollbar mt-7 min-h-0 flex-1 overflow-y-auto pr-1">
          {nextStageItems.length > 0 ? (
            <ol className="flex flex-col gap-4">
              {nextStageItems.map((item, idx) => (
                <li
                  key={`${idx}-${item.copyText.slice(0, 16)}`}
                  data-period-next-item={idx}
                  className={cn(
                    'group/copy-item relative flex items-start gap-4 border-b pb-4 last:border-b-0',
                    palette.hairBorder,
                    enterMotionClass(active, reducedMotion, idx === 0 ? 'delay-75' : 'delay-100'),
                  )}
                >
                  <HoverCopyButton
                    text={item.copyText}
                    label="该条重点"
                    ariaLabel="复制这条下阶段重点"
                    variant="floating"
                    themeVariant={themeVariant}
                  />
                  <span
                    className={cn(
                      'mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold tabular-nums',
                      palette.accentSoft,
                    )}
                  >
                    0{idx + 1}
                  </span>
                  <div className="min-w-0 pr-7 text-sm leading-relaxed sm:text-[15px]">
                    {item.title && (
                      <span className={cn('font-semibold', palette.ink)}>{item.title}：</span>
                    )}
                    <span className={palette.ink2}>{item.detail}</span>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <div className={cn('report-md max-w-none', palette.ink)}>
              <ReactMarkdown>{nextStageMarkdown}</ReactMarkdown>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** 第 9 页：结尾（完整总结 Markdown + 复制全文 + 导出 Markdown） */
export function EndingSlide({
  report,
  data,
  themeVariant,
  palette,
  compact = false,
  onExportMarkdown,
}: {
  report: Report;
  data: PeriodReportViewData;
  themeVariant: 'classic' | 'agent';
  palette: SlidePalette;
  compact?: boolean;
  onExportMarkdown: () => Promise<void>;
}) {
  const [copiedFull, setCopiedFull] = useState(false);

  const handleCopyFull = async () => {
    const ok = await copyText(report.content, '总结全文');
    if (!ok) return;
    setCopiedFull(true);
    window.setTimeout(() => setCopiedFull(false), 1800);
  };

  return (
    <div
      className={cn(
        'flex h-full w-full flex-col',
        compact ? 'px-5 py-5 pr-8' : 'px-8 py-8 sm:px-14 sm:py-10',
      )}
    >
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        <div
          className={cn(
            'flex shrink-0 flex-wrap items-center justify-between gap-3 border-b pb-4',
            palette.hairBorder,
          )}
        >
          <div>
            <div className={cn('inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em]', palette.accentText)}>
              <FileTextIcon size={14} />
              完整总结正文
            </div>
            <h2 className={cn('mt-1 text-lg font-bold tracking-tight', palette.ink)}>
              {data.cover.title}
            </h2>
          </div>

          <div className="flex items-center gap-2 pr-8 sm:pr-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-period-copy-full
              onClick={() => void handleCopyFull()}
              className="h-8 gap-1.5 text-xs"
            >
              {copiedFull ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
              {copiedFull ? '已复制全文' : '复制全文'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-period-export-md
              onClick={() => void onExportMarkdown()}
              className="h-8 gap-1.5 text-xs"
            >
              <DownloadIcon size={13} />
              导出 Markdown
            </Button>
          </div>
        </div>

        {/* 独立滚动区：滚到顶部/底部前不触发外层 snap 翻页 */}
        <div
          data-period-full-markdown
          className="mt-4 min-h-0 flex-1 overflow-y-auto pr-3"
          onWheel={(e) => {
            const el = e.currentTarget;
            const atTop = el.scrollTop <= 0 && e.deltaY < 0;
            const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && e.deltaY > 0;
            if (!atTop && !atBottom) {
              e.stopPropagation();
            }
          }}
        >
          <ReportContent
            content={report.content}
            kind={report.kind}
            themeVariant={themeVariant}
          />
        </div>
      </div>
    </div>
  );
}
