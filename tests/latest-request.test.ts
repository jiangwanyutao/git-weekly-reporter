import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLatestRequestGate } from '../src/lib/latest-request.ts';

test('LatestRequestGate: 模拟 StrictMode 双次挂载，首次卸载作废旧请求且仅最后一次生效', async () => {
  const gate = createLatestRequestGate();
  const committed: string[] = [];
  const toasts: string[] = [];

  const runLoad = async (
    label: string,
    delayMs: number,
    options?: { notifySuccess?: boolean },
  ) => {
    const seq = gate.next();
    await new Promise((r) => setTimeout(r, delayMs));
    if (!gate.isCurrent(seq)) return false;
    committed.push(label);
    if (options?.notifySuccess) toasts.push(`刷新成功:${label}`);
    return true;
  };

  // 第一次挂载触发自动加载（慢请求）
  const p1 = runLoad('mount-1', 40, { notifySuccess: false });
  // StrictMode cleanup 立即作废未完成请求
  gate.invalidate();
  // 第二次挂载触发自动加载（快请求）
  const p2 = runLoad('mount-2', 10, { notifySuccess: false });

  const [ok1, ok2] = await Promise.all([p1, p2]);
  assert.equal(ok1, false, '旧挂载请求不应提交');
  assert.equal(ok2, true, '最新挂载请求应提交');
  assert.deepEqual(committed, ['mount-2']);
  assert.deepEqual(toasts, [], '自动加载不应弹出刷新成功提示');
});

test('LatestRequestGate: 并发切换筛选条件时旧请求不覆盖新结果，手动刷新仅弹一次提示', async () => {
  const gate = createLatestRequestGate();
  let state = '';
  const toasts: string[] = [];

  const runLoad = async (
    payload: string,
    delayMs: number,
    options?: { notifySuccess?: boolean },
  ) => {
    const seq = gate.next();
    await new Promise((r) => setTimeout(r, delayMs));
    if (!gate.isCurrent(seq)) return;
    state = payload;
    if (options?.notifySuccess) toasts.push(`刷新成功:${payload}`);
  };

  // 先触发慢请求，再立即触发快请求
  await Promise.all([
    runLoad('上周数据', 50, { notifySuccess: false }),
    runLoad('本周数据', 10, { notifySuccess: false }),
  ]);
  assert.equal(state, '本周数据', '慢返回旧请求不得覆盖新请求结果');
  assert.equal(toasts.length, 0);

  // 手动点击刷新按钮
  await runLoad('手动刷新数据', 5, { notifySuccess: true });
  assert.equal(state, '手动刷新数据');
  assert.deepEqual(toasts, ['刷新成功:手动刷新数据']);
});
