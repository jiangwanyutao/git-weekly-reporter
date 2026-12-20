import { useEffect, useState, useRef, useMemo } from 'react';
import { useAppStore } from '@/store';
import { fetchGitLogs, getProjectAuthors } from '@/lib/git';
import { createLatestRequestGate, type LatestRequestGate } from '@/lib/latest-request';
import { filterEnabledProjects } from '@/lib/projects';
import { getActiveProvider } from '@/lib/glm';
import { validateProvider } from '@/lib/provider-config';
import { runReportGenerationPipeline } from '@/lib/report-generator';
import { syncReportToNotion } from '@/lib/notion';
import { CommitLog, Report } from '@/types';
import { Button } from '@/components/ui/button';
import { toast } from '@yusufceng1z/ding-react';
import {
  RefreshCwIcon,
  FilePenIcon,
  XIcon,
  CheckIcon,
  GitCommitHorizontalIcon,
  GitBranchIcon,
  FileTextIcon,
  FolderIcon,
  CalendarIcon,
  ChevronDownIcon,
  UserIcon,
  CpuIcon,
  CopyIcon,
  SendIcon,
  LoaderCircleIcon,
  CircleAlertIcon,
} from '@animateicons/react/lucide';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Reasoning, ReasoningContent, ReasoningTrigger } from '@/components/ai-elements/reasoning';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PROMPT_TEMPLATES, CUSTOM_TEMPLATE_ID, selectTemplate } from '@/store/prompt-templates';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import dayjs from 'dayjs';
import { DatePickerWithRange } from '@/components/ui/date-range-picker';
import { DateRange } from 'react-day-picker';
import ReactMarkdown from 'react-markdown';
import { ReportContent } from '@/components/ReportContent';
import { cn, projectDot } from '@/lib/utils';

// 取所在自然周的周一。用原生 day()（0=周日）自己算，不走 startOf('week')——
// 后者的周起点跟随 dayjs locale，zh-cn 下是周一，会让整个范围整体后移一天。
function mondayOf(d: dayjs.Dayjs) {
  return d.subtract((d.day() + 6) % 7, 'day').startOf('day');
}

function workWeek(monday: dayjs.Dayjs): DateRange {
  return { from: monday.toDate(), to: monday.add(4, 'day').endOf('day').toDate() };
}

type StepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
type StepId = 'context' | 'aggregate' | 'generation' | 'polish' | 'cleanup';
type AgentStep = { id: StepId; status: StepStatus; details?: string };

const STEP_LABELS: Record<StepId, string> = {
  context: '读取项目背景',
  aggregate: '清洗与归并',
  generation: '生成周报',
  polish: '技术词润色',
  cleanup: '清洗成稿',
};
const STEP_ORDER: StepId[] = ['context', 'aggregate', 'generation', 'polish', 'cleanup'];

// 约定式提交前缀，用来给提交行打类型标签
const COMMIT_TYPE_RE = /^(feat|fix|docs|refactor|chore|style|test|perf|ci|build|revert)(\([^)]*\))?!?[:：]\s*/i;
const TYPE_STYLE: Record<string, string> = {
  feat: 'bg-accent text-accent-foreground',
  fix: 'bg-destructive/10 text-destructive',
  refactor: 'bg-chart-2/10 text-chart-2',
  perf: 'bg-chart-2/10 text-chart-2',
};
function splitCommitType(message: string): { type?: string; text: string } {
  const m = message.match(COMMIT_TYPE_RE);
  if (!m) return { text: message };
  return { type: m[1].toLowerCase(), text: message.slice(m[0].length) };
}

function relativeDay(date: string) {
  const d = dayjs(date);
  const today = dayjs().startOf('day');
  if (d.isSame(today, 'day')) return `今天 ${d.format('HH:mm')}`;
  if (d.isSame(today.subtract(1, 'day'), 'day')) return `昨天 ${d.format('HH:mm')}`;
  return d.format('MM-DD HH:mm');
}

