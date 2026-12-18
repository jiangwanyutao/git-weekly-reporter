import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_APP_ID,
  BACKUP_SCHEMA_VERSION,
  DEFAULT_BACKUP_SETTINGS,
  buildBackupFilename,
  computeBackupDataHash,
  createBackupPayload,
  migrateBackupSettings,
  parseAndValidateBackup,
  prepareRestoredState,
  selectAutoBackupsToDelete,
  shouldRunAutoBackup,
  validateBackupRetainCount,
} from '../src/lib/backup.ts';
import {
  migrateAgentSettings,
  migratePersistedConversations,
  migratePersistedReports,
} from '../src/lib/agent/settings-validation.ts';
import { migrateMcpSettings } from '../src/lib/mcp.ts';
import { migrateProxySettings } from '../src/lib/proxy.ts';

test('createBackupPayload 生成符合规范的备份信封，且等价对象数据哈希一致', () => {
  const payloadA = {
    state: {
      projects: [{ id: 'p1', name: 'demo' }],
      reports: [{ id: 'r1', content: '# 周报' }],
      settings: { authorName: '张三', theme: 'dark' },
    },
    version: 0,
  };
  const payloadB = {
    version: 0,
    state: {
      settings: { theme: 'dark', authorName: '张三' },
      reports: [{ content: '# 周报', id: 'r1' }],
      projects: [{ name: 'demo', id: 'p1' }],
    },
  };

  const env = createBackupPayload(payloadA, {
    kind: 'manual',
    appVersion: '1.4.0',
    createdAt: '2026-12-18T10:00:00.000Z',
  });

  assert.deepEqual(env, {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: '1.4.0',
    createdAt: '2026-12-18T10:00:00.000Z',
    kind: 'manual',
    data: payloadA,
  });

  assert.equal(computeBackupDataHash(payloadA), computeBackupDataHash(payloadB));

  const changed = {
    ...payloadA,
    state: { ...payloadA.state, reports: [{ id: 'r1', content: '# 修改后周报' }] },
  };
  assert.notEqual(computeBackupDataHash(payloadA), computeBackupDataHash(changed));

  assert.match(
    buildBackupFilename('auto', new Date(2026, 11, 18, 9, 5, 3)),
    /^backup_auto_20261218_090503\.json$/,
  );
  assert.match(
    buildBackupFilename('pre-restore', new Date(2026, 11, 18, 9, 5, 3)),
    /^backup_pre-restore_20261218_090503\.json$/,
  );
});

test('shouldRunAutoBackup 正确判定关闭、未到间隔、数据无变化、无历史自动备份与到期需备份', () => {
  const now = Date.parse('2026-12-18T12:00:00.000Z');
  const tenHoursAgo = now - 10 * 3600 * 1000;
  const thirtyHoursAgo = now - 30 * 3600 * 1000;

  // 关闭（intervalHours = 0）
  assert.deepEqual(
    shouldRunAutoBackup({
      intervalHours: 0,
      latestAutoCreatedAtMs: null,
      latestBackupDataHash: null,
      currentDataHash: 'hash-new',
      nowMs: now,
    }),
    { shouldBackup: false, reason: 'disabled' },
  );

  // 未到间隔（24 小时内已有自动备份）
  assert.deepEqual(
    shouldRunAutoBackup({
      intervalHours: 24,
      latestAutoCreatedAtMs: tenHoursAgo,
      latestBackupDataHash: 'hash-old',
      currentDataHash: 'hash-new',
      nowMs: now,
    }),
    { shouldBackup: false, reason: 'not-due' },
  );

  // 已到间隔，但内容 hash 与最新备份相同 -> 跳过
  assert.deepEqual(
    shouldRunAutoBackup({
      intervalHours: 24,
      latestAutoCreatedAtMs: thirtyHoursAgo,
      latestBackupDataHash: 'hash-same',
      currentDataHash: 'hash-same',
      nowMs: now,
    }),
    { shouldBackup: false, reason: 'unchanged' },
  );

  // 从未有过自动备份且数据不同 -> 触发
  assert.deepEqual(
    shouldRunAutoBackup({
      intervalHours: 24,
      latestAutoCreatedAtMs: null,
      latestBackupDataHash: 'hash-old',
      currentDataHash: 'hash-new',
      nowMs: now,
    }),
    { shouldBackup: true, reason: 'no-auto-backup' },
  );

  // 超过设定间隔且数据变化 -> 触发
  assert.deepEqual(
    shouldRunAutoBackup({
      intervalHours: 24,
      latestAutoCreatedAtMs: thirtyHoursAgo,
      latestBackupDataHash: 'hash-old',
      currentDataHash: 'hash-new',
      nowMs: now,
    }),
    { shouldBackup: true, reason: 'due' },
  );
});

