import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PlanValidationError,
  buildPlannerPrompt,
  buildPlannerRetryPrompt,
  buildQuestionnaireFollowupInstruction,
  extractReportOutline,
  formatConversationHistory,
  parseAgentPlan,
  shouldShowExecutionPlan,
  truncateMessageText,
} from '../src/lib/agent/planner.ts';
import { queryReports } from '../src/lib/report-query.ts';
import {
  extractReportTrailingSections,
  matchReportCitations,
  parseReportGroups,
} from '../src/lib/agent/citations.ts';
import {
  deleteConversationState,
  findConversationReportIds,
  groupConversations,
  resolveConversationGroupKey,
} from '../src/lib/agent/conversations.ts';
import { computeNextAutoGenerate, formatNextAutoGenerate, getScheduleTriggerSlot } from '../src/lib/agent/scheduler.ts';
import {
  migrateAgentSettings,
  migratePersistedConversations,
  migratePersistedReports,
  normalizeConversationStatusText,
  stripHeavyConversationPayloads,
} from '../src/lib/agent/settings-validation.ts';
import { validateMcpPort } from '../src/lib/mcp.ts';
import { filterAgentHistoryReports } from '../src/lib/agent/history-filter.ts';
import type { AgentConversation, CommitLog, Report } from '../src/types/index.ts';

test('parseAgentPlan: 解析合法 JSON 计划与代码块包裹', () => {
  const raw = '```json\n' + JSON.stringify({
    summary: '读取提交并生成周报',
    steps: [
      { action: 'fetch_commits', title: '读取本周提交', since: '2026-12-14', until: '2026-12-18', projects: ['AI测试用例平台'] },
      { action: 'generate_report', title: '生成周报', template_id: 'completed-work' },
      { action: 'sync_notion' },
    ],
  }) + '\n```';

  const plan = parseAgentPlan(raw);
  assert.equal(plan.summary, '读取提交并生成周报');
  assert.equal(plan.steps.length, 3);
  assert.equal(plan.steps[0].action, 'fetch_commits');
  assert.deepEqual(plan.steps[0].action === 'fetch_commits' ? plan.steps[0].projects : null, ['AI测试用例平台']);
  assert.equal(plan.steps[1].action, 'generate_report');
  assert.equal(plan.steps[2].action, 'sync_notion');
});

test('planner: 重试提示词、问卷续跑指令、8 动作白名单、历史上下文与模板中文名', () => {
  // 重试提示词包含上次原文和解析错误
  const retryPrompt = buildPlannerRetryPrompt('原始提示词', '7 times 8 is 56.', '规划 JSON 解析失败');
  assert.ok(retryPrompt.includes('7 times 8 is 56.'));
  assert.ok(retryPrompt.includes('规划 JSON 解析失败'));
  assert.ok(retryPrompt.includes('9 种白名单'));

  // 构造 8 轮对话验证仅保留最近 6 轮、单条超 400 字截断、计划只留步骤标题与状态、周报只留标题与条目标题
  const sampleReport: Report = {
    id: 'rep-ctx-1',
    createdAt: 1700000000000,
    dateRange: { start: '2026-12-14', end: '2026-12-18' },
    templateId: 'completed-work',
    templateName: '标准工作周报',
    status: 'generated',
    content: '**【AI周报平台】**\n1. **重构对话上下文：** 详细正文段落非常长，这里模拟很多实现细节不应进入规划上下文。\n2. **支持周报查询：** 支持按日期范围检索并卡片展示。',
  };
  const reportsById = new Map<string, Report>([[sampleReport.id, sampleReport]]);
  const longText = '开头说明。' + '这是一段很长的历史对话内容。'.repeat(40);
  const messages = Array.from({ length: 8 }, (_, idx) => [
    {
      id: `u-${idx}`,
      role: 'user' as const,
      createdAt: 1700000000000 + idx * 2000,
      text: idx === 7 ? longText : `第 ${idx + 1} 轮提问`,
    },
    {
      id: `a-${idx}`,
      role: 'assistant' as const,
      createdAt: 1700000001000 + idx * 2000,
      plan:
        idx === 6
          ? {
              title: '计划',
              running: false,
              steps: [
                { id: 's1', label: '读取本周提交', status: 'done' as const },
                { id: 's2', label: '生成本周周报', status: 'done' as const },
              ],
            }
          : undefined,
      reportCard:
        idx === 6
          ? { reportId: sampleReport.id, rangeLabel: '本周周报 · 12-14 至 12-18', itemCount: 2 }
          : undefined,
      text: `第 ${idx + 1} 轮回复`,
    },
  ]).flat();

  const history = formatConversationHistory(messages, reportsById, 6);
  // 前 2 轮（第 1、2 轮）被裁掉，保留第 3~8 轮
  assert.equal(history.includes('第 1 轮提问'), false);
  assert.equal(history.includes('第 2 轮提问'), false);
  assert.ok(history.includes('第 3 轮提问'));
  assert.ok(history.includes('第 8 轮回复'));
  // 超 400 字消息被截断
  assert.ok(truncateMessageText(longText, 400).length <= 400);
  assert.equal(history.includes('这是一段很长的历史对话内容。'.repeat(30)), false);
  // 计划仅留步骤标题与状态，周报仅留标题与条目标题，不含冗长正文细节
  assert.ok(history.includes('[完成] 读取本周提交 → [完成] 生成本周周报'));
  assert.ok(history.includes('【AI周报平台】重构对话上下文、支持周报查询'));
  assert.equal(history.includes('模拟很多实现细节'), false);

  const plannerPrompt = buildPlannerPrompt({
    userInput: '再改短一点',
    todayIso: '2026-12-18',
    defaultSince: '2026-12-14',
    defaultUntil: '2026-12-18',
    authorName: '测试',
    templateId: 'completed-work',
    availableTemplates: [
      { id: 'completed-work', name: '标准工作周报' },
      { id: 'summary', name: '精简要点' },
    ],
    enabledProjects: [],
    hasCurrentReport: true,
    currentReport: {
      id: sampleReport.id,
      templateName: '标准工作周报',
      dateStart: '2026-12-14',
      dateEnd: '2026-12-18',
      outline: extractReportOutline(sampleReport.content),
    },
    recentMessages: messages,
    reportsById,
  });
  assert.ok(plannerPrompt.includes('AI 周报助手'));
  assert.equal(plannerPrompt.includes('任务规划器'), false);
  assert.ok(plannerPrompt.includes('9 种 action'));
  assert.ok(plannerPrompt.includes('标准工作周报（completed-work）'));
  assert.ok(plannerPrompt.includes('精简要点（summary）'));
  assert.ok(plannerPrompt.includes('rep-ctx-1'));
  assert.ok(plannerPrompt.includes('最近对话记录'));
  assert.ok(plannerPrompt.includes('fill_dingtalk'));

  // 问卷选项转成下一轮完整指令（保留原问题、选项 label 与 hint）
  assert.equal(
    buildQuestionnaireFollowupInstruction('接下来希望我帮你做什么？', {
      label: '生成本周周报',
      hint: '读取 12-14 至 12-18 提交并生成',
    }),
    '针对问题「接下来希望我帮你做什么？」，用户选择了：生成本周周报（读取 12-14 至 12-18 提交并生成）',
  );
  assert.equal(
    buildQuestionnaireFollowupInstruction('请选择操作', { label: '同步到 Notion' }),
    '针对问题「请选择操作」，用户选择了：同步到 Notion',
  );
});

