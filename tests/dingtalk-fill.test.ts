import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_ONLY_ERROR,
  desktopClient,
  type DesktopAutomationClient,
  type WindowCaptureResult,
} from '../src/lib/computer.ts';
import {
  assertClickTargetAllowed,
  assertExactRowCountBeforeFill,
  computeSteppedAddClickPoints,
  detectProjectHoursOverflow,
  findForbiddenClickKeyword,
  getTableInteriorScrollPoint,
  getTableScrollbarDragCoords,
  imagePointToScreen,
  imagePointToWindowLocal,
  parseBottomFieldsResponse,
  parseDingTalkWeeklyReport,
  parsePageNavResponse,
  parseTableControlsResponse,
  planRowAdjustment,
  runDingTalkFill,
  splitProjectHoursPair,
  verifyLastWorkItemRow,
} from '../src/lib/dingtalk-fill/index.ts';

function mockCapture(patch: Partial<WindowCaptureResult> = {}): WindowCaptureResult {
  return {
    windowId: 1001,
    pid: 4242,
    processName: 'DingTalk',
    title: '钉钉',
    windowLeft: 120,
    windowTop: 60,
    windowWidth: 1920,
    windowHeight: 1080,
    dpi: 144,
    dpiScale: 1.5,
    imageWidth: 1280,
    imageHeight: 720,
    pixelToWindowScaleX: 1.5,
    pixelToWindowScaleY: 1.5,
    format: 'jpeg',
    sha256: 'hash-0',
    dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    ...patch,
  };
}

test('网页模式下桌面自动化接口明确报「仅桌面版可用」', async () => {
  await assert.rejects(() => desktopClient.findDingTalk(), (err: Error) => err.message === DESKTOP_ONLY_ERROR);
  await assert.rejects(() => desktopClient.listWindows(), /仅桌面版可用/);
  await assert.rejects(() => desktopClient.captureWindow(1), /仅桌面版可用/);
  await assert.rejects(() => desktopClient.warmup!(), /仅桌面版可用/);
});

test('禁止点击名单拦截所有提交/发送按钮，放行清除草稿等正常表单操作', () => {
  for (const label of ['提交', '发送', '立即提交', '确认提交', '提交日志', '发送日志', 'Submit', 'Send']) {
    assert.ok(findForbiddenClickKeyword(label), `应拦截 ${label}`);
    assert.throws(() => assertClickTargetAllowed(label), /forbidden_action|禁止点击/);
  }
  for (const label of ['日志入口', '写日志', '研发四组周报', '清除草稿按钮', '确定', '末行删除按钮', '添加']) {
    assert.equal(findForbiddenClickKeyword(label), null);
    assert.doesNotThrow(() => assertClickTargetAllowed(label));
  }
});

test('截图像素坐标到窗口与屏幕物理坐标换算正确（含 150% DPI 下采样）', () => {
  const cap = mockCapture();
  const local = imagePointToWindowLocal({ x: 640, y: 360 }, cap);
  assert.deepEqual(local, { localX: 960, localY: 540 });
  const screen = imagePointToScreen({ x: 640, y: 360 }, cap);
  assert.deepEqual(screen, { localX: 960, localY: 540, screenX: 1080, screenY: 600 });

  assert.throws(() => imagePointToWindowLocal({ x: -1, y: 10 }, cap), /超出截图尺寸/);
  assert.throws(() => imagePointToWindowLocal({ x: 1300, y: 10 }, cap), /超出截图尺寸/);
});

