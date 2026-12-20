// 解析周报 Markdown 为钉钉「研发四组周报」表单所需字段（遵循 skills/weekly-reporter-dingtalk/SKILL.md）

export interface ParsedDingTalkReport {
  format: 'rd4_template' | 'generic';
  workItems: string[];
  projectHoursText: string | null;
  nextWeekSummary: string | null;
  totalHours: string | null;
  missingBottomFields: string[];
}

// 清理单行 Markdown 装饰符号（保留正文标点）
function stripMarkdownInline(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

// 匹配顶级字段标题（兼容 **字段：** / ## 字段 / ### 字段 / 字段：）
function matchSectionHeader(line: string): {
  key: 'work' | 'projectHours' | 'nextWeek' | 'totalHours';
  inlineValue: string;
} | null {
  const cleaned = line
    .trim()
    .replace(/^#{1,6}\s*/, '')
    .replace(/^\*{1,2}/, '')
    .replace(/\*{1,2}$/, '')
    .trim();

  const patterns: Array<{ key: 'work' | 'projectHours' | 'nextWeek' | 'totalHours'; re: RegExp }> = [
    { key: 'work', re: /^(?:[*•-]\s*)?(?:本周)?工作内容情况\s*(?:[:：]\s*(.*))?$/ },
    { key: 'projectHours', re: /^(?:[*•-]\s*)?项目耗时\s*(?:[:：]\s*(.*))?$/ },
    { key: 'nextWeek', re: /^(?:[*•-]\s*)?(?:下周工作简单说明|下周工作计划|下周计划)\s*(?:[:：]\s*(.*))?$/ },
    { key: 'totalHours', re: /^(?:[*•-]\s*)?总工时\s*(?:[:：]\s*(.*))?$/ },
  ];

  for (const { key, re } of patterns) {
    const m = re.exec(cleaned);
    if (m) {
      return {
        key,
        inlineValue: stripMarkdownInline((m[1] ?? '').replace(/^\*{1,2}/, '').trim()),
      };
    }
  }
  return null;
}

// 识别项目分组标题：**【项目名】** / ### 项目名 / 【项目名】 / **项目名**
function matchProjectHeading(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  // 编号列表或无序列表行不是项目标题（除非形如 - **项目名**：且无冒号后内容）
  if (/^\d+[.、)]\s+/.test(trimmed)) return null;

  // **【项目名】** 或 【项目名】
  const bracketMatch = /^(?:#{1,6}\s*)?\*{0,2}【([^】]+)】\*{0,2}\s*[:：]?$/.exec(trimmed);
  if (bracketMatch) return bracketMatch[1].trim();

  // ### 项目名 或 #### 项目名
  const mdHeading = /^#{2,6}\s+(.+)$/.exec(trimmed);
  if (mdHeading) {
    const title = stripMarkdownInline(mdHeading[1]).replace(/^【|】$/g, '').trim();
    if (title && !/^(本周工作|工作总结|工作内容|项目耗时|下周|总工时|风险|问题|待办)/.test(title)) {
      return title;
    }
  }

  // 独占一行的 **项目名**（不含句号/冒号后长文本）
  const boldOnly = /^\*\*([^*\n]{1,40})\*\*\s*[:：]?$/.exec(trimmed);
  if (boldOnly) {
    const title = boldOnly[1].replace(/^【|】$/g, '').trim();
    if (title && !/[。；;!?！？]/.test(title)) {
      return title;
    }
  }

  return null;
}

// 提取列表条目正文（去掉 1. / - / * 前缀）
function extractListItem(line: string): string | null {
  const trimmed = line.trim();
  const m = /^(?:\d+[.、)]\s+|[-*•]\s+)(.+)$/.exec(trimmed);
  if (!m) return null;
  const text = stripMarkdownInline(m[1]);
  return text || null;
}

// 清理「总工时」提取纯数字（如 "40 小时" -> "40"）
function extractTotalHoursNumber(raw: string): string | null {
  const cleaned = stripMarkdownInline(raw);
  const m = /(\d+(?:\.\d+)?)/.exec(cleaned);
  return m ? m[1] : cleaned || null;
}

// 解析「项目耗时」块：兼容单行文本（如 "项目A/项目B，40 小时"）与 Markdown 表格
function parseProjectHoursBlock(lines: string[], inlineValue: string): string | null {
  if (inlineValue) return inlineValue;
  const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
  if (!nonEmpty.length) return null;

  // 如果是 Markdown 表格，提取数据行拼成可读串
  const tableRows = nonEmpty.filter((l) => l.startsWith('|') && l.endsWith('|'));
  if (tableRows.length >= 2) {
    const entries: string[] = [];
    for (const row of tableRows) {
      if (/^\|[\s:-]+\|$/.test(row.replace(/\|/g, (c) => c))) {
        const cells = row.split('|').slice(1, -1).map((c) => c.trim());
        if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      }
      const cells = row
        .split('|')
        .slice(1, -1)
        .map((c) => stripMarkdownInline(c));
      if (cells.length >= 2) {
        if (/^项目/.test(cells[0]) && /耗时|工时/.test(cells[1])) continue;
        if (cells[0] && cells[1]) {
          entries.push(`${cells[0]}，${cells[1]}`);
        }
      }
    }
    if (entries.length > 0) return entries.join('；');
  }

  const cleaned = nonEmpty
    .map((l) => stripMarkdownInline(l.replace(/^[-*•]\s+|^\d+[.、)]\s+/, '')))
    .filter(Boolean);
  return cleaned.length > 0 ? cleaned.join('；') : null;
}

