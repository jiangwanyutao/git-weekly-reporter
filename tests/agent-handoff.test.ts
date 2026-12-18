import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MCP_REQUIRED_MESSAGE,
  WEEKLY_REPORTER_SKILL_RAW_URL,
  WEEKLY_REPORTER_SKILL_URL,
  buildAgentHandoffPrompt,
} from '../src/lib/agent-handoff.ts';
import type { McpSettings, Report } from '../src/types/index.ts';

const SAMPLE_REPORT: Pick<Report, 'id' | 'dateRange'> = {
  id: 'rep-2026-w51-abc123',
  dateRange: {
    start: '2026-12-14',
    end: '2026-12-18',
  },
};

const ENABLED_MCP: McpSettings = {
  enabled: true,
  host: '127.0.0.1',
  port: 3917,
  token: 'gwr_mcp_0123456789abcdef0123456789abcdef',
};

test('buildAgentHandoffPrompt 在 MCP 已启用时包含周报 id、MCP 地址、令牌、Skill 地址与任务说明', () => {
  const result = buildAgentHandoffPrompt(SAMPLE_REPORT, ENABLED_MCP);
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.match(result.prompt, /rep-2026-w51-abc123/);
  assert.match(result.prompt, /2026-12-14 至 2026-12-18 周报/);
  assert.match(result.prompt, /http:\/\/127\.0\.0\.1:3917\/mcp/);
  assert.match(result.prompt, /gwr_mcp_0123456789abcdef0123456789abcdef/);
  assert.ok(result.prompt.includes(WEEKLY_REPORTER_SKILL_URL));
  assert.ok(result.prompt.includes(WEEKLY_REPORTER_SKILL_RAW_URL));
  assert.match(result.prompt, /按 Skill 检查并接入 weekly-reporter MCP，读取这份周报，填进钉钉研发四组周报，不要提交/);
});

test('buildAgentHandoffPrompt 在局域网模式或传入运行时 mcpUrl 时使用与设置页一致的地址', () => {
  const lanMcp: McpSettings = {
    ...ENABLED_MCP,
    host: '0.0.0.0',
    port: 4920,
  };
  const withLanIp = buildAgentHandoffPrompt(SAMPLE_REPORT, lanMcp, { lanIp: '192.168.1.88' });
  assert.equal(withLanIp.ok, true);
  if (withLanIp.ok) {
    assert.match(withLanIp.prompt, /http:\/\/192\.168\.1\.88:4920\/mcp/);
  }

  const withRuntimeUrl = buildAgentHandoffPrompt(SAMPLE_REPORT, lanMcp, {
    mcpUrl: 'http://10.0.0.5:4920/mcp',
    lanIp: '192.168.1.88',
  });
  assert.equal(withRuntimeUrl.ok, true);
  if (withRuntimeUrl.ok) {
    assert.match(withRuntimeUrl.prompt, /http:\/\/10\.0\.0\.5:4920\/mcp/);
  }
});

test('buildAgentHandoffPrompt 在 MCP 未启用或缺少令牌时返回启用提示且不生成提示词', () => {
  const disabledResult = buildAgentHandoffPrompt(SAMPLE_REPORT, {
    ...ENABLED_MCP,
    enabled: false,
  });
  assert.deepEqual(disabledResult, { ok: false, error: MCP_REQUIRED_MESSAGE });

  const emptyTokenResult = buildAgentHandoffPrompt(SAMPLE_REPORT, {
    ...ENABLED_MCP,
    token: '   ',
  });
  assert.deepEqual(emptyTokenResult, { ok: false, error: MCP_REQUIRED_MESSAGE });

  const missingSettingsResult = buildAgentHandoffPrompt(SAMPLE_REPORT, undefined);
  assert.deepEqual(missingSettingsResult, { ok: false, error: MCP_REQUIRED_MESSAGE });
});

test('buildAgentHandoffPrompt 在周报缺少 id 时快速失败抛出异常', () => {
  assert.throws(
    () => buildAgentHandoffPrompt({ id: '   ', dateRange: { start: '2026-12-14', end: '2026-12-18' } }, ENABLED_MCP),
    /缺少唯一标识 id/,
  );
});