test('解析研发四组周报四字段：每项目首条加【项目名】前缀，同项目后续条不重复加', () => {
  const md = `
**工作内容情况：**

**【科研管理赋能平台】**
1. **智能助手接入真实数据**：科研人员可直接调用真实业务数据。
2. **页面统一改版**：统一台账与审批页面视觉样式。

**【生成式HIS】**
1. **院区夜间显示修复**：修复三维视图昼夜切换不一致问题。

**项目耗时：**
AI平台/科研管理赋能平台/生成式HIS，40 小时

**下周工作简单说明：**
继续推进科研平台与生成式HIS需求

**总工时：**
40 小时
`;

  const parsed = parseDingTalkWeeklyReport(md);
  assert.equal(parsed.format, 'rd4_template');
  assert.deepEqual(parsed.workItems, [
    '【科研管理赋能平台】\n智能助手接入真实数据：科研人员可直接调用真实业务数据。',
    '页面统一改版：统一台账与审批页面视觉样式。',
    '【生成式HIS】\n院区夜间显示修复：修复三维视图昼夜切换不一致问题。',
  ]);
  assert.equal(parsed.projectHoursText, 'AI平台/科研管理赋能平台/生成式HIS，40 小时');
  assert.equal(parsed.nextWeekSummary, '继续推进科研平台与生成式HIS需求');
  assert.equal(parsed.totalHours, '40');
  assert.deepEqual(parsed.missingBottomFields, []);
  assert.deepEqual(splitProjectHoursPair(parsed.projectHoursText!), {
    project: 'AI平台/科研管理赋能平台/生成式HIS',
    hours: '40',
  });
});

test('解析通用模板周报时提取工作项并标记缺失的底部三字段', () => {
  const md = `
# 本周工作总结

### 订单中心
- 完成对账单导出性能优化
- 修复导出大文件超时问题
`;
  const parsed = parseDingTalkWeeklyReport(md);
  assert.equal(parsed.format, 'generic');
  assert.deepEqual(parsed.workItems, [
    '【订单中心】\n完成对账单导出性能优化',
    '修复导出大文件超时问题',
  ]);
  assert.deepEqual(parsed.missingBottomFields, ['下周工作简单说明', '总工时', '项目耗时']);
});

test('看图响应解析兼容 Markdown 代码块、清除草稿按钮与首格列围栏', () => {
  const cap = mockCapture();
  const nav = parsePageNavResponse(
    '```json\n{"pageState":"weekly_form","targets":{"logNav":{"found":false},"writeLogTab":{"found":false},"rd4Template":{"found":false},"clearDraftBtn":{"found":true,"x":1016,"y":204}}}\n```',
    cap,
  );
  assert.equal(nav.pageState, 'weekly_form');
  assert.equal(nav.targets.clearDraftBtn.found, true);
  assert.deepEqual(nav.targets.clearDraftBtn.localPoint, { localX: 1524, localY: 306 });

  const table = parseTableControlsResponse(
    JSON.stringify({
      isEmptyTable: false,
      visibleRowCount: 3,
      minRowNumber: 1,
      maxRowNumber: 3,
      hasInternalScroll: false,
      tableRect: { left: 420, top: 200, right: 940, bottom: 440 },
      addBtnBetweenTables: true,
      targets: {
        firstDeleteBtn: { found: true, x: 900, y: 300 },
        lastDeleteBtn: { found: true, x: 900, y: 400 },
        addRowBtn: { found: true, x: 500, y: 480 },
        firstContentInput: { found: true, x: 580, y: 300 },
      },
    }),
    cap,
  );
  assert.equal(table.visibleRowCount, 3);
  assert.equal(table.targets.firstContentInput.found, true);
  assert.deepEqual(table.targets.firstDeleteBtn.localPoint, { localX: 1350, localY: 450 });

  // 落入右侧进度列（>= 50% 宽度）的 firstContentInput 必须被拒收
  const wrongCol = parseTableControlsResponse(
    JSON.stringify({
      isEmptyTable: false,
      visibleRowCount: 3,
      minRowNumber: 1,
      maxRowNumber: 3,
      tableRect: { left: 420, top: 200, right: 940, bottom: 440 },
      targets: {
        firstDeleteBtn: { found: true, x: 900, y: 300 },
        addRowBtn: { found: true, x: 500, y: 480 },
        firstContentInput: { found: true, x: 760, y: 300 },
      },
    }),
    cap,
  );
  assert.equal(wrongCol.targets.firstContentInput.found, false);

  const bottom = parseBottomFieldsResponse(
    JSON.stringify({
      projectHoursEmpty: true,
      headingsConfirmed: { projectHours: true, nextWeek: true, totalHours: true },
      targets: {
        projectHoursAddBtn: { found: true, x: 480, y: 320 },
        nextWeekInput: { found: true, x: 480, y: 420 },
        totalHoursInput: { found: true, x: 480, y: 520 },
        projectHoursInput: { found: false },
        projectHoursValueInput: { found: false },
      },
    }),
    cap,
  );
  assert.equal(bottom.projectHoursEmpty, true);
  assert.equal(bottom.targets.projectHoursAddBtn.found, true);
  assert.equal(bottom.targets.totalHoursInput.found, true);
});

