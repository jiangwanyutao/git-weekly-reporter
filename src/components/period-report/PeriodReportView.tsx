import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2Icon,
  Minimize2Icon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from '@animateicons/react/lucide';
import { toast } from '@/components/ui/toaster';
import { PeriodSummaryDialog } from '@/components/PeriodSummaryDialog';
import { Button } from '@/components/ui/button';
import {
  computePeriodReportData,
  inferPeriodFromReport,
  type PeriodReportViewData,
} from '@/lib/period-summary';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/store';
import type { Report } from '@/types';
import {
  BigMetricsSlide,
  BusiestWeekSlide,
  CoverSlide,
  EndingSlide,
  getSlidePalette,
  HighlightsSlide,
  KeywordSlide,
  NextStageSlide,
  ProjectsSlide,
  RhythmSlide,
} from './PeriodReportSlides';

export interface PeriodReportViewProps {
  report: Report;
  themeVariant?: 'classic' | 'agent';
  compact?: boolean;
  className?: string;
  /** 点击旧格式「重新生成」成功后回调（便于外层切换到新生成的总结） */
  onRegenerated?: (nextReport: Report) => void;
  /** 外部直接触发全屏开启（例如对话卡片点击「展开报告」） */
  defaultFullscreen?: boolean;
  onFullscreenChange?: (fullscreen: boolean) => void;
}

type SlideId =
  | 'cover'
  | 'metrics'
  | 'busiest'
  | 'rhythm'
  | 'projects'
  | 'highlights'
  | 'keyword'
  | 'next-stage'
  | 'ending';

interface SlideSpec {
  id: SlideId;
  label: string;
}

const FULL_SLIDES: SlideSpec[] = [
  { id: 'cover', label: '封面' },
  { id: 'metrics', label: '大数字' },
  { id: 'busiest', label: '最忙的一周' },
  { id: 'rhythm', label: '节奏' },
  { id: 'projects', label: '项目排行' },
  { id: 'highlights', label: '高光时刻' },
  { id: 'keyword', label: '关键词' },
  { id: 'next-stage', label: '下阶段重点' },
  { id: 'ending', label: '完整正文' },
];

const LEGACY_SLIDES: SlideSpec[] = [
  { id: 'cover', label: '封面' },
  { id: 'metrics', label: '大数字' },
  { id: 'busiest', label: '最忙的一周' },
  { id: 'rhythm', label: '节奏' },
  { id: 'projects', label: '项目排行' },
  { id: 'ending', label: '完整正文' },
];

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

