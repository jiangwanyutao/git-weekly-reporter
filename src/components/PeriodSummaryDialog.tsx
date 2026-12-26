import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  CalendarDaysIcon,
  CalendarIcon,
  CalendarRangeIcon,
  FileTextIcon,
  LoaderCircleIcon,
  SquareIcon,
} from '@animateicons/react/lucide';
import { toast } from '@/components/ui/toaster';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  generatePeriodSummary,
  getAvailableSummaryPeriods,
  getEmptyPeriodMessage,
  getPeriodTitle,
  selectPeriodWeeklyReports,
  type SummaryPeriod,
} from '@/lib/period-summary';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/store';
import type { Report } from '@/types';

export interface PeriodSummaryDialogProps {
  open: boolean;
  mode: 'monthly' | 'yearly';
  onOpenChange: (open: boolean) => void;
  onCreated: (report: Report) => void;
  themeVariant?: 'classic' | 'agent';
  initialPeriod?: SummaryPeriod | null;
}

export function PeriodSummaryDialog({
  open,
  mode,
  onOpenChange,
  onCreated,
  themeVariant = 'classic',
  initialPeriod = null,
}: PeriodSummaryDialogProps) {
  const { reports, settings, addReport } = useAppStore();
  const available = useMemo(() => getAvailableSummaryPeriods(reports), [reports]);

  const now = useMemo(() => new Date(), []);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const [selectedMonthKey, setSelectedMonthKey] = useState<string>('');
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [generating, setGenerating] = useState(false);
  const [stageText, setStageText] = useState('');
  const [streamContent, setStreamContent] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // 打开弹窗时初始化默认选中的月份/年份（优先 initialPeriod，其次当前月/年，若无周报则选最近有周报的一项）
  useEffect(() => {
    if (!open) return;
    setErrorText(null);
    setStageText('');
    setStreamContent('');
    if (mode === 'monthly') {
      if (initialPeriod?.kind === 'monthly') {
        const targetKey = `${initialPeriod.year}-${String(initialPeriod.month).padStart(2, '0')}`;
        if (available.months.some((m) => m.key === targetKey)) {
          setSelectedMonthKey(targetKey);
          return;
        }
      }
      const curKey = `${currentYear}-${String(currentMonth).padStart(2, '0')}`;
      const hasCur = available.months.some((m) => m.key === curKey);
      setSelectedMonthKey(hasCur ? curKey : (available.months[0]?.key ?? ''));
    } else {
      if (initialPeriod?.kind === 'yearly') {
        if (available.years.some((y) => y.year === initialPeriod.year)) {
          setSelectedYear(initialPeriod.year);
          return;
        }
      }
      const hasCur = available.years.some((y) => y.year === currentYear);
      setSelectedYear(hasCur ? currentYear : (available.years[0]?.year ?? currentYear));
    }
  }, [open, mode, initialPeriod, available.months, available.years, currentYear, currentMonth]);

  // 卸载时中止未完成请求
  useEffect(() => () => abortRef.current?.abort(), []);

  const selectedPeriod = useMemo<SummaryPeriod | null>(() => {
    if (mode === 'monthly') {
      const found = available.months.find((m) => m.key === selectedMonthKey);
      if (!found) return null;
      return { kind: 'monthly', year: found.year, month: found.month };
    }
    const found = available.years.find((y) => y.year === selectedYear);
    if (!found) return null;
    return { kind: 'yearly', year: found.year };
  }, [mode, available.months, available.years, selectedMonthKey, selectedYear]);

  const matchedWeeklyReports = useMemo(
    () => (selectedPeriod ? selectPeriodWeeklyReports(reports, selectedPeriod) : []),
    [reports, selectedPeriod],
  );

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen && generating) {
      abortRef.current?.abort();
      setGenerating(false);
    }
    onOpenChange(nextOpen);
  };

  const handleGenerate = async () => {
    const period: SummaryPeriod =
      selectedPeriod ??
      (mode === 'monthly'
        ? { kind: 'monthly', year: currentYear, month: currentMonth }
        : { kind: 'yearly', year: currentYear });

    if (selectPeriodWeeklyReports(reports, period).length === 0) {
      const msg = getEmptyPeriodMessage(period);
      setErrorText(msg);
      toast.info(msg);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setErrorText(null);
    setStreamContent('');
    setStageText('正在读取周报…');

    try {
      const result = await generatePeriodSummary({
        reports,
        period,
        settings,
        signal: controller.signal,
        onStage: (stage) => setStageText(stage),
        onStream: (chunk) => setStreamContent(chunk),
      });
      addReport(result.report);
      onCreated(result.report);
      toast.success(`${mode === 'monthly' ? '月度总结' : '年度总结'}已生成`, {
        description: `${getPeriodTitle(period)}（汇总 ${result.sourceReports.length} 周）`,
      });
      onOpenChange(false);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setStageText('已取消生成');
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorText(msg);
        toast.error('生成总结失败', { description: msg });
      }
    } finally {
      setGenerating(false);
      abortRef.current = null;
    }
  };

  const isAgent = themeVariant === 'agent';
  const hasAvailablePeriods =
    mode === 'monthly' ? available.months.length > 0 : available.years.length > 0;
  const emptyHint = mode === 'monthly' ? '这个月还没有周报' : '这一年还没有周报';

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent
        data-period-summary-dialog={mode}
        className={cn(
          'flex max-h-[82vh] flex-col sm:max-w-[600px]',
          isAgent &&
            'border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] text-[var(--ag-ink)]',
        )}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[15px]">
            {mode === 'monthly' ? <CalendarDaysIcon size={16} /> : <CalendarRangeIcon size={16} />}
            {mode === 'monthly' ? '生成月度总结' : '生成年度总结'}
          </DialogTitle>
          <DialogDescription>
            {mode === 'monthly'
              ? '基于所选月份内已保存的周报（同周自动去重取最新）汇总生成月度总结，不重新拉取 Git 记录。'
              : '基于所选年份内已保存的周报（同周自动去重取最新）汇总生成年度总结；周报较多时会自动先按月压缩。'}
          </DialogDescription>
        </DialogHeader>

        {/* 选择有周报的月份 / 年份 */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <CalendarIcon size={13} />
              {mode === 'monthly' ? '选择月份（仅显示有周报的月份）' : '选择年份（仅显示有周报的年份）'}
            </span>
            {selectedPeriod && (
              <span className="tabular-nums">
                将汇总 {matchedWeeklyReports.length} 周周报
              </span>
            )}
          </div>

          {!hasAvailablePeriods ? (
            <div
              data-summary-empty-hint
              className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3.5 py-4 text-xs text-muted-foreground"
            >
              <FileTextIcon size={15} className="opacity-60" />
              <span>{emptyHint}，请先生成周报后再汇总。</span>
            </div>
          ) : mode === 'monthly' ? (
            <div className="no-scrollbar flex max-h-[124px] flex-wrap gap-1.5 overflow-y-auto py-0.5">
              {available.months.map((m) => {
                const active = m.key === selectedMonthKey;
                return (
                  <button
                    key={m.key}
                    type="button"
                    disabled={generating}
                    data-summary-period-option={m.key}
                    aria-pressed={active}
                    onClick={() => setSelectedMonthKey(m.key)}
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-[7px] border px-2.5 text-xs tabular-nums transition-colors disabled:opacity-50',
                      isAgent
                        ? active
                          ? 'border-[var(--ag-canopy)] bg-[var(--ag-card-on)] font-semibold text-[var(--ag-accent-text)]'
                          : 'border-[var(--ag-hair)] bg-[var(--ag-card)] text-[var(--ag-ink2)] hover:text-[var(--ag-ink)]'
                        : active
                          ? 'border-primary bg-accent font-semibold text-accent-foreground'
                          : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span>{m.label}</span>
                    <span className="opacity-70">{m.weekCount}周</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5 py-0.5">
              {available.years.map((y) => {
                const active = y.year === selectedYear;
                return (
                  <button
                    key={y.year}
                    type="button"
                    disabled={generating}
                    data-summary-period-option={String(y.year)}
                    aria-pressed={active}
                    onClick={() => setSelectedYear(y.year)}
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-[7px] border px-3 text-xs tabular-nums transition-colors disabled:opacity-50',
                      isAgent
                        ? active
                          ? 'border-[var(--ag-canopy)] bg-[var(--ag-card-on)] font-semibold text-[var(--ag-accent-text)]'
                          : 'border-[var(--ag-hair)] bg-[var(--ag-card)] text-[var(--ag-ink2)] hover:text-[var(--ag-ink)]'
                        : active
                          ? 'border-primary bg-accent font-semibold text-accent-foreground'
                          : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span>{y.label}</span>
                    <span className="opacity-70">{y.weekCount}周</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 流式输出预览区 */}
        {(generating || streamContent || errorText) && (
          <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden">
            {stageText && (
              <div
                data-summary-stage
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                {generating && <LoaderCircleIcon size={13} className="animate-spin" />}
                <span>{stageText}</span>
              </div>
            )}
            {errorText && (
              <div
                role="alert"
                data-summary-error
                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {errorText}
              </div>
            )}
            {streamContent && (
              <div
                data-summary-stream-preview
                className="no-scrollbar min-h-[140px] max-h-[300px] overflow-y-auto rounded-lg border border-border bg-muted/25 px-4 py-3"
              >
                <div className="report-md text-[13px]">
                  <ReactMarkdown>{streamContent}</ReactMarkdown>
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          {generating ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => abortRef.current?.abort()}
            >
              <SquareIcon size={13} />
              停止生成
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
          )}
          <Button
            type="button"
            data-summary-generate-btn
            disabled={generating || !selectedPeriod || matchedWeeklyReports.length === 0}
            onClick={() => void handleGenerate()}
          >
            {generating ? (
              <>
                <LoaderCircleIcon size={14} className="animate-spin" />
                生成中…
              </>
            ) : (
              <>
                {mode === 'monthly' ? <CalendarDaysIcon size={14} /> : <CalendarRangeIcon size={14} />}
                {mode === 'monthly' ? '生成月度总结' : '生成年度总结'}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
