import type { McpHost, McpSettings } from '../types/index.ts';

export const MCP_SERVER_NAME = 'weekly-reporter';
export const DEFAULT_MCP_PORT = 3917;

export const DEFAULT_MCP_SETTINGS: McpSettings = {
  enabled: false,
  host: '127.0.0.1',
  port: DEFAULT_MCP_PORT,
  token: '',
};

export type McpClientId = 'claude' | 'codex' | 'cursor' | 'json';

export const MCP_CLIENTS: readonly [McpClientId, string][] = [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
  ['cursor', 'Cursor'],
  ['json', '通用 JSON'],
] as const;

export const MCP_TOOLS_INFO: readonly [string, string, string][] = [
  ['list_projects', '', '列出启用的 Git 项目：名称、别名、路径、抓取分支'],
  ['get_commits', 'since, until, projects?, author?', '按时间范围、项目、作者查询提交，返回项目、分支、作者、时间和提交说明'],
  ['list_prompt_templates', '', '列出全部提示词模板（内置和我的模板），标出当前在用的模板'],
  ['get_prompt_template', 'id', '读取一个模板的全文'],
  ['build_report_prompt', 'since, until, template_id?, projects?', '返回和应用内生成时完全一样的提示词：已填入整理后的提交和项目背景，编程工具拿去直接生成'],
  ['list_reports', 'date?, since?, until?, limit?, include_content?', '按日期或日期范围查询已保存的历史周报，周报周期与查询日期有重叠即命中'],
  ['get_report', 'id', '按 ID 读取单份历史周报的完整内容'],
  ['save_report', 'since, until, content, template_id?, projects?', '把写好的周报存进历史周报，两种模式都能查看；同一时间范围已有周报时另存一份，不覆盖'],
] as const;

export interface McpLastCall {
  client: string;
  tool: string;
  at: number;
}

export interface McpStatus {
  running: boolean;
  url: string | null;
  lastCall: McpLastCall | null;
}

// 生成随机访问令牌：gwr_mcp_ + 32 位十六进制
export function generateMcpToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return 'gwr_mcp_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// 端口校验：仅开启服务时要求 1024-65535 之间的整数；合法返回 null
export function validateMcpPort(port: string | number, enabled = true): string | null {
  if (!enabled) return null;
  const raw = String(port).trim();
  const n = Number(raw);
  if (/^\d+$/.test(raw) && Number.isInteger(n) && n >= 1024 && n <= 65535) {
    return null;
  }
  return '端口要填 1024 到 65535 之间的整数';
}

// 迁移旧版配置：缺省时补齐默认 MCP 设置
export function migrateMcpSettings<T extends Record<string, any>>(raw: T): Record<string, any> {
  const src = raw.mcp;
  if (!src || typeof src !== 'object') {
    return { ...raw, mcp: { ...DEFAULT_MCP_SETTINGS } };
  }
  const host: McpHost = src.host === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
  const portNum = Number(src.port);
  const port =
    Number.isInteger(portNum) && portNum >= 1024 && portNum <= 65535
      ? portNum
      : DEFAULT_MCP_PORT;
  const token = typeof src.token === 'string' ? src.token : '';
  const enabled = typeof src.enabled === 'boolean' ? src.enabled : false;
  return {
    ...raw,
    mcp: { enabled, host, port, token },
  };
}

// 界面遮挡显示访问令牌
export function maskMcpToken(token: string): string {
  if (!token) return '';
  if (token.length <= 12) return '•'.repeat(Math.max(8, token.length));
  return token.slice(0, 8) + '•'.repeat(18) + token.slice(-4);
}

// 拼装服务地址：局域网模式优先显示本机局域网 IP
export function buildMcpUrl(host: McpHost, port: number | string, lanIp?: string | null): string {
  const displayHost = host === '0.0.0.0' ? (lanIp?.trim() || '127.0.0.1') : host;
  return `http://${displayHost}:${port}/mcp`;
}

// 生成各编程工具的 MCP 接入配置片段
export function buildMcpSnippet(
  client: McpClientId,
  url: string,
  token: string,
): { where: string; text: string } {
  if (client === 'claude') {
    return {
      where: '在终端运行',
      text: `claude mcp add --transport http ${MCP_SERVER_NAME} ${url} --header "Authorization: Bearer ${token}"`,
    };
  }
  if (client === 'codex') {
    return {
      where: '写入 ~/.codex/config.toml',
      text: `[mcp_servers.${MCP_SERVER_NAME}]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }`,
    };
  }
  const headers = { Authorization: `Bearer ${token}` };
  if (client === 'cursor') {
    return {
      where: '写入项目的 .cursor/mcp.json',
      text: JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { url, headers } } }, null, 2),
    };
  }
  return {
    where: '支持 HTTP 传输的 MCP 客户端都可以用',
    text: JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { type: 'http', url, headers } } }, null, 2),
  };
}

// 相对时间展示（用于「最近调用」）
export function formatRelativeTime(atMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - atMs) / 1000));
  if (diffSec < 10) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} 天前`;
}
