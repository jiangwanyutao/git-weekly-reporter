import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregateCommits, formatForPrompt } from '../src/lib/commits.ts';
import { buildReportUserPrompt, generateWeeklyReport } from '../src/lib/glm.ts';
import {
  DEFAULT_MCP_SETTINGS,
  buildMcpSnippet,
  buildMcpUrl,
  formatRelativeTime,
  generateMcpToken,
  maskMcpToken,
  migrateMcpSettings,
  validateMcpPort,
} from '../src/lib/mcp.ts';
import { executeMcpTool } from '../src/lib/mcp-tools.ts';
import { PROMPT_TEMPLATES } from '../src/store/prompt-templates.ts';
import type { AppSettings, CommitLog, Project, Report } from '../src/types/index.ts';

function createFixtureState(): { projects: Project[]; settings: AppSettings; reports: Report[] } {
  const projects: Project[] = [
    {
      id: 'p1',
      name: 'alpha-repo',
      alias: '阿尔法平台',
      path: 'D:\\code\\alpha-repo',
      enabled: true,
      branchMode: 'all',
      authorMode: 'inherit',
    },
    {
      id: 'p2',
      name: 'beta-repo',
      alias: '',
      path: 'D:\\code\\beta-repo',
      enabled: true,
      branchMode: 'specific',
      branch: 'develop',
      authorMode: 'specific',
      author: 'alice',
    },
    {
      id: 'p3',
      name: 'disabled-repo',
      alias: '已停用仓库',
      path: 'D:\\code\\disabled-repo',
      enabled: false,
      branchMode: 'current',
      authorMode: 'all',
    },
  ];

  const settings: AppSettings = {
    authorName: '张三',
    activeProviderId: 'glm',
    providers: [],
    promptTemplateId: 'feature-merge',
    promptTemplate: PROMPT_TEMPLATES[0].content,
    customTemplates: [
      {
        id: 'user-custom-1',
        name: '简短版周报',
        description: '适合快速同步',
        content: '以下是提交：\n{{commits}}\n请总结。',
      },
    ],
    notionApiKey: 'secret_should_never_leak',
    notionParentPageId: '',
    notionSyncMode: 'append',
    notionContentMode: 'markdown',
    notionAutoSync: false,
    proxyEnabled: false,
    proxyUrl: '',
    mcp: { ...DEFAULT_MCP_SETTINGS },
  };

  return { projects, settings, reports: [] };
}

test('buildReportUserPrompt 与应用内 generateWeeklyReport 发给模型的提示词逐字一致，并正确处理特殊替换符号', async () => {
  const template = '前置说明\n{{commits}}\n尾部要求';
  const commits = '### 项目 A\n- feat: 支持 $& 与 $1 符号转义';
  const projectContext = '\n## 项目 [项目 A]\n简介: 用于测试的仓库\n';

  const actual = buildReportUserPrompt(template, commits, projectContext);
  const expected =
    '前置说明\n### 项目 A\n- feat: 支持 $& 与 $1 符号转义\n尾部要求\n\n' +
    '# 项目背景信息（仅供你理解项目用途，不要把这些背景本身写进周报）\n' +
    '以下是各相关项目的自动分析结果（来自 README、package.json 等）。每段以「## 项目 [项目名]」开头，其中的项目名与上方提交记录中每条前的 [项目名] 前缀一一对应，请据此把提交准确归类到对应项目，并在周报中沿用该项目名：\n' +
    `${projectContext}\n`;

  assert.equal(actual, expected);

  // 直接拦截 generateWeeklyReport 的请求体，证明与应用内生成完全逐字一致
  let capturedUserPrompt = '';
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    capturedUserPrompt = body.messages?.find((m: { role: string }) => m.role === 'user')?.content ?? '';
    const sse =
      'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    return new Response(sse, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  }) as typeof fetch;

  try {
    const state = createFixtureState();
    state.settings.promptTemplate = template;
    state.settings.activeProviderId = 'openai-test';
    state.settings.providers = [
      {
        id: 'openai-test',
        name: 'Test',
        protocol: 'openai',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        model: 'gpt-test',
      },
    ];
    await generateWeeklyReport(state.settings, template, commits, projectContext, () => {});
  } finally {
    globalThis.fetch = origFetch;
  }

  assert.equal(capturedUserPrompt, actual);
});