test('parseAgentPlan: 解析 answer suggestions、rewrite_report 与 query_reports 并校验非法参数', () => {
  // answer 带 suggestions（自动去重、跳过超 12 字项、限 3 条）
  const ansPlan = parseAgentPlan(
    JSON.stringify({
      summary: '打招呼',
      steps: [
        {
          action: 'answer',
          text: '你好！我可以帮你整理提交、写周报或查历史记录。',
          suggestions: ['生成本周周报', '查看近半个月周报', '生成本周周报', '把周报同步到 Notion', '汇总本月提交', '第四个应被丢弃'],
        },
      ],
    }),
  );
  assert.equal(ansPlan.steps[0].action, 'answer');
  assert.deepEqual(
    ansPlan.steps[0].action === 'answer' ? ansPlan.steps[0].suggestions : null,
    ['生成本周周报', '查看近半个月周报', '汇总本月提交'],
  );

  // answer 不带 suggestions 时为 undefined
  const ansNoSug = parseAgentPlan(
    JSON.stringify({
      summary: '纯回复',
      steps: [{ action: 'answer', text: '好的。' }],
    }),
  );
  assert.equal(ansNoSug.steps[0].action === 'answer' ? ansNoSug.steps[0].suggestions : 'bad', undefined);

  // rewrite_report 合法与缺 instruction 拒绝
  const rwPlan = parseAgentPlan(
    JSON.stringify({
      summary: '精简当前周报',
      steps: [{ action: 'rewrite_report', title: '精简周报', instruction: '每条压缩到一句话以内' }],
    }),
  );
  assert.equal(rwPlan.steps[0].action, 'rewrite_report');
  assert.equal(rwPlan.steps[0].action === 'rewrite_report' ? rwPlan.steps[0].instruction : '', '每条压缩到一句话以内');
  assert.throws(
    () => parseAgentPlan(JSON.stringify({ steps: [{ action: 'rewrite_report', instruction: '   ' }] })),
    /instruction/,
  );

  // query_reports 解析与校验
  const qrPlan = parseAgentPlan(
    JSON.stringify({
      summary: '查询近半个月周报',
      steps: [{ action: 'query_reports', since: '2026-12-04', until: '2026-12-18', limit: 10 }],
    }),
  );
  assert.equal(qrPlan.steps[0].action, 'query_reports');
  if (qrPlan.steps[0].action === 'query_reports') {
    assert.equal(qrPlan.steps[0].since, '2026-12-04');
    assert.equal(qrPlan.steps[0].until, '2026-12-18');
    assert.equal(qrPlan.steps[0].limit, 10);
  }

  assert.throws(
    () =>
      parseAgentPlan(
        JSON.stringify({
          steps: [{ action: 'query_reports', date: '2026-12-16', since: '2026-12-04' }],
        }),
      ),
    /不能与 since 或 until 同时传入/,
  );
  assert.throws(
    () =>
      parseAgentPlan(
        JSON.stringify({
          steps: [{ action: 'query_reports', since: '2026-12-18', until: '2026-12-04' }],
        }),
      ),
    /不能晚于/,
  );

  // 共用 queryReports 纯函数匹配近半个月（2026-12-04 ~ 2026-12-18）并按 end 倒序
  const mockReports: Report[] = [
    { id: 'r-nov', createdAt: 1, dateRange: { start: '2026-11-23', end: '2026-11-27' }, content: '11月', status: 'generated' },
    { id: 'r-w1', createdAt: 2, dateRange: { start: '2026-12-01', end: '2026-12-05' }, content: '12月第一周', status: 'generated' },
    { id: 'r-w2', createdAt: 3, dateRange: { start: '2026-12-07', end: '2026-12-11' }, content: '12月第二周', status: 'generated' },
    { id: 'r-w3', createdAt: 4, dateRange: { start: '2026-12-14', end: '2026-12-18' }, content: '12月第三周', status: 'generated' },
  ];
  const matched = queryReports(mockReports, { since: '2026-12-04', until: '2026-12-18' });
  assert.deepEqual(
    matched.reports.map((r) => r.id),
    ['r-w3', 'r-w2', 'r-w1'],
  );
  assert.equal(matched.total, 3);
});

