import type { AppSettings, CommitLog, Project, Report } from '../types/index.ts';
import { aggregateCommits, formatForPrompt } from './commits.ts';
import { buildReportUserPrompt } from './glm.ts';
import { filterEnabledProjects } from './projects.ts';
import {
  queryReports,
  validateIsoDate,
  validateIsoDateRange,
} from './report-query.ts';
import {
  CUSTOM_TEMPLATE_ID,
  PROMPT_TEMPLATES,
  resolvePromptTemplate,
  type PromptTemplate,
} from '../store/prompt-templates.ts';

export interface McpToolState {
  projects: Project[];
  settings: AppSettings;
  reports: Report[];
}

export interface McpToolDeps {
  fetchGitLogs: (
    project: Project,
    globalAuthor: string,
    since?: string,
    until?: string,
  ) => Promise<CommitLog[]>;
  getProjectContext: (project: Project) => Promise<string>;
  addReport?: (report: Report) => void;
  clientName?: string;
}

export const validateDateParam = validateIsoDate;
export const validateDateRange = validateIsoDateRange;

function formatAvailableProjects(enabled: Project[]): string {
  if (enabled.length === 0) return '当前没有启用的项目';
  return enabled
    .map((p) => (p.alias && p.alias !== p.name ? `${p.alias} (${p.name})` : p.name))
    .join('、');
}

// 按名称或别名解析启用的项目；未传 projects 时返回全部启用项目
export function resolveTargetProjects(enabled: Project[], rawProjects: unknown): Project[] {
  if (rawProjects === undefined) {
    return enabled;
  }
  if (!Array.isArray(rawProjects)) {
    throw new Error('参数 projects 必须是项目名称或别名组成的字符串数组');
  }
  if (rawProjects.length === 0) {
    return enabled;
  }

  const matched: Project[] = [];
  const seenIds = new Set<string>();
  const missing: string[] = [];

  for (const item of rawProjects) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new Error('参数 projects 中的每一项都必须是非空字符串');
    }
    const needle = item.trim();
    const found = enabled.filter((p) => p.name === needle || p.alias === needle);
    if (found.length === 0) {
      missing.push(needle);
      continue;
    }
    for (const proj of found) {
      if (!seenIds.has(proj.id)) {
        seenIds.add(proj.id);
        matched.push(proj);
      }
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `找不到指定的项目：${missing.join('、')}。当前启用的项目有：${formatAvailableProjects(enabled)}`,
    );
  }
  return matched;
}

interface ResolvedTemplateEntry {
  id: string;
  name: string;
  description: string;
  content: string;
  builtin: boolean;
  active: boolean;
}

function collectAllTemplates(settings: AppSettings): ResolvedTemplateEntry[] {
  const resolved = resolvePromptTemplate(settings);
  const activeId: string = resolved.promptTemplateId;
  const builtins: ResolvedTemplateEntry[] = PROMPT_TEMPLATES.map((t) => ({
    ...t,
    builtin: true,
    active: t.id === activeId,
  }));
  const customs: ResolvedTemplateEntry[] = (settings.customTemplates ?? []).map((t: PromptTemplate) => ({
    ...t,
    builtin: false,
    active: t.id === activeId,
  }));
  const list = [...builtins, ...customs];
  if (activeId === CUSTOM_TEMPLATE_ID) {
    list.push({
      id: CUSTOM_TEMPLATE_ID,
      name: '自定义（已手动修改）',
      description: '当前手动修改的提示词',
      content: settings.promptTemplate,
      builtin: false,
      active: true,
    });
  }
  return list;
}

function resolveTemplateByIdOrActive(
  settings: AppSettings,
  rawTemplateId: unknown,
): ResolvedTemplateEntry {
  const all = collectAllTemplates(settings);
  if (rawTemplateId === undefined) {
    const active = all.find((t) => t.active);
    if (!active) {
      throw new Error('未找到当前在用的提示词模板');
    }
    return active;
  }
  if (typeof rawTemplateId !== 'string' || !rawTemplateId.trim()) {
    throw new Error('参数 template_id 必须是非空字符串');
  }
  const id = rawTemplateId.trim();
  const found = all.find((t) => t.id === id);
  if (!found) {
    throw new Error(
      `找不到 ID 为「${id}」的提示词模板。可用的模板 ID：${all.map((t) => t.id).join('、')}`,
    );
  }
  return found;
}