test('完整钉钉填写流程：清除草稿得到空模板、UIA 确认、加行填写与三字段填报且不点击提交', async () => {
  let captureSeq = 0;
  const actionsLog: string[] = [];
  let stage: 'log_home' | 'weekly_form_dirty' | 'empty_template' | 'row1' | 'row2' | 'filled' | 'ph_added' = 'log_home';

  const desktop: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      actionsLog.push('findDingTalk');
      return {
        windowId: 888,
        pid: 4242,
        processName: 'DingTalk',
        title: '钉钉',
        left: 0,
        top: 0,
        width: 1920,
        height: 1080,
        dpi: 144,
        dpiScale: 1.5,
        isMinimized: false,
      };
    },
    async captureWindow() {
      captureSeq += 1;
      return mockCapture({ windowId: 888, sha256: `sha-${stage}-${captureSeq}` });
    },
    async getUiaTree() {
      actionsLog.push('getUiaTree');
      return {
        windowId: 888,
        elements: [
          {
            index: 7,
            name: '确定',
            controlType: 'ControlType.Button',
            automationId: 'ok',
            className: 'Button',
            value: '',
            isEnabled: true,
            isDialog: true,
            windowId: 889,
            rect: { left: 900, top: 500, width: 80, height: 32 },
            actions: ['Invoke'],
          },
        ],
        treeLines: ['[dialog] 7 Button 确定'],
      };
    },
    async clickElement(_wid, index, opts) {
      actionsLog.push(`clickElement:${index}:${opts?.expectedLabel}`);
      stage = 'empty_template';
      return { path: 'uia', name: opts?.expectedLabel ?? '确定' };
    },
    async clickPoint(_wid, x, y, opts) {
      actionsLog.push(`clickPoint:${opts?.targetLabel}@${x},${y}`);
      if (opts?.targetLabel === '写日志按钮') stage = 'weekly_form_dirty';
      if (opts?.targetLabel === '工作内容添加按钮') {
        stage = stage === 'empty_template' ? 'row1' : 'row2';
      }
      if (opts?.targetLabel === '项目耗时添加按钮') {
        stage = 'ph_added';
      }
      return { screenX: x, screenY: y, localX: x, localY: y };
    },
    async pasteText(_wid, text) {
      actionsLog.push(`paste:${text}`);
      return { length: text.length };
    },
    async pressKey(_wid, key, opts) {
      actionsLog.push(`key:${(opts?.modifiers ?? []).join('+')}+${key}`);
    },
    async typeText(_wid, text) {
      actionsLog.push(`type:${text}`);
      return { length: text.length };
    },
    async scroll() {
      actionsLog.push('scroll');
    },
    async batchClick(_wid, _x, _y, count, opts) {
      actionsLog.push(`batchClick:${opts?.targetLabel}:${count}`);
      return { clicked: count };
    },
    async batchFillRows(_wid, _x, _y, items) {
      actionsLog.push(`batchFillRows:${items.length}`);
      stage = 'filled';
      return { filledCount: items.length, elapsedMs: 120 };
    },
    async warmup() {},
    async resetSession() {},
  };

  let visionIdx = 0;
  const visionCall = async (prompt: string) => {
    visionIdx += 1;
    if (prompt.includes('pageState')) {
      if (stage === 'log_home') {
        return {
          providerName: 'MockVision',
          model: 'mock-v',
          text: JSON.stringify({
            pageState: 'log_home',
            targets: {
              logNav: { found: false },
              writeLogTab: { found: true, x: 200, y: 120 },
              rd4Template: { found: false },
              clearDraftBtn: { found: false },
            },
          }),
        };
      }
      return {
        providerName: 'MockVision',
        model: 'mock-v',
        text: JSON.stringify({
          pageState: 'weekly_form',
          targets: {
            logNav: { found: false },
            writeLogTab: { found: false },
            rd4Template: { found: false },
            clearDraftBtn: { found: true, x: 1016, y: 204 },
          },
        }),
      };
    }
    if (prompt.includes('visibleRowCount')) {
      if (stage === 'empty_template') {
        return {
          providerName: 'MockVision',
          model: 'mock-v',
          text: JSON.stringify({
            isEmptyTable: true,
            visibleRowCount: 0,
            minRowNumber: 0,
            maxRowNumber: 0,
            hasInternalScroll: false,
            atScrollBottom: true,
            atScrollTop: true,
            lastRowContentPreview: '',
            tableRect: { left: 420, top: 200, right: 940, bottom: 320 },
            addBtnBetweenTables: true,
            projectHoursVisible: true,
            projectHoursContentText: '',
            targets: {
              firstDeleteBtn: { found: false },
              lastDeleteBtn: { found: false },
              addRowBtn: { found: true, x: 500, y: 360 },
              firstContentInput: { found: false },
            },
          }),
        };
      }
      const rows = stage === 'row1' ? 1 : 2;
      return {
        providerName: 'MockVision',
        model: 'mock-v',
        text: JSON.stringify({
          isEmptyTable: false,
          visibleRowCount: rows,
          minRowNumber: 1,
          maxRowNumber: rows,
          hasInternalScroll: false,
          atScrollBottom: true,
          atScrollTop: true,
          lastRowContentPreview: stage === 'filled' ? '第二条工作内容：完善测试' : '',
          tableRect: { left: 420, top: 200, right: 940, bottom: 320 + rows * 50 },
          addBtnBetweenTables: true,
          projectHoursVisible: true,
          projectHoursContentText: '',
          targets: {
            firstDeleteBtn: { found: true, x: 920, y: 300 },
            lastDeleteBtn: { found: true, x: 920, y: 300 + (rows - 1) * 50 },
            addRowBtn: { found: true, x: 500, y: 360 + rows * 50 },
            firstContentInput: { found: true, x: 580, y: 300 },
          },
        }),
      };
    }
    // 底部三字段（首次空表先露出添加按钮，点添加后露出项目列/耗时列/下周说明/总工时）
    const phAdded = stage === 'ph_added';
    return {
      providerName: 'MockVision',
      model: 'mock-v',
      text: JSON.stringify({
        projectHoursEmpty: !phAdded,
        projectHoursContentText: '',
        headingsConfirmed: {
          projectHours: true,
          nextWeek: true,
          totalHours: true,
        },
        targets: {
          projectHoursAddBtn: { found: !phAdded, x: 480, y: 320 },
          projectHoursDeleteBtn: { found: false },
          projectHoursInput: phAdded ? { found: true, x: 540, y: 260 } : { found: false },
          projectHoursValueInput: phAdded ? { found: true, x: 760, y: 260 } : { found: false },
          nextWeekInput: { found: true, x: 540, y: 420 },
          totalHoursInput: { found: true, x: 540, y: 520 },
        },
      }),
    };
  };

  const report = `
**工作内容情况：**
**【测试项目】**
1. 第一条工作内容：接口联调
2. 第二条工作内容：完善测试

**项目耗时：**
测试项目，40 小时

**下周工作简单说明：**
继续开发

**总工时：**
40
`;

  const result = await runDingTalkFill({
    reportContent: report,
    settings: { providers: [], activeProviderId: '' } as any,
    desktop,
    visionCall,
    pollIntervalMs: 5,
    changeTimeoutMs: 50,
    uiaConfirmTimeoutMs: 50,
  });

  assert.equal(result.ok, true);
  assert.equal(result.filledWorkItemCount, 2);
  assert.deepEqual(result.filledBottomFields, ['项目耗时', '总工时', '下周工作简单说明']);
  assert.equal(result.timings.visionCalls, visionIdx);
  // 步骤列表已去掉导入上篇和清空旧行，保留 6 步含「清除草稿，得到空模板」
  assert.deepEqual(
    result.timings.steps.map((s) => s.id),
    ['find_window', 'navigate_form', 'clear_draft', 'fill_work_items', 'fill_bottom_fields', 'verify_draft'],
  );
  assert.equal(result.timings.steps.find((s) => s.id === 'clear_draft')?.visionCalls, 0, '清除草稿应复用导航坐标+UIA，0 次额外看图');
  assert.ok(actionsLog.includes('clickElement:7:确定'), '应通过 UIA 点击清除草稿确认框');
  assert.ok(actionsLog.includes('batchFillRows:2'));
  assert.ok(actionsLog.includes('paste:继续开发'));
  assert.ok(actionsLog.includes('type:40'));
  assert.ok(actionsLog.includes('paste:测试项目'));
  assert.equal(actionsLog.some((a) => /提交|发送|submit|send/i.test(a)), false);
});