test('parseAgentPlan: 拒绝非法 JSON、未知动作和无效参数', () => {
  assert.throws(() => parseAgentPlan('不是 JSON'), (err) => {
    assert.ok(err instanceof PlanValidationError);
    assert.ok(err.frames.length > 0);
    return true;
  });

  // fill_dingtalk 合法解析与非法 report_id 拒绝
  const dtPlan = parseAgentPlan(
    JSON.stringify({
      summary: '填写钉钉周报',
      steps: [{ action: 'fill_dingtalk', title: '填到钉钉草稿', report_id: 'rep-1' }],
    }),
  );
  assert.equal(dtPlan.steps[0].action, 'fill_dingtalk');
  assert.equal(dtPlan.steps[0].action === 'fill_dingtalk' ? dtPlan.steps[0].report_id : '', 'rep-1');
  assert.throws(
    () => parseAgentPlan(JSON.stringify({ steps: [{ action: 'fill_dingtalk', report_id: '  ' }] })),
    /report_id/,
  );

  for (const badAction of ['run_shell', 'delete_all']) {
    assert.throws(
      () =>
        parseAgentPlan(
          JSON.stringify({
            summary: '非法动作',
            steps: [{ action: badAction }],
          }),
        ),
      (err) => {
        assert.ok(err instanceof PlanValidationError);
        assert.match(err.message, /白名单/);
        return true;
      },
    );
  }

  assert.throws(
    () =>
      parseAgentPlan(
        JSON.stringify({
          steps: [{ action: 'fetch_commits', since: '2026-12-20', until: '2026-12-14' }],
        }),
      ),
    /起始日期晚于结束日期/,
  );

  assert.throws(
    () =>
      parseAgentPlan(
        JSON.stringify({
          steps: [{ action: 'ask_user', question: '选哪个模板', options: ['只有一个'] }],
        }),
      ),
    /至少需要 2 个选项/,
  );
});

test('matchReportCitations: 同项目按词语重合匹配，匹配不到不编造', () => {
  const commits: CommitLog[] = [
    {
      hash: 'a3f91c2999',
      author: '江晚正愁余',
      date: '2026-12-17 15:42:00',
      message: 'feat: 接入统一认证单点登录并支持首次自动建号',
      project: 'AI测试用例平台',
      branch: 'main',
    },
    {
      hash: '7be0d41111',
      author: '江晚正愁余',
      date: '2026-12-16 10:00:00',
      message: 'feat: 微信扫码绑定与收发消息能力',
      project: 'AI测试用例平台',
      branch: 'main',
    },
    {
      hash: '2c19e0a222',
      author: '江晚正愁余',
      date: '2026-12-16 14:20:00',
      message: 'fix: 微信消息扫码绑定体验与会话确认',
      project: 'AI测试用例平台',
      branch: 'main',
    },
    {
      hash: 'e01d7f3333',
      author: '江晚正愁余',
      date: '2026-12-15 17:20:00',
      message: 'feat: 质控规则批量导入与逐条校验',
      project: '病历质控后台',
      branch: 'release',
    },
  ];

  const md = `**【AI测试用例平台】**
1. **统一认证单点登录接入：** 用户可通过统一认证单点登录系统，首次登录自动建号。
2. **微信扫码绑定上线：** 支持微信扫码绑定与收发消息，完成会话确认。
3. **完全无关的文案：** 完成了季度跨部门需求对齐会议。

**【病历质控后台】**
1. **质控规则批量导入：** 支持批量导入质控规则并逐条校验结果。`;

  const groups = parseReportGroups(md);
  assert.equal(groups.length, 2);
  const citations = matchReportCitations(md, commits);

  assert.equal(citations['AI测试用例平台::0']?.label, 'a3f91c2');
  assert.equal(citations['AI测试用例平台::1']?.label, '+2');
  assert.equal(citations['AI测试用例平台::2'], undefined, '匹配不到时不得编造引用');
  assert.equal(citations['病历质控后台::0']?.label, 'e01d7f3');
});