function serializeReportItem(report: Report, includeContent: boolean): Record<string, unknown> {
  const item: Record<string, unknown> = {
    id: report.id,
    kind: report.kind ?? 'weekly',
    dateRange: report.dateRange,
    createdAt: report.createdAt,
    status: report.status,
    projects: report.projects ?? [],
    totalCommits: report.totalCommits ?? 0,
    ...(report.templateId ? { templateId: report.templateId } : {}),
    ...(report.sourceReportIds?.length ? { sourceReportIds: report.sourceReportIds } : {}),
    source: report.source ?? null,
  };
  if (includeContent) {
    item.content = report.content;
  }
  return item;
}

// 执行 MCP 工具（7 个只读 + save_report 写入历史周报）
export async function executeMcpTool(
  name: string,
  rawArgs: unknown,
  state: McpToolState,
  deps: McpToolDeps,
): Promise<unknown> {
  const args: Record<string, unknown> =
    rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {};
  const enabledProjects = filterEnabledProjects(state.projects);

  switch (name) {
    case 'list_projects': {
      return {
        projects: enabledProjects.map((p) => ({
          name: p.name,
          alias: p.alias || null,
          path: p.path,
          branchMode: p.branchMode ?? 'all',
          branch: p.branchMode === 'specific' ? (p.branch || null) : null,
          authorMode: p.authorMode ?? 'inherit',
          author: p.authorMode === 'specific' ? (p.author || null) : null,
        })),
      };
    }

    case 'get_commits': {
      const { since, until } = validateDateRange(args);
      const targetProjects = resolveTargetProjects(enabledProjects, args.projects);
      if (args.author !== undefined && typeof args.author !== 'string') {
        throw new Error('参数 author 必须是字符串');
      }
      const explicitAuthor = args.author !== undefined ? args.author.trim() : undefined;
      const effectiveAuthor = explicitAuthor !== undefined ? explicitAuthor : state.settings.authorName;
      const sinceTs = `${since} 00:00:00`;
      const untilTs = `${until} 23:59:59`;

      const logsByProject = await Promise.all(
        targetProjects.map((p) => {
          // 调用方显式传了 author 时覆盖项目的作者筛选模式；传空串表示查全部作者
          const projectForQuery: Project =
            explicitAuthor !== undefined
              ? {
                  ...p,
                  authorMode: explicitAuthor ? 'specific' : 'all',
                  author: explicitAuthor,
                }
              : p;
          return deps.fetchGitLogs(projectForQuery, effectiveAuthor, sinceTs, untilTs);
        }),
      );
      const allLogs = logsByProject.flat();
      allLogs.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

      return {
        commits: allLogs.map((l) => ({
          hash: l.hash,
          project: l.project,
          branch: l.branch ?? '',
          author: l.author,
          date: l.date,
          message: l.message,
        })),
        count: allLogs.length,
      };
    }

    case 'list_prompt_templates': {
      const templates = collectAllTemplates(state.settings).map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        builtin: t.builtin,
        active: t.active,
      }));
      return { templates };
    }

    case 'get_prompt_template': {
      if (typeof args.id !== 'string' || !args.id.trim()) {
        throw new Error('参数 id 不能为空');
      }
      const all = collectAllTemplates(state.settings);
      const id = args.id.trim();
      const found = all.find((t) => t.id === id);
      if (!found) {
        throw new Error(
          `找不到 ID 为「${id}」的提示词模板。可用的模板 ID：${all.map((t) => t.id).join('、')}`,
        );
      }
      return {
        id: found.id,
        name: found.name,
        description: found.description,
        builtin: found.builtin,
        active: found.active,
        content: found.content,
      };
    }

    case 'build_report_prompt': {
      const { since, until } = validateDateRange(args);
      const targetProjects = resolveTargetProjects(enabledProjects, args.projects);
      const template = resolveTemplateByIdOrActive(state.settings, args.template_id);
      const sinceTs = `${since} 00:00:00`;
      const untilTs = `${until} 23:59:59`;

      const logsByProject = await Promise.all(
        targetProjects.map((p) => deps.fetchGitLogs(p, state.settings.authorName, sinceTs, untilTs)),
      );
      const allLogs = logsByProject.flat();
      allLogs.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

      if (allLogs.length === 0) {
        throw new Error(`指定时间范围（${since} 至 ${until}）内没有找到提交记录`);
      }

      // 与 Dashboard handleGenerate 保持一致：仅读取有提交的启用项目的背景资料
      const activeProjectNames = new Set(allLogs.map((l) => l.project));
      const activeProjects = targetProjects.filter((p) => activeProjectNames.has(p.alias || p.name));
      const contexts = await Promise.all(activeProjects.map((p) => deps.getProjectContext(p)));
      const projectContext = contexts.join('\n');

      const aggregated = aggregateCommits(allLogs);
      const keptItems = aggregated.groups.reduce((n, g) => n + g.items.length, 0);
      if (keptItems === 0) {
        throw new Error('指定时间范围内的提交经过滤后没有可用内容（可能全部是合并、版本号或临时提交）');
      }
      const commitsText = formatForPrompt(aggregated);
      const prompt = buildReportUserPrompt(template.content, commitsText, projectContext);

      return {
        prompt,
        template: {
          id: template.id,
          name: template.name,
          description: template.description,
        },
        commitCount: allLogs.length,
        projects: Array.from(activeProjectNames),
      };
    }

    case 'list_reports': {
      let includeContent = true;
      if (args.include_content !== undefined) {
        if (typeof args.include_content !== 'boolean') {
          throw new Error('参数 include_content 必须是布尔值');
        }
        includeContent = args.include_content;
      }

      const result = queryReports(state.reports, {
        date: args.date,
        since: args.since,
        until: args.until,
        limit: args.limit,
      });

      if (result.reports.length === 0) {
        return {
          reports: [],
          count: 0,
          total: 0,
          message: result.emptyHint,
        };
      }

      return {
        reports: result.reports.map((report) => serializeReportItem(report, includeContent)),
        count: result.reports.length,
        total: result.total,
      };
    }

    case 'get_report': {
      if (typeof args.id !== 'string' || !args.id.trim()) {
        throw new Error('参数 id 不能为空');
      }
      const id = args.id.trim();
      const reports = Array.isArray(state.reports) ? state.reports : [];
      const found = reports.find((r) => r.id === id);
      if (!found) {
        throw new Error(`找不到 ID 为「${id}」的已保存周报`);
      }
      return {
        ...serializeReportItem(found, true),
        branches: found.branches ?? [],
      };
    }

    case 'save_report': {
      const { since, until } = validateDateRange(args);
      if (typeof args.content !== 'string' || !args.content.trim()) {
        throw new Error('参数 content 不能为空，请传入写好的周报 Markdown 正文');
      }
      if (args.template_id !== undefined) {
        resolveTemplateByIdOrActive(state.settings, args.template_id);
      }
      const hasExplicitProjects = Array.isArray(args.projects) && args.projects.length > 0;
      const targetProjects = resolveTargetProjects(enabledProjects, args.projects);
      const sinceTs = `${since} 00:00:00`;
      const untilTs = `${until} 23:59:59`;

      const logsByProject = await Promise.all(
        targetProjects.map((p) => deps.fetchGitLogs(p, state.settings.authorName, sinceTs, untilTs)),
      );
      const allLogs = logsByProject.flat();

      const projectsList = hasExplicitProjects
        ? Array.from(new Set(targetProjects.map((p) => p.alias || p.name)))
        : Array.from(new Set(allLogs.map((l) => l.project)));
      const branchesList = Array.from(
        new Set(allLogs.map((l) => l.branch).filter(Boolean) as string[]),
      );
      const client = deps.clientName?.trim() || 'MCP 客户端';

      const newReport: Report = {
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        dateRange: { start: since, end: until },
        content: args.content.trim(),
        status: 'generated',
        projects: projectsList,
        branches: branchesList,
        totalCommits: allLogs.length,
        source: {
          kind: 'mcp',
          client,
        },
      };

      if (!deps.addReport) {
        throw new Error('当前环境未配置历史周报保存能力');
      }
      deps.addReport(newReport);

      return {
        id: newReport.id,
        createdAt: newReport.createdAt,
      };
    }

    default:
      throw new Error(`未知工具：${name}`);
  }
}