test('前台窗口被切走或用户点击停止时立即中止并提示手动完成', async () => {
  const controller = new AbortController();
  const desktop: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      controller.abort();
      return {
        windowId: 1, pid: 1, processName: 'DingTalk', title: '钉钉',
        left: 0, top: 0, width: 1280, height: 800, dpi: 96, dpiScale: 1, isMinimized: false,
      };
    },
    async captureWindow() { return mockCapture(); },
    async getUiaTree() { return { windowId: 1, elements: [], treeLines: [] }; },
    async clickElement() { return { path: 'uia', name: '' }; },
    async clickPoint() { return { screenX: 0, screenY: 0, localX: 0, localY: 0 }; },
    async pasteText() { return { length: 0 }; },
    async pressKey() {},
    async typeText() { return { length: 0 }; },
    async scroll() {},
    async batchClick() { return { clicked: 0 }; },
    async batchFillRows() { return { filledCount: 0, elapsedMs: 0 }; },
    async resetSession() {},
  };

  const abortedRes = await runDingTalkFill({
    reportContent: '- 完成某项任务',
    settings: { providers: [], activeProviderId: '' } as any,
    desktop,
    signal: controller.signal,
    visionCall: async () => ({ providerName: 'm', model: 'm', text: '{}' }),
  });
  assert.equal(abortedRes.ok, false);
  assert.equal(abortedRes.aborted, true);
  assert.match(abortedRes.error ?? '', /停止/);

  const focusFailDesktop: DesktopAutomationClient = {
    ...desktop,
    async findDingTalk() {
      throw new Error('window_not_focused: 前台窗口不是 DingTalk');
    },
  };
  const failRes = await runDingTalkFill({
    reportContent: '- 完成某项任务',
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: focusFailDesktop,
    visionCall: async () => ({ providerName: 'm', model: 'm', text: '{}' }),
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.failedStep, '定位钉钉窗口');
  assert.match(failRes.error ?? '', /请手动完成/);
});