test('groupConversations: 按今天 / 昨天 / 7 天内 / 30 天内 / 更早正确分组并按时间倒序', () => {
  // 2026-12-18 15:00（周五），故意覆盖周一/周日跨周与 7 天/30 天边界，验证不依赖 startOf('week')
  const now = new Date(2026, 11, 18, 15, 0, 0);
  const mk = (id: string, createdAt: Date, updatedAt?: Date): AgentConversation => ({
    id,
    title: id,
    createdAt: createdAt.getTime(),
    updatedAt: (updatedAt ?? createdAt).getTime(),
    status: 'done',
    contextConfig: {
      dateStart: '2026-12-14',
      dateEnd: '2026-12-18',
      projectIds: [],
      templateId: 'completed-work',
      authorName: '',
      thinkingLevel: 'off',
    },
    messages: [],
  });

  // 验证边界日归属
  assert.equal(resolveConversationGroupKey(new Date(2026, 11, 18, 0, 1).getTime(), now), '今天');
  assert.equal(resolveConversationGroupKey(new Date(2026, 11, 17, 23, 59).getTime(), now), '昨天');
  assert.equal(resolveConversationGroupKey(new Date(2026, 11, 16, 12, 0).getTime(), now), '7 天内');
  assert.equal(resolveConversationGroupKey(new Date(2026, 11, 11, 0, 0).getTime(), now), '7 天内');
  assert.equal(resolveConversationGroupKey(new Date(2026, 11, 10, 23, 59).getTime(), now), '30 天内');
  assert.equal(resolveConversationGroupKey(new Date(2026, 10, 18, 0, 0).getTime(), now), '30 天内');
  assert.equal(resolveConversationGroupKey(new Date(2026, 10, 17, 23, 59).getTime(), now), '更早');

  const groups = groupConversations(
    [
      mk('today-old', new Date(2026, 11, 18, 9, 0)),
      mk('today-new', new Date(2026, 11, 18, 14, 0)),
      // 旧对话今天有新消息时，按 updatedAt 归入「今天」并排最前
      mk('revived-today', new Date(2026, 10, 1, 10, 0), new Date(2026, 11, 18, 14, 30)),
      mk('yesterday-item', new Date(2026, 11, 17, 18, 0)),
      mk('within-7d-mon', new Date(2026, 11, 14, 10, 0)),
      mk('within-7d-sun', new Date(2026, 11, 13, 22, 0)),
      mk('within-7d-edge', new Date(2026, 11, 11, 8, 0)),
      mk('within-30d-start', new Date(2026, 11, 10, 20, 0)),
      mk('within-30d-edge', new Date(2026, 10, 18, 9, 0)),
      mk('older-item', new Date(2026, 10, 17, 23, 0)),
    ],
    now,
  );

  assert.deepEqual(
    groups.map((g) => [g.label, g.items.map((i) => i.id)]),
    [
      ['今天', ['revived-today', 'today-new', 'today-old']],
      ['昨天', ['yesterday-item']],
      ['7 天内', ['within-7d-mon', 'within-7d-sun', 'within-7d-edge']],
      ['30 天内', ['within-30d-start', 'within-30d-edge']],
      ['更早', ['older-item']],
    ],
  );

  // 空分组不输出
  const onlyToday = groupConversations([mk('only-today', new Date(2026, 11, 18, 10, 0))], now);
  assert.deepEqual(
    onlyToday.map((g) => g.label),
    ['今天'],
  );
});