async function exportSingleReportMarkdown(report: Report, title: string): Promise<void> {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const safeName = title.replace(/[\\/:*?"<>|\s·]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const filename = `${safeName || 'period-summary'}.md`;

  if (isTauri) {
    try {
      const [{ save }, { writeTextFile }] = await Promise.all([
        import('@tauri-apps/plugin-dialog'),
        import('@tauri-apps/plugin-fs'),
      ]);
      const filePath = await save({
        defaultPath: filename,
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (!filePath) return;
      await writeTextFile(filePath, report.content);
      toast.success('已导出 Markdown', { description: filePath });
      return;
    } catch (err) {
      toast.error('导出失败', { description: err instanceof Error ? err.message : String(err) });
      return;
    }
  }

  const blob = new Blob([report.content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  toast.success('已开始下载 Markdown');
}

export function PeriodReportView({
  report,
  themeVariant = 'classic',
  compact = false,
  className,
  onRegenerated,
  defaultFullscreen = false,
  onFullscreenChange,
}: PeriodReportViewProps) {
  const { reports, settings } = useAppStore();
  const reducedMotion = usePrefersReducedMotion();
  const palette = useMemo(() => getSlidePalette(themeVariant), [themeVariant]);

  const [fullscreen, setFullscreen] = useState(defaultFullscreen);
  const [regenOpen, setRegenOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [seenIndexes, setSeenIndexes] = useState<Set<number>>(() => new Set([0]));

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLElement | null>>([]);

  useEffect(() => {
    setFullscreen(defaultFullscreen);
  }, [defaultFullscreen]);

  const setFullscreenState = useCallback(
    (next: boolean) => {
      setFullscreen(next);
      onFullscreenChange?.(next);
    },
    [onFullscreenChange],
  );

  // 严格从已保存周报计算全部数据；缺失来源周报时捕获并展示明确错误
  const computed = useMemo<
    { ok: true; data: PeriodReportViewData } | { ok: false; error: string }
  >(() => {
    try {
      const data = computePeriodReportData(report, reports, settings.authorName);
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [report, reports, settings.authorName]);

  const slides = useMemo<SlideSpec[]>(() => {
    if (!computed.ok) return [];
    return computed.data.parsed.isLegacyFormat ? LEGACY_SLIDES : FULL_SLIDES;
  }, [computed]);

  // 切换报告时回到第一页
  useEffect(() => {
    setActiveIndex(0);
    setSeenIndexes(new Set([0]));
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [report.id]);

  // IntersectionObserver 监听当前可见页并触发进场动效
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root || slides.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          const idxAttr = entry.target.getAttribute('data-slide-index');
          if (idxAttr === null) continue;
          const idx = Number(idxAttr);
          if (entry.isIntersecting && entry.intersectionRatio >= bestRatio) {
            bestRatio = entry.intersectionRatio;
            bestIdx = idx;
          }
        }
        if (bestIdx >= 0) {
          setActiveIndex(bestIdx);
          setSeenIndexes((prev) => {
            if (prev.has(bestIdx)) return prev;
            const next = new Set(prev);
            next.add(bestIdx);
            return next;
          });
        }
      },
      {
        root,
        threshold: [0.35, 0.55, 0.75],
      },
    );

    slideRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [slides, report.id, fullscreen]);

  const scrollToSlide = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(slides.length - 1, index));
      const target = slideRefs.current[clamped];
      if (!target) return;
      setActiveIndex(clamped);
      setSeenIndexes((prev) => {
        if (prev.has(clamped)) return prev;
        const next = new Set(prev);
        next.add(clamped);
        return next;
      });
      target.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    },
    [slides.length, reducedMotion],
  );

  // 键盘翻页（ArrowUp / ArrowDown / PageUp / PageDown）与 Esc 退出全屏
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (regenOpen) return;
      if (e.key === 'Escape' && fullscreen) {
        e.preventDefault();
        setFullscreenState(false);
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      const isEditable =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        (e.target as HTMLElement | null)?.isContentEditable;
      if (isEditable) return;

      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        scrollToSlide(activeIndex + 1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        scrollToSlide(activeIndex - 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, fullscreen, regenOpen, scrollToSlide, setFullscreenState]);

  const isAgent = themeVariant === 'agent';
  const fallbackPeriod = useMemo(() => inferPeriodFromReport(report), [report]);

  // 错误态：sourceReportIds 缺失或无法计算时直接报错提示
  if (!computed.ok) {
    return (
      <div
        role="alert"
        data-period-report-error
        className={cn(
          'flex h-full min-h-[320px] w-full flex-col items-center justify-center gap-4 p-8 text-center',
          isAgent ? 'bg-[var(--ag-surface)] text-[var(--ag-ink)]' : 'bg-background text-foreground',
          className,
        )}
      >
        <div
          className={cn(
            'flex h-12 w-12 items-center justify-center rounded-full',
            isAgent ? 'bg-[var(--ag-canopy-soft)] text-[var(--ag-accent-text)]' : 'bg-destructive/10 text-destructive',
          )}
        >
          <TriangleAlertIcon size={22} />
        </div>
        <div className="max-w-md">
          <h3 className="text-base font-semibold">无法生成报告视图</h3>
          <p className={cn('mt-1.5 text-sm leading-relaxed', palette.ink2)}>{computed.error}</p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setRegenOpen(true)}
          className="gap-1.5"
        >
          <RefreshCwIcon size={13} />
          重新生成这份总结
        </Button>

        <PeriodSummaryDialog
          open={regenOpen}
          mode={fallbackPeriod.kind}
          initialPeriod={fallbackPeriod}
          onOpenChange={setRegenOpen}
          onCreated={(next) => onRegenerated?.(next)}
          themeVariant={themeVariant}
        />
      </div>
    );
  }

  const { data } = computed;
  const isLegacy = data.parsed.isLegacyFormat;
  const effectiveCompact = compact && !fullscreen;

  return (
    <div
      data-period-report-view
      data-period-kind={data.kind}
      data-period-legacy={isLegacy ? 'true' : 'false'}
      data-period-fullscreen={fullscreen ? 'true' : 'false'}
      data-period-slide-count={slides.length}
      className={cn(
        'relative flex flex-col overflow-hidden',
        fullscreen
          ? 'fixed inset-x-0 bottom-0 top-10 z-50 h-[calc(100vh-2.5rem)] w-screen rounded-none'
          : 'h-full min-h-[420px] w-full',
        isAgent ? 'bg-[var(--ag-surface)] text-[var(--ag-ink)]' : 'bg-background text-foreground',
        className,
      )}
    >
      {/* 旧格式顶部提示条 */}
      {isLegacy && (
        <div
          data-period-legacy-banner
          className={cn(
            'z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs',
            isAgent
              ? 'border-[var(--ag-hair)] bg-[var(--ag-card-on)] text-[var(--ag-ink)]'
              : 'border-border bg-accent/70 text-foreground',
          )}
        >
          <span className="inline-flex items-center gap-1.5">
            <TriangleAlertIcon size={13} className={palette.accentText} />
            这份总结是旧格式，重新生成后可查看完整报告
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-period-regenerate-btn
            onClick={() => setRegenOpen(true)}
            className="h-7 gap-1.5 px-2.5 text-xs"
          >
            <RefreshCwIcon size={12} />
            重新生成
          </Button>
        </div>
      )}

      {/* 右上角页码指示 + 全屏查看按钮 */}
      <div className="pointer-events-none absolute right-4 top-3 z-20 flex items-center gap-2" style={{ top: isLegacy ? '3.15rem' : '0.85rem' }}>
        <span
          data-period-page-indicator
          className={cn(
            'pointer-events-auto rounded-full border px-2.5 py-1 text-[11px] font-medium tabular-nums backdrop-blur-sm',
            isAgent
              ? 'border-[var(--ag-hair)] bg-[var(--ag-surface)]/85 text-[var(--ag-ink2)]'
              : 'border-border bg-background/85 text-muted-foreground',
          )}
        >
          {String(activeIndex + 1).padStart(2, '0')} / {String(slides.length).padStart(2, '0')}
        </span>

        <button
          type="button"
          data-period-fullscreen-btn
          aria-label={fullscreen ? '退出全屏' : '全屏查看'}
          title={fullscreen ? '退出全屏 (Esc)' : '全屏查看'}
          onClick={() => setFullscreenState(!fullscreen)}
          className={cn(
            'pointer-events-auto inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium backdrop-blur-sm transition-colors',
            isAgent
              ? 'border-[var(--ag-hair-strong)] bg-[var(--ag-surface)]/90 text-[var(--ag-ink)] hover:bg-[var(--ag-card)]'
              : 'border-border bg-background/90 text-foreground hover:bg-accent',
          )}
        >
          {fullscreen ? <Minimize2Icon size={12} /> : <Maximize2Icon size={12} />}
          <span>{fullscreen ? '退出全屏' : '全屏查看'}</span>
        </button>
      </div>

      {/* 纵向整页翻页滚动容器 */}
      <div
        ref={scrollContainerRef}
        data-period-scroll-container
        tabIndex={0}
        aria-label={data.cover.title}
        className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto snap-y snap-mandatory focus:outline-none"
      >
        {slides.map((slide, idx) => {
          const isSeen = seenIndexes.has(idx) || activeIndex === idx;
          return (
            <section
              key={slide.id}
              ref={(el) => {
                slideRefs.current[idx] = el;
              }}
              data-period-slide={slide.id}
              data-slide-index={idx}
              aria-label={slide.label}
              className="h-full w-full shrink-0 snap-start snap-always"
            >
              {slide.id === 'cover' && (
                <CoverSlide
                  data={data}
                  active={isSeen}
                  reducedMotion={reducedMotion}
                  themeVariant={themeVariant}
                  palette={palette}
                  compact={effectiveCompact}
                  onScrollNext={() => scrollToSlide(1)}
                />
              )}
              {slide.id === 'metrics' && (
                <BigMetricsSlide
                  data={data}
                  active={isSeen}
                  reducedMotion={reducedMotion}
                  themeVariant={themeVariant}
                  palette={palette}
                  compact={effectiveCompact}
                />
              )}
              {slide.id === 'busiest' && (
                <BusiestWeekSlide
                  data={data}
                  active={isSeen}
                  reducedMotion={reducedMotion}
                  themeVariant={themeVariant}
                  palette={palette}
                  compact={effectiveCompact}
                />
              )}
              {slide.id === 'rhythm' && (
                <RhythmSlide
                  data={data}
                  active={isSeen}
                  reducedMotion={reducedMotion}
                  themeVariant={themeVariant}
                  palette={palette}
                  compact={effectiveCompact}
                />
              )}
              {slide.id === 'projects' && (
                <ProjectsSlide
                  data={data}
                  active={isSeen}
                  reducedMotion={reducedMotion}
                  themeVariant={themeVariant}
                  palette={palette}
                  compact={effectiveCompact}
                />
              )}
              {slide.id === 'highlights' && (
                <HighlightsSlide
                  data={data}
                  active={isSeen}
                  reducedMotion={reducedMotion}
                  themeVariant={themeVariant}
                  palette={palette}
                  compact={effectiveCompact}
                />
              )}
              {slide.id === 'keyword' && (
                <KeywordSlide
                  data={data}
                  active={isSeen}
                  reducedMotion={reducedMotion}
                  themeVariant={themeVariant}
                  palette={palette}
                  compact={effectiveCompact}
                />
              )}
              {slide.id === 'next-stage' && (
                <NextStageSlide
                  data={data}
                  active={isSeen}
                  reducedMotion={reducedMotion}
                  themeVariant={themeVariant}
                  palette={palette}
                  compact={effectiveCompact}
                />
              )}
              {slide.id === 'ending' && (
                <EndingSlide
                  report={report}
                  data={data}
                  themeVariant={themeVariant}
                  palette={palette}
                  compact={effectiveCompact}
                  onExportMarkdown={() => exportSingleReportMarkdown(report, data.cover.title)}
                />
              )}
            </section>
          );
        })}
      </div>

      {/* 右侧分页指示点 */}
      <nav
        aria-label="报告页码导航"
        data-period-dots
        className="absolute right-3 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-2"
      >
        {slides.map((slide, idx) => {
          const isCurrent = idx === activeIndex;
          return (
            <button
              key={slide.id}
              type="button"
              data-period-dot={slide.id}
              aria-label={`跳转到第 ${idx + 1} 页：${slide.label}`}
              aria-current={isCurrent ? 'step' : undefined}
              title={`${idx + 1}. ${slide.label}`}
              onClick={() => scrollToSlide(idx)}
              className={cn(
                'rounded-full transition-all duration-200 focus-visible:outline-none focus-visible:ring-2',
                isCurrent
                  ? cn('h-5 w-2', palette.accentBar)
                  : cn(
                      'h-2 w-2 opacity-40 hover:opacity-80',
                      isAgent ? 'bg-[var(--ag-ink2)]' : 'bg-muted-foreground',
                    ),
              )}
            />
          );
        })}
      </nav>

      {/* 旧格式「重新生成」复用现有 PeriodSummaryDialog */}
      <PeriodSummaryDialog
        open={regenOpen}
        mode={data.kind}
        initialPeriod={data.period}
        onOpenChange={setRegenOpen}
        onCreated={(nextReport) => {
          onRegenerated?.(nextReport);
        }}
        themeVariant={themeVariant}
      />
    </div>
  );
}
