import type { AgentMessage, AppSettings, CommitLog, Project, Report } from '../../types/index.ts';
import { getActiveProvider } from '../glm.ts';
import { requestModel } from '../model-http.ts';
import { applyCustomBody, buildProviderHeaders, validateProvider } from '../provider-config.ts';
import { buildEndpoint, buildRequestBody, readResponseText } from '../provider-protocol.ts';
import { activeProxy } from '../proxy.ts';
import {
  MAX_REPORT_QUERY_LIMIT,
  validateIsoDate,
  validateIsoDateRange,
} from '../report-query.ts';
import { parseReportGroups } from './citations.ts';

export {
  requestCommitsAnswer,
  requestReportsSummaryAnswer,
  requestRewriteReport,
} from './answers.ts';

// 规划动作白名单（严禁执行白名单外的动作）
export const ALLOWED_PLAN_ACTIONS = [
  'fetch_commits',
  'generate_report',
  'rewrite_report',
  'query_reports',
  'summarize_period',
  'sync_notion',
  'fill_dingtalk',
  'answer',
  'ask_user',
] as const;

export type PlanActionType = (typeof ALLOWED_PLAN_ACTIONS)[number];

export type AgentPlanStep =
  | {
      action: 'fetch_commits';
      title?: string;
      since: string;
      until: string;
      projects?: string[];
    }
  | {
      action: 'generate_report';
      title?: string;
      template_id?: string;
    }
  | {
      action: 'rewrite_report';
      title?: string;
      instruction: string;
    }
  | {
      action: 'query_reports';
      title?: string;
      date?: string;
      since?: string;
      until?: string;
      limit?: number;
    }
  | {
      action: 'summarize_period';
      title?: string;
      period: 'monthly' | 'yearly';
      year: number;
      month?: number;
    }
  | {
      action: 'sync_notion';
      title?: string;
    }
  | {
      action: 'fill_dingtalk';
      title?: string;
      report_id?: string;
    }
  | {
      action: 'answer';
      title?: string;
      text: string;
      suggestions?: string[];
    }
  | {
      action: 'ask_user';
      title?: string;
      question: string;
      options: { label: string; hint?: string }[];
    };

export interface AgentPlan {
  summary: string;
  steps: AgentPlanStep[];
}

export class PlanValidationError extends Error {
  readonly frames: string[];
  readonly rawOutput: string;

  constructor(message: string, frames: string[], rawOutput: string) {
    super(message);
    this.name = 'PlanValidationError';
    this.frames = frames;
    this.rawOutput = rawOutput;
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SUGGESTIONS = 3;
const MAX_SUGGESTION_CHARS = 12;
const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_MSG_CHARS = 400;

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value.trim())) return false;
  const [y, m, d] = value.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// 从模型回复中剥离可选的 ```json ... ``` 代码块壳
function unwrapJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function normalizeSuggestions(raw: unknown, stepIndex: number, fullRaw: string): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    throw new PlanValidationError(
      `第 ${stepIndex + 1} 步 answer 的 suggestions 必须是字符串数组`,
      [`ValidationError: steps[${stepIndex}].suggestions 不是数组`, 'at parseAgentPlan'],
      fullRaw,
    );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > MAX_SUGGESTION_CHARS) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out.length > 0 ? out : undefined;
}