test('validateMcpPort 校验端口边界值并在关闭时跳过校验', () => {
  assert.equal(validateMcpPort('1024', true), null);
  assert.equal(validateMcpPort(3917, true), null);
  assert.equal(validateMcpPort('65535', true), null);

  for (const invalid of ['0', '80', '1023', '65536', '', 'abc', '3917.5', '-1']) {
    assert.equal(
      validateMcpPort(invalid, true),
      '端口要填 1024 到 65535 之间的整数',
      `预期拒绝端口：${invalid}`,
    );
  }

  assert.equal(validateMcpPort('abc', false), null);
  assert.equal(validateMcpPort('80', false), null);
});

test('migrateMcpSettings 为老配置补齐默认 MCP 设置并规整异常字段', () => {
  const migratedMissing = migrateMcpSettings({ authorName: '测试' });
  assert.deepEqual(migratedMissing.mcp, DEFAULT_MCP_SETTINGS);

  const migratedPartial = migrateMcpSettings({
    mcp: { enabled: true, host: '0.0.0.0', port: 99999, token: 'gwr_mcp_abc' },
  });
  assert.deepEqual(migratedPartial.mcp, {
    enabled: true,
    host: '0.0.0.0',
    port: 3917,
    token: 'gwr_mcp_abc',
  });
});

test('generateMcpToken、maskMcpToken、buildMcpUrl、buildMcpSnippet 与 formatRelativeTime 行为正确', () => {
  const token = generateMcpToken();
  assert.match(token, /^gwr_mcp_[0-9a-f]{32}$/);
  assert.equal(maskMcpToken(token), `${token.slice(0, 8)}${'•'.repeat(18)}${token.slice(-4)}`);
  assert.equal(maskMcpToken(''), '');

  assert.equal(buildMcpUrl('127.0.0.1', 3917, '192.168.1.23'), 'http://127.0.0.1:3917/mcp');
  assert.equal(buildMcpUrl('0.0.0.0', 3917, '192.168.1.23'), 'http://192.168.1.23:3917/mcp');

  const claude = buildMcpSnippet('claude', 'http://127.0.0.1:3917/mcp', 'tok_1');
  assert.match(claude.text, /claude mcp add --transport http weekly-reporter/);
  assert.match(claude.text, /Bearer tok_1/);

  const codex = buildMcpSnippet('codex', 'http://127.0.0.1:3917/mcp', 'tok_1');
  assert.match(codex.text, /\[mcp_servers\.weekly-reporter\]/);
  assert.match(codex.text, /Authorization = "Bearer tok_1"/);

  const cursor = buildMcpSnippet('cursor', 'http://127.0.0.1:3917/mcp', 'tok_1');
  assert.equal(JSON.parse(cursor.text).mcpServers['weekly-reporter'].url, 'http://127.0.0.1:3917/mcp');

  const json = buildMcpSnippet('json', 'http://127.0.0.1:3917/mcp', 'tok_1');
  assert.equal(JSON.parse(json.text).mcpServers['weekly-reporter'].type, 'http');

  assert.equal(formatRelativeTime(10_000, 15_000), '刚刚');
  assert.equal(formatRelativeTime(10_000, 45_000), '35 秒前');
  assert.equal(formatRelativeTime(0, 180_000), '3 分钟前');
});

test('list_projects 只返回启用的项目且不包含停用项目', async () => {
  const state = createFixtureState();
  const res = (await executeMcpTool('list_projects', {}, state, {
    fetchGitLogs: async () => [],
    getProjectContext: async () => '',
  })) as { projects: Array<{ name: string; alias: string | null }> };

  assert.deepEqual(
    res.projects.map((p) => p.name),
    ['alpha-repo', 'beta-repo'],
  );
  assert.equal(res.projects[0].alias, '阿尔法平台');
  assert.equal(res.projects[1].alias, null);
});

