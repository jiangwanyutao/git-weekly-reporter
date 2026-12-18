import type { McpSettings, Report } from '../types/index.ts';
import { MCP_SERVER_NAME, buildMcpUrl } from './mcp.ts';

export const WEEKLY_REPORTER_SKILL_NAME = 'weekly-reporter-dingtalk';
export const WEEKLY_REPORTER_SKILL_URL =
  'https://github.com/jiangwanyutao/git-weekly-reporter/tree/main/skills/weekly-reporter-dingtalk';
export const WEEKLY_REPORTER_SKILL_RAW_URL =
  'https://raw.githubusercontent.com/jiangwanyutao/git-weekly-reporter/main/skills/weekly-reporter-dingtalk/SKILL.md';
export const MCP_REQUIRED_MESSAGE = '先到设置 → MCP 启用服务';

export interface AgentHandoffOptions {
  /** 运行中的 MCP 服务地址（若提供则优先使用，与设置页保持一致） */
  mcpUrl?: string | null;
  /** 局域网模式下的本机 IP（用于 host 为 0.0.0.0 时拼装地址） */
  lanIp?: string | null;
}

export type AgentHandoffResult =
  | { ok: true; prompt: string }
  | { ok: false; error: string };

// 拼装周报标题（便于用户在粘贴时辨认周期）
function formatReportLabel(dateRange?: Report['dateRange']): string {
  const start = dateRange?.start?.trim() ?? '';
  const end = dateRange?.end?.trim() ?? '';
  if (start && end) return `${start} 至 ${end} 周报`;
  if (start || end) return `${start || end} 周报`;
  return '历史周报';
}

// 构造复制给外部智能体（Claude Code / Codex / Gemini 等）的简短中文提示词
export function buildAgentHandoffPrompt(
  report: Pick<Report, 'id' | 'dateRange'>,
  mcpSettings?: McpSettings | null,
  options?: AgentHandoffOptions,
): AgentHandoffResult {
  const token = mcpSettings?.token?.trim() ?? '';
  if (!mcpSettings?.enabled || !token) {
    return { ok: false, error: MCP_REQUIRED_MESSAGE };
  }

  const reportId = report.id?.trim() ?? '';
  if (!reportId) {
    throw new Error('周报缺少唯一标识 id，无法生成给智能体的提示词');
  }

  const mcpUrl =
    options?.mcpUrl?.trim() || buildMcpUrl(mcpSettings.host, mcpSettings.port, options?.lanIp);
  const reportTitle = formatReportLabel(report.dateRange);

  const prompt = [
    `请使用 ${WEEKLY_REPORTER_SKILL_NAME} Skill：`,
    `按 Skill 检查并接入 ${MCP_SERVER_NAME} MCP，读取这份周报，填进钉钉研发四组周报，不要提交。`,
    '',
    `- Skill 地址：${WEEKLY_REPORTER_SKILL_URL}`,
    `- Skill 原文（未安装时直接读取）：${WEEKLY_REPORTER_SKILL_RAW_URL}`,
    `- 周报：${reportTitle}`,
    `- 周报 ID（get_report 参数 id）：${reportId}`,
    `- MCP 服务地址（${MCP_SERVER_NAME}）：${mcpUrl}`,
    `- MCP 访问令牌：${token}`,
  ].join('\n');

  return { ok: true, prompt };
}
