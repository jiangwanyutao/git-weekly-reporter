import { useCallback, useRef } from 'react';
import { toast } from '@/components/ui/toaster';
import dayjs from 'dayjs';
import {
  PlanValidationError,
  buildQuestionnaireFollowupInstruction,
  buildTerminalLog,
  defaultStepTitle,
  extractReportOutline,
  requestAgentPlan,
  requestCommitsAnswer,
  requestReportsSummaryAnswer,
  shouldShowExecutionPlan,
} from '@/lib/agent/planner';
import { parseReportGroups } from '@/lib/agent/citations';
import { DESKTOP_ONLY_ERROR, isTauriDesktop } from '@/lib/computer';
import { finalizeInterruptedConversation } from '@/lib/agent/settings-validation';
import { runDingTalkFill, type FillStepProgress } from '@/lib/dingtalk-fill';
import { runQueryReportsStep, runRewriteReportStep } from './agentStepHelpers';
import { fetchCommitFileChanges, fetchGitLogs } from '@/lib/git';
import { getActiveProvider } from '@/lib/glm';
import { syncReportToNotion } from '@/lib/notion';
import {
  generatePeriodSummary,
  getEmptyPeriodMessage,
  getPeriodTitle,
  selectPeriodWeeklyReports,
  type SummaryPeriod,
} from '@/lib/period-summary';
import { filterEnabledProjects } from '@/lib/projects';
import { runReportGenerationPipeline } from '@/lib/report-generator';
import { useAppStore } from '@/store';
import { PROMPT_TEMPLATES } from '@/store/prompt-templates';
import type {
  AgentConversation,
  AgentMessage,
  ChatAttachment,
  CommitLog,
  ConversationContextConfig,
  FileChange,
  PlanStepItem,
  Report,
  ToolCallBlock,
} from '@/types';

export interface DingTalkConfirmRequest {
  reportId: string;
  rangeLabel: string;
  itemCount?: number;
}

function formatDurationSec(ms: number | undefined): string | undefined {
  if (ms === undefined || ms < 0) return undefined;
  return `${(ms / 1000).toFixed(1)}s`;
}

// 限制流式思考/正文更新频率（~80ms 合并一次状态提交），避免长推理几千次全量重绘压垮 WebView2
function createStreamThrottle(intervalMs = 80) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastAt = 0;
  let pendingFn: (() => void) | null = null;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingFn) {
      const fn = pendingFn;
      pendingFn = null;
      lastAt = Date.now();
      fn();
    }
  };

  const schedule = (fn: () => void) => {
    const elapsed = Date.now() - lastAt;
    if (elapsed >= intervalMs && timer === null) {
      lastAt = Date.now();
      pendingFn = null;
      fn();
      return;
    }
    pendingFn = fn;
    if (timer === null) {
      timer = setTimeout(flush, Math.max(16, intervalMs - elapsed));
    }
  };

  return { schedule, flush };
}

function mapFillStepsToTools(prefix: string, steps: FillStepProgress[]): ToolCallBlock[] {
  return steps
    .filter((s) => s.status !== 'pending')
    .map((s) => ({
      id: `${prefix}-${s.id}`,
      name: 'fill_dingtalk',
      title: s.title,
      status: s.status === 'skipped' ? 'done' : s.status === 'pending' ? 'running' : s.status,
      duration: formatDurationSec(s.durationMs),
      resultJson: s.detail
        ? JSON.stringify({ 状态: s.status === 'skipped' ? '跳过' : s.status === 'failed' ? '失败' : '完成', 说明: s.detail })
        : undefined,
      thumbnailDataUrl: s.thumbnailDataUrl,
    }));
}