test('get_commits 严格校验日期、日期区间与项目名，并支持显式 author 覆盖', async () => {
  const state = createFixtureState();
  const calls: Array<{ project: Project; globalAuthor: string; since?: string; until?: string }> = [];
  const deps = {
    fetchGitLogs: async (
      project: Project,
      globalAuthor: string,
      since?: string,
      until?: string,
    ): Promise<CommitLog[]> => {
      calls.push({ project, globalAuthor, since, until });
      return [
        {
          hash: 'abc1234',
          author: globalAuthor || '张三',
          date: '2026-12-16 10:00:00',
          message: 'feat: 新增 MCP 服务',
          project: project.alias || project.name,
          branch: 'main',
        },
      ];
    },
    getProjectContext: async () => '',
  };

  await assert.rejects(
    () => executeMcpTool('get_commits', { since: '2026/12/01', until: '2026-12-17' }, state, deps),
    /格式不对/,
  );
  await assert.rejects(
    () => executeMcpTool('get_commits', { since: '2026-02-30', until: '2026-03-01' }, state, deps),
    /不是有效的日期/,
  );
  await assert.rejects(
    () => executeMcpTool('get_commits', { since: '2026-12-18', until: '2026-12-17' }, state, deps),
    /不能晚于/,
  );
  await assert.rejects(
    () =>
      executeMcpTool(
        'get_commits',
        { since: '2026-12-14', until: '2026-12-18', projects: ['disabled-repo'] },
        state,
        deps,
      ),
    /找不到指定的项目：disabled-repo.*阿尔法平台 \(alpha-repo\).*beta-repo/,
  );

  // 按别名筛选 + 默认作者
  const resDefault = (await executeMcpTool(
    'get_commits',
    { since: '2026-12-14', until: '2026-12-18', projects: ['阿尔法平台'] },
    state,
    deps,
  )) as { count: number; commits: CommitLog[] };
  assert.equal(resDefault.count, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].project.id, 'p1');
  assert.equal(calls[0].globalAuthor, '张三');
  assert.equal(calls[0].since, '2026-12-14 00:00:00');
  assert.equal(calls[0].until, '2026-12-18 23:59:59');

  // 显式 author 覆盖项目自带的 authorMode
  calls.length = 0;
  await executeMcpTool(
    'get_commits',
    { since: '2026-12-14', until: '2026-12-18', projects: ['beta-repo'], author: 'bob' },
    state,
    deps,
  );
  assert.equal(calls[0].project.authorMode, 'specific');
  assert.equal(calls[0].project.author, 'bob');
});

test('list_prompt_templates 与 get_prompt_template 列出内置和自建模板并校验 ID', async () => {
  const state = createFixtureState();
  const deps = { fetchGitLogs: async () => [], getProjectContext: async () => '' };

  const listed = (await executeMcpTool('list_prompt_templates', {}, state, deps)) as {
    templates: Array<{ id: string; builtin: boolean; active: boolean }>;
  };
  assert.equal(listed.templates.some((t) => t.id === 'feature-merge' && t.builtin && t.active), true);
  assert.equal(listed.templates.some((t) => t.id === 'user-custom-1' && !t.builtin && !t.active), true);

  const got = (await executeMcpTool('get_prompt_template', { id: 'user-custom-1' }, state, deps)) as {
    id: string;
    content: string;
  };
  assert.equal(got.id, 'user-custom-1');
  assert.equal(got.content, '以下是提交：\n{{commits}}\n请总结。');

  await assert.rejects(
    () => executeMcpTool('get_prompt_template', { id: 'not-exist' }, state, deps),
    /找不到 ID 为「not-exist」/,
  );
});

test('build_report_prompt 返回与应用内生成逐字一致的提示词', async () => {
  const state = createFixtureState();
  const sampleLogs: CommitLog[] = [
    {
      hash: '1111111',
      author: '张三',
      date: '2026-12-16 14:30:00',
      message: 'feat(mcp): 新增本地 HTTP MCP 服务',
      project: '阿尔法平台',
      branch: 'main',
    },
    {
      hash: '2222222',
      author: '张三',
      date: '2026-12-15 10:15:00',
      message: 'fix(settings): 修复端口校验提示位置',
      project: '阿尔法平台',
      branch: 'main',
    },
  ];
  const ctxText = '\n[项目: 阿尔法平台]\n简介: 周报助手\n';

  const res = (await executeMcpTool(
    'build_report_prompt',
    { since: '2026-12-14', until: '2026-12-18', template_id: 'user-custom-1', projects: ['alpha-repo'] },
    state,
    {
      fetchGitLogs: async () => sampleLogs,
      getProjectContext: async () => ctxText,
    },
  )) as {
    prompt: string;
    template: { id: string; name: string };
    commitCount: number;
    projects: string[];
  };

  const expectedCommits = formatForPrompt(aggregateCommits(sampleLogs));
  const expectedPrompt = buildReportUserPrompt(
    state.settings.customTemplates![0].content,
    expectedCommits,
    ctxText,
  );

  assert.equal(res.prompt, expectedPrompt);
  assert.equal(res.template.id, 'user-custom-1');
  assert.equal(res.commitCount, 2);
  assert.deepEqual(res.projects, ['阿尔法平台']);
});

