import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNotionPageId, extractNotionPageTitle } from '../src/lib/notion-page-id.ts';

test('parseNotionPageId 支持标准链接、32 位紧凑 ID 和带连字符 UUID', () => {
  const expected = '1f2a3b4c-5d6e-7f80-91a2-b3c4d5e6f708';
  assert.equal(parseNotionPageId('1f2a3b4c5d6e7f8091a2b3c4d5e6f708'), expected);
  assert.equal(parseNotionPageId('1F2A3B4C-5D6E-7F80-91A2-B3C4D5E6F708'), expected);
  assert.equal(
    parseNotionPageId('https://www.notion.so/1f2a3b4c5d6e7f8091a2b3c4d5e6f708'),
    expected,
  );
  assert.equal(
    parseNotionPageId('https://www.notion.so/my-team/Weekly-Reports-1f2a3b4c5d6e7f8091a2b3c4d5e6f708?pvs=4'),
    expected,
  );
  assert.equal(
    parseNotionPageId('https://www.notion.so/1f2a3b4c5d6e7f8091a2b3c4d5e6f708#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
    expected,
  );
});

test('parseNotionPageId 支持侧边预览链接中的 ?p= 页面 ID', () => {
  const expected = 'abcdef01-2345-6789-abcd-ef0123456789';
  assert.equal(
    parseNotionPageId('https://www.notion.so/workspace/11111111111111111111111111111111?p=abcdef0123456789abcdef0123456789&pm=s'),
    expected,
  );
});

test('parseNotionPageId 空输入或无法识别的链接抛出明确错误', () => {
  assert.throws(() => parseNotionPageId(''), /目标父页面/);
  assert.throws(() => parseNotionPageId('   '), /目标父页面/);
  assert.throws(() => parseNotionPageId('https://www.notion.so/not-an-id'), /无法识别/);
  assert.throws(() => parseNotionPageId('12345'), /无法识别/);
});

test('extractNotionPageTitle 提取 Notion 页面标题并在缺失时兜底', () => {
  assert.equal(
    extractNotionPageTitle({
      properties: {
        Name: {
          type: 'title',
          title: [{ plain_text: '周报' }, { plain_text: '归档' }],
        },
      },
    }),
    '周报归档',
  );
  assert.equal(extractNotionPageTitle({ properties: {} }), '未命名页面');
  assert.equal(extractNotionPageTitle(null), '未命名页面');
});
