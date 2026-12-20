import { parseDingTalkWeeklyReport } from './dingtalk-fill/parser.ts';
import type { ParsedReportGroup } from './agent/citations.ts';
import type { ReportKind } from '../types/index.ts';

export type BottomFieldKey = 'projectHours' | 'nextWeek' | 'totalHours';

export interface ReportBottomField {
  key: BottomFieldKey;
  label: string;
  copyText: string;
}

export interface ReportCopyData {
  workItemCopyTexts: string[];
  bottomFields: Partial<Record<BottomFieldKey, ReportBottomField>>;
  dingTalkFormat: 'rd4_template' | 'generic' | null;
}

export type TrailingBlock =
  | {
      type: 'bottomField';
      key: BottomFieldKey;
      label: string;
      rawMarkdown: string;
      copyText: string;
    }
  | {
      type: 'markdown';
      content: string;
    };

const BOTTOM_FIELD_LABELS: Record<BottomFieldKey, string> = {
  projectHours: '项目耗时',
  nextWeek: '下周工作简单说明',
  totalHours: '总工时',
};

/** 清理单行内联 Markdown 标记，用于纯文本条目复制（不带序号、不带 **、不带哈希标签） */
export function stripReportInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 识别研发四组周报底部三个字段标题行 */
export function matchBottomFieldKey(line: string): BottomFieldKey | null {
  const cleaned = line
    .trim()
    .replace(/^#{1,6}\s*/, '')
    .replace(/^\*{1,2}/, '')
    .replace(/\*{1,2}$/, '')
    .trim();

  if (/^(?:[*•-]\s*)?项目耗时\s*(?:[:：].*)?$/.test(cleaned)) return 'projectHours';
  if (/^(?:[*•-]\s*)?(?:下周工作简单说明|下周工作计划|下周计划)\s*(?:[:：].*)?$/.test(cleaned)) {
    return 'nextWeek';
  }
  if (/^(?:[*•-]\s*)?总工时\s*(?:[:：].*)?$/.test(cleaned)) return 'totalHours';
  return null;
}

/**
 * 统一提取周报/总结的可复制文本：
 * - 周报（weekly）：直接复用 dingtalk-fill/parser.ts 的 parseDingTalkWeeklyReport，保证每条工作内容
 *   以及底部 3 个字段（项目耗时、下周工作简单说明、总工时）与填到钉钉时写入的文本完全一致。
 * - 月度/年度总结：不套用钉钉首条加【项目名】换行规则，仅清理序号与 Markdown 标记。
 */
export function extractReportCopyData(
  markdown: string,
  kind: ReportKind = 'weekly',
): ReportCopyData {
  if (!markdown || !markdown.trim()) {
    return { workItemCopyTexts: [], bottomFields: {}, dingTalkFormat: null };
  }

  if (kind !== 'weekly') {
    return { workItemCopyTexts: [], bottomFields: {}, dingTalkFormat: null };
  }

  try {
    const parsed = parseDingTalkWeeklyReport(markdown);
    const bottomFields: Partial<Record<BottomFieldKey, ReportBottomField>> = {};
    if (parsed.projectHoursText) {
      bottomFields.projectHours = {
        key: 'projectHours',
        label: BOTTOM_FIELD_LABELS.projectHours,
        copyText: parsed.projectHoursText,
      };
    }
    if (parsed.nextWeekSummary) {
      bottomFields.nextWeek = {
        key: 'nextWeek',
        label: BOTTOM_FIELD_LABELS.nextWeek,
        copyText: parsed.nextWeekSummary,
      };
    }
    if (parsed.totalHours) {
      bottomFields.totalHours = {
        key: 'totalHours',
        label: BOTTOM_FIELD_LABELS.totalHours,
        copyText: parsed.totalHours,
      };
    }
    return {
      workItemCopyTexts: parsed.workItems,
      bottomFields,
      dingTalkFormat: parsed.format,
    };
  } catch {
    // 非标准草稿或暂不含列表项时退化为空，单条渲染再回退到去标记纯文本
    return { workItemCopyTexts: [], bottomFields: {}, dingTalkFormat: null };
  }
}

/**
 * 把结构化分组（parseReportGroups）中的每条工作项映射为最终复制文本：
 * - weekly 且条目总数与 parser.ts 一致时直接 1:1 取 parser.workItems[flatIndex]；
 * - weekly 条目数偶有差异时按归一化正文顺序对齐到 parser.workItems；
 * - monthly / yearly 直接返回去掉序号与 Markdown 标记后的纯文本。
 */
export function resolveGroupItemCopyTexts(
  groups: ParsedReportGroup[],
  copyData: ReportCopyData,
  kind: ReportKind = 'weekly',
): string[] {
  const flatItems = groups.flatMap((g) => g.items);
  if (kind !== 'weekly' || copyData.workItemCopyTexts.length === 0) {
    return flatItems.map((item) => stripReportInlineMarkdown(item.text));
  }

  if (copyData.workItemCopyTexts.length === flatItems.length) {
    return copyData.workItemCopyTexts;
  }

  // 兜底按顺序匹配（例如存在极少数非编号子行时，仍优先返回 parser.ts 对应原串）
  let cursor = 0;
  return flatItems.map((item) => {
    const plain = stripReportInlineMarkdown(item.text);
    for (let i = cursor; i < copyData.workItemCopyTexts.length; i += 1) {
      const candidate = copyData.workItemCopyTexts[i];
      if (candidate === plain || candidate.endsWith(`\n${plain}`) || candidate.includes(plain)) {
        cursor = i + 1;
        return candidate;
      }
    }
    return plain;
  });
}

/**
 * 将尾部 Markdown 切分为「研发四组底部字段块」与「普通尾部 Markdown 块」，
 * 方便为项目耗时 / 下周工作简单说明 / 总工时各自挂载悬停复制按钮，同时完整保留其余尾部栏目。
 */
export function parseTrailingBlocks(
  trailingMarkdown: string,
  copyData: ReportCopyData,
): TrailingBlock[] {
  if (!trailingMarkdown || !trailingMarkdown.trim()) return [];

  const lines = trailingMarkdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: TrailingBlock[] = [];
  let mdBuffer: string[] = [];

  const flushMarkdown = () => {
    const text = mdBuffer.join('\n').trim();
    if (text) blocks.push({ type: 'markdown', content: text });
    mdBuffer = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = matchBottomFieldKey(line);
    const fieldInfo = key ? copyData.bottomFields[key] : undefined;

    if (key && fieldInfo) {
      flushMarkdown();
      const fieldLines = [line];
      i += 1;
      // 如果同行没有内联值（例如标题单独一行、下方跟表格或列表），把后续属于该字段的非空行一并归入
      const headerInline = line
        .trim()
        .replace(/^#{1,6}\s*/, '')
        .replace(/^\*{1,2}/, '')
        .replace(/\*{1,2}$/, '')
        .replace(/^(?:[*•-]\s*)?(?:项目耗时|下周工作简单说明|下周工作计划|下周计划|总工时)\s*(?:\*{1,2})?\s*[:：]?\s*(?:\*{1,2})?/, '')
        .trim();

      if (!headerInline) {
        while (i < lines.length) {
          const next = lines[i];
          const nextTrim = next.trim();
          if (matchBottomFieldKey(next)) break;
          if (/^#{1,6}\s+/.test(nextTrim)) break;
          if (/^\*\*[^*\n]{1,24}[：:]?\*\*\s*$/.test(nextTrim)) break;
          fieldLines.push(next);
          i += 1;
        }
      }

      blocks.push({
        type: 'bottomField',
        key,
        label: fieldInfo.label,
        rawMarkdown: fieldLines.join('\n').trim(),
        copyText: fieldInfo.copyText,
      });
      continue;
    }

    mdBuffer.push(line);
    i += 1;
  }

  flushMarkdown();
  return blocks;
}