// 严格解析并校验规划 JSON；格式错误或动作不在白名单内时立刻失败并抛出带栈帧的错误
export function parseAgentPlan(raw: string): AgentPlan {
  const cleaned = unwrapJsonFence(raw);
  if (!cleaned) {
    throw new PlanValidationError(
      '模型没有返回规划 JSON',
      ['EmptyPlanError: 模型返回为空', 'at parseAgentPlan · JSON 解析前校验'],
      raw,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new PlanValidationError(
      `规划 JSON 解析失败：${msg}`,
      [
        `SyntaxError: ${msg}`,
        'at JSON.parse(planOutput)',
        `raw: ${cleaned.slice(0, 260)}`,
      ],
      raw,
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PlanValidationError(
      '规划结果必须是包含 steps 数组的 JSON 对象',
      ['TypeError: 顶层结构不是 JSON 对象', 'at parseAgentPlan · 顶层校验'],
      raw,
    );
  }

  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.steps) || obj.steps.length === 0) {
    throw new PlanValidationError(
      '规划结果缺少非空的 steps 动作列表',
      ['ValidationError: steps 必须是非空数组', 'at parseAgentPlan · steps 校验'],
      raw,
    );
  }

  const summary = typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim() : '执行计划';
  const steps: AgentPlanStep[] = [];

  for (let i = 0; i < obj.steps.length; i++) {
    const item = obj.steps[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new PlanValidationError(
        `第 ${i + 1} 步不是有效的动作对象`,
        [`TypeError: steps[${i}] 不是对象`, `at parseAgentPlan · 第 ${i + 1} 步`],
        raw,
      );
    }
    const step = item as Record<string, unknown>;
    const action = step.action;
    if (typeof action !== 'string' || !(ALLOWED_PLAN_ACTIONS as readonly string[]).includes(action)) {
      throw new PlanValidationError(
        `第 ${i + 1} 步包含不在白名单内的动作「${String(action)}」`,
        [
          `WhitelistError: action "${String(action)}" 不在允许列表 [${ALLOWED_PLAN_ACTIONS.join(', ')}] 中`,
          `at parseAgentPlan · steps[${i}].action`,
          '已停止执行，避免猜测未授权操作',
        ],
        raw,
      );
    }

    const title = typeof step.title === 'string' && step.title.trim() ? step.title.trim() : undefined;

    if (action === 'fetch_commits') {
      if (!isValidIsoDate(step.since) || !isValidIsoDate(step.until)) {
        throw new PlanValidationError(
          `第 ${i + 1} 步 fetch_commits 的日期格式无效（需要 YYYY-MM-DD）`,
          [
            `ValidationError: since=${String(step.since)}, until=${String(step.until)}`,
            `at parseAgentPlan · steps[${i}] (fetch_commits)`,
          ],
          raw,
        );
      }
      if (step.since.trim() > step.until.trim()) {
        throw new PlanValidationError(
          `第 ${i + 1} 步 fetch_commits 的起始日期晚于结束日期`,
          [`ValidationError: since(${step.since}) > until(${step.until})`, `at parseAgentPlan · steps[${i}]`],
          raw,
        );
      }
      let projects: string[] | undefined;
      if (step.projects !== undefined) {
        if (!Array.isArray(step.projects) || step.projects.some((p) => typeof p !== 'string' || !p.trim())) {
          throw new PlanValidationError(
            `第 ${i + 1} 步 fetch_commits 的 projects 必须是非空字符串数组`,
            [`ValidationError: steps[${i}].projects 类型无效`, 'at parseAgentPlan'],
            raw,
          );
        }
        projects = step.projects.map((p) => p.trim());
      }
      steps.push({ action: 'fetch_commits', title, since: step.since.trim(), until: step.until.trim(), projects });
    } else if (action === 'generate_report') {
      if (step.template_id !== undefined && (typeof step.template_id !== 'string' || !step.template_id.trim())) {
        throw new PlanValidationError(
          `第 ${i + 1} 步 generate_report 的 template_id 必须是非空字符串`,
          [`ValidationError: steps[${i}].template_id 无效`, 'at parseAgentPlan'],
          raw,
        );
      }
      steps.push({
        action: 'generate_report',
        title,
        template_id: typeof step.template_id === 'string' ? step.template_id.trim() : undefined,
      });
    } else if (action === 'rewrite_report') {
      if (typeof step.instruction !== 'string' || !step.instruction.trim()) {
        throw new PlanValidationError(
          `第 ${i + 1} 步 rewrite_report 缺少非空的 instruction 字段`,
          [`ValidationError: steps[${i}].instruction 不能为空`, 'at parseAgentPlan'],
          raw,
        );
      }
      steps.push({
        action: 'rewrite_report',
        title,
        instruction: step.instruction.trim(),
      });
    } else if (action === 'query_reports') {
      const hasDate = step.date !== undefined && step.date !== null && step.date !== '';
      const hasSince = step.since !== undefined && step.since !== null && step.since !== '';
      const hasUntil = step.until !== undefined && step.until !== null && step.until !== '';
      try {
        if (hasDate && (hasSince || hasUntil)) {
          throw new Error('参数 date 不能与 since 或 until 同时传入');
        }
        let date: string | undefined;
        let since: string | undefined;
        let until: string | undefined;
        if (hasDate) {
          date = validateIsoDate(step.date, 'date');
        } else if (hasSince && hasUntil) {
          const range = validateIsoDateRange({ since: step.since, until: step.until });
          since = range.since;
          until = range.until;
        } else if (hasSince) {
          since = validateIsoDate(step.since, 'since');
        } else if (hasUntil) {
          until = validateIsoDate(step.until, 'until');
        }
        let limit: number | undefined;
        if (step.limit !== undefined && step.limit !== null) {
          if (typeof step.limit !== 'number' || !Number.isInteger(step.limit) || step.limit < 1) {
            throw new Error('参数 limit 必须是正整数');
          }
          limit = Math.min(step.limit, MAX_REPORT_QUERY_LIMIT);
        }
        steps.push({ action: 'query_reports', title, date, since, until, limit });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new PlanValidationError(
          `第 ${i + 1} 步 query_reports 参数无效：${msg}`,
          [`ValidationError: ${msg}`, `at parseAgentPlan · steps[${i}] (query_reports)`],
          raw,
        );
      }
    } else if (action === 'summarize_period') {
      const period = step.period;
      if (period !== 'monthly' && period !== 'yearly') {
        throw new PlanValidationError(
          `第 ${i + 1} 步 summarize_period 的 period 必须是 monthly 或 yearly`,
          [`ValidationError: steps[${i}].period=${String(period)}`, 'at parseAgentPlan'],
          raw,
        );
      }
      const year = step.year;
      if (typeof year !== 'number' || !Number.isInteger(year) || year < 2000 || year > 2100) {
        throw new PlanValidationError(
          `第 ${i + 1} 步 summarize_period 的 year 必须是有效年份整数`,
          [`ValidationError: steps[${i}].year=${String(year)}`, 'at parseAgentPlan'],
          raw,
        );
      }
      if (period === 'monthly') {
        const month = step.month;
        if (typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) {
          throw new PlanValidationError(
            `第 ${i + 1} 步 summarize_period（月度总结）必须提供 1~12 的 month 整数`,
            [`ValidationError: steps[${i}].month=${String(month)}`, 'at parseAgentPlan'],
            raw,
          );
        }
        steps.push({ action: 'summarize_period', title, period: 'monthly', year, month });
      } else {
        steps.push({ action: 'summarize_period', title, period: 'yearly', year });
      }
    } else if (action === 'sync_notion') {
      steps.push({ action: 'sync_notion', title });
    } else if (action === 'fill_dingtalk') {
      if (step.report_id !== undefined && (typeof step.report_id !== 'string' || !step.report_id.trim())) {
        throw new PlanValidationError(
          `第 ${i + 1} 步 fill_dingtalk 的 report_id 必须是非空字符串`,
          [`ValidationError: steps[${i}].report_id 无效`, 'at parseAgentPlan'],
          raw,
        );
      }
      steps.push({
        action: 'fill_dingtalk',
        title,
        report_id: typeof step.report_id === 'string' ? step.report_id.trim() : undefined,
      });
    } else if (action === 'answer') {
      if (typeof step.text !== 'string' || !step.text.trim()) {
        throw new PlanValidationError(
          `第 ${i + 1} 步 answer 缺少非空的 text 字段`,
          [`ValidationError: steps[${i}].text 不能为空`, 'at parseAgentPlan'],
          raw,
        );
      }
      const suggestions = normalizeSuggestions(step.suggestions, i, raw);
      steps.push({ action: 'answer', title, text: step.text.trim(), ...(suggestions ? { suggestions } : {}) });
    } else if (action === 'ask_user') {
      if (typeof step.question !== 'string' || !step.question.trim()) {
        throw new PlanValidationError(
          `第 ${i + 1} 步 ask_user 缺少 question 字段`,
          [`ValidationError: steps[${i}].question 不能为空`, 'at parseAgentPlan'],
          raw,
        );
      }
      if (!Array.isArray(step.options) || step.options.length < 2) {
        throw new PlanValidationError(
          `第 ${i + 1} 步 ask_user 至少需要 2 个选项`,
          [`ValidationError: steps[${i}].options 至少需要 2 项`, 'at parseAgentPlan'],
          raw,
        );
      }
      const options = step.options.map((opt, idx) => {
        if (typeof opt === 'string' && opt.trim()) {
          return { label: opt.trim() };
        }
        if (opt && typeof opt === 'object' && typeof (opt as any).label === 'string' && (opt as any).label.trim()) {
          return {
            label: String((opt as any).label).trim(),
            hint: typeof (opt as any).hint === 'string' ? String((opt as any).hint).trim() : undefined,
          };
        }
        throw new PlanValidationError(
          `第 ${i + 1} 步 ask_user 的第 ${idx + 1} 个选项格式无效`,
          [`ValidationError: steps[${i}].options[${idx}] 格式无效`, 'at parseAgentPlan'],
          raw,
        );
      });
      steps.push({ action: 'ask_user', title, question: step.question.trim(), options });
    }
  }

  return { summary, steps };
}