test('核心纯函数核验逻辑：表内滚动点、多删少加、前置门禁、末行与项目耗时溢出检测', () => {
  const pt = getTableInteriorScrollPoint({ left: 600, top: 200, right: 1400, bottom: 700 });
  assert.ok(pt.localX > 600 && pt.localX < 1400);
  assert.ok(pt.localY > 200 && pt.localY < 700);
  assert.throws(() => getTableInteriorScrollPoint(null), /禁止在表格外部滚动/);

  assert.deepEqual(planRowAdjustment(18, 25), { action: 'add', count: 7 });
  assert.deepEqual(planRowAdjustment(27, 25), { action: 'trim_tail', count: 2 });
  assert.deepEqual(planRowAdjustment(25, 25), { action: 'exact', count: 0 });

  assert.doesNotThrow(() => assertExactRowCountBeforeFill(25, 25));
  assert.throws(() => assertExactRowCountBeforeFill(8, 25), /实际行数为 8 行.*25 条/);
  assert.throws(() => assertExactRowCountBeforeFill(27, 25), /实际行数为 27 行.*25 条/);

  assert.doesNotThrow(() =>
    verifyLastWorkItemRow(
      25,
      25,
      '院区全景缩放与构图优化：院区全景支持缩小到 0.45 倍',
      '院区全景缩放与构图优化：院区全景支持缩小到 0.45 倍，并优化顶部菜单栏留白。',
    ),
  );
  assert.throws(
    () => verifyLastWorkItemRow(24, 25, '院区全景缩放与构图优化', '院区全景缩放与构图优化：测试'),
    /最后一行序号为 24，预期为 25/,
  );
  assert.throws(
    () => verifyLastWorkItemRow(25, 25, '其他不相关内容', '院区全景缩放与构图优化：测试'),
    /不匹配/,
  );

  const items = [
    '【科研管理赋能平台】\n资源与考核业务改版：科研画像、专家库按新设计改版。',
    '院区全景缩放与构图优化：支持缩小到 0.45 倍。',
  ];
  assert.equal(detectProjectHoursOverflow('', '', items).overflow, false);
  assert.equal(detectProjectHoursOverflow('科研管理赋能平台 40', '科研管理赋能平台 40', items).overflow, false);
  assert.equal(detectProjectHoursOverflow('', '科研管理赋能平台/生成式his100', items).overflow, true);
  assert.equal(detectProjectHoursOverflow('', '资源与考核业务改版：科研画像', items).overflow, true);
});