test('selectAutoBackupsToDelete 只清理最旧的 auto 备份，绝不删 manual、pre-restore、最新一份及受保护备份', () => {
  const entries = [
    { filename: 'backup_auto_1.json', kind: 'auto' as const, createdAt: '2026-12-10T00:00:00.000Z', modifiedAt: '2026-12-10T00:00:00.000Z' },
    { filename: 'backup_manual_1.json', kind: 'manual' as const, createdAt: '2026-12-11T00:00:00.000Z', modifiedAt: '2026-12-11T00:00:00.000Z' },
    { filename: 'backup_pre-restore_1.json', kind: 'pre-restore' as const, createdAt: '2026-12-12T00:00:00.000Z', modifiedAt: '2026-12-12T00:00:00.000Z' },
    { filename: 'backup_auto_2.json', kind: 'auto' as const, createdAt: '2026-12-13T00:00:00.000Z', modifiedAt: '2026-12-13T00:00:00.000Z' },
    { filename: 'backup_auto_3.json', kind: 'auto' as const, createdAt: '2026-12-14T00:00:00.000Z', modifiedAt: '2026-12-14T00:00:00.000Z' },
    { filename: 'backup_auto_4.json', kind: 'auto' as const, createdAt: '2026-12-15T00:00:00.000Z', modifiedAt: '2026-12-15T00:00:00.000Z' },
  ];

  // retainCount = 2 -> 4 份 auto 里只删最旧的 2 份（auto_1, auto_2），manual 与 pre-restore 原样保留
  assert.deepEqual(selectAutoBackupsToDelete(entries, 2), [
    'backup_auto_1.json',
    'backup_auto_2.json',
  ]);

  // 即使 retainCount = 0（异常极小值）也至少保留最新一份 auto_4
  assert.deepEqual(selectAutoBackupsToDelete(entries, 0), [
    'backup_auto_1.json',
    'backup_auto_2.json',
    'backup_auto_3.json',
  ]);

  // 刚生成的或受保护的备份（哪怕时间戳异常靠前）绝不被删
  assert.deepEqual(
    selectAutoBackupsToDelete(entries, 2, new Set(['backup_auto_1.json'])),
    ['backup_auto_2.json', 'backup_auto_3.json'],
  );
});

test('parseAndValidateBackup 拒绝损坏 JSON、错误 app、更高 schemaVersion 及缺字段备份', () => {
  assert.throws(() => parseAndValidateBackup(''), /为空/);
  assert.throws(() => parseAndValidateBackup('{bad json'), /无法解析 JSON/);
  assert.throws(() => parseAndValidateBackup('[]'), /必须是 JSON 对象/);

  const valid = createBackupPayload(
    { state: { projects: [], reports: [] }, version: 0 },
    { kind: 'manual', appVersion: '1.4.0', createdAt: '2026-12-18T10:00:00.000Z' },
  );

  // app 不对
  assert.throws(
    () => parseAndValidateBackup(JSON.stringify({ ...valid, app: 'other-app' })),
    /不是本应用的备份文件/,
  );

  // schemaVersion 比当前更新
  assert.throws(
    () =>
      parseAndValidateBackup(
        JSON.stringify({ ...valid, schemaVersion: BACKUP_SCHEMA_VERSION + 1 }),
      ),
    /高于当前应用支持的版本/,
  );

  // kind 非法
  assert.throws(
    () => parseAndValidateBackup(JSON.stringify({ ...valid, kind: 'unknown' })),
    /kind 字段无效/,
  );

  // 缺少 data.state
  assert.throws(
    () => parseAndValidateBackup(JSON.stringify({ ...valid, data: { version: 0 } })),
    /缺少有效的 data\.state/,
  );

  // 合法文件可正常解析
  const parsed = parseAndValidateBackup(JSON.stringify(valid));
  assert.equal(parsed.app, BACKUP_APP_ID);
  assert.equal(parsed.schemaVersion, BACKUP_SCHEMA_VERSION);
});

