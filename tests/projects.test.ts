import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isProjectEnabled, filterEnabledProjects, countProjectStatus } from '../src/lib/projects.ts';

test('缺省 enabled 字段的项目视为启用（兼容老数据）', () => {
  assert.equal(isProjectEnabled({}), true);
  assert.equal(isProjectEnabled({ enabled: undefined }), true);
  assert.equal(isProjectEnabled({ enabled: true }), true);
  assert.equal(isProjectEnabled({ enabled: false }), false);
});

test('filterEnabledProjects 只保留启用和缺省启用的项目', () => {
  const list = [
    { id: '1', name: 'a' },
    { id: '2', name: 'b', enabled: false },
    { id: '3', name: 'c', enabled: true },
    { id: '4', name: 'd', enabled: false },
  ];
  assert.deepEqual(
    filterEnabledProjects(list).map((p) => p.id),
    ['1', '3'],
  );
});

test('countProjectStatus 准确统计总数、启用数与停用数', () => {
  assert.deepEqual(
    countProjectStatus([{}, { enabled: true }, { enabled: false }, { enabled: false }]),
    { total: 4, enabled: 2, disabled: 2 },
  );
  assert.deepEqual(countProjectStatus([]), { total: 0, enabled: 0, disabled: 0 });
});
