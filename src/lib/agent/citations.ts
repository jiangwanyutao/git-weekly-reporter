import type { CommitLog, InlineCitationInfo } from '../../types/index.ts';

export interface ParsedReportItem {
  key: string;
  project: string;
  index: number;
  text: string;
  citation?: InlineCitationInfo;
}

export interface ParsedReportGroup {
  name: string;
  items: ParsedReportItem[];
}

// 常见停用词与无区分度的动词前缀（避免所有条目都因为“优化/修复”误匹配）
const STOP_WORDS = new Set([
  'feat',
  'fix',
  'chore',
  'refactor',
  'docs',
  'style',
  'perf',
  'test',
  'build',
  'ci',
  'revert',
  'update',
  'add',
  'remove',
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  '功能',
  '优化',
  '修复',
  '新增',
  '支持',
  '完成',
  '调整',
  '改进',
  '更新',
  '问题',
  '处理',
  '实现',
  '提升',
  '页面',
  '系统',
  '用户',
  '其他',
  '相关',
]);

// 把一段中文/英文拆分成用于重合度匹配的词元集合（英文词 + 中文 2-gram）
export function tokenizeForCitation(text: string): Set<string> {
  const cleaned = text
    .replace(/^\s*(feat|fix|chore|refactor|docs|style|perf|test|build|ci|revert)(\([^)]*\))?!?[:：]\s*/i, '')
    .replace(/[*`_~#>\[\]()（）【】「」:：,，.。、;；!！?？/\\-]+/g, ' ')
    .toLowerCase();

  const tokens = new Set<string>();
  const english = cleaned.match(/[a-z0-9]{2,}/g) ?? [];
  for (const word of english) {
    if (!STOP_WORDS.has(word)) tokens.add(word);
  }

  const cjkSegments = cleaned.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const seg of cjkSegments) {
    for (let i = 0; i < seg.length - 1; i++) {
      const bi = seg.slice(i, i + 2);
      if (!STOP_WORDS.has(bi)) tokens.add(bi);
    }
  }
  return tokens;
}

// 识别「本周工作内容」正文栏目标题（用于从非工作栏目恢复计数，兼容研发四组周报与本周完成模板）
const WORK_SECTION_RE =
  /^(?:#{1,6}\s+)?(?:\*\*)?(?:详细工作内容|工作内容情况|二、\s*本周完成|本周完成)(?:\*\*)?[：:]?(?:\*\*)?\s*$/;

// 识别不属于「本周工作内容 / 主要成果」的栏目（研发四组周报的项目耗时/下周工作简单说明/总工时、复盘类栏目、周/月/年总结的脉络与下阶段重点）
const NON_WORK_SECTION_RE =
  /^(?:#{1,6}\s+)?(?:\*\*)?(?:(?:项目耗时|下周工作简单说明|总工时)(?:\*\*)?[：:]|(?:\*\*)?(?:(?:[一二三四五六七八九十]+、\s*)?(?:下周工作|下周计划|本周复盘|工作复盘|复盘|待补充|上周计划兑现|卡住的事|按周推进脉络|按月推进脉络|月度推进脉络|季度推进脉络|季度脉络|推进脉络|阶段脉络|下月重点|下阶段重点|后续重点)|工时)(?:\*\*)?[：:]?(?:\*\*)?\s*$)/;

// 识别位于所有项目工作条目之后的尾部字段或栏目，用于在结构化视图中完整展示
const TRAILING_SECTION_RE =
  /^(?:#{1,6}\s+)?(?:\*\*)?(?:(?:项目耗时|下周工作简单说明|总工时)(?:\*\*)?[：:]|(?:下周工作|下周计划|本周复盘|工作复盘|待补充|按周推进脉络|按月推进脉络|月度推进脉络|季度推进脉络|季度脉络|推进脉络|阶段脉络|下月重点|下阶段重点|后续重点)(?:\*\*)?[：:]?(?:\*\*)?\s*$)/;

// 解析周报 Markdown，提取按「【项目名】」分组的编号条目（不把下周工作/本周复盘/待补充算作项目条目）
export function parseReportGroups(markdown: string): ParsedReportGroup[] {
  const lines = markdown.split(/\r?\n/);
  const groups: ParsedReportGroup[] = [];
  let currentGroup: ParsedReportGroup | null = null;
  let globalIndex = 0;
  let ignoringSection = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 匹配项目标题：【项目名】 或 **【项目名】** 或 ### 【项目名】
    const projMatch = line.match(/^(?:#{1,6}\s+)?(?:\*\*)?【([^】]+)】/);
    if (projMatch) {
      const name = projMatch[1].trim();
      currentGroup = { name, items: [] };
      groups.push(currentGroup);
      ignoringSection = false;
      continue;
    }

    if (WORK_SECTION_RE.test(line)) {
      ignoringSection = false;
      continue;
    }

    if (NON_WORK_SECTION_RE.test(line)) {
      ignoringSection = true;
      continue;
    }

    if (ignoringSection) continue;

    // 匹配编号条目：1. xxx 或 1) xxx
    const itemMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (itemMatch) {
      if (!currentGroup) {
        currentGroup = { name: '本周工作', items: [] };
        groups.push(currentGroup);
      }
      globalIndex += 1;
      const text = itemMatch[1].trim();
      currentGroup.items.push({
        key: `${currentGroup.name}::${currentGroup.items.length}`,
        project: currentGroup.name,
        index: globalIndex,
        text,
      });
    }
  }

  return groups.filter((g) => g.items.length > 0);
}

// 提取第一个「【项目名】」之前的前置概览内容（如月度概况、年度概况、周报周期），跳过纯过渡小标题
const LEADING_WRAPPER_TITLE_RE =
  /^(?:#{1,6}\s+)?(?:\*\*)?(?:工作内容情况|本周工作内容|详细工作内容|主要成果(?:（按项目）|\(按项目\))?)(?:\*\*)?[：:]?(?:\*\*)?\s*$/;

export function extractReportLeadingSection(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  let firstProjectLine = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^(?:#{1,6}\s+)?(?:\*\*)?【([^】]+)】/.test(lines[i].trim())) {
      firstProjectLine = i;
      break;
    }
  }
  if (firstProjectLine <= 0) return '';
  const kept = lines
    .slice(0, firstProjectLine)
    .filter((l) => !LEADING_WRAPPER_TITLE_RE.test(l.trim()));
  return kept.join('\n').trim();
}

// 提取项目工作条目之后的尾部栏目（如下周工作、本周复盘、待补充），用于在结构化视图中完整展示
export function extractReportTrailingSections(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  let lastProjectLine = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^(?:#{1,6}\s+)?(?:\*\*)?【([^】]+)】/.test(lines[i].trim())) {
      lastProjectLine = i;
    }
  }
  const searchFrom = lastProjectLine >= 0 ? lastProjectLine + 1 : 0;
  for (let i = searchFrom; i < lines.length; i += 1) {
    if (TRAILING_SECTION_RE.test(lines[i].trim())) {
      return lines.slice(i).join('\n').trim();
    }
  }
  return '';
}

// 计算单条周报与单条提交的词语重合得分（确定性算法）
function overlapScore(itemTokens: Set<string>, commitTokens: Set<string>): { hits: number; score: number } {
  if (itemTokens.size === 0 || commitTokens.size === 0) return { hits: 0, score: 0 };
  let hits = 0;
  for (const tok of commitTokens) {
    if (itemTokens.has(tok)) hits += 1;
  }
  if (hits === 0) return { hits: 0, score: 0 };
  // 使用重合数 + 归一化比例，优先命中词更多的真实相关提交
  const union = itemTokens.size + commitTokens.size - hits;
  const jaccard = hits / union;
  const recall = hits / Math.min(itemTokens.size, commitTokens.size);
  return { hits, score: hits * 0.45 + recall * 0.4 + jaccard * 0.15 };
}

function formatCommitDateShort(date: string): string {
  const m = date.match(/\d{4}-(\d{2}-\d{2})\s+(\d{2}:\d{2})/);
  return m ? `${m[1]} ${m[2]}` : date.slice(0, 16);
}

// 确定性 Inline Citation 匹配：只在同一项目内按词语重合度匹配提交；匹配不到就不返回，绝不编造
export function matchReportCitations(
  markdown: string,
  commits: CommitLog[],
): Record<string, InlineCitationInfo> {
  const result: Record<string, InlineCitationInfo> = {};
  if (!markdown.trim() || commits.length === 0) return result;

  const groups = parseReportGroups(markdown);
  const commitsByProject = new Map<string, { commit: CommitLog; tokens: Set<string> }[]>();
  for (const commit of commits) {
    const key = commit.project.trim().toLowerCase();
    const list = commitsByProject.get(key) ?? [];
    list.push({ commit, tokens: tokenizeForCitation(commit.message) });
    commitsByProject.set(key, list);
  }

  for (const group of groups) {
    const candidates = commitsByProject.get(group.name.trim().toLowerCase());
    if (!candidates || candidates.length === 0) continue;

    for (const item of group.items) {
      const itemTokens = tokenizeForCitation(item.text);
      if (itemTokens.size === 0) continue;

      const scored = candidates
        .map((c) => ({ commit: c.commit, ...overlapScore(itemTokens, c.tokens) }))
        .filter((s) => s.hits >= 2 || (s.hits === 1 && s.score >= 0.72))
        .sort((a, b) => b.score - a.score || b.hits - a.hits || a.commit.hash.localeCompare(b.commit.hash));

      if (scored.length === 0) continue;

      const topScore = scored[0].score;
      const matched = scored.filter((s) => s.score >= topScore * 0.65).slice(0, 5);
      const hashes = matched.map((m) => m.commit.hash.slice(0, 7));

      if (matched.length === 1) {
        const c = matched[0].commit;
        const shortHash = c.hash.slice(0, 7);
        const branch = c.branch ? ` · ${c.branch}` : '';
        result[item.key] = {
          label: shortHash,
          title: c.message,
          meta: `${c.project}${branch} · ${formatCommitDateShort(c.date)}`,
          hashes,
        };
      } else {
        const shown = hashes.slice(0, 4).join(' · ');
        result[item.key] = {
          label: `+${matched.length}`,
          title: `${matched.length} 条提交`,
          meta: matched.length > 4 ? `${shown} · …` : shown,
          hashes,
        };
      }
    }
  }

  return result;
}
