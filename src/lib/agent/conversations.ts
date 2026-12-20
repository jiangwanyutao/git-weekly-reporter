import dayjs from 'dayjs';
import type { AgentConversation, ContextTokenEstimate, Report } from '../../types/index.ts';

export type ConversationGroupKey = '今天' | '昨天' | '7 天内' | '30 天内' | '更早';

export interface ConversationGroup {
  label: ConversationGroupKey;
  items: AgentConversation[];
}

const CONVERSATION_GROUP_ORDER: ConversationGroupKey[] = [
  '今天',
  '昨天',
  '7 天内',
  '30 天内',
  '更早',
];

// 按自然日差值划分对话所属时间分组（不依赖 dayjs.startOf('week')，避免 locale 周起点偏移）
export function resolveConversationGroupKey(
  timestamp: number,
  now: Date | number = new Date(),
): ConversationGroupKey {
  const todayStart = dayjs(now).startOf('day');
  const targetDay = dayjs(timestamp).startOf('day');
  const diffDays = todayStart.diff(targetDay, 'day');
  if (diffDays <= 0) return '今天';
  if (diffDays === 1) return '昨天';
  if (diffDays <= 7) return '7 天内';
  if (diffDays <= 30) return '30 天内';
  return '更早';
}

// 按「今天 / 昨天 / 7 天内 / 30 天内 / 更早」分组对话，组内按最近活跃时间倒序排列
export function groupConversations(
  conversations: AgentConversation[],
  now: Date = new Date(),
): ConversationGroup[] {
  const buckets: Record<ConversationGroupKey, AgentConversation[]> = {
    今天: [],
    昨天: [],
    '7 天内': [],
    '30 天内': [],
    更早: [],
  };

  const sorted = [...conversations].sort(
    (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt),
  );

  for (const conv of sorted) {
    const ts = conv.updatedAt || conv.createdAt;
    const key = resolveConversationGroupKey(ts, now);
    buckets[key].push(conv);
  }

  return CONVERSATION_GROUP_ORDER
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({ label: key, items: buckets[key] }));
}

// 按字符粗略估算 Token 数（中英文混合约 1.8 字符 / token，界面明确标注「估算」）
export function estimateTokensFromChars(chars: number): number {
  if (chars <= 0) return 0;
  return Math.ceil(chars / 1.8);
}

// 按来源拆分本次对话上下文估算用量
export function estimateConversationContext(
  conv: AgentConversation | null | undefined,
  reportContent = '',
): ContextTokenEstimate {
  const limit = 128_000;
  if (!conv) {
    return { commitsAndContext: 0, output: 0, reasoning: 0, limit };
  }

  let commitChars = 0;
  for (const c of conv.commits ?? []) {
    commitChars += c.message.length + c.project.length + 24;
  }
  let outputChars = reportContent.length;
  let reasoningChars = 0;

  for (const msg of conv.messages) {
    if (msg.role === 'user') {
      commitChars += (msg.text?.length ?? 0) + (msg.attachments?.reduce((n, a) => n + (a.contentPreview?.length ?? 120), 0) ?? 0);
    } else {
      outputChars += msg.text?.length ?? 0;
      reasoningChars += msg.reasoning?.content.length ?? 0;
    }
  }

  return {
    commitsAndContext: estimateTokensFromChars(commitChars),
    output: estimateTokensFromChars(outputChars),
    reasoning: estimateTokensFromChars(reasoningChars),
    limit,
  };
}

export function formatTokenCount(n: number): string {
  if (n <= 0) return '0';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

// 查找与指定对话关联且仍存在于列表中的周报 ID 集合
export function findConversationReportIds(
  convId: string,
  conversations: AgentConversation[],
  reports: Report[],
): Set<string> {
  const conv = conversations.find((c) => c.id === convId);
  const candidateIds = new Set<string>();
  if (conv?.reportId) candidateIds.add(conv.reportId);
  for (const msg of conv?.messages ?? []) {
    if (msg.reportCard?.reportId) candidateIds.add(msg.reportCard.reportId);
  }
  const existingIds = new Set<string>();
  for (const r of reports) {
    if (r.conversationId === convId || candidateIds.has(r.id)) {
      existingIds.add(r.id);
    }
  }
  return existingIds;
}

export interface DeleteConversationState {
  conversations: AgentConversation[];
  reports: Report[];
  activeConversationId: string | null;
}

export interface DeleteConversationResult extends DeleteConversationState {
  deletedReportCount: number;
}

// 纯函数：删除对话；默认保留关联周报并清除 conversationId，勾选时连周报一并删除
export function deleteConversationState(
  state: DeleteConversationState,
  convId: string,
  options?: { deleteReports?: boolean },
): DeleteConversationResult {
  const deleteReports = Boolean(options?.deleteReports);
  const linkedReportIds = findConversationReportIds(convId, state.conversations, state.reports);
  const conversations = state.conversations.filter((c) => c.id !== convId);
  const activeConversationId =
    state.activeConversationId === convId ? null : state.activeConversationId;

  if (deleteReports && linkedReportIds.size > 0) {
    const reports = state.reports.filter((r) => !linkedReportIds.has(r.id));
    return {
      conversations,
      reports,
      activeConversationId,
      deletedReportCount: state.reports.length - reports.length,
    };
  }

  const reports = state.reports.map((r) => {
    if (!linkedReportIds.has(r.id) && r.conversationId !== convId) return r;
    const { conversationId: _removed, ...rest } = r;
    return rest;
  });

  return {
    conversations,
    reports,
    activeConversationId,
    deletedReportCount: 0,
  };
}