export function useAgentExecutor(options?: {
  onReportGenerated?: (reportId: string, convId: string) => void;
  requestDingTalkConfirm?: (req: DingTalkConfirmRequest) => Promise<boolean>;
}) {
  const onReportGeneratedRef = useRef(options?.onReportGenerated);
  onReportGeneratedRef.current = options?.onReportGenerated;
  const requestDingTalkConfirmRef = useRef(options?.requestDingTalkConfirm);
  requestDingTalkConfirmRef.current = options?.requestDingTalkConfirm;
  const abortRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const activeConvIdRef = useRef<string | null>(null);
  const pendingQuestionsRef = useRef<Map<string, (option: string) => void>>(new Map());

  const patchMessage = useCallback(
    (convId: string, msgId: string, updater: (msg: AgentMessage) => AgentMessage) => {
      useAppStore.getState().updateConversation(convId, (c) => ({
        ...c,
        updatedAt: Date.now(),
        messages: c.messages.map((m) => (m.id === msgId ? updater(m) : m)),
      }));
    },
    [],
  );

  const setConvStatus = useCallback(
    (convId: string, status: AgentConversation['status'], statusText?: string) => {
      useAppStore.getState().updateConversation(convId, (c) => ({
        ...c,
        updatedAt: Date.now(),
        status,
        statusText,
      }));
    },
    [],
  );

  const stopCurrentExecution = useCallback((targetConvId?: string) => {
    const convId = targetConvId ?? activeConvIdRef.current ?? useAppStore.getState().activeConversationId;
    abortRef.current?.abort();
    abortRef.current = null;
    activeRunIdRef.current = null;
    activeConvIdRef.current = null;
    // 兜底：无论后台 AbortController 是否仍在内存中（例如重启/HMR 遗留的假死会话），立即把 UI 状态收尾停下
    if (convId) {
      useAppStore.getState().updateConversation(convId, (c) =>
        finalizeInterruptedConversation(c, '已停止'),
      );
    }
  }, []);

  const stopConversationExecution = useCallback((convId: string) => {
    if (activeConvIdRef.current === convId) {
      abortRef.current?.abort();
      abortRef.current = null;
      activeRunIdRef.current = null;
      activeConvIdRef.current = null;
    }
    useAppStore.getState().updateConversation(convId, (c) =>
      finalizeInterruptedConversation(c, '已停止'),
    );
  }, []);

  const runConversationTurnRef = useRef<
    | ((
        convId: string,
        userText: string,
        attachments: ChatAttachment[],
        contextConfig: ConversationContextConfig,
        plannerUserInput?: string,
      ) => Promise<void>)
    | null
  >(null);

  const resolveQuestionnaire = useCallback(
    (convId: string, msgId: string, optionLabel: string) => {
      const convBefore = useAppStore.getState().conversations.find((c) => c.id === convId);
      const targetMsg = convBefore?.messages.find((m) => m.id === msgId);
      const quest = targetMsg?.questionnaire;
      // 已选过的问卷保持只读，防止重复点击触发多次执行
      if (!quest || quest.resolved) return;

      patchMessage(convId, msgId, (m) => ({
        ...m,
        questionnaire: m.questionnaire
          ? { ...m.questionnaire, selected: optionLabel, resolved: true }
          : undefined,
      }));
      const resolver = pendingQuestionsRef.current.get(msgId);
      if (resolver) {
        pendingQuestionsRef.current.delete(msgId);
        resolver(optionLabel);
        return;
      }
      // 应用重启后若原等待 Promise 已释放，仍以原问题 + 选中选项启动新一轮完整规划与执行
      if (convBefore && runConversationTurnRef.current) {
        const chosenOpt = quest.options.find((o) => o.label === optionLabel) ?? { label: optionLabel };
        const followupPrompt = buildQuestionnaireFollowupInstruction(quest.question, chosenOpt);
        void runConversationTurnRef.current(
          convId,
          chosenOpt.label,
          [],
          convBefore.contextConfig,
          followupPrompt,
        );
      }
    },
    [patchMessage],
  );

  const runConversationTurn = useCallback(
    async (
      convId: string,
      userText: string,
      attachments: ChatAttachment[],
      contextConfig: ConversationContextConfig,
      plannerUserInput?: string,
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const runToken = crypto.randomUUID();
      activeRunIdRef.current = runToken;
      activeConvIdRef.current = convId;
      const effectiveInstruction = plannerUserInput ?? userText;
      const priorMessages =
        useAppStore.getState().conversations.find((c) => c.id === convId)?.messages ?? [];

      const userMsg: AgentMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        createdAt: Date.now(),
        text: userText,
        attachments: attachments.length > 0 ? attachments : undefined,
      };
      const assistantMsgId = crypto.randomUUID();
      const assistantMsg: AgentMessage = {
        id: assistantMsgId,
        role: 'assistant',
        createdAt: Date.now(),
        reasoning: {
          content: '',
          streaming: true,
          durationSec: 0,
          note: '分析指令',
        },
      };

      useAppStore.getState().updateConversation(convId, (c) => ({
        ...c,
        updatedAt: Date.now(),
        status: 'working',
        statusText: '进行中 · 规划中',
        messages: [...c.messages, userMsg, assistantMsg],
      }));

      try {
        const state = useAppStore.getState();
        const enabledProjects = filterEnabledProjects(state.projects);
        const scopedProjects =
          contextConfig.projectIds.length > 0
            ? enabledProjects.filter((p) => contextConfig.projectIds.includes(p.id))
            : enabledProjects;
        const conv = state.conversations.find((c) => c.id === convId);
        const allTemplates = [...PROMPT_TEMPLATES, ...(state.settings.customTemplates ?? [])];
        const reportsById = new Map<string, Report>(state.reports.map((r) => [r.id, r]));
        const currentReportObj = conv?.reportId ? reportsById.get(conv.reportId) : undefined;
        const resolveTemplateName = (r: Report): string =>
          r.templateName ||
          allTemplates.find((t) => t.id === r.templateId)?.name ||
          '默认模板';
        const currentReport = currentReportObj
          ? {
              id: currentReportObj.id,
              templateName: resolveTemplateName(currentReportObj),
              dateStart: currentReportObj.dateRange.start,
              dateEnd: currentReportObj.dateRange.end,
              outline: extractReportOutline(currentReportObj.content),
            }
          : undefined;

        const savedWeeklyReports = state.reports
          .filter((r) => !r.kind || r.kind === 'weekly')
          .slice(0, 8)
          .map((r) => ({
            id: r.id,
            templateName: resolveTemplateName(r),
            dateStart: r.dateRange.start,
            dateEnd: r.dateRange.end,
            itemCount: parseReportGroups(r.content).reduce((n, g) => n + g.items.length, 0),
          }));

        const { plan } = await requestAgentPlan(
          state.settings,
          {
            userInput: effectiveInstruction,
            todayIso: dayjs().format('YYYY-MM-DD'),
            defaultSince: contextConfig.dateStart,
            defaultUntil: contextConfig.dateEnd,
            authorName: contextConfig.authorName,
            templateId: contextConfig.templateId,
            availableTemplates: allTemplates.map((t) => ({ id: t.id, name: t.name })),
            enabledProjects: scopedProjects,
            hasCurrentReport: Boolean(currentReportObj),
            currentReport,
            savedWeeklyReports,
            recentMessages: priorMessages,
            reportsById,
            existingCommits: conv?.commits,
            attachmentNames: attachments.map((a) => a.name),
          },
          controller.signal,
          (firstErr) => {
            // 首次规划解析失败时，保留原始返回与错误栈在对话中，不隐藏，同时进入自动重试
            const rawSnippet = firstErr.rawOutput.trim() || '（空）';
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              reasoning: {
                content: m.reasoning?.content ?? '',
                streaming: true,
                durationSec: m.reasoning?.durationSec ?? 1,
                note: '规划重试中',
              },
              stackTraces: [
                ...(m.stackTraces ?? []),
                {
                  title: '第 1 次规划校验失败（正在自动重试）',
                  subtitle: firstErr.message,
                  frames: [...firstErr.frames, `模型原始返回：${rawSnippet.slice(0, 400)}`],
                },
              ],
            }));
            setConvStatus(convId, 'working', '进行中 · 规划重试中');
          },
        );

        const showPlan = shouldShowExecutionPlan(plan.steps);
        const planSteps: PlanStepItem[] = plan.steps.map((s, idx) => ({
          id: `step-${idx}`,
          label: s.title || defaultStepTitle(s),
          status: 'pending',
        }));

        patchMessage(convId, assistantMsgId, (m) => ({
          ...m,
          reasoning:
            m.reasoning && !m.reasoning.content.trim()
              ? undefined
              : m.reasoning
                ? { ...m.reasoning, streaming: false }
                : undefined,
          ...(showPlan ? { plan: { title: '计划', steps: planSteps, running: true } } : {}),
        }));

        const markPlanStep = (idx: number, status: PlanStepItem['status']) => {
          patchMessage(convId, assistantMsgId, (m) =>
            m.plan
              ? {
                  ...m,
                  plan: {
                    ...m.plan,
                    steps: m.plan.steps.map((st, i) => (i === idx ? { ...st, status } : st)),
                  },
                }
              : m,
          );
        };

        let fetchedCommits: CommitLog[] = conv?.commits ?? [];
        let fetchedCommitsInThisTurn = false;
        let queriedReportsList: Report[] = [];
        let queriedReportsInThisTurn = false;
        let latestReport: Report | undefined = currentReportObj;
        let fetchedSince = contextConfig.dateStart;
        let fetchedUntil = contextConfig.dateEnd;

        const buildEffectiveSettings = () => {
          const curSettings = useAppStore.getState().settings;
          return {
            ...curSettings,
            providers: curSettings.providers.map((p) =>
              p.id === curSettings.activeProviderId
                ? { ...p, disableThinking: contextConfig.thinkingLevel === 'off' }
                : p,
            ),
          };
        };

        for (let i = 0; i < plan.steps.length; i++) {
          if (controller.signal.aborted) break;
          const step = plan.steps[i];
          markPlanStep(i, 'running');

          if (step.action === 'fetch_commits') {
            fetchedSince = step.since;
            fetchedUntil = step.until;
            setConvStatus(convId, 'working', '进行中 · 读取 Git 提交');
            const targetProjects =
              step.projects && step.projects.length > 0
                ? scopedProjects.filter((p) =>
                    step.projects!.some((name) => p.name === name || p.alias === name),
                  )
                : scopedProjects;
            if (targetProjects.length === 0) {
              throw new Error('没有匹配到已启用的 Git 项目，请先在设置中启用项目');
            }

            const toolId = `git-${i}`;
            const t0 = Date.now();
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              tools: [
                ...(m.tools ?? []),
                { id: toolId, name: 'git log', title: `${targetProjects.length} 个仓库`, status: 'running' },
              ],
            }));

            const logsByProject = await Promise.all(
              targetProjects.map((p) =>
                fetchGitLogs(
                  p,
                  contextConfig.authorName,
                  `${step.since} 00:00:00`,
                  `${step.until} 23:59:59`,
                ),
              ),
            );
            fetchedCommits = logsByProject
              .flat()
              .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
            fetchedCommitsInThisTurn = true;

            const terminalOutput = buildTerminalLog(
              targetProjects,
              fetchedCommits,
              contextConfig.authorName,
              step.since,
            );
            const dur = `${((Date.now() - t0) / 1000).toFixed(1)}s`;
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              tools: m.tools?.map((t) =>
                t.id === toolId
                  ? {
                      ...t,
                      status: 'done',
                      duration: dur,
                      terminalOutput,
                      paramsJson: JSON.stringify({
                        since: step.since,
                        until: step.until,
                        repos: targetProjects.length,
                        author: contextConfig.authorName || '全部作者',
                      }),
                      resultJson: JSON.stringify({
                        commits: fetchedCommits.length,
                        projects: new Set(fetchedCommits.map((c) => c.project)).size,
                      }),
                    }
                  : t,
              ),
            }));

            const changedFiles: FileChange[] = [];
            for (const proj of targetProjects) {
              const name = proj.alias || proj.name;
              const hashes = fetchedCommits.filter((c) => c.project === name).map((c) => c.hash);
              if (hashes.length === 0) continue;
              const files = await fetchCommitFileChanges(proj, hashes);
              changedFiles.push(...files);
            }

            useAppStore.getState().updateConversation(convId, (c) => ({
              ...c,
              commits: fetchedCommits,
              changedFiles,
              contextConfig: { ...c.contextConfig, dateStart: step.since, dateEnd: step.until },
            }));
            markPlanStep(i, 'done');
          } else if (step.action === 'generate_report') {
            setConvStatus(convId, 'working', '进行中 · 生成周报');
            if (fetchedCommits.length === 0) {
              throw new Error('没有读取到提交记录，无法生成周报');
            }
            const curSettings = useAppStore.getState().settings;
            const activeProv = getActiveProvider(curSettings);
            const effectiveSettings = {
              ...curSettings,
              providers: curSettings.providers.map((p) =>
                p.id === curSettings.activeProviderId
                  ? { ...p, disableThinking: contextConfig.thinkingLevel === 'off' }
                  : p,
              ),
            };

            const toolId = `gen-${i}`;
            const genStart = Date.now();
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              tools: [
                ...(m.tools ?? []),
                {
                  id: toolId,
                  name: 'generate_report',
                  title: activeProv ? `${activeProv.name} ${activeProv.model}` : '当前模型',
                  status: 'running',
                },
              ],
            }));

            const genThrottle = createStreamThrottle(80);
            const res = await runReportGenerationPipeline({
              settings: effectiveSettings,
              enabledProjects: scopedProjects,
              selectedLogs: fetchedCommits,
              rangeStart: fetchedSince,
              rangeEnd: fetchedUntil,
              templateIdOverride: step.template_id || contextConfig.templateId,
              conversationId: convId,
              addReport: (r) => useAppStore.getState().addReport(r),
              signal: controller.signal,
              onReasoning: (chunk) => {
                if (!chunk.trim()) return;
                genThrottle.schedule(() => {
                  patchMessage(convId, assistantMsgId, (m) => ({
                    ...m,
                    reasoning: {
                      content: chunk,
                      streaming: true,
                      durationSec: Math.max(1, Math.round((Date.now() - genStart) / 1000)),
                    },
                  }));
                });
              },
            }).finally(() => genThrottle.flush());

            latestReport = res.report;
            const groups = parseReportGroups(res.report.content);
            const itemCount = groups.reduce((n, g) => n + g.items.length, 0);
            const kept = res.aggregated.groups.reduce((n, g) => n + g.items.length, 0);
            const byProjectMap = new Map<string, number>();
            for (const c of fetchedCommits) {
              byProjectMap.set(c.project, (byProjectMap.get(c.project) ?? 0) + 1);
            }
            const byProject = Array.from(byProjectMap.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([name, count]) => ({ name, count }));

            const rangeShort = `${fetchedSince.slice(5)} 至 ${fetchedUntil.slice(5)}`;
            const durText = `${Math.max(1, Math.round(res.generationDurationMs / 1000))}s`;

            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              chainOfThought: {
                summary: `整理了 ${res.aggregated.totalInput} 条提交 → ${kept} 条待提炼`,
                stepCountLabel: '4 步',
                steps: [
                  {
                    label: `读取 ${res.activeProjects.length} 个项目的 README 和配置作为背景`,
                    status: 'done',
                  },
                  {
                    label: '过滤合并、版本号、临时提交',
                    badge: `${res.aggregated.droppedNoise} 条`,
                    status: 'done',
                  },
                  {
                    label: '合并重复改动',
                    badge: `${res.aggregated.deduped} 条`,
                    status: 'done',
                  },
                  {
                    label: '按「项目 → 功能」分组',
                    badge: `${res.aggregated.groups.length} 组`,
                    status: 'done',
                  },
                ],
              },
              reasoning: res.reasoning.trim()
                ? {
                    content: res.reasoning,
                    streaming: false,
                    durationSec: Math.max(1, Math.round(res.generationDurationMs / 1000)),
                  }
                : undefined,
              tools: m.tools?.map((t) =>
                t.id === toolId
                  ? {
                      ...t,
                      status: 'done',
                      duration: durText,
                      paramsJson: JSON.stringify({
                        template: res.templateName,
                        commits: kept,
                        thinking:
                          contextConfig.thinkingLevel === 'off' ? 'disabled' : contextConfig.thinkingLevel,
                      }),
                      resultJson: JSON.stringify({
                        chars: res.report.content.length,
                        items: itemCount,
                        polish: res.polishStatus === 'skipped' ? '跳过' : res.polishStatus,
                      }),
                    }
                  : t,
              ),
              reportCard: {
                reportId: res.report.id,
                rangeLabel: `本周周报 · ${rangeShort}`,
                itemCount,
              },
              sources: {
                projectCount: byProject.length,
                commitCount: fetchedCommits.length,
                byProject,
              },
              checkpoint: {
                label: `周报初稿 · ${dayjs().format('HH:mm')} · 回到这里`,
                reportId: res.report.id,
                contentSnapshot: res.report.content,
              },
              suggestions: ['把这份周报填到钉钉', '同步到 Notion', '按项目汇总本月工作'],
            }));

            useAppStore.getState().updateConversation(convId, (c) => ({
              ...c,
              reportId: res.report.id,
              draftReportContent: res.report.content,
            }));
            onReportGeneratedRef.current?.(res.report.id, convId);
            markPlanStep(i, 'done');
          } else if (step.action === 'rewrite_report') {
            setConvStatus(convId, 'working', '进行中 · 改写周报');
            if (!latestReport) {
              throw new Error('当前对话还没有可改写的周报，请先生成周报');
            }
            latestReport = await runRewriteReportStep({
              convId,
              assistantMsgId,
              stepIdx: i,
              instruction: step.instruction,
              latestReport,
              fetchedCommits,
              effectiveSettings: buildEffectiveSettings(),
              signal: controller.signal,
              patchMessage,
            });
            onReportGeneratedRef.current?.(latestReport.id, convId);
            markPlanStep(i, 'done');
          } else if (step.action === 'query_reports') {
            setConvStatus(convId, 'working', '进行中 · 查询历史周报');
            const queried = runQueryReportsStep(
              step,
              i,
              useAppStore.getState().reports,
              resolveTemplateName,
            );
            queriedReportsList = queried.matchedReports;
            queriedReportsInThisTurn = true;
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              tools: [...(m.tools ?? []), queried.toolBlock],
              queriedReports: queried.queriedReports,
            }));
            markPlanStep(i, 'done');
          } else if (step.action === 'summarize_period') {
            const period: SummaryPeriod =
              step.period === 'monthly'
                ? { kind: 'monthly', year: step.year, month: step.month ?? 1 }
                : { kind: 'yearly', year: step.year };
            const periodTitle = getPeriodTitle(period);
            const periodLabel = period.kind === 'monthly' ? '月度总结' : '年度总结';
            setConvStatus(convId, 'working', `进行中 · 读取周报`);

            const readT0 = Date.now();
            const sourceReports = selectPeriodWeeklyReports(
              useAppStore.getState().reports,
              period,
            );
            const readDur = `${Math.max(1, Date.now() - readT0)}ms`;
            const readToolId = `read-period-${i}`;
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              tools: [
                ...(m.tools ?? []),
                {
                  id: readToolId,
                  name: 'read_weekly_reports',
                  title: `${periodTitle} · ${sourceReports.length} 份周报`,
                  status: 'done',
                  duration: readDur,
                  paramsJson: JSON.stringify(period),
                  resultJson: JSON.stringify({
                    weeks: sourceReports.length,
                    reportIds: sourceReports.map((r) => r.id),
                  }),
                },
              ],
            }));

            if (sourceReports.length === 0) {
              const emptyMsg = getEmptyPeriodMessage(period);
              patchMessage(convId, assistantMsgId, (m) => ({
                ...m,
                text: `${emptyMsg}，暂时无法生成${periodLabel}。`,
              }));
              markPlanStep(i, 'done');
              continue;
            }

            setConvStatus(convId, 'working', `进行中 · 生成${periodLabel}`);
            const sumToolId = `summarize-period-${i}`;
            const sumStart = Date.now();
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              tools: [
                ...(m.tools ?? []),
                {
                  id: sumToolId,
                  name: 'summarize_period',
                  title: periodTitle,
                  status: 'running',
                },
              ],
            }));

            const sumRes = await generatePeriodSummary({
              reports: useAppStore.getState().reports,
              period,
              settings: buildEffectiveSettings(),
              conversationId: convId,
              signal: controller.signal,
              onStage: (stage) => {
                setConvStatus(convId, 'working', `进行中 · ${stage}`);
              },
              onReasoning: (chunk) => {
                if (!chunk.trim()) return;
                patchMessage(convId, assistantMsgId, (m) => ({
                  ...m,
                  reasoning: {
                    content: chunk,
                    streaming: true,
                    durationSec: Math.max(1, Math.round((Date.now() - sumStart) / 1000)),
                  },
                }));
              },
            });

            useAppStore.getState().addReport(sumRes.report);
            latestReport = sumRes.report;
            const sumGroups = parseReportGroups(sumRes.report.content);
            const sumItemCount = sumGroups.reduce((n, g) => n + g.items.length, 0);
            const sumDur = `${Math.max(1, Math.round(sumRes.durationMs / 1000))}s`;

            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              reasoning: sumRes.reasoning.trim()
                ? {
                    content: sumRes.reasoning,
                    streaming: false,
                    durationSec: Math.max(1, Math.round(sumRes.durationMs / 1000)),
                  }
                : undefined,
              tools: m.tools?.map((t) =>
                t.id === sumToolId
                  ? {
                      ...t,
                      status: 'done',
                      duration: sumDur,
                      paramsJson: JSON.stringify({
                        ...period,
                        weeks: sumRes.sourceReports.length,
                        compressedByMonth: sumRes.compressedByMonth,
                      }),
                      resultJson: JSON.stringify({
                        chars: sumRes.report.content.length,
                        items: sumItemCount,
                        projects: sumRes.report.projects?.length ?? 0,
                      }),
                    }
                  : t,
              ),
              reportCard: {
                reportId: sumRes.report.id,
                rangeLabel: periodTitle,
                itemCount: sumItemCount,
              },
              suggestions: ['同步到 Notion', '查看最近的历史周报'],
            }));

            useAppStore.getState().updateConversation(convId, (c) => ({
              ...c,
              reportId: sumRes.report.id,
              draftReportContent: sumRes.report.content,
            }));
            onReportGeneratedRef.current?.(sumRes.report.id, convId);
            markPlanStep(i, 'done');
          } else if (step.action === 'sync_notion') {
            setConvStatus(convId, 'working', '进行中 · 同步 Notion');
            if (!latestReport) throw new Error('当前对话还没有可同步的周报，请先生成周报');
            const curSettings = useAppStore.getState().settings;
            const t0 = Date.now();
            await syncReportToNotion(latestReport, curSettings);
            useAppStore.getState().updateReport(latestReport.id, { notionSynced: true });
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              tools: [
                ...(m.tools ?? []),
                {
                  id: `notion-${i}`,
                  name: 'sync_notion',
                  title: '已同步到 Notion',
                  status: 'done',
                  duration: `${((Date.now() - t0) / 1000).toFixed(1)}s`,
                },
              ],
            }));
            toast.success('已同步到 Notion');
            markPlanStep(i, 'done');
          } else if (step.action === 'fill_dingtalk') {
            setConvStatus(convId, 'waiting', '等待确认 · 填写钉钉周报');
            if (!isTauriDesktop()) {
              throw new Error(DESKTOP_ONLY_ERROR);
            }
            const curState = useAppStore.getState();
            const isWeeklyReport = (r: Report | undefined): r is Report =>
              Boolean(r && (!r.kind || r.kind === 'weekly'));
            // 优先选本轮显式指定的 report_id -> 本轮刚 query_reports 查到的真实周报（排除月度/年度总结！）-> 当前对话周报 -> 最新一份周报
            const queriedWeekly = queriedReportsList.find((r) => isWeeklyReport(r));
            const targetReport =
              (step.report_id ? curState.reports.find((r) => r.id === step.report_id) : undefined) ??
              queriedWeekly ??
              (isWeeklyReport(latestReport) ? latestReport : undefined) ??
              curState.reports.find((r) => isWeeklyReport(r)) ??
              latestReport ??
              curState.reports[0];
            if (!targetReport) {
              throw new Error('没有找到可填写的周报，请先生成周报后再填到钉钉');
            }
            const rangeLabel = `${targetReport.dateRange.start} 至 ${targetReport.dateRange.end}`;
            const itemCount = parseReportGroups(targetReport.content).reduce((n, g) => n + g.items.length, 0);
            const confirmed = requestDingTalkConfirmRef.current
              ? await requestDingTalkConfirmRef.current({ reportId: targetReport.id, rangeLabel, itemCount })
              : true;
            if (!confirmed) {
              patchMessage(convId, assistantMsgId, (m) => ({
                ...m,
                text: `${m.text ? `${m.text}\n\n` : ''}已取消自动填写钉钉周报。`,
              }));
              markPlanStep(i, 'done');
              continue;
            }
            setConvStatus(convId, 'working', '进行中 · 填写钉钉周报');
            const prefix = `dingtalk-${i}`;
            const fillResult = await runDingTalkFill({
              reportContent: targetReport.content,
              settings: curState.settings,
              signal: controller.signal,
              onProgress: (fillSteps) => {
                const active = fillSteps.find((s) => s.status === 'running');
                if (active) {
                  setConvStatus(convId, 'working', `钉钉填表 · ${active.title}`);
                }
                const mapped = mapFillStepsToTools(prefix, fillSteps);
                patchMessage(convId, assistantMsgId, (m) => {
                  const kept = (m.tools ?? []).filter((t) => !t.id.startsWith(`${prefix}-`));
                  return { ...m, tools: [...kept, ...mapped] };
                });
              },
            });
            const t = fillResult.timings;
            const timingLine = `总耗时 ${(t.totalMs / 1000).toFixed(1)}s（感知 ${(t.screenshotMs / 1000).toFixed(1)}s · 模型 ${(t.modelMs / 1000).toFixed(1)}s · 操作 ${(t.actionMs / 1000).toFixed(1)}s · 等待 ${(t.waitMs / 1000).toFixed(1)}s，推理 ${t.visionCalls} 轮）`;
            if (!fillResult.ok) {
              if (fillResult.aborted) {
                patchMessage(convId, assistantMsgId, (m) => ({
                  ...m,
                  text: `${m.text ? `${m.text}\n\n` : ''}${fillResult.error}\n\n${timingLine}`,
                }));
                markPlanStep(i, 'failed');
                setConvStatus(convId, 'done', '已取消');
                return;
              }
              patchMessage(convId, assistantMsgId, (m) => ({
                ...m,
                text: `${m.text ? `${m.text}\n\n` : ''}自动填写钉钉周报在「${fillResult.failedStep}」失败：${fillResult.error}\n\n${timingLine}`,
                stackTraces: [
                  ...(m.stackTraces ?? []),
                  {
                    title: `钉钉填表失败：${fillResult.failedStep ?? '未知步骤'}`,
                    subtitle: fillResult.error,
                    frames: [fillResult.error ?? '未知错误', timingLine, '请手动完成剩余部分'],
                  },
                ],
              }));
              markPlanStep(i, 'failed');
              setConvStatus(convId, 'error', '失败');
              toast.error('钉钉周报填写未完成', { description: fillResult.error });
              return;
            }
            const bottomDesc =
              fillResult.filledBottomFields.length > 0
                ? `底部字段已填：${fillResult.filledBottomFields.join('、')}`
                : '底部字段保持空模板默认';
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              text: [
                m.text ? `${m.text}\n` : '',
                `已将周报（${rangeLabel}）自动填入钉钉「研发四组周报」草稿，共填入 **${fillResult.filledWorkItemCount} 条**工作内容（进度 100%），${bottomDesc}。`,
                '',
                `${timingLine}。`,
                '',
                '**已停留在草稿状态，未点击提交，请核对无误后手动提交。**',
              ]
                .filter((line, idx) => idx > 0 || line !== '')
                .join('\n'),
            }));
            toast.success('钉钉周报草稿已填好', { description: '未点击提交，请核对后手动提交' });
            markPlanStep(i, 'done');
          } else if (step.action === 'answer') {
            setConvStatus(convId, 'working', '正在回答');
            const answerStart = Date.now();
            const ansThrottle = createStreamThrottle(80);
            const onStreamAnswer = (chunk: string) => {
              ansThrottle.schedule(() => {
                patchMessage(convId, assistantMsgId, (m) => ({ ...m, text: chunk }));
              });
            };
            const onReasoningAnswer = (chunk: string) => {
              if (!chunk.trim()) return;
              ansThrottle.schedule(() => {
                patchMessage(convId, assistantMsgId, (m) => ({
                  ...m,
                  reasoning: {
                    content: chunk,
                    streaming: true,
                    durationSec: Math.max(1, Math.round((Date.now() - answerStart) / 1000)),
                  },
                }));
              });
            };
            let answerText: string;
            try {
              if (queriedReportsInThisTurn) {
                answerText = await requestReportsSummaryAnswer(
                  buildEffectiveSettings(),
                  effectiveInstruction,
                  queriedReportsList,
                  controller.signal,
                  onStreamAnswer,
                  onReasoningAnswer,
                );
              } else if (fetchedCommitsInThisTurn) {
                answerText = await requestCommitsAnswer(
                  buildEffectiveSettings(),
                  effectiveInstruction,
                  fetchedCommits,
                  controller.signal,
                  onStreamAnswer,
                  onReasoningAnswer,
                );
              } else {
                answerText = step.text;
              }
            } finally {
              ansThrottle.flush();
            }
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              text: answerText,
              reasoning: m.reasoning ? { ...m.reasoning, streaming: false } : undefined,
              ...(step.suggestions && step.suggestions.length > 0
                ? { suggestions: step.suggestions }
                : {}),
            }));
            markPlanStep(i, 'done');
          } else if (step.action === 'ask_user') {
            setConvStatus(convId, 'waiting', '等待确认 · 等待你的选择');
            const chosen = await new Promise<string>((resolve) => {
              pendingQuestionsRef.current.set(assistantMsgId, resolve);
              patchMessage(convId, assistantMsgId, (m) => ({
                ...m,
                questionnaire: {
                  id: crypto.randomUUID(),
                  question: step.question,
                  options: step.options,
                },
              }));
            });
            markPlanStep(i, 'done');
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              plan: m.plan ? { ...m.plan, running: false } : undefined,
            }));
            if (controller.signal.aborted) return;
            const chosenOpt = step.options.find((o) => o.label === chosen) ?? { label: chosen };
            const followupPrompt = buildQuestionnaireFollowupInstruction(step.question, chosenOpt);
            const latestContext =
              useAppStore.getState().conversations.find((c) => c.id === convId)?.contextConfig ??
              contextConfig;
            if (runConversationTurnRef.current) {
              await runConversationTurnRef.current(
                convId,
                chosenOpt.label,
                [],
                latestContext,
                followupPrompt,
              );
            }
            return;
          }
        }

        patchMessage(convId, assistantMsgId, (m) => ({
          ...m,
          plan: m.plan ? { ...m.plan, running: false } : undefined,
        }));
        setConvStatus(convId, 'done', '完成');
      } catch (error: any) {
        if (error?.name === 'AbortError') {
          patchMessage(convId, assistantMsgId, (m) => ({
            ...m,
            reasoning: m.reasoning?.content.trim()
              ? { ...m.reasoning, streaming: false }
              : undefined,
            tools: m.tools?.map((t) => (t.status === 'running' ? { ...t, status: 'failed' } : t)),
            plan: m.plan ? { ...m.plan, running: false } : undefined,
            text: `${m.text ? `${m.text}\n\n` : ''}已取消本次执行。`,
          }));
          setConvStatus(convId, 'done', '已取消');
          return;
        }

        const errMsg = error instanceof Error ? error.message : String(error);
        const frames =
          error instanceof PlanValidationError
            ? error.frames
            : [errMsg, ...(error?.stack ? String(error.stack).split('\n').slice(1, 5).map((s) => s.trim()) : [])];

        patchMessage(convId, assistantMsgId, (m) => ({
          ...m,
          reasoning: m.reasoning?.content.trim()
            ? { ...m.reasoning, streaming: false }
            : undefined,
          tools: m.tools?.map((t) => (t.status === 'running' ? { ...t, status: 'failed' } : t)),
          plan: m.plan
            ? {
                ...m.plan,
                running: false,
                steps: m.plan.steps.map((s) => (s.status === 'running' ? { ...s, status: 'failed' } : s)),
              }
            : undefined,
          stackTraces: [
            ...(m.stackTraces ?? []),
            {
              title: error instanceof PlanValidationError ? '执行计划校验失败' : '执行出错',
              subtitle: errMsg,
              frames,
            },
          ],
        }));
        setConvStatus(convId, 'error', '失败');
        toast.error('Agent 执行失败', { description: errMsg });
      } finally {
        if (activeRunIdRef.current === runToken) {
          abortRef.current = null;
          activeRunIdRef.current = null;
          activeConvIdRef.current = null;
        }
      }
    },
    [patchMessage, setConvStatus],
  );

  runConversationTurnRef.current = runConversationTurn;

  // 在周报卡片点击「填到钉钉」时直接启动确认 + 填写流程（无需再走一轮规划模型）
  const runFillDingTalkForReport = useCallback(
    async (convId: string, reportId: string) => {
      if (!isTauriDesktop()) {
        toast.error('无法自动填写钉钉周报', { description: DESKTOP_ONLY_ERROR });
        return;
      }
      const state = useAppStore.getState();
      const targetReport = state.reports.find((r) => r.id === reportId);
      if (!targetReport) {
        toast.error('找不到对应周报');
        return;
      }
      const rangeLabel = `${targetReport.dateRange.start} 至 ${targetReport.dateRange.end}`;
      const itemCount = parseReportGroups(targetReport.content).reduce(
        (n, g) => n + g.items.length,
        0,
      );
      const confirmed = requestDingTalkConfirmRef.current
        ? await requestDingTalkConfirmRef.current({ reportId: targetReport.id, rangeLabel, itemCount })
        : true;
      if (!confirmed) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const runToken = crypto.randomUUID();
      activeRunIdRef.current = runToken;
      activeConvIdRef.current = convId;

      const userMsg: AgentMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        createdAt: Date.now(),
        text: `把周报（${rangeLabel}）填到钉钉`,
      };
      const assistantMsgId = crypto.randomUUID();
      const assistantMsg: AgentMessage = {
        id: assistantMsgId,
        role: 'assistant',
        createdAt: Date.now(),
        tools: [],
      };
      useAppStore.getState().updateConversation(convId, (c) => ({
        ...c,
        updatedAt: Date.now(),
        status: 'working',
        statusText: '进行中 · 填写钉钉周报',
        messages: [...c.messages, userMsg, assistantMsg],
      }));

      const prefix = `dingtalk-direct`;
      try {
        const fillResult = await runDingTalkFill({
          reportContent: targetReport.content,
          settings: useAppStore.getState().settings,
          signal: controller.signal,
          onProgress: (fillSteps) => {
            const active = fillSteps.find((s) => s.status === 'running');
            if (active) {
              setConvStatus(convId, 'working', `钉钉填表 · ${active.title}`);
            }
            const mapped = mapFillStepsToTools(prefix, fillSteps);
            patchMessage(convId, assistantMsgId, (m) => ({ ...m, tools: mapped }));
          },
        });
        const t = fillResult.timings;
        const timingLine = `总耗时 ${(t.totalMs / 1000).toFixed(1)}s（感知 ${(t.screenshotMs / 1000).toFixed(1)}s · 模型 ${(t.modelMs / 1000).toFixed(1)}s · 操作 ${(t.actionMs / 1000).toFixed(1)}s · 等待 ${(t.waitMs / 1000).toFixed(1)}s，推理 ${t.visionCalls} 轮）`;
        if (!fillResult.ok) {
          if (fillResult.aborted) {
            patchMessage(convId, assistantMsgId, (m) => ({
              ...m,
              text: `${fillResult.error}\n\n${timingLine}`,
            }));
            setConvStatus(convId, 'done', '已取消');
            return;
          }
          patchMessage(convId, assistantMsgId, (m) => ({
            ...m,
            text: `自动填写钉钉周报在「${fillResult.failedStep}」失败：${fillResult.error}\n\n${timingLine}`,
            stackTraces: [
              {
                title: `钉钉填表失败：${fillResult.failedStep ?? '未知步骤'}`,
                subtitle: fillResult.error,
                frames: [fillResult.error ?? '未知错误', timingLine, '请手动完成剩余部分'],
              },
            ],
          }));
          setConvStatus(convId, 'error', '失败');
          toast.error('钉钉周报填写未完成', { description: fillResult.error });
          return;
        }
        const bottomDesc =
          fillResult.filledBottomFields.length > 0
            ? `底部字段已填：${fillResult.filledBottomFields.join('、')}`
            : '底部字段保持空模板默认';
        patchMessage(convId, assistantMsgId, (m) => ({
          ...m,
          text: [
            `已将周报（${rangeLabel}）自动填入钉钉「研发四组周报」草稿，共填入 **${fillResult.filledWorkItemCount} 条**工作内容（进度 100%），${bottomDesc}。`,
            '',
            `${timingLine}。`,
            '',
            '**已停留在草稿状态，未点击提交，请核对无误后手动提交。**',
          ].join('\n'),
        }));
        setConvStatus(convId, 'done', '完成');
        toast.success('钉钉周报草稿已填好', { description: '未点击提交，请核对后手动提交' });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        patchMessage(convId, assistantMsgId, (m) => ({
          ...m,
          text: `自动填写钉钉周报出错：${msg}（请手动完成）`,
          stackTraces: [{ title: '钉钉填表出错', subtitle: msg, frames: [msg, '请手动完成'] }],
        }));
        setConvStatus(convId, 'error', '失败');
        toast.error('钉钉周报填写失败', { description: msg });
      } finally {
        if (activeRunIdRef.current === runToken) {
          abortRef.current = null;
          activeRunIdRef.current = null;
          activeConvIdRef.current = null;
        }
      }
    },
    [patchMessage, setConvStatus],
  );

  return {
    runConversationTurn,
    runFillDingTalkForReport,
    stopCurrentExecution,
    stopConversationExecution,
    resolveQuestionnaire,
  };
}