export default function Dashboard() {
  const { projects, settings, addReport, updateSettings, reports } = useAppStore();
  const [logs, setLogs] = useState<CommitLog[]>([]);
  const [selectedHashes, setSelectedHashes] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generatedReport, setGeneratedReport] = useState<string>('');
  const [lastReport, setLastReport] = useState<Report | null>(null);
  const [reasoning, setReasoning] = useState<string>('');
  const [agentSteps, setAgentSteps] = useState<AgentStep[]>([]);
  const [authors, setAuthors] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const loadGateRef = useRef<LatestRequestGate | null>(null);
  const getLoadGate = () => {
    if (!loadGateRef.current) loadGateRef.current = createLatestRequestGate();
    return loadGateRef.current;
  };

  const activeProvider = getActiveProvider(settings);

  const [dateRange, setDateRange] = useState<DateRange | undefined>(() => workWeek(mondayOf(dayjs())));

  // 拖拽分隔条：默认左列 36%，拖拽时同时约束左列 >= 290px 且右列 >= 420px
  const [leftPanelWidth, setLeftPanelWidth] = useState(36); // 百分比
  const containerRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    isDraggingRef.current = true;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const minPct = Math.min(48, (290 / rect.width) * 100);
      const maxPct = Math.max(minPct, Math.min(68, ((rect.width - 426) / rect.width) * 100));
      const nextPct = ((e.clientX - rect.left) / rect.width) * 100;
      setLeftPanelWidth(Math.min(maxPct, Math.max(minPct, nextPct)));
    };
    const handleMouseUp = () => {
      isDraggingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  const enabledProjects = useMemo(() => filterEnabledProjects(projects), [projects]);

  const loadAuthors = async (projectsList: typeof projects) => {
    if (projectsList.length === 0) {
      setAuthors([]);
      return;
    }
    const authorLists = await Promise.all(projectsList.map((p) => getProjectAuthors(p.path)));
    const all = Array.from(new Set(authorLists.flat().filter(Boolean)));
    all.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { sensitivity: 'base' }));
    setAuthors(all);
  };

  useEffect(() => {
    loadAuthors(enabledProjects);
  }, [enabledProjects]);

  // 持久化数据恢复后 projects 才有值，补一次作者加载
  useEffect(() => {
    const unsubscribe = useAppStore.subscribe((state) => {
      const active = filterEnabledProjects(state.projects);
      if (active.length > 0 && authors.length === 0) loadAuthors(active);
    });
    return () => unsubscribe();
  }, [authors.length]);

  useEffect(() => () => abortControllerRef.current?.abort(), []);

  const loadLogs = async (options?: { notifySuccess?: boolean }) => {
    const notifySuccess = options?.notifySuccess ?? false;
    const gate = getLoadGate();
    if (enabledProjects.length === 0) {
      gate.invalidate();
      setLogs([]);
      setSelectedHashes(new Set());
      setLoading(false);
      return;
    }
    const reqId = gate.next();
    setLoading(true);
    try {
      const since = dateRange?.from ? dayjs(dateRange.from).format('YYYY-MM-DD HH:mm:ss') : undefined;
      const until = dateRange?.to ? dayjs(dateRange.to).endOf('day').format('YYYY-MM-DD HH:mm:ss') : undefined;
      const logsByProject = await Promise.all(enabledProjects.map((p) => fetchGitLogs(p, settings.authorName, since, until)));
      if (!gate.isCurrent(reqId)) return;
      const allLogs = logsByProject.flat();
      allLogs.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      setLogs(allLogs);
      setSelectedHashes(new Set(allLogs.map((l) => l.hash)));
      if (notifySuccess) {
        toast.success('刷新成功', { description: `共获取到 ${allLogs.length} 条提交记录` });
      }
    } catch (error) {
      if (!gate.isCurrent(reqId)) return;
      console.error(error);
      toast.error('获取失败', { description: '请检查 Git 路径或权限' });
    } finally {
      if (gate.isCurrent(reqId)) {
        setLoading(false);
      }
    }
  };

  const setStep = (id: StepId, patch: Partial<AgentStep>) =>
    setAgentSteps((prev) =>
      prev.some((s) => s.id === id) ? prev.map((s) => (s.id === id ? { ...s, ...patch } : s)) : [...prev, { id, status: 'pending', ...patch }]
    );

  const handleGenerate = async () => {
    if (logs.length === 0) {
      toast.error('无法生成', { description: '当前没有 Git 提交记录' });
      return;
    }
    if (selectedLogs.length === 0) {
      toast.error('无法生成', { description: '请至少勾选一条提交记录' });
      return;
    }
    try {
      if (!activeProvider) throw new Error('请先添加模型供应商');
      if (activeProvider.apiKey !== 'MOCK') validateProvider(activeProvider);
    } catch (error) {
      toast.error('模型配置不完整', {
        description: error instanceof Error ? error.message : '请检查模型设置',
      });
      return;
    }

    setGenerating(true);
    setAgentSteps([]);
    setGeneratedReport('');
    setLastReport(null);
    setReasoning('');
    abortControllerRef.current = new AbortController();

    try {
      const rangeStart = dateRange?.from ? dayjs(dateRange.from).format('YYYY-MM-DD') : '';
      const rangeEnd = dateRange?.to ? dayjs(dateRange.to).format('YYYY-MM-DD') : '';
      const result = await runReportGenerationPipeline({
        settings,
        enabledProjects,
        selectedLogs,
        rangeStart,
        rangeEnd,
        addReport,
        signal: abortControllerRef.current.signal,
        onStep: (ev) => setStep(ev.id, { status: ev.status, details: ev.details }),
        onStream: (chunk) => setGeneratedReport(chunk),
        onReasoning: (chunk) => setReasoning(chunk),
      });

      setLastReport(result.report);
      if (settings.notionAutoSync) {
        if (result.notionSynced) {
          const syncDescription =
            settings.notionSyncMode === 'subpage'
              ? '已保存至历史记录，并创建 Notion 子页面'
              : '已保存至历史记录，并追加到 Notion 文档正文';
          toast.success('周报生成成功', { description: syncDescription });
        } else {
          toast.error('周报已保存', {
            description: `已保存至历史记录，${result.notionError || 'Notion 同步失败'}`,
          });
        }
      } else {
        toast.success('周报生成成功', { description: '已保存至历史记录' });
      }
    } catch (error: any) {
      if (error.name === 'AbortError') {
        toast.info('生成已取消', { description: '用户手动停止或切换页面' });
      } else {
        toast.error('生成失败', { description: error.message });
        setAgentSteps((prev) => {
          const running = prev.find((s) => s.status === 'running') ?? prev[prev.length - 1];
          return running ? prev.map((s) => (s.id === running.id ? { ...s, status: 'failed', details: error.message } : s)) : prev;
        });
      }
    } finally {
      setGenerating(false);
      abortControllerRef.current = null;
    }
  };

  const handleStopGenerate = () => abortControllerRef.current?.abort();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(generatedReport);
      toast.success('已复制', { description: '周报 Markdown 已复制到剪贴板' });
    } catch {
      toast.error('复制失败', { description: '无法访问剪贴板' });
    }
  };

  const handleSyncNotion = async () => {
    if (!lastReport) return;
    setSyncing(true);
    try {
      await syncReportToNotion(lastReport, settings);
      toast.success('Notion 同步成功');
    } catch (e: any) {
      toast.error('Notion 同步失败', { description: e.message });
    } finally {
      setSyncing(false);
    }
  };

  const dateRangeFromTs = dateRange?.from?.getTime();
  const dateRangeToTs = dateRange?.to?.getTime();

  useEffect(() => {
    // 仅在日期范围完整时自动刷新，避免只选开始日期就触发请求
    if (!dateRangeFromTs || !dateRangeToTs) return;
    const gate = getLoadGate();
    if (filterEnabledProjects(useAppStore.getState().projects).length > 0) {
      void loadLogs({ notifySuccess: false });
    } else {
      gate.invalidate();
      setLogs([]);
      setSelectedHashes(new Set());
    }
    return () => {
      gate.invalidate();
    };
  }, [enabledProjects, settings.authorName, dateRangeFromTs, dateRangeToTs]);

  const groupedLogs = useMemo(() => {
    const groups: Record<string, CommitLog[]> = {};
    logs.forEach((log) => {
      (groups[log.project] ??= []).push(log);
    });
    return groups;
  }, [logs]);

  const selectedLogs = useMemo(() => logs.filter((l) => selectedHashes.has(l.hash)), [logs, selectedHashes]);
  const selectedBranches = useMemo(() => new Set(selectedLogs.map((l) => l.branch).filter(Boolean)).size, [selectedLogs]);

  const toggleCommit = (hash: string) =>
    setSelectedHashes((prev) => {
      const next = new Set(prev);
      next.has(hash) ? next.delete(hash) : next.add(hash);
      return next;
    });

  const toggleProject = (projectLogs: CommitLog[]) => {
    const allSelected = projectLogs.every((l) => selectedHashes.has(l.hash));
    setSelectedHashes((prev) => {
      const next = new Set(prev);
      projectLogs.forEach((l) => (allSelected ? next.delete(l.hash) : next.add(l.hash)));
      return next;
    });
  };

  // 分段按钮：本周 / 上周 / 自定义
  const thisMonday = mondayOf(dayjs());
  const rangeKey = useMemo(() => {
    if (!dateRange?.from || !dateRange?.to) return 'custom';
    const from = dayjs(dateRange.from);
    const to = dayjs(dateRange.to);
    if (!from.isSame(mondayOf(from), 'day') || to.diff(from, 'day') !== 4) return 'custom';
    if (from.isSame(thisMonday, 'day')) return 'this';
    if (from.isSame(thisMonday.subtract(1, 'week'), 'day')) return 'last';
    return 'custom';
  }, [dateRange, thisMonday]);

  const fmt = (d?: Date) => (d ? dayjs(d).format('MM-DD') : '…');

  const weekProgress = useMemo(() => {
    if (!dateRange?.from || !dateRange?.to) return { value: '—', hint: '' };
    const start = dayjs(dateRange.from);
    const end = dayjs(dateRange.to);
    const total = Math.min(end.diff(start, 'day') + 1, 7);
    if (rangeKey === 'this') {
      const elapsed = Math.min(Math.max(dayjs().startOf('day').diff(thisMonday, 'day') + 1, 1), total);
      return { value: `第 ${elapsed} 天`, hint: `/ ${total}`, tag: dayjs().format('dddd') };
    }
    return { value: `${total} 天`, hint: '', tag: '历史周期' };
  }, [dateRange, rangeKey, thisMonday]);

  const stepMap = useMemo(() => new Map(agentSteps.map((s) => [s.id, s])), [agentSteps]);
  const currentStep = agentSteps.find((s) => s.status === 'running') ?? agentSteps[agentSteps.length - 1];
  const hasOutput = Boolean(generatedReport || reasoning || generating || agentSteps.length > 0);
  const activeTemplateId = settings.promptTemplateId ?? PROMPT_TEMPLATES[0].id;
  const activeTemplateName =
    activeTemplateId === CUSTOM_TEMPLATE_ID
      ? '自定义（已手动修改）'
      : [...PROMPT_TEMPLATES, ...(settings.customTemplates ?? [])].find((t) => t.id === activeTemplateId)?.name ??
        '提示词模板';
  const activeProviderTitle = activeProvider ? `${activeProvider.name} (${activeProvider.model})` : '选择模型';
  const previewStatusText = generating
    ? `AI 生成中 · 已生成 ${generatedReport.length} 字`
    : generatedReport
      ? '生成完成'
      : '选择提交后点击生成';

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden px-6 py-5 max-[1119px]:gap-3 max-[1119px]:px-4 max-[1119px]:py-3.5">
      {/* 页头 */}
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">仪表盘</h1>
          <p className="page-subtitle">
            {enabledProjects.length} 个项目 · 作者 {settings.authorName || '全部'} · {fmt(dateRange?.from)} 至 {fmt(dateRange?.to)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex h-9 items-center rounded-md border border-border bg-muted p-[3px]">
            {(
              [
                ['this', '本周', () => setDateRange(workWeek(thisMonday))],
                ['last', '上周', () => setDateRange(workWeek(thisMonday.subtract(1, 'week')))],
              ] as const
            ).map(([key, label, onClick]) => (
              <button
                key={key}
                onClick={onClick}
                className={cn(
                  'h-full rounded-[5px] px-3 text-[13px] font-medium text-muted-foreground transition-colors',
                  rangeKey === key && 'bg-card text-foreground shadow-sm'
                )}
              >
                {label}
              </button>
            ))}
            {/* 日期按钮自带 h-9 和 py-2，内容最小高度 36px 会撑破 30px 的分段；外层逐级撑满并去掉上下内边距才能对齐 */}
            <span className={cn('flex h-full rounded-[5px]', rangeKey === 'custom' && 'bg-card shadow-sm')}>
              <DatePickerWithRange date={dateRange} setDate={setDateRange} className="h-full [&_button]:h-full [&_button]:w-auto [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-3 [&_button]:py-0 [&_button]:text-[13px] [&_button]:shadow-none" />
            </span>
          </div>
          <Select
            value={settings.authorName || 'all'}
            onValueChange={(val) => updateSettings({ authorName: val === 'all' ? '' : val })}
          >
            <SelectTrigger
              title={settings.authorName || '全部作者'}
              className="h-9 w-auto min-w-[130px] max-w-[170px] gap-2 overflow-hidden text-[13px] [&>span]:min-w-0 [&>span]:truncate [&_svg]:shrink-0"
            >
              <UserIcon size={14} className="text-muted-foreground" />
              <SelectValue placeholder="全部作者" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部作者</SelectItem>
              {authors.map((a) => (
                <SelectItem key={a} value={a}>
                  {a}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" data-dashboard-refresh onClick={() => void loadLogs({ notifySuccess: true })} disabled={loading || generating}>
            <RefreshCwIcon size={16} className={loading ? 'animate-spin' : ''} />
            刷新
          </Button>
        </div>
      </div>

      {/* 统计：960~1200+ 全宽度保持 4 列单行，避免小窗口两行挤压工作区高度 */}
      <div className="grid shrink-0 grid-cols-4 gap-3 max-[1119px]:gap-2.5">
        <StatTile icon={<GitCommitHorizontalIcon size={20} />} tone="primary" label="本周提交" value={logs.length} sub={`已选 ${selectedLogs.length}`} tag="当前筛选范围" />
        <StatTile icon={<FileTextIcon size={20} />} tone="success" label="已生成周报" value={reports.length} tag="历史总计" />
        <StatTile
          icon={<FolderIcon size={20} />}
          tone="blue"
          label="活跃项目"
          value={Object.keys(groupedLogs).length}
          sub={`/ ${enabledProjects.length}`}
          tag={Object.keys(groupedLogs).length === enabledProjects.length && enabledProjects.length > 0 ? '全部有提交' : '有提交的项目'}
        />
        <StatTile icon={<CalendarIcon size={20} />} tone="warning" label="统计周期" value={weekProgress.value} sub={weekProgress.hint} tag={weekProgress.tag} />
      </div>

      {/* 工作区 */}
      <div ref={containerRef} className="flex min-h-0 flex-1 overflow-hidden rounded-[10px] border border-border bg-card shadow-sm">
        {/* 左：提交列表，最小宽度 290px 防止作者名折行 */}
        <div className="flex h-full min-w-[290px] shrink-0 flex-col overflow-hidden" style={{ width: `${leftPanelWidth}%` }}>
          <div className="flex min-h-[54px] shrink-0 items-center gap-3 border-b border-border px-3.5">
            <h2 className="shrink-0 whitespace-nowrap text-sm font-semibold">提交记录</h2>
            <div className="flex min-w-0 items-center gap-2.5 overflow-hidden whitespace-nowrap text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1" title="已选 / 提交总数">
                <GitCommitHorizontalIcon size={13} /> {selectedLogs.length} / {logs.length} 已选
              </span>
              <span className="inline-flex items-center gap-1" title="已选提交涉及分支">
                <GitBranchIcon size={13} /> {selectedBranches} 分支
              </span>
            </div>
            <div className="ml-auto flex gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelectedHashes(new Set(logs.map((l) => l.hash)))}
                disabled={logs.length === 0 || selectedHashes.size === logs.length}
              >
                全选
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSelectedHashes(new Set())} disabled={selectedHashes.size === 0}>
                清空
              </Button>
            </div>
          </div>
          <ScrollArea className="min-h-0 flex-1">
            {logs.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground">
                <GitCommitHorizontalIcon size={28} className="opacity-40" />
                <p className="text-sm">
                  {loading
                    ? '正在读取提交…'
                    : projects.length === 0
                      ? '还没有项目，先在左侧「添加项目」'
                      : enabledProjects.length === 0
                        ? '所有项目均已停用，可在「系统配置」里启用'
                        : '该范围内没有提交，换个日期试试'}
                </p>
              </div>
            ) : (
              Object.entries(groupedLogs).map(([project, projectLogs]) => {
                const selectedInProject = projectLogs.filter((l) => selectedHashes.has(l.hash)).length;
                const allSelected = selectedInProject === projectLogs.length;
                return (
                  <Collapsible key={project} defaultOpen className="group/collapsible">
                    <div className="sticky top-0 z-10 flex items-center gap-2.5 border-b border-border bg-card px-3.5 py-2">
                      <Checkbox
                        checked={allSelected ? true : selectedInProject === 0 ? false : 'indeterminate'}
                        onCheckedChange={() => toggleProject(projectLogs)}
                        aria-label={`全选 ${project}`}
                      />
                      <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2 text-left">
                        <span className={cn('h-2 w-2 shrink-0 rounded-full', projectDot(project))} />
                        <span title={project} className="truncate text-[13px] font-semibold">{project}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {selectedInProject} / {projectLogs.length} 已选
                        </span>
                        <ChevronDownIcon size={14} className="ml-auto shrink-0 text-muted-foreground transition-transform group-data-[state=closed]/collapsible:-rotate-90" />
                      </CollapsibleTrigger>
                    </div>
                    <CollapsibleContent>
                      {projectLogs.map((log) => {
                        const checked = selectedHashes.has(log.hash);
                        const { type, text } = splitCommitType(log.message);
                        return (
                          <label
                            key={log.hash}
                            className="grid cursor-pointer grid-cols-[16px_1fr_auto] items-start gap-3 border-b border-border px-3.5 py-2.5 transition-colors hover:bg-muted/60"
                          >
                            <Checkbox className="mt-0.5" checked={checked} onCheckedChange={() => toggleCommit(log.hash)} aria-label="选择此提交" />
                            <div className="min-w-0">
                              <div className={cn('text-[13px] leading-snug break-words', !checked && 'text-muted-foreground')}>
                                {type && (
                                  <span className={cn('mr-1.5 inline-block rounded px-1.5 font-mono text-[11px] leading-[18px] align-[1px]', TYPE_STYLE[type] ?? 'bg-muted text-muted-foreground')}>
                                    {type}
                                  </span>
                                )}
                                {text}
                              </div>
                              <div className="mt-1 flex min-w-0 items-center gap-2 overflow-hidden text-[11px] text-muted-foreground">
                                <code className="shrink-0 font-mono">{log.hash.slice(0, 7)}</code>
                                {log.branch && (
                                  <span className="inline-flex min-w-0 max-w-[42%] items-center gap-1" title={log.branch}>
                                    <GitBranchIcon size={12} className="shrink-0" />
                                    <span className="truncate">{log.branch}</span>
                                  </span>
                                )}
                                <span className="inline-flex min-w-0 flex-1 items-center gap-1" title={log.author}>
                                  <UserIcon size={12} className="shrink-0" />
                                  <span className="truncate whitespace-nowrap">{log.author}</span>
                                </span>
                              </div>
                            </div>
                            <span className="whitespace-nowrap pt-0.5 text-[11px] tabular-nums text-muted-foreground">{relativeDay(log.date)}</span>
                          </label>
                        );
                      })}
                    </CollapsibleContent>
                  </Collapsible>
                );
              })
            )}
          </ScrollArea>
        </div>

        {/* 分隔条 */}
        <div
          onMouseDown={handleMouseDown}
          className="group relative w-1.5 shrink-0 cursor-col-resize bg-border transition-colors hover:bg-primary/40"
        >
          <span className="absolute left-[1px] top-1/2 h-9 w-1 -translate-y-1/2 rounded bg-input group-hover:bg-primary" />
        </div>

        {/* 右：周报预览（1200×700 下单行排布；仅预览列 < 520px 时自动拆成两行，主按钮始终完整可见） */}
        <div className="dash-preview-pane flex h-full min-w-0 flex-1 flex-col overflow-hidden">
          <div className="dash-preview-head shrink-0 border-b border-border px-3.5">
            <div className="dash-preview-title">
              <h2 className="shrink-0 whitespace-nowrap text-sm font-semibold">周报预览</h2>
              <span title={previewStatusText} className="min-w-0 truncate text-xs text-muted-foreground">
                {previewStatusText}
              </span>
            </div>
            <div className="dash-preview-controls">
              <div className="dash-preview-selects">
                <Select value={settings.activeProviderId} onValueChange={(id) => updateSettings({ activeProviderId: id })} disabled={generating}>
                  <SelectTrigger
                    title={activeProviderTitle}
                    className="h-9 w-auto min-w-[130px] gap-1.5 text-[13px] [&>span]:min-w-0 [&>span]:truncate [&_svg]:shrink-0"
                  >
                    <CpuIcon size={14} className="text-muted-foreground" />
                    <SelectValue placeholder="选择模型" />
                  </SelectTrigger>
                  <SelectContent>
                    {settings.providers.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={activeTemplateId}
                  onValueChange={(id) => updateSettings(selectTemplate(settings, id))}
                  disabled={generating}
                >
                  <SelectTrigger
                    title={activeTemplateName}
                    className="h-9 w-auto max-w-[150px] gap-1.5 overflow-hidden text-[13px] [&>span]:min-w-0 [&>span]:truncate [&_svg]:shrink-0"
                  >
                    <FileTextIcon size={14} className="text-muted-foreground" />
                    <SelectValue placeholder="提示词模板" />
                  </SelectTrigger>
                  <SelectContent>
                    {PROMPT_TEMPLATES.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                    {(settings.customTemplates?.length ?? 0) > 0 && <SelectSeparator />}
                    {(settings.customTemplates ?? []).map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                    {settings.promptTemplateId === CUSTOM_TEMPLATE_ID && (
                      <SelectItem value={CUSTOM_TEMPLATE_ID}>自定义（已手动修改）</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="dash-preview-primary">
                {generating ? (
                  <Button variant="outline" className="shrink-0 whitespace-nowrap" onClick={handleStopGenerate}>
                    <XIcon size={16} />
                    停止
                  </Button>
                ) : (
                  <Button className="shrink-0 whitespace-nowrap" onClick={handleGenerate} disabled={selectedLogs.length === 0}>
                    <FilePenIcon size={16} />
                    生成周报
                  </Button>
                )}
              </div>
            </div>
          </div>

          {agentSteps.length > 0 && (
            <div className="shrink-0 border-b border-border bg-muted/60 px-3.5 py-2">
              <div className="flex flex-wrap items-center gap-y-1.5 text-xs">
                {STEP_ORDER.map((id, i) => {
                  const st = stepMap.get(id)?.status ?? 'pending';
                  return (
                    <div key={id} className="flex items-center whitespace-nowrap">
                      {i > 0 && <span className="mx-1.5 h-px w-3.5 shrink-0 bg-input" />}
                      <StepDot status={st} index={i + 1} />
                      <span
                        className={cn(
                          'ml-1.5',
                          st === 'running' ? 'font-medium text-primary' : st === 'pending' ? 'text-muted-foreground/70' : st === 'failed' ? 'text-destructive' : 'text-muted-foreground'
                        )}
                      >
                        {STEP_LABELS[id]}
                        {st === 'skipped' && <span className="ml-1 text-muted-foreground/70">已跳过</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
              {currentStep?.details && (
                <p title={currentStep.details} className="mt-1.5 truncate text-[11px] text-muted-foreground">
                  {currentStep.details}
                </p>
              )}
            </div>
          )}

          {hasOutput ? (
            <ScrollArea className="min-h-0 flex-1">
              <div className="px-7 py-5">
                {(reasoning || (generating && !generatedReport)) && (
                  <Reasoning isStreaming={generating && !generatedReport} className="mb-4">
                    <ReasoningTrigger />
                    <ReasoningContent>{reasoning}</ReasoningContent>
                  </Reasoning>
                )}
                {generatedReport &&
                  (generating ? (
                    <div className="report-md">
                      <ReactMarkdown>{generatedReport}</ReactMarkdown>
                      <span className="ml-0.5 inline-block h-3.5 w-0.5 animate-pulse bg-primary align-[-2px]" />
                    </div>
                  ) : (
                    <ReportContent
                      content={generatedReport}
                      kind={lastReport?.kind ?? 'weekly'}
                      themeVariant="classic"
                    />
                  ))}
                {!generatedReport && generating && (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <LoaderCircleIcon size={16} className="animate-spin" /> 正在思考并撰写周报…
                  </div>
                )}
              </div>
            </ScrollArea>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 overflow-y-auto px-8 py-4 text-center text-muted-foreground">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-foreground">
                <FileTextIcon size={24} />
              </div>
              <p className="font-semibold text-foreground">还没有生成周报</p>
              <p className="text-[13px] leading-relaxed">
                {selectedLogs.length > 0 ? `左侧已勾选 ${selectedLogs.length} 条提交，` : '先在左侧勾选要纳入的提交，'}
                模型会按「项目 → 功能」归并成条，
                <br />
                并自动过滤版本号、合并等噪音提交。
              </p>
              {selectedLogs.length > 0 && (
                <Button className="mt-1.5" onClick={handleGenerate}>
                  <FilePenIcon size={16} />
                  立即生成
                </Button>
              )}
            </div>
          )}

          {generatedReport && !generating && (
            <div className="flex shrink-0 items-center gap-2 border-t border-border px-3.5 py-2.5">
              <span
                title={
                  lastReport
                    ? `已保存到历史${settings.notionAutoSync ? '，并已同步到 Notion' : ''}`
                    : '本次生成未保存'
                }
                className="inline-flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground"
              >
                {lastReport ? (
                  <>
                    <CheckIcon size={13} className="shrink-0 text-success" />
                    <span className="truncate">已保存到历史{settings.notionAutoSync && '，并已同步到 Notion'}</span>
                  </>
                ) : (
                  <>
                    <CircleAlertIcon size={13} className="shrink-0 text-warning" />
                    <span className="truncate">本次生成未保存</span>
                  </>
                )}
              </span>
              <div className="ml-auto flex shrink-0 gap-1.5">
                <Button variant="outline" size="sm" className="whitespace-nowrap" onClick={handleCopy}>
                  <CopyIcon size={14} />
                  复制
                </Button>
                {lastReport && settings.notionApiKey && (
                  <Button variant="outline" size="sm" className="whitespace-nowrap" onClick={handleSyncNotion} disabled={syncing}>
                    {syncing ? <LoaderCircleIcon size={14} className="animate-spin" /> : <SendIcon size={14} />}
                    同步 Notion
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const TONE: Record<string, string> = {
  primary: 'bg-accent text-accent-foreground',
  success: 'bg-success/10 text-success',
  blue: 'bg-chart-2/10 text-chart-2',
  warning: 'bg-warning/10 text-warning',
};

function StatTile({
  icon,
  tone,
  label,
  value,
  sub,
  tag,
}: {
  icon: React.ReactNode;
  tone: keyof typeof TONE;
  label: string;
  value: React.ReactNode;
  sub?: string;
  tag?: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3.5 rounded-[10px] border border-border bg-card px-4 py-3.5 shadow-sm max-[1119px]:gap-2.5 max-[1119px]:px-3 max-[1119px]:py-2.5">
      <div className={cn('grid h-[38px] w-[38px] shrink-0 place-items-center rounded-[9px] max-[1119px]:h-8 max-[1119px]:w-8', TONE[tone])}>{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="truncate whitespace-nowrap text-xs text-muted-foreground">{label}</div>
        <div className="truncate whitespace-nowrap text-2xl font-semibold leading-tight tracking-tight tabular-nums max-[1119px]:text-xl">
          {value}
          {sub && <span className="ml-1 text-xs font-medium text-muted-foreground">{sub}</span>}
        </div>
      </div>
      {tag && <span className="ml-auto hidden shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground xl:inline-flex">{tag}</span>}
    </div>
  );
}

function StepDot({ status, index }: { status: StepStatus; index: number }) {
  const base = 'grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border-[1.5px] text-[10px] font-semibold';
  if (status === 'completed' || status === 'skipped')
    return (
      <span className={cn(base, 'border-success bg-success text-success-foreground', status === 'skipped' && 'opacity-50')}>
        <CheckIcon size={10} />
      </span>
    );
  if (status === 'running')
    return (
      <span className={cn(base, 'border-primary text-primary')}>
        <LoaderCircleIcon size={10} className="animate-spin" />
      </span>
    );
  if (status === 'failed')
    return (
      <span className={cn(base, 'border-destructive bg-destructive text-destructive-foreground')}>
        <XIcon size={10} />
      </span>
    );
  return <span className={cn(base, 'border-input text-muted-foreground')}>{index}</span>;
}