test('save_report 严格校验参数并生成完整 Report 字段，同日期范围不覆盖旧周报', async () => {
  const state = createFixtureState();
  const savedReports: Report[] = [];
  const sampleLogs: CommitLog[] = [
    {
      hash: 'aaa1111',
      author: '张三',
      date: '2026-12-16 14:30:00',
      message: 'feat(mcp): 支持保存周报',
      project: '阿尔法平台',
      branch: 'main',
    },
    {
      hash: 'bbb2222',
      author: '张三',
      date: '2026-12-17 09:00:00',
      message: 'fix(history): 展示 MCP 来源标签',
      project: '阿尔法平台',
      branch: 'feature/mcp',
    },
  ];
  const deps = {
    fetchGitLogs: async (project: Project) =>
      project.id === 'p1' ? sampleLogs : [],
    getProjectContext: async () => '',
    addReport: (report: Report) => {
      savedReports.unshift(report);
    },
    clientName: 'Claude Code',
  };

  // 参数校验
  await assert.rejects(
    () =>
      executeMcpTool(
        'save_report',
        { since: '2026-02-30', until: '2026-03-01', content: '# 周报' },
        state,
        deps,
      ),
    /不是有效的日期/,
  );
  await assert.rejects(
    () =>
      executeMcpTool(
        'save_report',
        { since: '2026-12-18', until: '2026-12-14', content: '# 周报' },
        state,
        deps,
      ),
    /不能晚于/,
  );
  await assert.rejects(
    () =>
      executeMcpTool(
        'save_report',
        { since: '2026-12-14', until: '2026-12-18', content: '   \n\t  ' },
        state,
        deps,
      ),
    /content 不能为空/,
  );
  await assert.rejects(
    () =>
      executeMcpTool(
        'save_report',
        { since: '2026-12-14', until: '2026-12-18', content: '# 周报', projects: ['不存在的项目'] },
        state,
        deps,
      ),
    /找不到指定的项目/,
  );
  await assert.rejects(
    () =>
      executeMcpTool(
        'save_report',
        { since: '2026-12-14', until: '2026-12-18', content: '# 周报', template_id: 'no-such-tpl' },
        state,
        deps,
      ),
    /找不到 ID 为「no-such-tpl」/,
  );
  assert.equal(savedReports.length, 0);

  // 未传 projects：自动统计该区间内有提交的启用项目
  const r1 = (await executeMcpTool(
    'save_report',
    {
      since: '2026-12-14',
      until: '2026-12-18',
      content: '  # 本周周报\n\n- 完成 MCP 保存功能  ',
      template_id: 'user-custom-1',
    },
    state,
    deps,
  )) as { id: string; createdAt: number };
  assert.ok(r1.id);
  assert.equal(typeof r1.createdAt, 'number');
  assert.equal(savedReports.length, 1);
  assert.deepEqual(savedReports[0], {
    id: r1.id,
    createdAt: r1.createdAt,
    dateRange: { start: '2026-12-14', end: '2026-12-18' },
    content: '# 本周周报\n\n- 完成 MCP 保存功能',
    status: 'generated',
    projects: ['阿尔法平台'],
    branches: ['main', 'feature/mcp'],
    totalCommits: 2,
    source: { kind: 'mcp', client: 'Claude Code' },
  });

  // 同一时间范围再存一次（显式传 projects）：另存一份，不覆盖
  const r2 = (await executeMcpTool(
    'save_report',
    {
      since: '2026-12-14',
      until: '2026-12-18',
      content: '# 第二份周报',
      projects: ['beta-repo'],
    },
    state,
    deps,
  )) as { id: string; createdAt: number };
  assert.notEqual(r2.id, r1.id);
  assert.equal(savedReports.length, 2);
  assert.deepEqual(savedReports[0].projects, ['beta-repo']);
  assert.equal(savedReports[0].totalCommits, 0);
  assert.deepEqual(savedReports[0].branches, []);
  assert.deepEqual(savedReports[0].source, { kind: 'mcp', client: 'Claude Code' });
});