test('空模板多行删齐、前置门禁拒填与填后溢出拦截端到端测试', async () => {
  let currentRows = 0;
  let filled = false;
  const actions: string[] = [];
  const makeDesktop = (): DesktopAutomationClient => ({
    async listWindows() { return []; },
    async findDingTalk() {
      return {
        windowId: 901, pid: 100, processName: 'DingTalk', title: '钉钉',
        left: 0, top: 0, width: 1920, height: 1080, dpi: 144, dpiScale: 1.5, isMinimized: false,
      };
    },
    async captureWindow() {
      return mockCapture({ windowId: 901, sha256: `sha-${currentRows}-${filled}-${actions.length}` });
    },
    async getUiaTree() { return { windowId: 901, elements: [], treeLines: [] }; },
    async clickElement() { return { path: 'uia', name: '' }; },
    async clickPoint(_wid, x, y, opts) {
      actions.push(`click:${opts?.targetLabel}`);
      if (opts?.targetLabel === '末行删除按钮') currentRows = Math.max(0, currentRows - 1);
      if (opts?.targetLabel === '工作内容添加按钮') currentRows += 3;
      return { screenX: x, screenY: y, localX: x, localY: y };
    },
    async pasteText() { return { length: 1 }; },
    async pressKey() {},
    async typeText() { return { length: 1 }; },
    async scroll() {},
    async batchClick(_wid, _x, _y, count, opts) {
      actions.push(`batchClick:${opts?.targetLabel}:${count}`);
      return { clicked: count };
    },
    async batchFillRows(_wid, _x, _y, items) {
      actions.push(`batchFillRows:${items.length}`);
      filled = true;
      return { filledCount: items.length, elapsedMs: 50 };
    },
    async resetSession() {},
  });

  const makeVision = (opts?: { forceOverflowInProjectHours?: boolean }) => async (prompt: string) => {
    if (prompt.includes('pageState')) {
      return {
        providerName: 'Mock',
        model: 'm',
        text: JSON.stringify({
          pageState: 'weekly_form',
          targets: {
            logNav: { found: false },
            writeLogTab: { found: false },
            rd4Template: { found: false },
            clearDraftBtn: { found: false },
          },
        }),
      };
    }
    if (prompt.includes('visibleRowCount')) {
      return {
        providerName: 'Mock',
        model: 'm',
        text: JSON.stringify({
          isEmptyTable: currentRows === 0,
          visibleRowCount: currentRows,
          minRowNumber: currentRows === 0 ? 0 : 1,
          maxRowNumber: currentRows,
          hasInternalScroll: false,
          atScrollBottom: true,
          atScrollTop: true,
          lastRowContentPreview: filled ? '第二条核心任务：完成灰度发布' : '',
          tableRect: { left: 420, top: 200, right: 940, bottom: 420 },
          addBtnBetweenTables: true,
          projectHoursVisible: true,
          projectHoursContentText:
            filled && opts?.forceOverflowInProjectHours ? '科研管理赋能平台/生成式his100' : '',
          targets: {
            firstDeleteBtn: currentRows > 0 ? { found: true, x: 900, y: 260 } : { found: false },
            lastDeleteBtn: currentRows > 0 ? { found: true, x: 900, y: 380 } : { found: false },
            addRowBtn: { found: true, x: 500, y: 460 },
            firstContentInput: currentRows > 0 ? { found: true, x: 580, y: 260 } : { found: false },
          },
        }),
      };
    }
    return {
      providerName: 'Mock',
      model: 'm',
      text: JSON.stringify({
        projectHoursEmpty: false,
        projectHoursContentText:
          filled && opts?.forceOverflowInProjectHours ? '科研管理赋能平台/生成式his100' : '',
        headingsConfirmed: { projectHours: true, nextWeek: true, totalHours: true },
        targets: {
          projectHoursAddBtn: { found: false },
          projectHoursDeleteBtn: { found: false },
          projectHoursInput: { found: true, x: 540, y: 400 },
          projectHoursValueInput: { found: true, x: 740, y: 400 },
          nextWeekInput: { found: true, x: 540, y: 520 },
          totalHoursInput: { found: true, x: 540, y: 620 },
        },
      }),
    };
  };

  const report = `
**工作内容情况：**
1. 第一条核心任务：实现表内滚动核验
2. 第二条核心任务：完成灰度发布

**项目耗时：**
核心平台，40 小时

**下周工作简单说明：**
继续优化

**总工时：**
40
`;

  // 场景 A：空模板下跳过清除草稿；多出 1 行（3 行 vs 目标 2 行）自动从末尾删到 2 行后完成填写
  const resTrim = await runDingTalkFill({
    reportContent: report,
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: makeDesktop(),
    visionCall: makeVision(),
    pollIntervalMs: 5,
    changeTimeoutMs: 30,
  });
  assert.equal(resTrim.ok, true);
  assert.equal(resTrim.timings.steps.find((s) => s.id === 'clear_draft')?.status, 'skipped');
  assert.ok(actions.includes('click:末行删除按钮'), '超出目标行数时应从末尾删齐');
  assert.ok(actions.includes('batchFillRows:2'));

  // 场景 B：填写后「项目耗时」出现以「100」结尾的溢出文本，立刻报错停止且不再填写底部字段
  currentRows = 0;
  filled = false;
  actions.length = 0;
  const resOverflow = await runDingTalkFill({
    reportContent: report,
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: makeDesktop(),
    visionCall: makeVision({ forceOverflowInProjectHours: true }),
    pollIntervalMs: 5,
    changeTimeoutMs: 30,
  });
  assert.equal(resOverflow.ok, false);
  assert.match(resOverflow.error ?? '', /溢出/);
  assert.deepEqual(resOverflow.filledBottomFields, [], '检测到溢出后绝不能继续填写底部字段');

  // 场景 C：若「添加」后行数始终不足（卡在 1 行 < 2 条），必须报错停止且绝不调用 batchFillRows
  currentRows = 0;
  filled = false;
  actions.length = 0;
  const stuckDesktop: DesktopAutomationClient = {
    ...makeDesktop(),
    async clickPoint(_wid, x, y, opts) {
      actions.push(`click:${opts?.targetLabel}`);
      if (opts?.targetLabel === '工作内容添加按钮') currentRows = 1;
      return { screenX: x, screenY: y, localX: x, localY: y };
    },
  };
  const resGate = await runDingTalkFill({
    reportContent: report,
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: stuckDesktop,
    visionCall: makeVision(),
    pollIntervalMs: 5,
    changeTimeoutMs: 30,
  });
  assert.equal(resGate.ok, false);
  assert.match(resGate.error ?? '', /实际行数为 1 行.*2 条/);
  assert.equal(actions.some((a) => a.startsWith('batchFillRows')), false);
});