// 构造规划失败后的重试提示词：附上上次原文与解析错误，要求模型只返回符合白名单的 JSON 对象
export function buildPlannerRetryPrompt(
  originalPrompt: string,
  rawOutput: string,
  errorMessage: string,
): string {
  return [
    originalPrompt,
    '',
    '---',
    '你上一次的返回没有通过严格 JSON 规划校验，请立即修正并重新返回。',
    `解析/校验错误：${errorMessage}`,
    '上一次返回的原文：',
    rawOutput.trim() || '（空）',
    '',
    '严格要求：只返回一个合法的 JSON 对象（包含 summary 和非空 steps 数组，所有 action 必须在上述 9 种白名单内），不要输出任何解释、寒暄或其他无关内容。',
  ].join('\n');
}

// 将问卷原问题与用户选中的选项（label + hint）拼接成下一轮完整规划指令
export function buildQuestionnaireFollowupInstruction(
  question: string,
  option: { label: string; hint?: string },
): string {
  const q = question.trim();
  const label = option.label.trim();
  const hint = option.hint?.trim();
  const choice = hint ? `${label}（${hint}）` : label;
  return q ? `针对问题「${q}」，用户选择了：${choice}` : choice;
}

// 为规划步骤生成默认中文标题
export function defaultStepTitle(step: AgentPlanStep): string {
  switch (step.action) {
    case 'fetch_commits':
      return `读取 ${step.since.slice(5)} 至 ${step.until.slice(5)} 的提交`;
    case 'generate_report':
      return '按模板生成周报';
    case 'rewrite_report':
      return '改写当前周报';
    case 'query_reports':
      if (step.date) return `查询 ${step.date} 的历史周报`;
      if (step.since && step.until) return `查询 ${step.since.slice(5)} 至 ${step.until.slice(5)} 的历史周报`;
      return '查询历史周报记录';
    case 'summarize_period':
      return step.period === 'monthly'
        ? `生成 ${step.year} 年 ${step.month} 月月度总结`
        : `生成 ${step.year} 年年度总结`;
    case 'sync_notion':
      return '同步周报到 Notion';
    case 'fill_dingtalk':
      return '把周报填到钉钉日志';
    case 'answer':
      return '回复你的消息';
    case 'ask_user':
      return '向你确认细节';
  }
}