test('list_reports 支持单日期命中、范围命中、无匹配说明、倒序排序、字段过滤及 limit 上限', async () => {
  const state = createFixtureState();
  state.reports = [
    {
      id: 'rep-nov',
      createdAt: 1000,
      dateRange: { start: '2026-11-23', end: '2026-11-27' },
      content: '# 11 月最后一周周报',
      status: 'generated',
      projects: ['阿尔法平台'],
      branches: ['main'],
      totalCommits: 5,
    },
    {
      id: 'rep-dec-w1',
      createdAt: 2000,
      dateRange: { start: '2026-12-07', end: '2026-12-11' },
      content: '# 12 月第 2 周周报',
      status: 'generated',
      projects: ['beta-repo'],
      branches: ['develop'],
      totalCommits: 8,
      templateId: 'feature-merge',
    },
    {
      id: 'rep-dec-w2-old',
      createdAt: 3000,
      dateRange: { start: '2026-12-14', end: '2026-12-18' },
      content: '# 12 月第 3 周周报（旧版）',
      status: 'generated',
      projects: ['阿尔法平台'],
      branches: ['main'],
      totalCommits: 12,
    },
    {
      id: 'rep-dec-w2-mcp',
      createdAt: 4000,
      dateRange: { start: '2026-12-14', end: '2026-12-18' },
      content: '# 12 月第 3 周周报（MCP）',
      status: 'generated',
      projects: ['阿尔法平台', 'beta-repo'],
      branches: ['main', 'develop'],
      totalCommits: 15,
      templateId: 'user-custom-1',
      source: { kind: 'mcp', client: 'Claude Code' },
    },
  ];
  const deps = { fetchGitLogs: async () => [], getProjectContext: async () => '' };

  // 1) 单个日期命中：2026-12-16 落在 12-14 ~ 12-18 内，同 end 按 createdAt 倒序
  const byDate = (await executeMcpTool(
    'list_reports',
    { date: '2026-12-16' },
    state,
    deps,
  )) as { reports: Array<Record<string, unknown>>; count: number; total: number };
  assert.equal(byDate.count, 2);
  assert.equal(byDate.total, 2);
  assert.deepEqual(
    byDate.reports.map((r) => r.id),
    ['rep-dec-w2-mcp', 'rep-dec-w2-old'],
  );
  assert.deepEqual(byDate.reports[0], {
    id: 'rep-dec-w2-mcp',
    kind: 'weekly',
    dateRange: { start: '2026-12-14', end: '2026-12-18' },
    createdAt: 4000,
    status: 'generated',
    projects: ['阿尔法平台', 'beta-repo'],
    totalCommits: 15,
    templateId: 'user-custom-1',
    source: { kind: 'mcp', client: 'Claude Code' },
    content: '# 12 月第 3 周周报（MCP）',
  });
  // 无 templateId 时不输出该键
  assert.equal('templateId' in byDate.reports[1], false);
  assert.equal(byDate.reports[1].source, null);

  // 2) 范围命中：区间重叠即可命中（2026-12-10 至 2026-12-15 与 w1 和 w2 均有重叠），按 dateRange.end 倒序
  const byRange = (await executeMcpTool(
    'list_reports',
    { since: '2026-12-10', until: '2026-12-15', include_content: false },
    state,
    deps,
  )) as { reports: Array<Record<string, unknown>>; count: number; total: number };
  assert.deepEqual(
    byRange.reports.map((r) => r.id),
    ['rep-dec-w2-mcp', 'rep-dec-w2-old', 'rep-dec-w1'],
  );
  assert.equal('content' in byRange.reports[0], false);

  // 3) 都不传时返回最近的周报，按 dateRange.end 倒序
  const allRecent = (await executeMcpTool('list_reports', {}, state, deps)) as {
    reports: Array<{ id: string }>;
    count: number;
  };
  assert.deepEqual(
    allRecent.reports.map((r) => r.id),
    ['rep-dec-w2-mcp', 'rep-dec-w2-old', 'rep-dec-w1', 'rep-nov'],
  );

  // 4) 没有匹配时返回空列表和说明，不报错
  const empty = (await executeMcpTool(
    'list_reports',
    { date: '2025-01-01' },
    state,
    deps,
  )) as { reports: unknown[]; count: number; total: number; message?: string };
  assert.deepEqual(empty.reports, []);
  assert.equal(empty.count, 0);
  assert.equal(empty.total, 0);
  assert.match(empty.message ?? '', /2025-01-01/);

  // 5) limit 默认 10、上限 50
  const manyState = createFixtureState();
  manyState.reports = Array.from({ length: 65 }, (_, i) => ({
    id: `rep-${i}`,
    createdAt: 1000 + i,
    dateRange: { start: '2026-12-01', end: '2026-12-05' },
    content: `# 第 ${i} 份`,
    status: 'generated' as const,
  }));
  const defaultLimit = (await executeMcpTool('list_reports', {}, manyState, deps)) as {
    reports: unknown[];
    count: number;
    total: number;
  };
  assert.equal(defaultLimit.count, 10);
  assert.equal(defaultLimit.total, 65);

  const cappedLimit = (await executeMcpTool('list_reports', { limit: 100 }, manyState, deps)) as {
    reports: unknown[];
    count: number;
    total: number;
  };
  assert.equal(cappedLimit.count, 50);
  assert.equal(cappedLimit.reports.length, 50);
  assert.equal(cappedLimit.total, 65);
});

