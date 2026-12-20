import { isValidElement, useMemo, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import {
  extractReportLeadingSection,
  extractReportTrailingSections,
  parseReportGroups,
} from '@/lib/agent/citations';
import {
  extractReportCopyData,
  matchBottomFieldKey,
  parseTrailingBlocks,
  resolveGroupItemCopyTexts,
  type ReportCopyData,
} from '@/lib/report-copy';
import { cn } from '@/lib/utils';
import type { InlineCitationInfo, ReportKind } from '@/types';
import { HoverCopyButton } from './HoverCopyButton';

export interface ReportContentProps {
  content: string;
  kind?: ReportKind;
  citations?: Record<string, InlineCitationInfo>;
  limit?: number;
  compact?: boolean;
  copyable?: boolean;
  themeVariant?: 'classic' | 'agent';
}

// 渲染单条正文：支持 **加粗** 片段和内联代码
function renderItemInline(text: string, isAgent: boolean) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong
          key={idx}
          className={isAgent ? 'font-semibold text-[var(--ag-ink)]' : 'font-semibold text-foreground'}
        >
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

// 从 ReactMarkdown 的 children 中递归提取纯文本，用于普通列表条目复制
function extractPlainText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

function createCopyableMarkdownComponents(options: {
  copyable: boolean;
  themeVariant: 'classic' | 'agent';
  copyData?: ReportCopyData;
  kind?: ReportKind;
  startIndex?: number;
}): Components {
  const { copyable, themeVariant, copyData, kind = 'weekly', startIndex = 0 } = options;
  let liCounter = 0;

  return {
    li({ children, className, node: _node, ...rest }) {
      const currentIdx = liCounter;
      liCounter += 1;
      const plain = extractPlainText(children).replace(/\s+/g, ' ').trim();
      const fromParser =
        kind === 'weekly' && copyData && currentIdx < copyData.workItemCopyTexts.length
          ? copyData.workItemCopyTexts[currentIdx]
          : undefined;
      const copyValue = fromParser ?? plain;
      const itemIndex = startIndex + currentIdx;

      if (!copyable || !copyValue) {
        return (
          <li className={className} {...rest}>
            {children}
          </li>
        );
      }

      return (
        <li
          data-report-item={itemIndex}
          className={cn('group/copy-item relative', className)}
          {...rest}
        >
          {children}
          <HoverCopyButton
            text={copyValue}
            label="该条内容"
            ariaLabel="复制这一条"
            variant="floating"
            themeVariant={themeVariant}
            dataAttrs={{
              'data-report-copy-btn': 'item',
              'data-report-copy-index': itemIndex,
            }}
          />
        </li>
      );
    },
    p({ children, className, node: _node, ...rest }) {
      if (!copyable || !copyData) {
        return (
          <p className={className} {...rest}>
            {children}
          </p>
        );
      }
      const plain = extractPlainText(children).trim();
      const fieldKey = matchBottomFieldKey(plain);
      const fieldInfo = fieldKey ? copyData.bottomFields[fieldKey] : undefined;
      if (!fieldKey || !fieldInfo) {
        return (
          <p className={className} {...rest}>
            {children}
          </p>
        );
      }
      return (
        <p
          data-report-bottom-field={fieldKey}
          className={cn('group/copy-item relative', className)}
          {...rest}
        >
          {children}
          <HoverCopyButton
            text={fieldInfo.copyText}
            label={fieldInfo.label}
            ariaLabel="复制这一条"
            title={`复制${fieldInfo.label}`}
            variant="floating"
            themeVariant={themeVariant}
            dataAttrs={{
              'data-report-copy-btn': 'field',
              'data-report-copy-field': fieldKey,
            }}
          />
        </p>
      );
    },
  };
}

/**
 * 经典模式与 Agent 模式共用的周报/总结正文渲染器：
 * - 每条工作内容悬停/键盘聚焦时在右侧绝对定位展示复制按钮（不改变排版、换行与高度）；
 * - 周报复用 dingtalk-fill/parser.ts 解析结果，保证单条与底部 3 个字段的复制内容与钉钉填写完全一致；
 * - 月度/年度总结完整展示概况、项目成果与尾部脉络/下阶段重点，每条均可单独复制纯文本。
 */
export function ReportContent({
  content,
  kind = 'weekly',
  citations,
  limit = Infinity,
  compact = false,
  copyable = true,
  themeVariant = 'classic',
}: ReportContentProps) {
  const isAgent = themeVariant === 'agent';
  const groups = useMemo(() => parseReportGroups(content), [content]);
  const leading = useMemo(() => extractReportLeadingSection(content), [content]);
  const trailing = useMemo(() => extractReportTrailingSections(content), [content]);
  const copyData = useMemo(() => extractReportCopyData(content, kind), [content, kind]);
  const itemCopyTexts = useMemo(
    () => resolveGroupItemCopyTexts(groups, copyData, kind),
    [groups, copyData, kind],
  );
  const trailingBlocks = useMemo(
    () => parseTrailingBlocks(trailing, copyData),
    [trailing, copyData],
  );

  // 无【项目名】分组时回退到整篇 Markdown 渲染，仍为每个列表项与底部字段提供悬停复制按钮
  if (groups.length === 0) {
    const fallbackComponents = createCopyableMarkdownComponents({
      copyable,
      themeVariant,
      copyData,
      kind,
    });
    return (
      <div
        data-report-content
        data-report-kind={kind}
        className={
          isAgent
            ? 'prose prose-sm dark:prose-invert max-w-none text-[var(--ag-ink)]'
            : 'report-md'
        }
      >
        <ReactMarkdown components={fallbackComponents}>{content}</ReactMarkdown>
      </div>
    );
  }

  let runningIndex = 0;
  const totalGroupItems = itemCopyTexts.length;
  const leadingComponents = createCopyableMarkdownComponents({
    copyable,
    themeVariant,
    kind: 'monthly',
    startIndex: totalGroupItems + 1000,
  });

  return (
    <div
      data-report-content
      data-report-kind={kind}
      className={cn(
        isAgent
          ? compact
            ? 'text-[12.5px] leading-[1.65] text-[var(--ag-ink)]'
            : 'text-[13.5px] leading-[1.75] text-[var(--ag-ink)]'
          : 'report-md text-[14px] leading-[1.75]',
      )}
    >
      {/* 前置概览（如月度概况、年度概况、周报周期），仅完整视图显示 */}
      {limit === Infinity && leading && (
        <div
          data-report-leading
          className={cn(
            'prose prose-sm dark:prose-invert mb-3 max-w-none [&_p]:my-1.5',
            isAgent ? 'text-[var(--ag-ink)]' : 'text-foreground',
          )}
        >
          <ReactMarkdown components={leadingComponents}>
            {leading.replace(/(?<!\n)\n(?!\n)/g, '  \n')}
          </ReactMarkdown>
        </div>
      )}

      {groups.map((group) => {
        const groupStart = runningIndex + 1;
        const renderedItems = group.items.map((item) => {
          const flatIdx = runningIndex;
          runningIndex += 1;
          const hidden = runningIndex > limit;
          const cite = citations?.[item.key];
          const copyValue = itemCopyTexts[flatIdx] ?? item.text;

          if (hidden) return null;

          return (
            <li
              key={item.key}
              data-report-item={flatIdx}
              className={cn(
                'group/copy-item relative mt-1 first:mt-0',
                isAgent ? 'text-[var(--ag-ink)]' : 'my-1.5 leading-relaxed text-muted-foreground',
              )}
            >
              {renderItemInline(item.text, isAgent)}
              {cite && (
                <span
                  tabIndex={0}
                  data-inline-citation={cite.label}
                  className="ag-cite relative ml-1 inline-flex h-[18px] cursor-default items-center rounded-full border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 align-[1px] font-mono text-[11px] font-semibold text-[var(--ag-ink2)] focus:outline-none focus:ring-2 focus:ring-[var(--ag-sky)]"
                >
                  {cite.label}
                  <span
                    role="tooltip"
                    className="ag-cite-card ag-pop absolute left-0 top-[22px] z-20 hidden w-[280px] whitespace-normal rounded-[14px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-3 py-2.5 text-left font-sans text-xs font-normal leading-relaxed text-[var(--ag-ink)] shadow-[var(--ag-shadow)]"
                  >
                    <b className="block font-semibold">{cite.title}</b>
                    <small className="mt-1 block font-mono text-[11px] text-[var(--ag-ink3)]">
                      {cite.meta}
                    </small>
                  </span>
                </span>
              )}
              {copyable && copyValue && (
                <HoverCopyButton
                  text={copyValue}
                  label="该条内容"
                  ariaLabel="复制这一条"
                  variant="floating"
                  themeVariant={themeVariant}
                  dataAttrs={{
                    'data-report-copy-btn': 'item',
                    'data-report-copy-index': flatIdx,
                  }}
                />
              )}
            </li>
          );
        });
        const allHidden = groupStart > limit;
        if (allHidden) return null;

        return (
          <div key={group.name} className={isAgent ? 'mt-3 first:mt-0' : 'mt-4 first:mt-0'}>
            <h3
              className={
                isAgent
                  ? 'mb-1 text-[13px] font-semibold text-[var(--ag-ink)]'
                  : 'mb-1.5 flex items-center gap-2 text-[14.5px] font-semibold text-foreground before:h-3.5 before:w-[3px] before:rounded-sm before:bg-primary before:content-[""]'
              }
            >
              【{group.name}】
            </h3>
            <ol start={groupStart} className="m-0 list-decimal pl-5">
              {renderedItems}
            </ol>
          </div>
        );
      })}

      {/* 尾部字段（研发四组底部 3 字段各自悬停复制）及其他尾部栏目（脉络/下阶段重点/复盘等） */}
      {limit === Infinity && trailingBlocks.length > 0 && (
        <div
          data-report-trailing
          className={cn(
            'mt-4 border-t pt-3',
            isAgent
              ? 'border-[var(--ag-hair)] text-[var(--ag-ink)]'
              : 'border-border text-foreground',
          )}
        >
          {trailingBlocks.map((block, idx) => {
            if (block.type === 'bottomField') {
              return (
                <div
                  key={`${block.key}-${idx}`}
                  data-report-bottom-field={block.key}
                  className={cn(
                    'group/copy-item relative prose prose-sm dark:prose-invert max-w-none [&_p]:my-1',
                    isAgent ? 'text-[var(--ag-ink)]' : 'text-foreground',
                  )}
                >
                  <ReactMarkdown>{block.rawMarkdown.replace(/(?<!\n)\n(?!\n)/g, '  \n')}</ReactMarkdown>
                  {copyable && block.copyText && (
                    <HoverCopyButton
                      text={block.copyText}
                      label={block.label}
                      ariaLabel="复制这一条"
                      title={`复制${block.label}`}
                      variant="floating"
                      themeVariant={themeVariant}
                      dataAttrs={{
                        'data-report-copy-btn': 'field',
                        'data-report-copy-field': block.key,
                      }}
                    />
                  )}
                </div>
              );
            }

            const trailingMdComponents = createCopyableMarkdownComponents({
              copyable,
              themeVariant,
              kind: 'monthly',
              startIndex: totalGroupItems + idx * 100,
            });
            return (
              <div
                key={`md-${idx}`}
                className={cn(
                  'prose prose-sm dark:prose-invert max-w-none [&_h1]:text-[13px] [&_h2]:text-[13px] [&_h3]:text-[13px] [&_ol]:my-1.5 [&_p]:my-1.5 [&_ul]:my-1.5',
                  isAgent ? 'text-[var(--ag-ink)]' : 'text-foreground',
                )}
              >
                <ReactMarkdown components={trailingMdComponents}>
                  {block.content.replace(/(?<!\n)\n(?!\n)/g, '  \n')}
                </ReactMarkdown>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
