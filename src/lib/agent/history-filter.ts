import type { Report } from '../../types/index.ts';

export type HistoryScope = 'all' | 'month';

// 历史周报的搜索和「全部 / 本月」筛选（纯函数，按创建时间倒序）
export function filterAgentHistoryReports(
  reports: Report[],
  query: string,
  scope: HistoryScope,
  now: Date = new Date(),
): Report[] {
  const q = query.trim().toLowerCase();
  const targetYear = now.getFullYear();
  const targetMonth = now.getMonth();

  return reports
    .filter((report) => {
      if (scope === 'month') {
        const dt = new Date(report.createdAt);
        if (dt.getFullYear() !== targetYear || dt.getMonth() !== targetMonth) {
          return false;
        }
      }
      if (!q) return true;
      const inContent = report.content.toLowerCase().includes(q);
      const inProjects = (report.projects ?? []).join(' ').toLowerCase().includes(q);
      const inRange = `${report.dateRange.start} ${report.dateRange.end}`.toLowerCase().includes(q);
      const inTemplate = (report.templateName ?? '').toLowerCase().includes(q);
      const inSource = (report.source?.client ?? '').toLowerCase().includes(q);
      return inContent || inProjects || inRange || inTemplate || inSource;
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

// 列表两行摘要：去掉 Markdown 标题、加粗等符号
export function reportExcerpt(content: string): string {
  return content
    .replace(/^(#.*|\**周报周期.*)$/gm, '')
    .replace(/[*`>_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}
