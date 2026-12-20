import type { CommitLog } from './index.ts';

// 界面模式：经典模式 / Agent 模式
export type UiMode = 'classic' | 'agent';

// 思考强度（Agent 模式 Model Selector）
export type ThinkingLevel = 'off' | 'low' | 'high';

// 单条周报的提交引用信息
export interface InlineCitationInfo {
  label: string;
  title: string;
  meta: string;
  hashes: string[];
}

// 改动文件条目（来自 git show --numstat）
export interface FileChange {
  project: string;
  path: string;
  added: number;
  deleted: number;
  status: 'added' | 'modified' | 'deleted';
}

// 对话状态
export type ConversationStatus = 'idle' | 'working' | 'waiting' | 'done' | 'error';

// 用户附件
export interface ChatAttachment {
  id: string;
  name: string;
  ext: string;
  size?: number;
  contentPreview?: string;
}

// Plan 步骤
export interface PlanStepItem {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'failed';
}

// Chain of Thought 步骤
export interface ThoughtStepItem {
  label: string;
  badge?: string;
  status: 'done' | 'running' | 'failed';
}

// Stack Trace 错误展示
export interface StackTraceBlock {
  title: string;
  subtitle?: string;
  frames: string[];
}

// Questionnaire 选项
export interface QuestionnaireOption {
  label: string;
  hint?: string;
}

export interface QuestionnaireBlock {
  id: string;
  question: string;
  options: QuestionnaireOption[];
  selected?: string;
  resolved?: boolean;
}

export interface QueriedReportItem {
  reportId: string;
  dateStart: string;
  dateEnd: string;
  templateName: string;
  itemCount: number;
}

export interface QueriedReportsBlock {
  querySummary: string;
  total: number;
  items: QueriedReportItem[];
  emptyHint?: string;
}

export interface ToolCallBlock {
  id: string;
  name: string;
  title: string;
  duration?: string;
  status: 'running' | 'done' | 'failed';
  terminalOutput?: string;
  paramsJson?: string;
  resultJson?: string;
  thumbnailDataUrl?: string;
}

// 对话消息
export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  createdAt: number;
  text?: string;
  attachments?: ChatAttachment[];
  feedback?: 'up' | null;
  // 助手消息中的结构化部件
  plan?: {
    title: string;
    steps: PlanStepItem[];
    running: boolean;
  };
  tools?: ToolCallBlock[];
  chainOfThought?: {
    summary: string;
    stepCountLabel: string;
    steps: ThoughtStepItem[];
  };
  reasoning?: {
    durationSec?: number;
    note?: string;
    content: string;
    streaming?: boolean;
  };
  reportCard?: {
    reportId: string;
    rangeLabel: string;
    itemCount: number;
  };
  queriedReports?: QueriedReportsBlock;
  sources?: {
    projectCount: number;
    commitCount: number;
    byProject: { name: string; count: number }[];
  };
  checkpoint?: {
    label: string;
    reportId: string;
    contentSnapshot: string;
  };
  questionnaire?: QuestionnaireBlock;
  stackTraces?: StackTraceBlock[];
  suggestions?: string[];
}

// 对话级上下文条件（可在首页托盘修改，不影响全局设置）
export interface ConversationContextConfig {
  dateStart: string;
  dateEnd: string;
  projectIds: string[]; // 空数组表示全部启用项目
  templateId: string;
  authorName: string;
  thinkingLevel: ThinkingLevel;
}

export interface ContextTokenEstimate {
  commitsAndContext: number;
  output: number;
  reasoning: number;
  limit: number;
}

// 持久化的 Agent 对话记录
export interface AgentConversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  status: ConversationStatus;
  statusText?: string;
  reportId?: string;
  draftReportContent?: string;
  contextConfig: ConversationContextConfig;
  messages: AgentMessage[];
  commits?: CommitLog[];
  changedFiles?: FileChange[];
  tokenEstimate?: ContextTokenEstimate;
}
