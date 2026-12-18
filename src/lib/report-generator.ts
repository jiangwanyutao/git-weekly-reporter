import type { AppSettings, CommitLog, Project, Report } from '../types/index.ts';
import {
  aggregateCommits,
  findJargon,
  formatForPrompt,
  reportShape,
  sanitizeReport,
  withReportHeader,
  type AggregateResult,
} from './commits.ts';
import { getProjectContext } from './git.ts';
import { generateWeeklyReport, getActiveProvider, polishReport } from './glm.ts';
import { syncReportToNotion } from './notion.ts';
import { validateProvider } from './provider-config.ts';
import { completeWorkSections } from './report-format.ts';
import { matchReportCitations } from './agent/citations.ts';
import {
  COMPLETED_WORK_TEMPLATE_ID,
  CUSTOM_TEMPLATE_ID,
  findAnyTemplate,
  isUserTemplateId,
  resolvePromptTemplate,
} from '../store/prompt-templates.ts';

export type GenerationStepId = 'context' | 'aggregate' | 'generation' | 'polish' | 'cleanup';
export type GenerationStepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

export interface GenerationStepEvent {
  id: GenerationStepId;
  status: GenerationStepStatus;
  details?: string;
}

export interface RunReportPipelineInput {
  settings: AppSettings;
  enabledProjects: Project[];
  selectedLogs: CommitLog[];
  rangeStart: string;
  rangeEnd: string;
  templateIdOverride?: string;
  conversationId?: string;
  addReport: (report: Report) => void;
  signal?: AbortSignal;
  onStep?: (event: GenerationStepEvent) => void;
  onStream?: (content: string) => void;
  onReasoning?: (reasoning: string) => void;
}

export interface RunReportPipelineOutput {
  report: Report;
  aggregated: AggregateResult;
  activeProjects: Project[];
  reasoning: string;
  polishStatus: 'skipped' | 'completed' | 'failed';
  removedChars: number;
  generationDurationMs: number;
  notionSynced: boolean;
  notionError?: string;
  templateName: string;
}