function parseWorkItemsFromLines(lines: string[]): string[] {
  const items: string[] = [];
  let currentProject: string | null = null;
  let projectPrefixed = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || /^---+$/.test(trimmed)) continue;

    const project = matchProjectHeading(trimmed);
    if (project) {
      currentProject = project;
      projectPrefixed = false;
      continue;
    }

    const item = extractListItem(trimmed);
    if (item) {
      if (currentProject && !projectPrefixed) {
        const alreadyHasPrefix =
          item.startsWith(`【${currentProject}】`) || item.startsWith(`${currentProject}\n`);
        items.push(alreadyHasPrefix ? item : `【${currentProject}】\n${item}`);
        projectPrefixed = true;
      } else {
        items.push(item);
      }
      continue;
    }

    // 紧跟在条目后的缩进续行合并到上一条
    if (items.length > 0 && /^\s{2,}\S/.test(rawLine)) {
      const cont = stripMarkdownInline(trimmed);
      if (cont) {
        items[items.length - 1] = `${items[items.length - 1]} ${cont}`;
      }
    }
  }

  return items;
}

export function parseDingTalkWeeklyReport(markdown: string): ParsedDingTalkReport {
  if (!markdown || !markdown.trim()) {
    throw new Error('周报正文为空，无法解析填写内容');
  }

  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sections: Record<'work' | 'projectHours' | 'nextWeek' | 'totalHours', { inline: string; lines: string[] }> = {
    work: { inline: '', lines: [] },
    projectHours: { inline: '', lines: [] },
    nextWeek: { inline: '', lines: [] },
    totalHours: { inline: '', lines: [] },
  };
  const foundKeys = new Set<'work' | 'projectHours' | 'nextWeek' | 'totalHours'>();
  let currentKey: 'work' | 'projectHours' | 'nextWeek' | 'totalHours' | null = null;

  for (const line of lines) {
    const header = matchSectionHeader(line);
    if (header) {
      currentKey = header.key;
      foundKeys.add(header.key);
      if (header.inlineValue) {
        sections[header.key].inline = header.inlineValue;
      }
      continue;
    }
    if (currentKey) {
      // 如果遇到其他顶级 ## 标题且不是工作项子标题，结束当前字段块
      if (/^##\s+/.test(line.trim()) && currentKey !== 'work') {
        currentKey = null;
        continue;
      }
      sections[currentKey].lines.push(line);
    }
  }

  const isRd4 =
    foundKeys.has('work') &&
    (foundKeys.has('projectHours') || foundKeys.has('nextWeek') || foundKeys.has('totalHours'));

  let workItems = foundKeys.has('work')
    ? parseWorkItemsFromLines(sections.work.lines)
    : [];

  // 情况 B（非研发四组模板）：从全文抓取工作条目（跳过下周计划/项目耗时/总工时段落）
  if (!workItems.length) {
    const bodyLines: string[] = [];
    let skipSection = false;
    for (const line of lines) {
      const h = matchSectionHeader(line);
      if (h) {
        skipSection = h.key !== 'work';
        continue;
      }
      if (/^#{1,3}\s+.*(下周|计划|耗时|工时)/.test(line.trim())) {
        skipSection = true;
        continue;
      }
      if (/^#{1,3}\s+/.test(line.trim()) && skipSection) {
        skipSection = false;
      }
      if (!skipSection) bodyLines.push(line);
    }
    workItems = parseWorkItemsFromLines(bodyLines);
  }

  if (!workItems.length) {
    throw new Error('未能从周报正文中提取出任何工作内容条目，请确认周报格式包含列表或编号项');
  }

  const projectHoursText = parseProjectHoursBlock(
    sections.projectHours.lines,
    sections.projectHours.inline,
  );
  const nextWeekRaw = [
    sections.nextWeek.inline,
    ...sections.nextWeek.lines.map((l) => stripMarkdownInline(l.replace(/^[-*•]\s+|^\d+[.、)]\s+/, ''))),
  ]
    .filter(Boolean)
    .join('；');
  const nextWeekSummary = nextWeekRaw || null;
  const totalHoursRaw =
    sections.totalHours.inline ||
    sections.totalHours.lines.map((l) => l.trim()).find(Boolean) ||
    '';
  const totalHours = totalHoursRaw ? extractTotalHoursNumber(totalHoursRaw) : null;

  const missingBottomFields: string[] = [];
  if (!nextWeekSummary) missingBottomFields.push('下周工作简单说明');
  if (!totalHours) missingBottomFields.push('总工时');
  if (!projectHoursText) missingBottomFields.push('项目耗时');

  return {
    format: isRd4 ? 'rd4_template' : 'generic',
    workItems,
    projectHoursText,
    nextWeekSummary,
    totalHours,
    missingBottomFields,
  };
}

// 将「项目耗时」文本（如「AI平台/科研管理赋能平台，40 小时」）拆成（项目名，小时数），兼容钉钉两列表格
export function splitProjectHoursPair(text: string): { project: string; hours: string | null } {
  const trimmed = text.trim();
  const m = trimmed.match(/^(.*?)[，,：:\s]+(\d+(?:\.\d+)?)\s*(?:小时|h|H|天)?$/);
  if (m && m[1].trim()) {
    return { project: m[1].trim(), hours: m[2] };
  }
  const numMatch = trimmed.match(/(\d+(?:\.\d+)?)/);
  return {
    project: trimmed.replace(/[，,：:\s]*\d+(?:\.\d+)?\s*(?:小时|h|H|天)?$/, '').trim() || trimmed,
    hours: numMatch ? numMatch[1] : null,
  };
}