test('deleteConversationState: 默认保留周报并清 conversationId、勾选连删周报、删当前对话清空选中', () => {
  const mkConv = (id: string, reportId?: string): AgentConversation => ({
    id,
    title: id,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    status: 'done',
    reportId,
    contextConfig: {
      dateStart: '2026-12-14',
      dateEnd: '2026-12-18',
      projectIds: [],
      templateId: 'completed-work',
      authorName: '',
      thinkingLevel: 'off',
    },
    messages: reportId
      ? [
          {
            id: `m-${id}`,
            role: 'assistant',
            createdAt: 1700000000000,
            reportCard: { reportId, rangeLabel: '本周周报', itemCount: 2 },
          },
        ]
      : [],
  });
  const mkReport = (id: string, conversationId?: string): Report => ({
    id,
    createdAt: 1700000000000,
    dateRange: { start: '2026-12-14', end: '2026-12-18' },
    content: `周报 ${id}`,
    status: 'generated',
    ...(conversationId ? { conversationId } : {}),
  });

  const baseState = {
    conversations: [mkConv('c1', 'r1'), mkConv('c2', 'r3')],
    reports: [mkReport('r1', 'c1'), mkReport('r2', 'c1'), mkReport('r3', 'c2')],
    activeConversationId: 'c1' as string | null,
  };

  assert.deepEqual(
    Array.from(findConversationReportIds('c1', baseState.conversations, baseState.reports)).sort(),
    ['r1', 'r2'],
  );

  // 1) 不勾选删除周报：保留全部周报，清除关联周报上的 conversationId，且因删的是当前对话清空 activeConversationId
  const keepRes = deleteConversationState(baseState, 'c1');
  assert.deepEqual(keepRes.conversations.map((c) => c.id), ['c2']);
  assert.equal(keepRes.activeConversationId, null);
  assert.equal(keepRes.reports.length, 3);
  assert.equal(keepRes.deletedReportCount, 0);
  assert.equal('conversationId' in keepRes.reports[0], false);
  assert.equal('conversationId' in keepRes.reports[1], false);
  assert.equal(keepRes.reports[2].conversationId, 'c2');

  // 2) 勾选删除周报：删除关联的 2 份周报，保留其他对话周报
  const removeRes = deleteConversationState(baseState, 'c1', { deleteReports: true });
  assert.deepEqual(removeRes.conversations.map((c) => c.id), ['c2']);
  assert.deepEqual(removeRes.reports.map((r) => r.id), ['r3']);
  assert.equal(removeRes.deletedReportCount, 2);
  assert.equal(removeRes.activeConversationId, null);

  // 3) 删除非当前对话时，保留当前 activeConversationId
  const keepActiveRes = deleteConversationState(baseState, 'c2');
  assert.equal(keepActiveRes.activeConversationId, 'c1');
  assert.equal('conversationId' in keepActiveRes.reports[2], false);
});

test('computeNextAutoGenerate: 正确计算今天未到点、今天已过点与跨周时间', () => {
  // 2026-12-18 周五 14:00
  const fri14 = new Date(2026, 11, 18, 14, 0, 0);
  const sameDay = computeNextAutoGenerate(5, '17:30', fri14);
  assert.equal(sameDay.getDate(), 18);
  assert.equal(formatNextAutoGenerate(5, '17:30', fri14), '12-18 周五 17:30');

  // 周五 18:00 已经过了 17:30 -> 下周五 12-25
  const fri18 = new Date(2026, 11, 18, 18, 0, 0);
  const nextWeek = computeNextAutoGenerate(5, '17:30', fri18);
  assert.equal(nextWeek.getDate(), 25);
  assert.equal(formatNextAutoGenerate(5, '17:30', fri18), '12-25 周五 17:30');

  // 触发槽位仅在匹配星期和时分时返回
  assert.equal(getScheduleTriggerSlot(5, '14:00', fri14), '2026-12-18 14:00');
  assert.equal(getScheduleTriggerSlot(5, '14:01', fri14), null);

  // 非法时间或星期格式必须直接抛错，禁止静默返回 null
  assert.throws(() => getScheduleTriggerSlot(5, '25:00', fri14), /超出范围/);
  assert.throws(() => getScheduleTriggerSlot(5, 'invalid', fri14), /格式无效/);
  assert.throws(() => getScheduleTriggerSlot(5, '', fri14), /格式无效/);
  assert.throws(() => getScheduleTriggerSlot(7, '14:00', fri14), /星期无效/);
});