test('list_reports 校验日期格式、区间顺序、date 与范围互斥及非法参数', async () => {
  const state = createFixtureState();
  const deps = { fetchGitLogs: async () => [], getProjectContext: async () => '' };

  await assert.rejects(
    () => executeMcpTool('list_reports', { date: '2026/12/16' }, state, deps),
    /格式不对/,
  );
  await assert.rejects(
    () => executeMcpTool('list_reports', { date: '2026-02-30' }, state, deps),
    /不是有效的日期/,
  );
  await assert.rejects(
    () => executeMcpTool('list_reports', { since: '2026-12-20', until: '2026-12-10' }, state, deps),
    /不能晚于/,
  );
  await assert.rejects(
    () =>
      executeMcpTool(
        'list_reports',
        { date: '2026-12-16', since: '2026-12-01', until: '2026-12-18' },
        state,
        deps,
      ),
    /不能与 since 或 until 同时传入/,
  );
  await assert.rejects(
    () => executeMcpTool('list_reports', { date: '2026-12-16', since: '2026-12-01' }, state, deps),
    /不能与 since 或 until 同时传入/,
  );
  await assert.rejects(
    () => executeMcpTool('list_reports', { limit: 0 }, state, deps),
    /limit 必须是正整数/,
  );
  await assert.rejects(
    () => executeMcpTool('list_reports', { include_content: 'yes' }, state, deps),
    /include_content 必须是布尔值/,
  );
});

test('get_report 返回单份周报完整内容并在找不到或参数缺失时报错', async () => {
  const state = createFixtureState();
  state.reports = [
    {
      id: 'rep-target',
      createdAt: 5000,
      dateRange: { start: '2026-12-14', end: '2026-12-18' },
      content: '# 完整周报正文\n\n- 完成 list_reports 与 get_report',
      status: 'generated',
      projects: ['阿尔法平台'],
      branches: ['main'],
      totalCommits: 9,
      templateId: 'few-commits',
      source: { kind: 'mcp', client: 'Codex' },
    },
  ];
  const deps = { fetchGitLogs: async () => [], getProjectContext: async () => '' };

  const got = (await executeMcpTool('get_report', { id: 'rep-target' }, state, deps)) as Record<
    string,
    unknown
  >;
  assert.deepEqual(got, {
    id: 'rep-target',
    kind: 'weekly',
    dateRange: { start: '2026-12-14', end: '2026-12-18' },
    createdAt: 5000,
    status: 'generated',
    projects: ['阿尔法平台'],
    branches: ['main'],
    totalCommits: 9,
    templateId: 'few-commits',
    source: { kind: 'mcp', client: 'Codex' },
    content: '# 完整周报正文\n\n- 完成 list_reports 与 get_report',
  });

  // 月度总结在 list_reports 与 get_report 中应原样返回 kind 与 sourceReportIds
  state.reports.push({
    id: 'rep-monthly-dec',
    kind: 'monthly',
    sourceReportIds: ['rep-target'],
    createdAt: 6000,
    dateRange: { start: '2026-12-01', end: '2026-12-31' },
    content: '## 阿尔法平台\n- 完成月度总结能力',
    status: 'generated',
    projects: ['阿尔法平台'],
    totalCommits: 9,
  });
  const gotMonthly = (await executeMcpTool(
    'get_report',
    { id: 'rep-monthly-dec' },
    state,
    deps,
  )) as Record<string, unknown>;
  assert.equal(gotMonthly.kind, 'monthly');
  assert.deepEqual(gotMonthly.sourceReportIds, ['rep-target']);

  await assert.rejects(
    () => executeMcpTool('get_report', { id: 'not-found-id' }, state, deps),
    /找不到 ID 为「not-found-id」/,
  );
  await assert.rejects(
    () => executeMcpTool('get_report', { id: '   ' }, state, deps),
    /id 不能为空/,
  );
});