test('prepareRestoredState 恢复时完整经过现有迁移函数（清理旧字段并补全默认项）', () => {
  // 模拟早期版本的备份数据：缺 mcp/backup/defaultMode，含遗留 dingtalkStatus 与 allowComputer 字段
  const legacyBackup = createBackupPayload(
    {
      version: 0,
      state: {
        settings: {
          authorName: '旧用户',
          updaterProxyUrl: 'http://127.0.0.1:7897',
          computer: { mode: 'drive' },
        },
        reports: [
          {
            id: 'r1',
            createdAt: 1000,
            dateRange: { start: '2026-12-01', end: '2026-12-05' },
            content: '# 旧周报',
            status: 'generated',
            dingtalkStatus: 'sent',
          },
        ],
        conversations: [
          {
            id: 'c1',
            title: '旧对话',
            createdAt: 1000,
            updatedAt: 2000,
            status: 'waiting',
            statusText: 'Waiting',
            contextConfig: { allowComputer: true, dateStart: '2026-12-01', dateEnd: '2026-12-05' },
            messages: [{ id: 'm1', role: 'user', createdAt: 1000, text: '写周报', subagent: {} }],
          },
        ],
      },
    },
    { kind: 'manual', appVersion: '1.3.0', createdAt: '2026-12-10T00:00:00.000Z' },
  );

  const { restoredState } = prepareRestoredState(JSON.stringify(legacyBackup), (persisted) => {
    const rawSettings = (persisted.settings ?? {}) as Record<string, any>;
    const migratedSettings = migrateBackupSettings(
      migrateAgentSettings(migrateMcpSettings(migrateProxySettings(rawSettings))),
    );
    return {
      settings: migratedSettings,
      reports: migratePersistedReports(persisted.reports),
      conversations: migratePersistedConversations(persisted.conversations),
    };
  });

  // 确认迁移生效：补齐了 backup / mcp / defaultMode，清理了遗留字段
  assert.deepEqual(restoredState.settings.backup, DEFAULT_BACKUP_SETTINGS);
  assert.equal(restoredState.settings.defaultMode, 'classic');
  assert.equal('computer' in restoredState.settings, false);
  assert.equal(restoredState.settings.proxyEnabled, true);
  assert.equal(restoredState.reports.length, 1);
  assert.equal('dingtalkStatus' in (restoredState.reports[0] as any), false);
  assert.equal(restoredState.conversations.length, 1);
  assert.equal('allowComputer' in (restoredState.conversations[0].contextConfig as any), false);
  assert.equal(restoredState.conversations[0].status, 'done');
});

test('migrateBackupSettings 与 validateBackupRetainCount 校验边界值', () => {
  assert.deepEqual(migrateBackupSettings({}).backup, DEFAULT_BACKUP_SETTINGS);
  assert.deepEqual(
    migrateBackupSettings({ backup: { intervalHours: 168, retainCount: 20 } }).backup,
    { intervalHours: 168, retainCount: 20 },
  );
  assert.deepEqual(
    migrateBackupSettings({ backup: { intervalHours: 999, retainCount: -5 } }).backup,
    DEFAULT_BACKUP_SETTINGS,
  );

  assert.equal(validateBackupRetainCount('1'), null);
  assert.equal(validateBackupRetainCount('10'), null);
  assert.equal(validateBackupRetainCount('100'), null);
  assert.ok(validateBackupRetainCount('0'));
  assert.ok(validateBackupRetainCount('101'));
  assert.ok(validateBackupRetainCount('abc'));
});