// 构造 git log 工具卡片展示的终端输出摘要（优先展示有提交的仓库）
export function buildTerminalLog(
  projects: Project[],
  logs: CommitLog[],
  authorName: string,
  since: string,
): string {
  const byProject = new Map<string, CommitLog[]>();
  for (const log of logs) {
    const list = byProject.get(log.project) ?? [];
    list.push(log);
    byProject.set(log.project, list);
  }
  const activeProjects = projects.filter(
    (proj) => (byProject.get(proj.alias || proj.name)?.length ?? 0) > 0,
  );
  const lines: string[] = [];
  for (const proj of activeProjects.slice(0, 6)) {
    const name = proj.alias || proj.name;
    const list = byProject.get(name) ?? [];
    const authorFlag = authorName ? ` --author=${authorName}` : '';
    lines.push(`$ git -C ${proj.path} log${authorFlag} --since=${since}`);
    for (const c of list.slice(0, 4)) {
      lines.push(`${c.hash.slice(0, 7)} ${c.message}`);
    }
    if (list.length > 4) {
      lines.push(`… 其余 ${list.length - 4} 条`);
    }
  }
  lines.push(`共 ${logs.length} 条提交，${byProject.size} 个项目有提交`);
  return lines.join('\n');
}

// 规则：只有一个 answer 或 ask_user 的回合不生成/不显示计划；
// 只有至少 2 个执行步骤（且包含非纯对话动作）时才展示计划条。
export function shouldShowExecutionPlan(steps: AgentPlanStep[]): boolean {
  if (steps.length < 2) return false;
  return steps.some((s) => s.action !== 'answer' && s.action !== 'ask_user');
}

