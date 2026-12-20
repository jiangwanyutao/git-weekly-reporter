import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGitNumstat } from '../src/lib/git.ts';

test('parseGitNumstat: 输入含中文路径（不加引号的 UTF-8 原文）时保留中文原文并正确汇总增删行', () => {
  const stdout = [
    '12\t0\t技术文档/架构设计/接口说明.md',
    '5\t2\t技术文档/架构设计/接口说明.md',
    '30\t4\t前端页面/周报模块/展示组件.tsx',
    '0\t18\t旧版脚本/清理工具.sh',
    '-\t-\t资源目录/产品截图.png',
  ].join('\n');

  const changes = parseGitNumstat(stdout, '测试项目');
  const byPath = new Map(changes.map((c) => [c.path, c]));

  assert.equal(changes.length, 4);
  assert.deepEqual(byPath.get('技术文档/架构设计/接口说明.md'), {
    project: '测试项目',
    path: '技术文档/架构设计/接口说明.md',
    added: 17,
    deleted: 2,
    status: 'modified',
  });
  assert.deepEqual(byPath.get('前端页面/周报模块/展示组件.tsx'), {
    project: '测试项目',
    path: '前端页面/周报模块/展示组件.tsx',
    added: 30,
    deleted: 4,
    status: 'modified',
  });
  assert.deepEqual(byPath.get('旧版脚本/清理工具.sh'), {
    project: '测试项目',
    path: '旧版脚本/清理工具.sh',
    added: 0,
    deleted: 18,
    status: 'deleted',
  });
  assert.deepEqual(byPath.get('资源目录/产品截图.png'), {
    project: '测试项目',
    path: '资源目录/产品截图.png',
    added: 0,
    deleted: 0,
    status: 'modified',
  });
});