// 经典模式与 Agent 模式共用的完整周报生成流水线（读取背景 -> 清洗归并 -> 流式生成 -> 兜底清洗 -> 技术词润色 -> 保存历史 -> 可选自动同步 Notion）
export async function runReportGenerationPipeline(
  input: RunReportPipelineInput,
): Promise<RunReportPipelineOutput> {
  const {
    settings,
    enabledProjects,
    selectedLogs,
    rangeStart,
    rangeEnd,
    templateIdOverride,
    conversationId,
    addReport,
    signal,
    onStep,
    onStream,
    onReasoning,
  } = input;

  if (selectedLogs.length === 0) {
    throw new Error('当前没有可用于生成周报的 Git 提交记录');
  }

  const activeProvider = getActiveProvider(settings);
  if (!activeProvider) {
    throw new Error('请先添加模型供应商');
  }
  if (activeProvider.apiKey !== 'MOCK') {
    validateProvider(activeProvider);
  }

  // 解析本次生成使用的提示词模板（支持 Agent 模式按对话覆盖）
  let effectiveSettings = settings;
  let templateName = '自定义模板';
  if (templateIdOverride) {
    const found = findAnyTemplate(templateIdOverride, settings.customTemplates);
    if (found) {
      effectiveSettings = {
        ...settings,
        promptTemplateId: found.id,
        promptTemplate: found.content,
      };
      templateName = found.name;
    } else if (templateIdOverride !== CUSTOM_TEMPLATE_ID) {
      throw new Error(`找不到 ID 为「${templateIdOverride}」的提示词模板`);
    }
  } else {
    const resolved = resolvePromptTemplate(settings);
    const found = findAnyTemplate(resolved.promptTemplateId, settings.customTemplates);
    templateName = found?.name ?? '自定义';
  }

  const activeProviderLabel = `${activeProvider.name} (${activeProvider.model})`;
  const sessionId = crypto.randomUUID();

  // 步骤 1：读取项目背景（仅本次提交涉及的启用项目）
  const activeProjectNames = new Set(selectedLogs.map((l) => l.project));
  const activeProjects = enabledProjects.filter((p) => activeProjectNames.has(p.alias || p.name));
  onStep?.({ id: 'context', status: 'running', details: `正在分析 ${activeProjects.length} 个项目` });

  let projectContext = '';
  try {
    const contexts = await Promise.all(activeProjects.map((p) => getProjectContext(p)));
    projectContext = contexts.join('\n');
    onStep?.({ id: 'context', status: 'completed', details: `已读取 ${activeProjects.length} 个项目的背景资料` });
  } catch (e) {
    console.warn('Failed to fetch project context', e);
    onStep?.({ id: 'context', status: 'failed', details: '读取项目背景失败，继续生成' });
  }

  // 步骤 2：清洗并按项目/模块归并（确定性处理）
  onStep?.({ id: 'aggregate', status: 'running', details: `正在处理 ${selectedLogs.length} 条提交` });
  const aggregated = aggregateCommits(selectedLogs);
  const commitsText = formatForPrompt(aggregated);
  const keptItems = aggregated.groups.reduce((n, g) => n + g.items.length, 0);
  onStep?.({
    id: 'aggregate',
    status: 'completed',
    details:
      `${aggregated.totalInput} 条提交 → ${aggregated.groups.length} 个模块组 / ${keptItems} 条待提炼` +
      `（过滤噪音 ${aggregated.droppedNoise} 条，重复合并 ${aggregated.deduped} 条` +
      (aggregated.truncated > 0 ? `，超出上限省略 ${aggregated.truncated} 条` : '') +
      '）',
  });
  if (keptItems === 0) {
    throw new Error('所选提交经过滤后没有可用内容（可能全部是合并、版本号或临时提交）');
  }

  // 步骤 3：调用模型生成
  onStep?.({ id: 'generation', status: 'running', details: `${activeProviderLabel} 流式输出中` });
  let latestReasoning = '';
  const genStart = Date.now();
  const rawReport = await generateWeeklyReport(
    effectiveSettings,
    resolvePromptTemplate(effectiveSettings).promptTemplate,
    commitsText,
    projectContext,
    (chunk) => onStream?.(chunk),
    (chunk) => {
      latestReasoning = chunk;
      onReasoning?.(chunk);
    },
    signal,
    sessionId,
  );
  const generationDurationMs = Date.now() - genStart;
  onStep?.({ id: 'generation', status: 'completed', details: `已生成 ${rawReport.length} 字` });

  // 步骤 4：兜底清洗；仍有技术词才二次润色，干净时跳过
  const customTemplate =
    effectiveSettings.promptTemplateId === CUSTOM_TEMPLATE_ID ||
    effectiveSettings.promptTemplateId === COMPLETED_WORK_TEMPLATE_ID ||
    isUserTemplateId(effectiveSettings.promptTemplateId);
  const sanitized = sanitizeReport(rawReport);
  let cleaned = reportShape(sanitized) === reportShape(rawReport) ? sanitized : rawReport;
  const removedChars = rawReport.length - cleaned.length;

  let polishStatus: 'skipped' | 'completed' | 'failed' = 'skipped';
  const jargon = findJargon(cleaned);
  if (jargon.length === 0) {
    onStep?.({ id: 'polish', status: 'skipped', details: '未发现残留技术词，跳过润色' });
  } else {
    onStep?.({
      id: 'polish',
      status: 'running',
      details: `发现 ${jargon.length} 处读者看不懂的词：${jargon.slice(0, 6).join('、')}${jargon.length > 6 ? ' 等' : ''}`,
    });
    try {
      const polished = await polishReport(effectiveSettings, cleaned, jargon, signal, sessionId);
      const cleanedPolished = sanitizeReport(polished);
      const left = findJargon(cleanedPolished);
      const shapeKept = reportShape(cleanedPolished) === reportShape(cleaned);
      const improved = left.length < jargon.length;
      if (shapeKept && improved) {
        cleaned = cleanedPolished;
        polishStatus = 'completed';
        onStep?.({
          id: 'polish',
          status: 'completed',
          details: `已改写 ${jargon.length - left.length} 处${left.length ? `，仍剩 ${left.length} 处` : '，全部处理完毕'}`,
        });
      } else {
        polishStatus = 'completed';
        onStep?.({
          id: 'polish',
          status: 'completed',
          details: shapeKept ? '润色没有改善，保留原稿' : '润色改动了周报结构，已退回原稿',
        });
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') throw e;
      console.warn('Polish failed, keeping original', e);
      polishStatus = 'failed';
      onStep?.({ id: 'polish', status: 'failed', details: `润色失败，保留原稿：${e?.message || e}` });
    }
  }

  const reportContent =
    effectiveSettings.promptTemplateId === COMPLETED_WORK_TEMPLATE_ID
      ? completeWorkSections(cleaned)
      : customTemplate
        ? cleaned
        : withReportHeader(cleaned, rangeStart, rangeEnd);

  onStep?.({
    id: 'cleanup',
    status: 'completed',
    details: removedChars > 0 ? `清除了 ${removedChars} 个字符的技术标记` : '未发现需要清除的技术标记',
  });
  onStream?.(reportContent);

  if (!reportContent.trim()) {
    throw new Error('模型没有产出有效内容，本次不保存');
  }

  // 确定性 Inline Citation 匹配（只在同一项目内按词语重合度匹配，绝不编造）
  const citations = matchReportCitations(reportContent, selectedLogs);

  const newReport: Report = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    dateRange: { start: rangeStart, end: rangeEnd },
    content: reportContent,
    status: 'generated',
    projects: Array.from(new Set(selectedLogs.map((l) => l.project))),
    branches: Array.from(new Set(selectedLogs.map((l) => l.branch).filter(Boolean) as string[])),
    totalCommits: selectedLogs.length,
    templateName,
    conversationId,
    citations,
    notionSynced: false,
  };
  addReport(newReport);

  let notionSynced = false;
  let notionError: string | undefined;
  if (effectiveSettings.notionAutoSync) {
    try {
      await syncReportToNotion(newReport, effectiveSettings);
      notionSynced = true;
    } catch (syncError: any) {
      notionError = syncError?.message || 'Notion 同步失败';
    }
  }

  return {
    report: { ...newReport, notionSynced },
    aggregated,
    activeProjects,
    reasoning: latestReasoning,
    polishStatus,
    removedChars,
    generationDurationMs,
    notionSynced,
    notionError,
    templateName,
  };
}
