import type { AppSettings, CommitLog, Report } from '../../types/index.ts';
import { getActiveProvider, streamModelText } from '../glm.ts';

// 基于已读取的 Git 提交记录流式回答统计/汇总类问题（支持全部 6 种协议）
export async function requestCommitsAnswer(
  settings: AppSettings,
  userInput: string,
  commits: CommitLog[],
  signal?: AbortSignal,
  onStream?: (content: string) => void,
  onReasoning?: (reasoning: string) => void,
): Promise<string> {
  const provider = getActiveProvider(settings);
  if (!provider) {
    throw new Error('未配置任何模型提供商，请先在设置页添加');
  }
  const byProject = new Map<string, CommitLog[]>();
  for (const c of commits) {
    const list = byProject.get(c.project) ?? [];
    list.push(c);
    byProject.set(c.project, list);
  }
  const statsLines = Array.from(byProject.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .map(([name, list]) => `- ${name}：${list.length} 条提交`)
    .join('\n');
  const sampleLines = commits
    .slice(0, 300)
    .map((c) => `- [${c.project}] ${c.date.slice(0, 10)} ${c.hash.slice(0, 7)} (${c.author}) ${c.message}`)
    .join('\n');

  const prompt = `你是「AI 周报助手」。请严格依据下面的真实 Git 提交记录回答用户问题，用清晰简洁的中文 Markdown 回复，不要编造未出现的项目或数字。

用户问题：${userInput}

按项目统计（共 ${commits.length} 条提交，${byProject.size} 个项目）：
${statsLines || '（无提交记录）'}

提交明细：
${sampleLines || '（无提交记录）'}`;

  const mockResponse = `共统计到 ${commits.length} 条提交，分布在 ${byProject.size} 个项目：\n\n${statsLines}`;
  const res = await streamModelText(settings, prompt, {
    maxTokens: 4096,
    onStream,
    onReasoning,
    signal,
    mockResponse,
  });
  return res.content.trim();
}

// 基于已查询到的历史周报正文流式汇总回答（支持全部 6 种协议）
export async function requestReportsSummaryAnswer(
  settings: AppSettings,
  userInput: string,
  reports: Report[],
  signal?: AbortSignal,
  onStream?: (content: string) => void,
  onReasoning?: (reasoning: string) => void,
): Promise<string> {
  const provider = getActiveProvider(settings);
  if (!provider) {
    throw new Error('未配置任何模型提供商，请先在设置页添加');
  }
  if (reports.length === 0) {
    const emptyText = '没有查到符合条件的历史周报，暂时无法汇总。';
    onStream?.(emptyText);
    return emptyText;
  }

  const reportsBody = reports
    .slice(0, 12)
    .map((r, idx) => {
      const range = `${r.dateRange.start} 至 ${r.dateRange.end}`;
      const projects = r.projects?.length ? `（涉及项目：${r.projects.join('、')}）` : '';
      return `### 周报 ${idx + 1}：${range}${projects}\n${r.content.trim().slice(0, 3000)}`;
    })
    .join('\n\n---\n\n');

  const prompt = `你是「AI 周报助手」。请严格依据以下已保存的历史周报正文，按用户要求进行汇总或回答。用清晰简洁的中文 Markdown 输出，不要编造周报中没有的内容。

用户要求：${userInput}

查到的历史周报（共 ${reports.length} 份）：
${reportsBody}`;

  const mockResponse = `已根据查到的 ${reports.length} 份历史周报完成汇总：\n\n` +
    reports.map((r) => `- ${r.dateRange.start} 至 ${r.dateRange.end}`).join('\n');
  const res = await streamModelText(settings, prompt, {
    maxTokens: 4096,
    onStream,
    onReasoning,
    signal,
    mockResponse,
  });
  return res.content.trim();
}

// 在当前周报基础上按用户要求流式改写为新版本（支持全部 6 种协议）
export async function requestRewriteReport(
  settings: AppSettings,
  originalContent: string,
  instruction: string,
  signal?: AbortSignal,
  onStream?: (content: string) => void,
  onReasoning?: (reasoning: string) => void,
): Promise<{ content: string; reasoning: string }> {
  const provider = getActiveProvider(settings);
  if (!provider) {
    throw new Error('未配置任何模型提供商，请先在设置页添加');
  }

  const prompt = `你是「AI 周报助手」。请严格基于下面这份已有周报，按照用户的改写要求输出改写后的完整周报正文。

改写要求：
${instruction}

约束：
- 只保留原周报中的真实工作事实，不要编造新项目、新功能或数字
- 保持原周报的栏目标题与项目分段格式不变（若原周报包含「工作内容情况」「项目耗时」「下周工作简单说明」「总工时」四字段，改写后仍保留这四个字段，且每条工作内容保持单行）
- 用平实自然的中文直说做了什么、修好了什么，不要在句末强行加「提升了用户体验」「使展示更完整」这类正确的废话，也不用「赋能、闭环、抓手、打通、收口」等套话
- 直接输出改写后的完整 Markdown 周报正文，不要加寒暄、解释或代码块壳

原周报正文：
${originalContent}`;

  const mockResponse = `${originalContent.trim().slice(0, 200)}\n\n（已按要求「${instruction}」精简改写）`;
  const res = await streamModelText(settings, prompt, {
    maxTokens: 8192,
    onStream,
    onReasoning,
    signal,
    mockResponse,
  });
  return {
    content: res.content.trim(),
    reasoning: res.reasoning,
  };
}