test('设置校验与老数据迁移: MCP 端口校验并清理旧持久化遗留字段且保留所有周报与对话', () => {
  assert.equal(validateMcpPort(3917, true), null);
  assert.equal(validateMcpPort(1024, true), null);
  assert.equal(validateMcpPort(65535, true), null);
  assert.ok(validateMcpPort(80, true));
  assert.ok(validateMcpPort(70000, true));
  assert.equal(validateMcpPort('bad', false), null);

  const migratedSettings = migrateAgentSettings({
    authorName: '测试',
    defaultMode: 'classic',
    computer: { mode: 'background', maxSteps: 60 },
  });
  assert.equal('defaultMode' in migratedSettings, false);
  assert.equal('computer' in migratedSettings, false);
  assert.equal(migratedSettings.authorName, '测试');

  const migratedReports = migratePersistedReports([
    {
      id: 'r-old',
      createdAt: 1700000000000,
      dateRange: { start: '2026-12-14', end: '2026-12-18' },
      content: '周报正文',
      status: 'generated',
      dingtalkStatus: '已填完',
      notionSynced: true,
    },
  ]);
  assert.equal(migratedReports.length, 1);
  assert.equal(migratedReports[0].content, '周报正文');
  assert.equal(migratedReports[0].notionSynced, true);
  assert.equal('dingtalkStatus' in migratedReports[0], false);

  const migratedConvs = migratePersistedConversations([
    {
      id: 'c-old',
      title: '老对话',
      createdAt: 1700000000000,
      updatedAt: 1700000001000,
      status: 'waiting',
      statusText: 'Waiting for you',
      reportId: 'r-old',
      contextConfig: {
        dateStart: '2026-12-14',
        dateEnd: '2026-12-18',
        projectIds: [],
        templateId: 'completed-work',
        authorName: '',
        allowComputer: true,
        thinkingLevel: 'off',
      },
      tokenEstimate: { commitsAndContext: 100, screenshots: 3200, output: 200, reasoning: 0, limit: 128000 },
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          createdAt: 1700000001000,
          text: '已生成周报',
          subagent: { status: 'done', steps: [] },
          confirmations: [{ id: 'cf1', status: 'waiting' }],
          queue: [{ index: 1, title: '第一项', fullText: 'a', status: 'filled' }],
          testResults: { rows: [] },
          stackTraces: [
            { title: '执行计划校验失败', subtitle: 'JSON 错误', frames: ['line 1'] },
            { title: 'Freefall 执行出错', subtitle: 'freefall-windows', frames: ['exit 1'] },
          ],
          suggestions: ['同步到 Notion', '把周报填进钉钉日志', '按项目汇总本月工作'],
          plan: {
            title: '计划',
            running: false,
            steps: [
              { id: 's1', label: '生成周报', status: 'done' },
              { id: 's2', label: '打开钉钉填写日志', status: 'failed' },
            ],
          },
          questionnaire: {
            id: 'q1',
            question: '接下来做什么？',
            options: [{ label: '生成本周周报' }, { label: '把周报填进钉钉日志' }],
            selected: '生成本周周报',
            resolved: true,
          },
        },
      ],
    },
    {
      id: 'c-err-freefall',
      title: '失败老对话',
      createdAt: 1700000002000,
      updatedAt: 1700000003000,
      status: 'error',
      statusText: 'Freefall 执行中止或失败（退出码 1）',
      contextConfig: {
        dateStart: '2026-12-14',
        dateEnd: '2026-12-18',
        projectIds: [],
        templateId: 'completed-work',
        authorName: '',
        thinkingLevel: 'off',
      },
      messages: [
        {
          id: 'm2',
          role: 'assistant',
          createdAt: 1700000003000,
          suggestions: ['把周报填进钉钉日志'],
        },
      ],
    },
    {
      id: 'c-err-cu',
      title: '电脑操作失败老对话',
      createdAt: 1700000004000,
      updatedAt: 1700000005000,
      status: 'error',
      statusText: '停止电脑操作失败',
      contextConfig: {
        dateStart: '2026-12-14',
        dateEnd: '2026-12-18',
        projectIds: [],
        templateId: 'completed-work',
        authorName: '',
        thinkingLevel: 'off',
      },
      messages: [],
    },
  ]);
  assert.equal(migratedConvs.length, 3);
  assert.equal(migratedConvs[0].status, 'done');
  assert.equal('allowComputer' in migratedConvs[0].contextConfig, false);
  assert.equal('screenshots' in (migratedConvs[0].tokenEstimate ?? {}), false);
  const m1 = migratedConvs[0].messages[0] as Record<string, unknown>;
  assert.equal(m1.text, '已生成周报');
  assert.equal('subagent' in m1, false);
  assert.equal('confirmations' in m1, false);
  assert.equal('queue' in m1, false);
  assert.equal('testResults' in m1, false);
  assert.equal((m1.stackTraces as unknown[]).length, 1);
  assert.deepEqual(m1.suggestions, ['同步到 Notion', '按项目汇总本月工作']);
  // 旧计划步骤与已回答问卷选项作为历史记录保持原样
  assert.equal(migratedConvs[0].messages[0].plan?.steps[1].label, '打开钉钉填写日志');
  assert.equal(migratedConvs[0].messages[0].questionnaire?.options[1].label, '把周报填进钉钉日志');
  // statusText 含 Freefall 或电脑操作时改为「失败」，status 保持不变
  assert.equal(migratedConvs[1].status, 'error');
  assert.equal(migratedConvs[1].statusText, '失败');
  assert.equal('suggestions' in migratedConvs[1].messages[0], false);
  assert.equal(migratedConvs[2].status, 'error');
  assert.equal(migratedConvs[2].statusText, '失败');
});

test('filterAgentHistoryReports: 搜索内容/项目/日期与本月筛选', () => {
  const now = new Date(2026, 11, 18, 12, 0, 0);
  const reports: Report[] = [
    {
      id: 'r1',
      createdAt: new Date(2026, 11, 18, 10, 0).getTime(),
      dateRange: { start: '2026-12-14', end: '2026-12-18' },
      content: '【AI测试用例平台】\n1. 统一认证单点登录接入',
      status: 'generated',
      projects: ['AI测试用例平台'],
    },
    {
      id: 'r2',
      createdAt: new Date(2026, 11, 5, 17, 30).getTime(),
      dateRange: { start: '2026-11-30', end: '2026-12-04' },
      content: '【病历质控后台】\n1. 规则引擎升级',
      status: 'generated',
      projects: ['病历质控后台'],
      source: { kind: 'mcp', client: 'Claude Code' },
    },
    {
      id: 'r3',
      createdAt: new Date(2026, 10, 28, 17, 30).getTime(),
      dateRange: { start: '2026-11-23', end: '2026-11-27' },
      content: '【门诊智能体】\n1. 分诊建议上线',
      status: 'generated',
      projects: ['门诊智能体'],
    },
  ];

  assert.deepEqual(
    filterAgentHistoryReports(reports, '', 'all', now).map((r) => r.id),
    ['r1', 'r2', 'r3'],
  );
  assert.deepEqual(
    filterAgentHistoryReports(reports, '', 'month', now).map((r) => r.id),
    ['r1', 'r2'],
  );
  assert.deepEqual(
    filterAgentHistoryReports(reports, '病历质控', 'month', now).map((r) => r.id),
    ['r2'],
  );
  assert.deepEqual(
    filterAgentHistoryReports(reports, '分诊', 'month', now).map((r) => r.id),
    [],
  );
  assert.deepEqual(
    filterAgentHistoryReports(reports, '分诊', 'all', now).map((r) => r.id),
    ['r3'],
  );
});