// 截断超长单条消息：超过 400 字时仅保留开头与摘要说明
export function truncateMessageText(raw: string, maxChars = MAX_HISTORY_MSG_CHARS): string {
  const text = raw.trim();
  if (text.length <= maxChars) return text;
  const head = text.slice(0, 240).trimEnd();
  const headings = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^(#{1,3}\s+|【|\*\*【|\d+\.\s+)/.test(line))
    .slice(0, 4)
    .map((line) => line.replace(/^#{1,3}\s+|\*\*/g, '').slice(0, 24));
  const summaryPart =
    headings.length > 0 ? `；要点：${headings.join(' / ')}` : '';
  return `${head}…（共 ${text.length} 字${summaryPart}）`.slice(0, maxChars);
}

// 仅提取周报的项目标题与条目标题，不把大段正文塞进规划上下文
export function extractReportOutline(markdown: string | undefined): string {
  if (!markdown?.trim()) return '（无正文）';
  const groups = parseReportGroups(markdown);
  if (groups.length > 0) {
    return groups
      .slice(0, 6)
      .map((g) => {
        const titles = g.items
          .slice(0, 6)
          .map((it) => {
            const clean = it.text.replace(/\*\*/g, '').trim();
            const colonIdx = clean.search(/[：:]/);
            const heading = colonIdx > 0 && colonIdx <= 28 ? clean.slice(0, colonIdx) : clean.slice(0, 28);
            return heading.trim();
          })
          .filter(Boolean);
        const suffix = g.items.length > 6 ? ` 等共 ${g.items.length} 条` : '';
        return `【${g.name}】${titles.join('、')}${suffix}`;
      })
      .join('；');
  }
  const fallbackHeadings = markdown
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^(#{1,3}\s+|[-*]\s+|\d+\.\s+)/.test(l))
    .slice(0, 6)
    .map((l) => l.replace(/^(#{1,3}\s+|[-*]\s+|\d+\.\s+)|\*\*/g, '').slice(0, 32));
  return fallbackHeadings.length > 0 ? fallbackHeadings.join('、') : markdown.trim().slice(0, 120);
}

const PLAN_STEP_STATUS_LABEL: Record<string, string> = {
  done: '完成',
  running: '进行中',
  failed: '失败',
  pending: '待执行',
};

// 提取最近 N 轮对话摘要，控制单条长度、计划卡片仅留步骤标题与状态、周报仅留标题与条目标题
export function formatConversationHistory(
  messages: AgentMessage[] | undefined,
  reportsById?: Map<string, Report>,
  maxTurns = MAX_HISTORY_TURNS,
): string {
  if (!messages || messages.length === 0) return '';

  // 按 user 消息切分轮次，取最近 maxTurns 轮
  const turns: AgentMessage[][] = [];
  for (const msg of messages) {
    if (msg.role === 'user' || turns.length === 0) {
      turns.push([msg]);
    } else {
      turns[turns.length - 1].push(msg);
    }
  }
  const recent = turns.slice(-maxTurns).flat();
  const lines: string[] = [];

  for (const msg of recent) {
    if (msg.role === 'user') {
      const attHint = msg.attachments?.length
        ? `（附件：${msg.attachments.map((a) => a.name).join('、')}）`
        : '';
      const body = msg.text ? truncateMessageText(msg.text) : '';
      if (body || attHint) lines.push(`- 用户：${body}${attHint}`);
      continue;
    }

    const parts: string[] = [];
    if (msg.plan && msg.plan.steps.length > 0) {
      const stepsSummary = msg.plan.steps
        .map((s) => `[${PLAN_STEP_STATUS_LABEL[s.status] ?? s.status}] ${s.label}`)
        .join(' → ');
      parts.push(`计划：${stepsSummary}`);
    }
    if (msg.reportCard) {
      const rep = reportsById?.get(msg.reportCard.reportId);
      const outline = extractReportOutline(rep?.content);
      parts.push(`已生成周报（${msg.reportCard.rangeLabel}）：${outline}`);
    }
    if (msg.queriedReports) {
      const itemsText = msg.queriedReports.items
        .slice(0, 5)
        .map((it) => `${it.dateStart}至${it.dateEnd}（${it.templateName}，${it.itemCount}条）`)
        .join('、');
      parts.push(
        itemsText
          ? `已查到 ${msg.queriedReports.items.length} 份历史周报：${itemsText}`
          : `历史周报查询结果为空`,
      );
    }
    if (msg.questionnaire) {
      const answerPart =
        msg.questionnaire.resolved && msg.questionnaire.selected
          ? `用户已选「${msg.questionnaire.selected}」`
          : '等待选择';
      parts.push(`问卷「${msg.questionnaire.question}」→ ${answerPart}`);
    }
    if (msg.text?.trim()) {
      parts.push(truncateMessageText(msg.text));
    }
    if (parts.length > 0) {
      lines.push(`- 助手：${parts.join(' | ')}`);
    }
  }

  return lines.join('\n');
}

export interface PlannerCurrentReportSummary {
  id: string;
  templateName: string;
  dateStart: string;
  dateEnd: string;
  outline: string;
}

export interface PlannerSavedReportSummary {
  id: string;
  templateName: string;
  dateStart: string;
  dateEnd: string;
  itemCount: number;
}

export interface PlannerContext {
  userInput: string;
  todayIso: string;
  defaultSince: string;
  defaultUntil: string;
  authorName: string;
  templateId: string;
  availableTemplates: { id: string; name: string }[];
  enabledProjects: Project[];
  hasCurrentReport: boolean;
  currentReport?: PlannerCurrentReportSummary;
  savedWeeklyReports?: PlannerSavedReportSummary[];
  recentMessages?: AgentMessage[];
  reportsById?: Map<string, Report>;
  existingCommits?: CommitLog[];
  attachmentNames?: string[];
}

function formatWeekReferenceHint(todayIso: string): string {
  if (!isValidIsoDate(todayIso)) return '';
  const [y, m, d] = todayIso.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  const fmt = (deltaDays: number) => {
    const t = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
  };
  return `（${weekdays[dow]}；本周工作日：${fmt(offsetToMon)} 至 ${fmt(offsetToMon + 4)}；上周工作日：${fmt(offsetToMon - 7)} 至 ${fmt(offsetToMon - 3)}）`;
}

export function buildPlannerPrompt(ctx: PlannerContext): string {
  const projList = ctx.enabledProjects
    .map((p) => (p.alias && p.alias !== p.name ? `${p.alias}（${p.name}）` : p.name))
    .join('、');
  const defaultTemplate = ctx.availableTemplates.find((t) => t.id === ctx.templateId);
  const defaultTemplateDisplay = defaultTemplate
    ? `${defaultTemplate.name}（${defaultTemplate.id}）`
    : ctx.templateId;
  const tplList = ctx.availableTemplates.map((t) => `${t.name}（${t.id}）`).join('、');

  let commitsOverview = '当前对话尚未读取提交记录。';
  if (ctx.existingCommits && ctx.existingCommits.length > 0) {
    const byProject = new Map<string, number>();
    for (const c of ctx.existingCommits) {
      byProject.set(c.project, (byProject.get(c.project) ?? 0) + 1);
    }
    const breakdown = Array.from(byProject.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => `${name} ${count} 条`)
      .join('、');
    commitsOverview = `当前对话已读取 ${ctx.existingCommits.length} 条提交（${breakdown}）。`;
  }

  const currentReportLine = ctx.currentReport
    ? `已生成（ID: ${ctx.currentReport.id}，模板：${ctx.currentReport.templateName}，日期范围：${ctx.currentReport.dateStart} 至 ${ctx.currentReport.dateEnd}，大纲：${ctx.currentReport.outline}）`
    : ctx.hasCurrentReport
      ? '是'
      : '否';

  const savedReportsLine =
    ctx.savedWeeklyReports && ctx.savedWeeklyReports.length > 0
      ? ctx.savedWeeklyReports
          .map((r) => `${r.dateStart}至${r.dateEnd}（ID: ${r.id}，${r.templateName}，${r.itemCount}条）`)
          .join('；')
      : '无';

  const historyText = formatConversationHistory(ctx.recentMessages, ctx.reportsById);
  const historySection = historyText
    ? `\n最近对话记录（按时间顺序，最多 6 轮）：\n${historyText}\n`
    : '';

  return `你是「AI 周报助手」，负责帮用户读取提交记录、生成或改写周报、查询历史周报、同步 Notion 和把周报自动填到钉钉草稿。请结合对话记录与用户最新消息，只返回一个合法的 JSON 对象，不要输出任何额外解释或前后缀。

可用动作白名单（只能使用以下 9 种 action）：
1. { "action": "fetch_commits", "title": "中文步骤名", "since": "YYYY-MM-DD", "until": "YYYY-MM-DD", "projects": ["可选项目名或别名"] }
   - 读取 Git 提交记录。projects 省略表示读取全部启用项目。仅在需要基于提交生成周报或统计提交时使用；查看历史周报或生成月度/年度总结绝对不要用 fetch_commits。
2. { "action": "generate_report", "title": "中文步骤名", "template_id": "可选模板ID" }
   - 根据已读取的提交记录生成周报并保存。template_id 使用可用模板括号里的 ID（省略则用当前默认模板）。如果用户要求生成周报且当前对话尚未读取该周期的提交，先安排 fetch_commits 再安排 generate_report；若当前对话已读取对应提交且用户只是换模板重新生成，可直接安排 generate_report。
3. { "action": "rewrite_report", "title": "中文步骤名", "instruction": "具体改写要求" }
   - 在当前对话已生成的周报基础上按用户要求改写并保存为新版本。当当前对话已有周报，且用户说「再改短一点」「精简一下」「换成逐条写」「突出重点」「继续」等修改要求时，优先直接安排 rewrite_report（或改换模板时安排 generate_report），不要弹出无关问卷。
4. { "action": "query_reports", "title": "中文步骤名", "date": "YYYY-MM-DD", "since": "YYYY-MM-DD", "until": "YYYY-MM-DD", "limit": 10 }
   - 查询本地已保存的历史周报记录（不要读取 Git 提交）。date 与 since/until 互斥；用户说「近半个月」「最近两周」等相对时间时，结合今天日期换算为 since/until（例如近半个月为今天往前推 14 天至今天）。只查看记录时只安排 query_reports；若用户还要求「对比」某些历史周报，则在 query_reports 之后再加一个 answer 步骤。
5. { "action": "summarize_period", "title": "中文步骤名", "period": "monthly" | "yearly", "year": 2026, "month": 12 }
   - 基于本地已保存的周报直接生成月度总结或年度总结并保存到历史记录（不要用 fetch_commits，也不需要先 query_reports）。period 为 "monthly" 时必须传 1~12 的 month 整数；period 为 "yearly" 时省略 month。当用户说「生成 11 月月度总结」「做个今年的年度总结」「总结一下这个月」「帮我写 12 月总结」「年度总结」时，直接安排 summarize_period。
6. { "action": "sync_notion", "title": "中文步骤名" }
   - 将当前周报同步到 Notion。
7. { "action": "fill_dingtalk", "title": "中文步骤名", "report_id": "可选周报ID" }
   - 自动清除旧草稿得到空模板并将当前周报（或指定周报）填入钉钉桌面端「研发四组周报」草稿，绝不点击提交。
   - 当用户说「把这份周报填到钉钉」「填写本周的周报」「清除上周的钉钉周报，填写本周的周报」（未明确要求重新读取 Git 生成新周报）时：若当前对话已有目标周期周报则直接安排 fill_dingtalk；若当前对话没有，但「本地已保存的近期周报」里已有目标周期（如本周工作日）的周报，直接安排 fill_dingtalk 并传入该周报的 report_id（不要重复跑 fetch_commits + generate_report）。只有本地还没有该周期周报、或用户明确说「重新生成并填到钉钉」时才先 fetch_commits + generate_report。
8. { "action": "answer", "title": "中文步骤名", "text": "自然简短的中文回复", "suggestions": ["简短建议1", "简短建议2"] }
   - 以「AI 周报助手」身份简短、自然地回复用户。不要自称规划器，不要主动报出当前周期、作者、项目数量或模板 ID 等内部参数（除非用户明确问起）。
   - 向用户提及模板时只能使用中文名，不要露出英文模板 ID。
   - 寒暄或打招呼（如「你好」）只需回复一两句。
   - suggestions 为可选数组（2 到 3 个与当前对话直接相关的后续建议，每个不超过 12 个字）；如果不需要建议可省略。
   - 若紧跟在 fetch_commits 或 query_reports 之后用于汇总回答，执行器会自动基于读取结果流式生成最终回复，text 写一句简短占位说明即可。
9. { "action": "ask_user", "title": "中文步骤名", "question": "要向用户确认的问题", "options": [{"label": "选项1", "hint": "简短说明"}, {"label": "选项2"}] }
   - 仅当结合历史对话后仍存在明显歧义无法直接执行时使用；选项中提及模板时只写中文名。

当前参考信息（供规划内部参考，用户没问时不要在回复里主动报出）：
- 今天日期：${ctx.todayIso}${formatWeekReferenceHint(ctx.todayIso)}
- 默认周期：${ctx.defaultSince} 至 ${ctx.defaultUntil}
- 默认作者筛选：${ctx.authorName || '全部作者'}
- 默认模板：${defaultTemplateDisplay}
- 可用模板列表（给用户看时只用中文名，传 template_id 时用括号内 ID）：${tplList}
- 已启用项目（${ctx.enabledProjects.length} 个）：${projList || '无'}
- 当前对话周报：${currentReportLine}
- 本地已保存的近期周报：${savedReportsLine}
- 附带文件：${ctx.attachmentNames?.length ? ctx.attachmentNames.join('、') : '无'}
- ${commitsOverview}${historySection}
返回格式（严格 JSON 对象）：
{
  "summary": "一句话概括本次计划",
  "steps": [ ... ]
}

用户最新消息：
${ctx.userInput}`;
}

// 调用当前配置的任意协议模型生成规划 JSON（校验失败时自动重试 1 次，首次错误通过回调暴露给对话）
export async function requestAgentPlan(
  settings: AppSettings,
  ctx: PlannerContext,
  signal?: AbortSignal,
  onFirstValidationError?: (firstError: PlanValidationError) => void,
): Promise<{ plan: AgentPlan; raw: string; promptChars: number; retried: boolean }> {
  const provider = getActiveProvider(settings);
  if (!provider) {
    throw new Error('未配置任何模型提供商，请先在设置页添加');
  }
  const prompt = buildPlannerPrompt(ctx);
  if (provider.apiKey === 'MOCK') {
    const mockRaw = JSON.stringify({
      summary: '读取提交并生成周报',
      steps: [
        { action: 'fetch_commits', title: '读取本周提交', since: ctx.defaultSince, until: ctx.defaultUntil },
        { action: 'generate_report', title: '按当前模板生成周报', template_id: ctx.templateId },
      ],
    });
    const plan = parseAgentPlan(mockRaw);
    return { plan, raw: mockRaw, promptChars: prompt.length, retried: false };
  }

  validateProvider(provider);
  const endpoint = buildEndpoint(provider, false);
  const proxy = activeProxy(settings);

  const sendOnce = async (currentPrompt: string): Promise<string> => {
    const baseBody = buildRequestBody(
      provider.protocol,
      provider.model,
      currentPrompt,
      false,
      2048,
      provider.disableThinking,
    );
    // OpenAI 协议显式声明 json_object；若供应商返回 HTTP 400 直接报错，不静默去参数重发
    if (provider.protocol === 'openai') {
      baseBody.response_format = { type: 'json_object' };
    }
    const body = applyCustomBody(provider, baseBody);
    const timeoutCtrl = new AbortController();
    const onParentAbort = () => timeoutCtrl.abort(signal?.reason);
    if (signal?.aborted) {
      timeoutCtrl.abort(signal.reason);
    } else {
      signal?.addEventListener('abort', onParentAbort, { once: true });
    }
    const timer = setTimeout(() => {
      timeoutCtrl.abort(new Error('规划请求超时（超过 60 秒未返回），请检查模型响应速度或网络后重试'));
    }, 60_000);
    let response: Response;
    try {
      response = await requestModel(
        endpoint,
        provider.apiKey,
        body,
        timeoutCtrl.signal,
        buildProviderHeaders(provider, crypto.randomUUID()),
        'POST',
        proxy,
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(
        `规划请求失败（${provider.name} HTTP ${response.status}）：${errBody.slice(0, 300) || response.statusText}`,
      );
    }
    const json = await response.json();
    return readResponseText(provider.protocol, json);
  };

  const firstRaw = await sendOnce(prompt);
  try {
    const plan = parseAgentPlan(firstRaw);
    return { plan, raw: firstRaw, promptChars: prompt.length, retried: false };
  } catch (firstErr) {
    if (!(firstErr instanceof PlanValidationError)) {
      throw firstErr;
    }
    onFirstValidationError?.(firstErr);
    const retryPrompt = buildPlannerRetryPrompt(prompt, firstErr.rawOutput, firstErr.message);
    const retryRaw = await sendOnce(retryPrompt);
    const retryPlan = parseAgentPlan(retryRaw);
    return { plan: retryPlan, raw: retryRaw, promptChars: retryPrompt.length, retried: true };
  }
}