test('parseTableControlsResponse: 工作内容表滚出屏幕露出空「项目耗时」时严禁误判为空表', () => {
  const capture = {
    imageWidth: 1280,
    imageHeight: 764,
    windowWidth: 2558,
    windowHeight: 1526,
  };
  const scrolledPast = parseTableControlsResponse(
    JSON.stringify({
      isEmptyTable: true,
      visibleRowCount: 0,
      minRowNumber: 0,
      maxRowNumber: 0,
      hasInternalScroll: false,
      atScrollBottom: true,
      atScrollTop: true,
      lastRowContentPreview: '',
      tableRect: null,
      addBtnBetweenTables: false,
      projectHoursVisible: true,
      projectHoursTitleY: 235,
      projectHoursContentText: '',
      targets: {
        firstDeleteBtn: { found: false },
        lastDeleteBtn: { found: false },
        addRowBtn: { found: false },
        firstContentInput: { found: false },
      },
    }),
    capture,
  );
  assert.equal(scrolledPast.isEmptyTable, false, '工作内容表滚出画面后绝不能误判为空表');
  assert.equal(scrolledPast.tableLocalRect, null);
});

test('computeSteppedAddClickPoints: 按实测行高算出成长阶段与表高固定后的两批点击坐标', () => {
  const plan = computeSteppedAddClickPoints({
    currentRows: 2,
    targetRows: 25,
    addBtnAtCurrent: { localX: 956, localY: 620 },
    measuredRowHeight: 136,
    windowHeight: 1526,
  });
  assert.ok(plan);
  assert.equal(plan.points.length, 23);
  // 前 5 次（2->7 行）：第 2~5 行按 1 倍行高下移，第 6 行按 0.85 倍行高下移
  assert.deepEqual(plan.points.slice(0, 5), [
    { localX: 956, localY: 620 },
    { localX: 956, localY: 756 },
    { localX: 956, localY: 892 },
    { localX: 956, localY: 1028 },
    { localX: 956, localY: 1144 },
  ]);
  // 第 7 行起表高彻底固定，剩余 18 次坐标完全一致
  for (const pt of plan.points.slice(5)) {
    assert.deepEqual(pt, plan.fixedAddPoint);
  }
  // 异常行高安全回退 null
  assert.equal(
    computeSteppedAddClickPoints({
      currentRows: 2,
      targetRows: 25,
      addBtnAtCurrent: { localX: 956, localY: 620 },
      measuredRowHeight: 0,
      windowHeight: 1526,
    }),
    null,
  );
});

test('getTableScrollbarDragCoords: 计算表内右侧垂直滚动条滑块起止坐标严格在表边界内', () => {
  const rect = { left: 880, top: 260, right: 1858, bottom: 1066 };
  const coords = getTableScrollbarDragCoords(rect);
  assert.equal(coords.trackX, 1848);
  assert.ok(coords.trackX > rect.left && coords.trackX < rect.right);
  assert.ok(coords.topY > rect.top && coords.bottomY < rect.bottom && coords.bottomY > coords.topY);
  assert.ok(coords.upStartY > coords.upEndY && coords.upEndY > rect.top);
});