test('parseReportGroups 与 extractReportTrailingSections: 研发四组周报与多栏目周报只统计工作条目', () => {
  const rd4Md = [
    '**周报周期：** 2026-12-14 - 2026-12-18',
    '',
    '**工作内容情况：**',
    '',
    '**【项目甲】**',
    '1. **上线导出功能：** 支持按日期范围导出明细。',
    '2. **修复登录问题：** 弱网下不再反复退出。',
    '',
    '**【项目乙】**',
    '1. **补齐自动校验：** 发版前可提前拦住回归问题。',
    '',
    '**项目耗时：** 项目甲/项目乙，40 小时',
    '**下周工作简单说明：** 继续处理项目甲/项目乙需求',
    '**总工时：** 40',
  ].join('\n');

  const rd4Groups = parseReportGroups(rd4Md);
  assert.equal(rd4Groups.length, 2);
  assert.equal(rd4Groups[0].name, '项目甲');
  assert.equal(rd4Groups[0].items.length, 2);
  assert.equal(rd4Groups[1].name, '项目乙');
  assert.equal(rd4Groups[1].items.length, 1);
  assert.equal(
    rd4Groups.reduce((n, g) => n + g.items.length, 0),
    3,
    '研发四组周报仅统计工作内容情况下的编号条目',
  );

  const rd4Trailing = extractReportTrailingSections(rd4Md);
  assert.ok(rd4Trailing.startsWith('**项目耗时：** 项目甲/项目乙，40 小时'));
  assert.ok(rd4Trailing.includes('**下周工作简单说明：** 继续处理项目甲/项目乙需求'));
  assert.ok(rd4Trailing.includes('**总工时：** 40'));
  assert.equal(rd4Trailing.includes('上线导出功能'), false);

  // 即使后续存在编号下周工作或复盘，也不应计入最后项目
  const withNextWeekMd = [
    '**详细工作内容：**',
    '**【项目甲】**',
    '1. **上线导出功能：** 支持按日期范围导出明细。',
    '**下周工作：**',
    '1. **【高】推进验收：** 收集反馈。',
    '**本周复盘：**',
    '- **可能的盲区：** 缺少业务方验收。',
  ].join('\n');
  const nwGroups = parseReportGroups(withNextWeekMd);
  assert.equal(nwGroups.length, 1);
  assert.equal(nwGroups[0].items.length, 1);
  assert.ok(extractReportTrailingSections(withNextWeekMd).startsWith('**下周工作：**'));

  // 兼容「本周完成」多项目模板：非完成栏目编号不计入，二、本周完成正常计入
  const completedWorkMd = [
    '【项目A】本周（2026-12-14 至 2026-12-18）',
    '',
    '一、上周计划兑现',
    '1. 上周计划一已完成',
    '',
    '二、本周完成',
    '1. **功能上线：** 完成核心能力',
    '2. **问题修复：** 解决导出异常',
    '',
    '三、卡住的事',
    '1. 等待三方接口联调',
    '',
    '五、下周计划',
    '1. 推进灰度发布',
    '',
    '工时：',
    '',
    '【项目B】本周（2026-12-14 至 2026-12-18）',
    '',
    '二、本周完成',
    '1. **权限收敛：** 统一校验入口',
  ].join('\n');

  const cwGroups = parseReportGroups(completedWorkMd);
  assert.equal(cwGroups.length, 2);
  assert.equal(cwGroups[0].items.length, 2);
  assert.equal(cwGroups[1].items.length, 1);
  assert.equal(extractReportTrailingSections(completedWorkMd), '');
});

test('shouldShowExecutionPlan: 仅多步执行才显示计划，单步对话或提问不显示', () => {
  assert.equal(shouldShowExecutionPlan([{ action: 'answer', text: '今天是周五' }]), false);
  assert.equal(
    shouldShowExecutionPlan([
      { action: 'ask_user', question: '选哪个？', options: [{ label: 'A' }, { label: 'B' }] },
    ]),
    false,
  );
  assert.equal(
    shouldShowExecutionPlan([{ action: 'query_reports', limit: 3 }]),
    false,
  );
  assert.equal(
    shouldShowExecutionPlan([
      { action: 'fetch_commits', since: '2026-12-14', until: '2026-12-18' },
      { action: 'generate_report' },
    ]),
    true,
  );
  assert.equal(
    shouldShowExecutionPlan([
      { action: 'query_reports', date: '2026-12-14' },
      { action: 'answer', text: '已找到' },
    ]),
    true,
  );
});

