import type { AgentConversation, AgentMessage, Report, UiMode } from '../../types/index.ts';

export const WEEK_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

// 迁移旧版配置：补全 defaultMode 并清理历史遗留字段
export function migrateAgentSettings<T extends Record<string, any>>(raw: T): Record<string, any> {
  const defaultMode: UiMode = raw.defaultMode === 'agent' || raw.defaultMode === 'classic' ? raw.defaultMode : 'classic';
  const { computer: _legacyComputer, ...rest } = raw;
  return {
    ...rest,
    defaultMode,
  };
}

// 清理历史周报中的遗留字段，保留周报本身全部内容
export function migratePersistedReports(rawReports: unknown): Report[] {
  if (!Array.isArray(rawReports)) return [];
  return rawReports
    .filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const { dingtalkStatus: _legacyStatus, ...rest } = item;
      return rest as Report;
    });
}

// 将旧版本持久化存储里的英文状态文案统一映射为中文
export function normalizeConversationStatusText(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/freefall|电脑操作/i.test(trimmed)) return '失败';
  if (/^done$/i.test(trimmed)) return '完成';
  if (/^working$/i.test(trimmed)) return '进行中';
  if (/^working\s*·\s*(.+)$/i.test(trimmed)) {
    return trimmed.replace(/^working\s*·\s*/i, '进行中 · ');
  }
  if (/^running$/i.test(trimmed)) return '运行中';
  if (/^running\s*·\s*(.+)$/i.test(trimmed)) {
    return trimmed.replace(/^running\s*·\s*/i, '运行中 · ');
  }
  if (/^(?:failed|error)$/i.test(trimmed)) return '失败';
  if (/^waiting(?:\s+for\s+you)?$/i.test(trimmed)) return '等待确认';
  if (/^waiting(?:\s+for\s+you)?\s*·\s*(.+)$/i.test(trimmed)) {
    return trimmed.replace(/^waiting(?:\s+for\s+you)?\s*·\s*/i, '等待确认 · ');
  }
  return trimmed;
}

// 清理历史对话中的遗留字段，确保老对话正常打开且不丢任何对话与正文
export function migratePersistedConversations(rawConversations: unknown): AgentConversation[] {
  if (!Array.isArray(rawConversations)) return [];
  return rawConversations
    .filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object'))
    .map((conv) => {
      const rawCtx =
        conv.contextConfig && typeof conv.contextConfig === 'object'
          ? (conv.contextConfig as Record<string, any>)
          : {};
      const { allowComputer: _legacyAllow, ...cleanCtx } = rawCtx;

      const rawMessages = Array.isArray(conv.messages) ? conv.messages : [];
      const cleanMessages: AgentMessage[] = rawMessages
        .filter((m): m is Record<string, any> => Boolean(m && typeof m === 'object'))
        .map((m) => {
          const {
            subagent: _s,
            confirmations: _c,
            queue: _q,
            testResults: _t,
            stackTraces,
            suggestions,
            ...restMsg
          } = m;
          const filteredTraces = Array.isArray(stackTraces)
            ? stackTraces.filter(
                (st: any) =>
                  st?.subtitle !== 'freefall-windows' && st?.subtitle !== 'freefall-mcp',
              )
            : undefined;
          const filteredSuggestions = Array.isArray(suggestions)
            ? suggestions.filter((s: unknown) => typeof s === 'string' && !s.includes('钉钉'))
            : undefined;
          return {
            ...restMsg,
            ...(filteredTraces && filteredTraces.length > 0 ? { stackTraces: filteredTraces } : {}),
            ...(filteredSuggestions && filteredSuggestions.length > 0
              ? { suggestions: filteredSuggestions }
              : {}),
          } as AgentMessage;
        });

      const hasPendingQuestion = cleanMessages.some(
        (m) => m.questionnaire && !m.questionnaire.resolved,
      );
      const status =
        conv.status === 'waiting' && !hasPendingQuestion ? 'done' : conv.status;
      const rawStatusText =
        conv.status === 'waiting' && !hasPendingQuestion ? '完成' : conv.statusText;
      const statusText = normalizeConversationStatusText(rawStatusText);

      let tokenEstimate = conv.tokenEstimate;
      if (tokenEstimate && typeof tokenEstimate === 'object') {
        const { screenshots: _legacyShots, ...cleanEst } = tokenEstimate as Record<string, any>;
        tokenEstimate = cleanEst;
      }

      return {
        ...conv,
        status,
        statusText,
        contextConfig: cleanCtx,
        messages: cleanMessages,
        tokenEstimate,
      } as AgentConversation;
    });
}