test('migratePersistedConversations: 将旧对话里的英文 statusText 统一迁移为中文', () => {
  assert.equal(normalizeConversationStatusText('Done'), '完成');
  assert.equal(normalizeConversationStatusText('Working'), '进行中');
  assert.equal(normalizeConversationStatusText('Working · 规划中'), '进行中 · 规划中');
  assert.equal(normalizeConversationStatusText('Running'), '运行中');
  assert.equal(normalizeConversationStatusText('Failed'), '失败');
  assert.equal(normalizeConversationStatusText('Waiting for you · 等待选择'), '等待确认 · 等待选择');

  const migrated = migratePersistedConversations([
    {
      id: 'c-done',
      title: '旧对话',
      createdAt: 1,
      updatedAt: 2,
      status: 'done',
      statusText: 'Done',
      contextConfig: { dateStart: '2026-12-14', dateEnd: '2026-12-18', projectIds: [], templateId: 'rd4-weekly', authorName: '', thinkingLevel: 'off' },
      messages: [],
    },
    {
      id: 'c-work',
      title: '旧进行中对话',
      createdAt: 1,
      updatedAt: 2,
      status: 'working',
      statusText: 'Working · 读取 Git 提交',
      contextConfig: { dateStart: '2026-12-14', dateEnd: '2026-12-18', projectIds: [], templateId: 'rd4-weekly', authorName: '', thinkingLevel: 'off' },
      messages: [],
    },
  ]);

  assert.equal(migrated[0].statusText, '完成');
  assert.equal(migrated[1].statusText, '进行中 · 读取 Git 提交');
});

test('stripHeavyConversationPayloads 与 queryReports 短周期过滤总结防溢出回归验证', () => {
  const convs: AgentConversation[] = [
    {
      id: 'c-1',
      title: '钉钉填表',
      createdAt: 1,
      updatedAt: 2,
      status: 'done',
      contextConfig: {
        dateStart: '2026-12-14',
        dateEnd: '2026-12-18',
        projectIds: [],
        templateId: 'rd4-weekly',
        authorName: '',
        thinkingLevel: 'off',
      },
      messages: [
        {
          id: 'm-1',
          role: 'assistant',
          createdAt: 2,
          tools: [
            {
              id: 't-1',
              name: 'fill_dingtalk',
              title: '融合感知',
              status: 'done',
              thumbnailDataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(400_000),
            },
          ],
        },
      ],
    },
  ];
  const stripped = stripHeavyConversationPayloads(convs);
  assert.equal(stripped[0].messages[0].tools?.[0].thumbnailDataUrl, undefined);
  assert.equal(stripped[0].messages[0].tools?.[0].title, '融合感知');
  // 内存原对象不受影响（当前会话内仍可即时预览缩略图）
  assert.ok(convs[0].messages[0].tools?.[0].thumbnailDataUrl?.startsWith('data:image/jpeg'));

  // 短周期（按周查周报）自动过滤横跨整月/整年的月报与年报
  const mixedReports: Report[] = [
    { id: 'yr-1', kind: 'yearly', createdAt: 10, dateRange: { start: '2026-01-01', end: '2026-12-31' }, content: '年报', status: 'generated' },
    { id: 'mo-1', kind: 'monthly', createdAt: 9, dateRange: { start: '2026-12-01', end: '2026-12-31' }, content: '月报', status: 'generated' },
    { id: 'wk-1', kind: 'weekly', createdAt: 8, dateRange: { start: '2026-12-14', end: '2026-12-18' }, content: '【项目A】\n1. 本周工作', status: 'generated' },
  ];
  const weekRes = queryReports(mixedReports, { since: '2026-12-14', until: '2026-12-18' });
  assert.deepEqual(weekRes.reports.map((r) => r.id), ['wk-1']);

  const prompt = buildPlannerPrompt({
    userInput: '清除上周的钉钉周报，填写本周的周报',
    todayIso: '2026-12-20',
    defaultSince: '2026-12-14',
    defaultUntil: '2026-12-18',
    authorName: '',
    templateId: 'rd4-weekly',
    availableTemplates: [{ id: 'rd4-weekly', name: '默认模板' }],
    enabledProjects: [],
    hasCurrentReport: false,
    savedWeeklyReports: [
      { id: 'wk-1', templateName: '逐个功能点写（最细）', dateStart: '2026-12-14', dateEnd: '2026-12-18', itemCount: 34 },
    ],
  });
  assert.match(prompt, /本周工作日：2026-12-14 至 2026-12-18/);
  assert.match(prompt, /本地已保存的近期周报：2026-12-14至2026-12-18（ID: wk-1，逐个功能点写（最细），34条）/);
});
