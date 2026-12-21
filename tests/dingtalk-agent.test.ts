import { test } from 'node:test';
import assert from 'node:assert/strict';
import type {
  DesktopAutomationClient,
  ObservedRawElement,
  WindowCaptureResult,
  WindowObserveResult,
} from '../src/lib/computer.ts';
import {
  buildAgentRequestBody,
  extractFallbackToolCallsFromText,
  parseAgentResponse,
  type AgentChatMessage,
} from '../src/lib/provider-protocol.ts';
import {
  buildWindowObservation,
  compactMessagesImages,
  DINGTALK_AGENT_TOOLS,
  extractFormLayoutFromElements,
  formatElementTable,
  fuseObservedElements,
  normalizedPointToWindowLocal,
  ObservationStore,
  runDingTalkFill,
  scoreElementQuality,
  type AgentTurnCallFn,
} from '../src/lib/dingtalk-fill/index.ts';

function makeRawElement(patch: Partial<ObservedRawElement>): ObservedRawElement {
  const bounds = patch.bounds ?? { left: 100, top: 100, right: 200, bottom: 140 };
  return {
    index: patch.index ?? 1,
    source: patch.source ?? 'uia',
    label: patch.label ?? '测试按钮',
    value: patch.value ?? '',
    controlType: patch.controlType ?? 'Button',
    clickable: patch.clickable ?? true,
    editable: patch.editable ?? false,
    focused: patch.focused ?? false,
    isDialog: patch.isDialog ?? false,
    isEnabled: patch.isEnabled ?? true,
    uiaIndex: patch.uiaIndex ?? null,
    states: patch.states ?? [],
    bounds,
    center: patch.center ?? {
      localX: Math.round((bounds.left + bounds.right) / 2),
      localY: Math.round((bounds.top + bounds.bottom) / 2),
    },
  };
}

function mockCapture(): WindowCaptureResult {
  return {
    windowId: 777,
    pid: 4242,
    processName: 'DingTalk',
    title: '钉钉',
    windowLeft: 0,
    windowTop: 0,
    windowWidth: 1600,
    windowHeight: 1000,
    dpi: 96,
    dpiScale: 1,
    imageWidth: 1280,
    imageHeight: 800,
    pixelToWindowScaleX: 1.25,
    pixelToWindowScaleY: 1.25,
    format: 'jpeg',
    sha256: 'cap-final',
    dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  };
}

test('normalizedPointToWindowLocal: 支持 0..999 归一化坐标与 0..1 浮点兼容', () => {
  assert.deepEqual(
    normalizedPointToWindowLocal({ x: 500, y: 500 }, { windowWidth: 1000, windowHeight: 800 }),
    { localX: 500, localY: 400 },
  );
  assert.deepEqual(
    normalizedPointToWindowLocal({ x: 0.5, y: 0.25 }, { windowWidth: 1000, windowHeight: 800 }),
    { localX: 500, localY: 200 },
  );
  assert.throws(
    () => normalizedPointToWindowLocal({ x: 1200, y: 100 }, { windowWidth: 1000, windowHeight: 800 }),
    /超出有效范围/,
  );
});

test('融合感知层：UIA 优先、OCR 补盲去重、过滤大容器并按阅读顺序 1..N 编号', () => {
  const uia: ObservedRawElement[] = [
    // 占屏幕 90% 的非编辑大容器应被过滤
    makeRawElement({
      label: '大容器',
      editable: false,
      bounds: { left: 0, top: 0, right: 1550, bottom: 960 },
    }),
    makeRawElement({
      label: '添加',
      uiaIndex: 3,
      bounds: { left: 400, top: 400, right: 480, bottom: 432 },
    }),
    makeRawElement({
      label: '写日志',
      uiaIndex: 1,
      bounds: { left: 160, top: 100, right: 260, bottom: 136 },
    }),
  ];
  const ocr: ObservedRawElement[] = [
    // 与 UIA「添加」重叠，应被去重保留 UIA
    makeRawElement({
      source: 'ocr',
      label: '添加',
      bounds: { left: 405, top: 402, right: 475, bottom: 430 },
    }),
    // UIA 中缺失的 WebView 文本元素，应由 OCR 补盲并编号
    makeRawElement({
      source: 'ocr',
      label: '提交',
      bounds: { left: 600, top: 900, right: 680, bottom: 936 },
    }),
    makeRawElement({
      source: 'ocr',
      label: '请输入',
      bounds: { left: 450, top: 240, right: 560, bottom: 270 },
    }),
  ];

  const fused = fuseObservedElements(uia, ocr, 1600, 1000, 90);
  assert.equal(fused.length, 4);
  assert.deepEqual(
    fused.map((e) => [e.index, e.source, e.label]),
    [
      [1, 'uia', '写日志'],
      [2, 'ocr', '请输入'],
      [3, 'uia', '添加'],
      [4, 'ocr', '提交'],
    ],
  );
  assert.ok(scoreElementQuality(fused) > 0.7);
});

test('ObservationStore 与元素表格式化：标记禁止提交按钮、校验 observation_id 新鲜度与过期', () => {
  const store = new ObservationStore(5000);
  const raw: WindowObserveResult = {
    windowId: 777,
    pid: 4242,
    processName: 'DingTalk',
    title: '钉钉',
    windowLeft: 0,
    windowTop: 0,
    windowWidth: 1600,
    windowHeight: 1000,
    dpi: 96,
    dpiScale: 1,
    ocrAvailable: true,
    uiaCount: 1,
    ocrCount: 2,
    elements: [
      makeRawElement({
        index: 1,
        source: 'uia',
        label: '工作内容',
        value: '联调接口',
        editable: true,
        focused: true,
        bounds: { left: 400, top: 240, right: 800, bottom: 300 },
      }),
      makeRawElement({
        index: 2,
        source: 'ocr',
        label: '提交',
        bounds: { left: 700, top: 920, right: 780, bottom: 956 },
      }),
    ],
    screenshot: null,
  };

  const obs = buildWindowObservation(raw, store.nextId(), 1000);
  store.record(obs);

  const table = formatElementTable(obs.elements, { windowWidth: 1600, windowHeight: 1000 });
  assert.match(table, /▶ \[1\] \[输入框\].*当前内容:"联调接口"/);
  assert.match(table, /\[2\] "提交".*\[禁止点击-严禁提交\]/);

  // 正常解析元素 1
  const okRes = store.resolveElement('obs_1', 1, 2000);
  assert.equal(okRes.ok, true);

  // 禁止点击元素 2（提交）必须返回 FORBIDDEN_ACTION
  const forbiddenRes = store.resolveElement('obs_1', 2, 2000);
  assert.equal(forbiddenRes.ok, false);
  if (!forbiddenRes.ok) assert.equal(forbiddenRes.code, 'FORBIDDEN_ACTION');

  // 过期 observation_id 必须拦截
  const staleRes = store.resolveElement('obs_0', 1, 2000);
  assert.equal(staleRes.ok, false);
  if (!staleRes.ok) assert.equal(staleRes.code, 'STALE_OBSERVATION');

  // 超时快照必须拦截
  const expiredRes = store.resolveElement('obs_1', 1, 9000);
  assert.equal(expiredRes.ok, false);
  if (!expiredRes.ok) assert.equal(expiredRes.code, 'EXPIRED_OBSERVATION');
});

test('多协议 Tool-Calling 请求构造、SoM 图片挂载与响应解析（OpenAI / Anthropic / Responses / Gemini + JSON 兜底）', () => {
  const messages: AgentChatMessage[] = [
    { role: 'system', content: '你是桌面助手' },
    { role: 'user', content: '开始填写' },
    {
      role: 'assistant',
      content: '先观察窗口',
      toolCalls: [{ id: 'c1', name: 'observe_window', arguments: { include_screenshot: true }, rawArguments: '{"include_screenshot":true}' }],
    },
    {
      role: 'tool',
      toolCallId: 'c1',
      toolName: 'observe_window',
      content: '{"observation_id":"obs_1"}',
      images: ['data:image/jpeg;base64,/9j/4AAQSkZJRg=='],
    },
  ];

  // OpenAI / GLM：tool result 的 SoM 截图自动作为紧跟的 user image_url 消息送出
  const oaiBody = buildAgentRequestBody('openai', 'gpt-4o', messages, DINGTALK_AGENT_TOOLS);
  const oaiMsgs = oaiBody.messages as Array<Record<string, unknown>>;
  assert.equal(oaiMsgs[oaiMsgs.length - 2].role, 'tool');
  assert.equal(oaiMsgs[oaiMsgs.length - 1].role, 'user');
  assert.ok(Array.isArray(oaiMsgs[oaiMsgs.length - 1].content));

  const oaiParsed = parseAgentResponse('openai', {
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          content: '',
          tool_calls: [{ id: 'tc_1', type: 'function', function: { name: 'click_element', arguments: '{"observation_id":"obs_1","index":3}' } }],
        },
      },
    ],
  });
  assert.equal(oaiParsed.toolCalls.length, 1);
  assert.equal(oaiParsed.toolCalls[0].name, 'click_element');
  assert.deepEqual(oaiParsed.toolCalls[0].arguments, { observation_id: 'obs_1', index: 3 });

  // Anthropic：tool_result 原生支持 image content block
  const antBody = buildAgentRequestBody('anthropic', 'claude-3-7-sonnet', messages, DINGTALK_AGENT_TOOLS);
  assert.equal(antBody.system, '你是桌面助手');
  assert.ok(Array.isArray(antBody.tools));
  const antParsed = parseAgentResponse('anthropic', {
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', id: 'tu_1', name: 'observe_window', input: { include_screenshot: false } }],
  });
  assert.equal(antParsed.toolCalls[0].name, 'observe_window');

  // OpenAI Responses API
  const respBody = buildAgentRequestBody('responses', 'gpt-5', messages, DINGTALK_AGENT_TOOLS);
  assert.equal(respBody.instructions, '你是桌面助手');
  const respParsed = parseAgentResponse('responses', {
    status: 'completed',
    output: [{ type: 'function_call', call_id: 'fc_1', name: 'press_key', arguments: '{"key":"enter"}' }],
  });
  assert.equal(respParsed.toolCalls[0].name, 'press_key');

  // Gemini API
  const gemBody = buildAgentRequestBody('gemini', 'gemini-2.5-pro', messages, DINGTALK_AGENT_TOOLS);
  assert.ok(gemBody.systemInstruction);
  const gemParsed = parseAgentResponse('gemini', {
    candidates: [{ finishReason: 'STOP', content: { parts: [{ functionCall: { name: 'finish_draft', args: { filled_work_item_count: 2, summary: '完成' } } }] } }],
  });
  assert.equal(gemParsed.toolCalls[0].name, 'finish_draft');

  // 不支持原生 tool_calls 时的文本 JSON 兜底提取
  const fallback = extractFallbackToolCallsFromText(
    '```json\n{"action":"click_element","observation_id":"obs_2","index":5}\n```',
    new Set(['click_element']),
  );
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].name, 'click_element');
  assert.deepEqual(fallback[0].arguments, { observation_id: 'obs_2', index: 5 });

  // 历史截图压缩：仅保留最新 1 条带图消息
  const compacted = compactMessagesImages(
    [
      { role: 'user', content: 'old', images: ['data:image/jpeg;base64,AAA='] },
      { role: 'tool', toolCallId: '1', toolName: 'observe_window', content: '{}', images: ['data:image/jpeg;base64,BBB='] },
      { role: 'tool', toolCallId: '2', toolName: 'observe_window', content: '{}', images: ['data:image/jpeg;base64,CCC='] },
    ],
    1,
  );
  assert.equal((compacted[0] as any).images, undefined);
  assert.equal((compacted[1] as any).images, undefined);
  assert.deepEqual((compacted[2] as any).images, ['data:image/jpeg;base64,CCC=']);
});

test('新版 Agent Loop 端到端：零图 UIA+OCR 感知、拦截提交按钮、高速批填与底部字段填报', async () => {
  const actions: string[] = [];
  let stage: 'home' | 'dirty_form' | 'confirm_dialog' | 'empty_form' | 'rows_ready' | 'filled' = 'home';

  const makeObserve = (): WindowObserveResult => {
    const base = {
      windowId: 777,
      pid: 4242,
      processName: 'DingTalk',
      title: '钉钉',
      windowLeft: 0,
      windowTop: 0,
      windowWidth: 1600,
      windowHeight: 1000,
      dpi: 96,
      dpiScale: 1,
      ocrAvailable: true,
      uiaCount: 2,
      ocrCount: 4,
      screenshot: null,
    };
    if (stage === 'home') {
      return {
        ...base,
        elements: [
          makeRawElement({ index: 1, source: 'ocr', label: '+ 写日志', bounds: { left: 160, top: 100, right: 260, bottom: 136 } }),
          makeRawElement({ index: 2, source: 'ocr', label: '研发四组周报', bounds: { left: 320, top: 180, right: 440, bottom: 216 } }),
        ],
      };
    }
    if (stage === 'dirty_form') {
      return {
        ...base,
        elements: [
          makeRawElement({ index: 1, source: 'ocr', label: '工作内容情况', bounds: { left: 420, top: 160, right: 560, bottom: 190 } }),
          makeRawElement({ index: 2, source: 'ocr', label: '清除草稿', bounds: { left: 1200, top: 260, right: 1280, bottom: 300 } }),
          makeRawElement({ index: 3, source: 'ocr', label: '提交', bounds: { left: 720, top: 940, right: 800, bottom: 976 } }),
        ],
      };
    }
    if (stage === 'confirm_dialog') {
      return {
        ...base,
        elements: [
          makeRawElement({ index: 1, source: 'uia', uiaIndex: 9, isDialog: true, label: '确定', bounds: { left: 820, top: 520, right: 900, bottom: 556 } }),
          makeRawElement({ index: 2, source: 'uia', uiaIndex: 10, isDialog: true, label: '取消', bounds: { left: 710, top: 520, right: 790, bottom: 556 } }),
        ],
      };
    }
    if (stage === 'empty_form') {
      return {
        ...base,
        elements: [
          makeRawElement({ index: 1, source: 'ocr', label: '工作内容情况', bounds: { left: 420, top: 160, right: 560, bottom: 190 } }),
          makeRawElement({ index: 2, source: 'ocr', label: '暂无数据', bounds: { left: 600, top: 240, right: 690, bottom: 270 } }),
          makeRawElement({ index: 3, source: 'ocr', label: '添加', bounds: { left: 450, top: 310, right: 520, bottom: 344 } }),
        ],
      };
    }
    if (stage === 'rows_ready') {
      return {
        ...base,
        elements: [
          makeRawElement({ index: 1, source: 'ocr', label: '1', bounds: { left: 430, top: 220, right: 450, bottom: 246 } }),
          makeRawElement({ index: 2, source: 'ocr', label: '请输入', editable: true, bounds: { left: 500, top: 220, right: 760, bottom: 256 } }),
          makeRawElement({ index: 3, source: 'ocr', label: '2', bounds: { left: 430, top: 290, right: 450, bottom: 316 } }),
        ],
      };
    }
    return {
      ...base,
      elements: [
        makeRawElement({ index: 1, source: 'ocr', label: '第二条工作内容：完善测试', bounds: { left: 500, top: 280, right: 760, bottom: 310 } }),
        makeRawElement({ index: 2, source: 'ocr', label: '项目耗时输入框', editable: true, bounds: { left: 500, top: 500, right: 760, bottom: 540 } }),
        makeRawElement({ index: 3, source: 'ocr', label: '下周工作简单说明输入框', editable: true, bounds: { left: 500, top: 620, right: 760, bottom: 660 } }),
        makeRawElement({ index: 4, source: 'ocr', label: '总工时输入框', editable: true, bounds: { left: 500, top: 740, right: 640, bottom: 780 } }),
        makeRawElement({ index: 5, source: 'ocr', label: '提交', bounds: { left: 720, top: 940, right: 800, bottom: 976 } }),
      ],
    };
  };

  const desktop: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      return {
        windowId: 777, pid: 4242, processName: 'DingTalk', title: '钉钉',
        left: 0, top: 0, width: 1600, height: 1000, dpi: 96, dpiScale: 1, isMinimized: false,
      };
    },
    async captureWindow() { return mockCapture(); },
    async observeWindow() { return makeObserve(); },
    async getUiaTree() { return { windowId: 777, elements: [], treeLines: [] }; },
    async clickElement(_wid, uiaIndex, opts) {
      actions.push(`uiaClick:${uiaIndex}:${opts?.expectedLabel}`);
      if (opts?.expectedLabel === '确定') stage = 'empty_form';
      return { path: 'uia', name: opts?.expectedLabel ?? '' };
    },
    async clickPoint(_wid, x, y, opts) {
      actions.push(`click:${opts?.targetLabel}@${x},${y}`);
      if (opts?.targetLabel === '+ 写日志') stage = 'dirty_form';
      if (opts?.targetLabel === '清除草稿') stage = 'confirm_dialog';
      return { screenX: x, screenY: y, localX: x, localY: y };
    },
    async pasteText(_wid, text) {
      actions.push(`paste:${text}`);
      return { length: text.length };
    },
    async pressKey(_wid, key) { actions.push(`key:${key}`); },
    async typeText(_wid, text) {
      actions.push(`type:${text}`);
      return { length: text.length };
    },
    async scroll() { actions.push('scroll'); },
    async batchClick(_wid, _x, _y, count, opts) {
      actions.push(`batchClick:${opts?.targetLabel}:${count}`);
      if (opts?.targetLabel === '添加') stage = 'rows_ready';
      return { clicked: count };
    },
    async batchFillRows(_wid, _x, _y, items) {
      actions.push(`batchFillRows:${items.length}`);
      stage = 'filled';
      return { filledCount: items.length, elapsedMs: 80 };
    },
    async resetSession() {},
  };

  let turn = 0;
  let sawForbiddenRejection = false;
  let lastAutoObsId = 'obs_1';
  const agentTurnCall: AgentTurnCallFn = async (messages) => {
    turn += 1;
    const lastTool = [...messages].reverse().find((m) => m.role === 'tool');
    if (lastTool) {
      if (lastTool.content.includes('FORBIDDEN_ACTION')) {
        sawForbiddenRejection = true;
      }
      try {
        const parsedTool = JSON.parse(lastTool.content);
        if (parsedTool.observation_id) lastAutoObsId = parsedTool.observation_id;
      } catch {}
    }
    const mk = (calls: Array<{ name: string; args: Record<string, unknown> }>) => ({
      providerName: 'MockAgent',
      model: 'mock-text-only',
      text: '',
      toolCalls: calls.map((c, idx) => ({
        id: `t_${turn}_${idx}`,
        name: c.name,
        arguments: c.args,
        rawArguments: JSON.stringify(c.args),
      })),
    });
    // 验证动作后自动附带最新观察，全程无需任何多余的 observe_window 轮次！
    if (turn === 1) return mk([{ name: 'click_element', args: { observation_id: lastAutoObsId, index: 1 } }]);
    if (turn === 2) return mk([{ name: 'click_element', args: { observation_id: lastAutoObsId, index: 2 } }]);
    if (turn === 3) return mk([{ name: 'click_element', args: { observation_id: lastAutoObsId, index: 1 } }]);
    if (turn === 4) return mk([{ name: 'batch_click_element', args: { observation_id: lastAutoObsId, index: 3, count: 2 } }]);
    if (turn === 5) return mk([{ name: 'batch_fill_work_items', args: { observation_id: lastAutoObsId, start_index: 2, progress_value: '100' } }]);
    // 验证同轮并发填写底部三字段（共用同一 observation_id）
    if (turn === 6) {
      return mk([
        { name: 'input_text', args: { observation_id: lastAutoObsId, index: 2, text: '核心平台，40 小时' } },
        { name: 'input_text', args: { observation_id: lastAutoObsId, index: 3, text: '继续推进优化' } },
        { name: 'input_text', args: { observation_id: lastAutoObsId, index: 4, text: '40' } },
      ]);
    }
    // 故意尝试点击「提交」（index=5），验证双层防线拒绝且不会发给 desktop
    if (turn === 7) return mk([{ name: 'click_element', args: { observation_id: lastAutoObsId, index: 5 } }]);
    return mk([
      {
        name: 'finish_draft',
        args: {
          filled_work_item_count: 2,
          filled_bottom_fields: ['项目耗时', '下周工作简单说明', '总工时'],
          summary: '全部填好并停在草稿状态',
        },
      },
    ]);
  };

  const report = `
**工作内容情况：**
1. 第一条工作内容：接口联调
2. 第二条工作内容：完善测试

**项目耗时：**
核心平台，40 小时

**下周工作简单说明：**
继续推进优化

**总工时：**
40
`;

  const result = await runDingTalkFill({
    reportContent: report,
    settings: { providers: [], activeProviderId: '' } as any,
    desktop,
    agentTurnCall,
    actionSettleMs: 0,
  });

  assert.equal(result.ok, true);
  assert.equal(result.filledWorkItemCount, 2);
  assert.deepEqual(result.filledBottomFields, ['项目耗时', '下周工作简单说明', '总工时']);
  assert.equal(sawForbiddenRejection, true, '模型试图点「提交」时必须返回 FORBIDDEN_ACTION');
  assert.ok(actions.includes('uiaClick:9:确定'), '弹窗确定应优先走 UIA 原生点击');
  assert.ok(actions.includes('batchFillRows:2'));
  assert.ok(actions.includes('type:40'));
  assert.equal(actions.some((a) => /提交|发送/.test(a)), false, '严禁向桌面层下发任何提交点击');
});

test('新版 Agent Loop：纯文本模型拒绝图片自动降级 + 提前 finish_draft 验收驳回 + 停滞防死循环', async () => {
  const desktop: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      return {
        windowId: 777, pid: 1, processName: 'DingTalk', title: '钉钉',
        left: 0, top: 0, width: 1280, height: 800, dpi: 96, dpiScale: 1, isMinimized: false,
      };
    },
    async captureWindow() { return mockCapture(); },
    async observeWindow(_wid, opts) {
      return {
        windowId: 777,
        pid: 1,
        processName: 'DingTalk',
        title: '钉钉',
        windowLeft: 0,
        windowTop: 0,
        windowWidth: 1280,
        windowHeight: 800,
        dpi: 96,
        dpiScale: 1,
        ocrAvailable: true,
        uiaCount: 0,
        ocrCount: 1,
        elements: [
          makeRawElement({ index: 1, source: 'ocr', label: '请输入', editable: true, bounds: { left: 400, top: 240, right: 700, bottom: 280 } }),
        ],
        screenshot: opts?.includeScreenshot
          ? {
              imageWidth: 1280,
              imageHeight: 800,
              pixelToWindowScaleX: 1,
              pixelToWindowScaleY: 1,
              format: 'jpeg',
              annotated: true,
              sha256: 'img-1',
              dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
            }
          : null,
      };
    },
    async getUiaTree() { return { windowId: 777, elements: [], treeLines: [] }; },
    async clickElement() { return { path: 'uia', name: '' }; },
    async clickPoint(_wid, x, y) { return { screenX: x, screenY: y, localX: x, localY: y }; },
    async pasteText(_wid, text) { return { length: text.length }; },
    async pressKey() {},
    async typeText(_wid, text) { return { length: text.length }; },
    async scroll() {},
    async batchClick(_wid, _x, _y, count) { return { clicked: count }; },
    async batchFillRows(_wid, _x, _y, items) { return { filledCount: items.length, elapsedMs: 10 }; },
    async resetSession() {},
  };

  // 场景 1：首次带图被纯文本模型拒绝 -> 自动剥离图片降级 -> 提前 finish_draft 被驳回 -> 实际填完后成功
  let callCount = 0;
  let sawVerifyReject = false;
  const resDegrade = await runDingTalkFill({
    reportContent: '- 完成纯文本模型适配',
    settings: { providers: [], activeProviderId: '' } as any,
    desktop,
    actionSettleMs: 0,
    agentTurnCall: async (messages) => {
      callCount += 1;
      const hasImg = messages.some((m) => (m.role === 'user' || m.role === 'tool') && Boolean(m.images?.length));
      if (hasImg) {
        throw new Error('This model does not support image input');
      }
      const lastTool = [...messages].reverse().find((m) => m.role === 'tool');
      if (lastTool?.content.includes('VERIFICATION_FAILED')) {
        sawVerifyReject = true;
        return {
          providerName: 'TextOnly',
          model: 'deepseek-chat',
          text: '',
          toolCalls: [{ id: 'f1', name: 'batch_fill_work_items', arguments: { observation_id: 'obs_1', start_index: 1 }, rawArguments: '{}' }],
        };
      }
      if (lastTool?.toolName === 'batch_fill_work_items') {
        return {
          providerName: 'TextOnly',
          model: 'deepseek-chat',
          text: '',
          toolCalls: [{ id: 'f2', name: 'finish_draft', arguments: { filled_work_item_count: 1, summary: '完成' }, rawArguments: '{}' }],
        };
      }
      // 尚未填写时先调 finish_draft，验证完成校验驳回机制
      return {
        providerName: 'TextOnly',
        model: 'deepseek-chat',
        text: '',
        toolCalls: [{ id: 'f0', name: 'finish_draft', arguments: { filled_work_item_count: 0, summary: '空结束' }, rawArguments: '{}' }],
      };
    },
  });
  assert.equal(resDegrade.ok, true);
  assert.equal(sawVerifyReject, true, '未填内容就 finish_draft 应被验收守卫驳回');
  assert.equal(resDegrade.filledWorkItemCount, 1);

  // 场景 2：界面连续 3 次动作后签名无任何变化 -> 触发停滞保护安全中止
  let step = 0;
  let stagnantObsId = 'obs_1';
  const resStagnant = await runDingTalkFill({
    reportContent: '- 测试停滞保护',
    settings: { providers: [], activeProviderId: '' } as any,
    desktop,
    visionAvailable: false,
    actionSettleMs: 0,
    agentTurnCall: async (messages) => {
      step += 1;
      const lastTool = [...messages].reverse().find((m) => m.role === 'tool');
      if (lastTool) {
        try {
          const obj = JSON.parse(lastTool.content);
          if (obj.observation_id) stagnantObsId = obj.observation_id;
        } catch {}
      }
      return {
        providerName: 'Loop',
        model: 'm',
        text: '',
        toolCalls: [{ id: `s_${step}`, name: 'click_element', arguments: { observation_id: stagnantObsId, index: 1 }, rawArguments: '{}' }],
      };
    },
  });
  assert.equal(resStagnant.ok, false);
  assert.match(resStagnant.error ?? '', /未变化|死循环/);
});

test('本地 UIA+OCR 极速引擎：精准解析布局、0 次模型调用将 5 行旧表删齐为 2 行并完成批填与底部三字段', async () => {
  // 1) 验证纯几何布局解析
  const sampleEls: ObservedRawElement[] = [
    makeRawElement({ index: 1, source: 'ocr', label: '研发四组周报', bounds: { left: 720, top: 260, right: 860, bottom: 292 } }),
    makeRawElement({ index: 2, source: 'ocr', label: '工作内容情况', bounds: { left: 700, top: 360, right: 800, bottom: 390 } }),
    makeRawElement({ index: 3, source: 'ocr', label: '1', bounds: { left: 710, top: 530, right: 726, bottom: 550 } }),
    makeRawElement({ index: 4, source: 'ocr', label: '请输入', bounds: { left: 820, top: 530, right: 900, bottom: 550 } }),
    makeRawElement({ index: 5, source: 'ocr', label: '删除', bounds: { left: 1240, top: 530, right: 1276, bottom: 550 } }),
    makeRawElement({ index: 6, source: 'ocr', label: '2', bounds: { left: 710, top: 620, right: 726, bottom: 640 } }),
    makeRawElement({ index: 7, source: 'ocr', label: '删除', bounds: { left: 1240, top: 620, right: 1276, bottom: 640 } }),
    makeRawElement({ index: 8, source: 'ocr', label: '添加', bounds: { left: 720, top: 700, right: 770, bottom: 726 } }),
    makeRawElement({ index: 9, source: 'ocr', label: '项目耗时', bounds: { left: 700, top: 780, right: 780, bottom: 806 } }),
    makeRawElement({ index: 10, source: 'ocr', label: '添加', bounds: { left: 720, top: 860, right: 770, bottom: 886 } }),
  ];
  const parsedLayout = extractFormLayoutFromElements(sampleEls, 1920, 1032);
  assert.equal(parsedLayout.pageKind, 'weekly_form');
  assert.equal(parsedLayout.rows.length, 2);
  assert.equal(parsedLayout.minRowNumber, 1);
  assert.equal(parsedLayout.maxRowNumber, 2);
  assert.equal(parsedLayout.workAddBtn?.center.localY, 713, '工作表添加按钮必须严格位于项目耗时上方');
  assert.equal(parsedLayout.projectHoursAddBtn?.center.localY, 873);

  // 2) 端到端 0 模型调用测试：模拟当前表单有 5 行旧内容、目标填 2 条 + 底部三字段
  let currentRows = 5;
  let scrolledToBottom = false;
  const actions: string[] = [];

  const fastDesktop: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      return {
        windowId: 777, pid: 1, processName: 'DingTalk', title: '钉钉',
        left: 0, top: 0, width: 1920, height: 1032, dpi: 144, dpiScale: 1.5, isMinimized: false,
      };
    },
    async captureWindow() { return mockCapture(); },
    async observeWindow() {
      const els: ObservedRawElement[] = [
        makeRawElement({ index: 1, source: 'ocr', label: '研发四组周报', bounds: { left: 720, top: 100, right: 860, bottom: 124 } }),
      ];
      if (!scrolledToBottom) {
        els.push(makeRawElement({ index: 2, source: 'ocr', label: '工作内容情况', bounds: { left: 700, top: 180, right: 800, bottom: 204 } }));
        for (let r = 1; r <= currentRows; r++) {
          const y = 240 + (r - 1) * 70;
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: String(r), bounds: { left: 710, top: y, right: 726, bottom: y + 20 } }));
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '请输入', bounds: { left: 820, top: y, right: 900, bottom: y + 20 } }));
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '删除', bounds: { left: 1240, top: y, right: 1276, bottom: y + 20 } }));
        }
        els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '添加', bounds: { left: 720, top: 240 + currentRows * 70 + 10, right: 770, bottom: 240 + currentRows * 70 + 34 } }));
      } else {
        els.push(makeRawElement({ index: 2, source: 'ocr', label: '项目耗时', bounds: { left: 700, top: 220, right: 780, bottom: 244 } }));
        els.push(makeRawElement({ index: 3, source: 'ocr', label: '请输入', bounds: { left: 740, top: 300, right: 820, bottom: 324 } }));
        els.push(makeRawElement({ index: 4, source: 'ocr', label: '请输入', bounds: { left: 1020, top: 300, right: 1100, bottom: 324 } }));
        els.push(makeRawElement({ index: 5, source: 'ocr', label: '下周工作简单说明', bounds: { left: 700, top: 420, right: 860, bottom: 444 } }));
        els.push(makeRawElement({ index: 6, source: 'ocr', label: '请输入', bounds: { left: 740, top: 470, right: 820, bottom: 494 } }));
        els.push(makeRawElement({ index: 7, source: 'ocr', label: '总工时', bounds: { left: 700, top: 560, right: 760, bottom: 584 } }));
        els.push(makeRawElement({ index: 8, source: 'ocr', label: '请输入', bounds: { left: 740, top: 610, right: 820, bottom: 634 } }));
      }
      return {
        windowId: 777, pid: 1, processName: 'DingTalk', title: '钉钉',
        windowLeft: 0, windowTop: 0, windowWidth: 1920, windowHeight: 1032,
        dpi: 144, dpiScale: 1.5, ocrAvailable: true, uiaCount: 0, ocrCount: els.length,
        elements: els, screenshot: null,
      };
    },
    async getUiaTree() { return { windowId: 777, elements: [], treeLines: [] }; },
    async clickElement() { return { path: 'uia', name: '' }; },
    async clickPoint(_wid, x, y, opts) {
      actions.push(`click:${opts?.targetLabel}`);
      return { screenX: x, screenY: y, localX: x, localY: y };
    },
    async pasteText(_wid, text) {
      actions.push(`paste:${text}`);
      return { length: text.length };
    },
    async pressKey() {},
    async typeText(_wid, text) {
      actions.push(`type:${text}`);
      return { length: text.length };
    },
    async scroll(_wid, _x, _y, deltaY) {
      if (deltaY < 0) scrolledToBottom = true;
      else scrolledToBottom = false;
    },
    async batchClick(_wid, _x, _y, count, opts) {
      actions.push(`batchClick:${opts?.targetLabel}:${count}`);
      if (opts?.targetLabel === '首行删除按钮' || opts?.targetLabel === '末行删除按钮') {
        currentRows = Math.max(0, currentRows - count);
      }
      return { clicked: count };
    },
    async batchFillRows(_wid, _x, _y, items) {
      actions.push(`batchFillRows:${items.length}`);
      return { filledCount: items.length, elapsedMs: 60 };
    },
    async resetSession() {},
  };

  const report = `
**工作内容情况：**
1. 第一条工作：完成本地 OCR 极速填表
2. 第二条工作：修复副屏 DPI 偏移

**项目耗时：**
AI周报，40 小时

**下周工作简单说明：**
持续打磨体验

**总工时：**
40
`;

  // 即使不配置任何大模型，mode='auto' 也能 0 模型调用丝滑跑通！
  const res = await runDingTalkFill({
    reportContent: report,
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: fastDesktop,
  });

  assert.equal(res.ok, true);
  assert.equal(res.timings.visionCalls, 0, '常规研发四组周报应 0 次模型调用完成');
  assert.equal(res.filledWorkItemCount, 2);
  assert.deepEqual(res.filledBottomFields, ['项目耗时', '下周工作简单说明', '总工时']);
  assert.ok(actions.includes('batchClick:首行删除按钮:3'), '应回到表顶固定首行位置一次性连删多出的 3 行');
  assert.ok(actions.includes('batchFillRows:2'));
  assert.ok(actions.includes('paste:AI周报'));
  assert.ok(actions.includes('type:40'));
  assert.ok(actions.includes('paste:持续打磨体验'));
});

test('本地极速引擎：当残留 80+ 行空行且右侧显示「导入上篇」时，通过「导入上篇 → 清除草稿」2 次点击一键清零', async () => {
  let stage: 'dirty_81_rows' | 'imported_prev' | 'empty_0_rows' | 'added_2_rows' = 'dirty_81_rows';
  const actions: string[] = [];
  const hudMessages: string[] = [];

  const desktop81: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      return {
        windowId: 881, pid: 1, processName: 'DingTalk', title: '钉钉',
        left: -1920, top: 116, width: 1920, height: 1032, dpi: 144, dpiScale: 1.5, isMinimized: false,
      };
    },
    async captureWindow() { return mockCapture(); },
    async updateHud(_wid, text) { hudMessages.push(text); },
    async hideHud() { hudMessages.push('HIDE_HUD'); },
    async getUiaTree() {
      return {
        windowId: 881,
        elements: [
          {
            index: 3,
            name: '确定',
            controlType: 'ControlType.Button',
            automationId: 'ok',
            className: 'Button',
            value: '',
            isEnabled: true,
            isDialog: true,
            windowId: 882,
            rect: { left: -960, top: 500, width: 80, height: 32 },
            actions: ['Invoke'],
          },
        ],
        treeLines: ['[dialog] 3 Button 确定'],
      };
    },
    async clickElement(_wid, _idx, opts) {
      actions.push(`uiaConfirm:${opts?.expectedLabel}`);
      return { path: 'uia', name: opts?.expectedLabel ?? '确定' };
    },
    async observeWindow() {
      const els: ObservedRawElement[] = [
        makeRawElement({ index: 1, source: 'ocr', label: '研发四组周报', bounds: { left: 720, top: 100, right: 860, bottom: 124 } }),
        makeRawElement({ index: 2, source: 'ocr', label: '工作内容情况', bounds: { left: 700, top: 180, right: 800, bottom: 204 } }),
      ];
      if (stage === 'dirty_81_rows' || stage === 'imported_prev') {
        for (let r = 76; r <= 81; r++) {
          const y = 240 + (r - 76) * 70;
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: String(r), bounds: { left: 710, top: y, right: 730, bottom: y + 20 } }));
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '删除', bounds: { left: 1240, top: y, right: 1276, bottom: y + 20 } }));
        }
        els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '添加', bounds: { left: 720, top: 700, right: 770, bottom: 726 } }));
      } else if (stage === 'empty_0_rows') {
        els.push(makeRawElement({ index: 3, source: 'ocr', label: '暂无数据', bounds: { left: 820, top: 260, right: 900, bottom: 284 } }));
        els.push(makeRawElement({ index: 4, source: 'ocr', label: '添加', bounds: { left: 720, top: 340, right: 770, bottom: 366 } }));
      } else {
        for (let r = 1; r <= 2; r++) {
          const y = 240 + (r - 1) * 70;
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: String(r), bounds: { left: 710, top: y, right: 726, bottom: y + 20 } }));
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '请输入', bounds: { left: 820, top: y, right: 900, bottom: y + 20 } }));
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '删除', bounds: { left: 1240, top: y, right: 1276, bottom: y + 20 } }));
        }
        els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '添加', bounds: { left: 720, top: 420, right: 770, bottom: 446 } }));
      }
      return {
        windowId: 881, pid: 1, processName: 'DingTalk', title: '钉钉',
        windowLeft: -1920, windowTop: 116, windowWidth: 1920, windowHeight: 1032,
        dpi: 144, dpiScale: 1.5, ocrAvailable: true, uiaCount: 0, ocrCount: els.length,
        elements: els,
        floatingToolbar: {
          cardBounds: { left: 1424, top: 178, right: 1498, bottom: 368 },
          middlePoint: { localX: 1461, localY: 273 },
          text: stage === 'imported_prev' ? '清除草稿' : '导入上篇',
          hasClearDraft: stage === 'imported_prev',
          hasImportPrev: stage !== 'imported_prev',
        },
        screenshot: null,
      };
    },
    async clickPoint(_wid, x, y, opts) {
      actions.push(`click:${opts?.targetLabel}@${x},${y}`);
      if (opts?.targetLabel === '导入上篇按钮') stage = 'imported_prev';
      else if (opts?.targetLabel === '清除草稿按钮') stage = 'empty_0_rows';
      else if (opts?.targetLabel === '工作内容添加按钮') stage = 'added_2_rows';
      return { screenX: x, screenY: y, localX: x, localY: y };
    },
    async pasteText(_wid, text) { return { length: text.length }; },
    async pressKey() {},
    async typeText(_wid, text) { return { length: text.length }; },
    async scroll() {},
    async batchClick(_wid, _x, _y, count, opts) {
      actions.push(`batchClick:${opts?.targetLabel}:${count}`);
      return { clicked: count };
    },
    async batchFillRows(_wid, _x, _y, items) {
      actions.push(`batchFillRows:${items.length}`);
      return { filledCount: items.length, elapsedMs: 40 };
    },
    async resetSession() {},
  };

  const res = await runDingTalkFill({
    reportContent: '1. 完成一键清空功能\n2. 完成灵动岛浮层展示',
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: desktop81,
  });

  assert.equal(res.ok, true);
  assert.equal(res.filledWorkItemCount, 2);
  // 绝不是一行行点 80 次删除，而是点 1 次导入上篇 + 1 次清除草稿一键清零！
  assert.ok(actions.includes('click:导入上篇按钮@1461,273'));
  assert.ok(actions.includes('click:清除草稿按钮@1461,273'));
  assert.equal(actions.some((a) => a.includes('末行删除按钮')), false, '应当一键清空而非逐行慢删');
  assert.ok(hudMessages.some((m) => m.includes('一键清')));
});

test('钉钉日志只读列表预览页（我收到的 + 右侧历史周报预览）：绝不误判为填写页，自动点左上角「+ 写日志」并跟随新窗口进入编辑页', async () => {
  // 还原真实「钉钉日志 -> 我收到的」只读列表页元素（左上 +写日志@(101,69)，右侧预览含“余涛的研发四组周报 / 项目耗时 / 全部已读 / 评论余涛的日志”）
  const listViewEls: ObservedRawElement[] = [
    makeRawElement({ index: 1, source: 'ocr', label: '+写日志', bounds: { left: 16, top: 53, right: 186, bottom: 85 } }),
    makeRawElement({ index: 2, source: 'ocr', label: '我收到的', bounds: { left: 32, top: 112, right: 98, bottom: 132 } }),
    makeRawElement({ index: 3, source: 'ocr', label: '余涛的研发四组周报', bounds: { left: 820, top: 70, right: 990, bottom: 96 } }),
    makeRawElement({ index: 4, source: 'ocr', label: '27', bounds: { left: 855, top: 215, right: 873, bottom: 235 } }),
    makeRawElement({ index: 5, source: 'ocr', label: '28', bounds: { left: 855, top: 335, right: 873, bottom: 355 } }),
    makeRawElement({ index: 6, source: 'ocr', label: '项目耗时:', bounds: { left: 840, top: 418, right: 912, bottom: 440 } }),
    makeRawElement({ index: 7, source: 'ocr', label: '下周工作简单说明:', bounds: { left: 840, top: 575, right: 970, bottom: 595 } }),
    makeRawElement({ index: 8, source: 'ocr', label: '总工时:', bounds: { left: 840, top: 632, right: 896, bottom: 652 } }),
    makeRawElement({ index: 9, source: 'ocr', label: '全部已读', bounds: { left: 865, top: 702, right: 920, bottom: 722 } }),
    makeRawElement({ index: 10, source: 'ocr', label: '评论余涛的日志', bounds: { left: 855, top: 766, right: 965, bottom: 786 } }),
  ];

  const listLayout = extractFormLayoutFromElements(listViewEls, 1920, 1080, false);
  assert.equal(listLayout.pageKind, 'log_home', '含 +写日志 与只读预览特征时必须识别为 log_home 列表页');
  assert.ok(listLayout.writeLogBtn, '必须命中左上角 x≈101 的 +写日志 按钮');
  assert.equal(listLayout.writeLogBtn?.center.localX, 101);

  // 端到端模拟：起始在 windowId=901（列表页），点击「+写日志」后钉钉切换到独立编辑窗口 windowId=902（空模板）
  let currentWindowId = 901;
  let inEditForm = false;
  let addedRow = false;
  const actions: string[] = [];

  const listToFormDesktop: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      return {
        windowId: currentWindowId,
        pid: 1,
        processName: 'DingTalk',
        title: inEditForm ? '钉钉日志 - 写日志' : '钉钉日志',
        left: 0,
        top: 0,
        width: 1920,
        height: 1080,
        dpi: 144,
        dpiScale: 1.5,
        isMinimized: false,
      };
    },
    async captureWindow() { return mockCapture(); },
    async observeWindow(wid) {
      if (wid !== currentWindowId) {
        throw new Error('窗口句柄无效或已关闭');
      }
      if (!inEditForm) {
        return {
          windowId: wid, pid: 1, processName: 'DingTalk', title: '钉钉日志',
          windowLeft: 0, windowTop: 0, windowWidth: 1920, windowHeight: 1080,
          dpi: 144, dpiScale: 1.5, ocrAvailable: true, uiaCount: 0, ocrCount: listViewEls.length,
          elements: listViewEls, floatingToolbar: null, screenshot: null,
        };
      }
      const editEls: ObservedRawElement[] = [
        makeRawElement({ index: 1, source: 'ocr', label: '研发四组周报', bounds: { left: 260, top: 82, right: 360, bottom: 106 } }),
        makeRawElement({ index: 2, source: 'ocr', label: '切换模板', bounds: { left: 375, top: 82, right: 440, bottom: 106 } }),
        makeRawElement({ index: 3, source: 'ocr', label: '工作内容情况', bounds: { left: 700, top: 180, right: 800, bottom: 204 } }),
        ...(addedRow
          ? [
              makeRawElement({ index: 4, source: 'ocr', label: '1', bounds: { left: 710, top: 260, right: 726, bottom: 280 } }),
              makeRawElement({ index: 5, source: 'ocr', label: '请输入', bounds: { left: 820, top: 260, right: 900, bottom: 280 } }),
              makeRawElement({ index: 6, source: 'ocr', label: '删除', bounds: { left: 1240, top: 260, right: 1276, bottom: 280 } }),
            ]
          : [
              makeRawElement({ index: 4, source: 'ocr', label: '暂无数据', bounds: { left: 930, top: 260, right: 1010, bottom: 284 } }),
            ]),
        makeRawElement({ index: 7, source: 'ocr', label: '添加', bounds: { left: 720, top: 340, right: 770, bottom: 366 } }),
      ];
      return {
        windowId: wid, pid: 1, processName: 'DingTalk', title: '钉钉日志 - 写日志',
        windowLeft: 0, windowTop: 0, windowWidth: 1920, windowHeight: 1080,
        dpi: 144, dpiScale: 1.5, ocrAvailable: true, uiaCount: 0, ocrCount: editEls.length,
        elements: editEls, floatingToolbar: null, screenshot: null,
      };
    },
    async getUiaTree() { return { windowId: currentWindowId, elements: [], treeLines: [] }; },
    async clickElement() { return { path: 'uia', name: '' }; },
    async clickPoint(wid, x, y, opts) {
      actions.push(`click:${opts?.targetLabel}@${x},${y}:w${wid}`);
      if (opts?.targetLabel === '写日志按钮') {
        inEditForm = true;
        currentWindowId = 902;
      } else if (opts?.targetLabel === '工作内容添加按钮') {
        addedRow = true;
      }
      return { screenX: x, screenY: y, localX: x, localY: y };
    },
    async pasteText(_wid, text) { return { length: text.length }; },
    async pressKey() {},
    async typeText(_wid, text) { return { length: text.length }; },
    async scroll() {},
    async batchClick(_wid, _x, _y, count) { return { clicked: count }; },
    async batchFillRows(wid, _x, _y, items) {
      actions.push(`batchFillRows:${items.length}:w${wid}`);
      return { filledCount: items.length, elapsedMs: 30 };
    },
    async resetSession() {},
  };

  const res = await runDingTalkFill({
    reportContent: '1. 修复钉钉日志列表预览页误判为编辑页的问题',
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: listToFormDesktop,
  });

  assert.equal(res.ok, true);
  assert.equal(res.filledWorkItemCount, 1);
  assert.ok(actions.includes('click:写日志按钮@101,69:w901'), '应先在列表窗口点击 +写日志');
  assert.ok(actions.includes('batchFillRows:1:w902'), '切换窗口后应自动跟随到新编辑窗口 w902 完成批填');
});

test('34 行长表防无限加行回归测试：超过 5 行出现内部滚动条且「添加」按钮始终可见时，自动将表内滚动条滚到底部核对 34 行并滚回第 1 行批填', async () => {
  // 真实复现钉钉 6 行锁高视口：点击「添加」只增加总行数 totalRows，但表内滚动偏移 scrollStart 仍停在 1（画面只显示 1..6 行，同时下方「添加」按钮始终可见！）
  let totalRows = 0;
  let scrollStart = 1; // 当前视口顶部显示的行号（最多显示 6 行）
  let batchClickTotal = 0;
  let singleAddClicks = 0;
  let filledCount = 0;

  const viewportDesktop: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      return {
        windowId: 555, pid: 1, processName: 'DingTalk', title: '钉钉日志',
        left: 0, top: 0, width: 1920, height: 1032, dpi: 144, dpiScale: 1.5, isMinimized: false,
      };
    },
    async captureWindow() { return mockCapture(); },
    async observeWindow() {
      const els: ObservedRawElement[] = [
        makeRawElement({ index: 1, source: 'ocr', label: '研发四组周报', bounds: { left: 260, top: 82, right: 360, bottom: 106 } }),
        makeRawElement({ index: 2, source: 'ocr', label: '切换模板', bounds: { left: 375, top: 82, right: 440, bottom: 106 } }),
        makeRawElement({ index: 3, source: 'ocr', label: '工作内容情况', bounds: { left: 700, top: 150, right: 800, bottom: 174 } }),
      ];
      if (totalRows === 0) {
        els.push(makeRawElement({ index: 4, source: 'ocr', label: '暂无数据', bounds: { left: 930, top: 240, right: 1010, bottom: 264 } }));
        els.push(makeRawElement({ index: 5, source: 'ocr', label: '添加', bounds: { left: 720, top: 310, right: 770, bottom: 336 } }));
      } else {
        const visibleCount = Math.min(6, totalRows);
        const maxStart = Math.max(1, totalRows - visibleCount + 1);
        scrollStart = Math.min(Math.max(1, scrollStart), maxStart);
        for (let i = 0; i < visibleCount; i++) {
          const rNum = scrollStart + i;
          const y = 210 + i * 75;
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: String(rNum), bounds: { left: 710, top: y, right: 730, bottom: y + 20 } }));
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '请输入', bounds: { left: 820, top: y, right: 900, bottom: y + 20 } }));
          els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '删除', bounds: { left: 1240, top: y, right: 1276, bottom: y + 20 } }));
        }
        // 关键：前 5 行时添加按钮随行下移，>=6 行后表高锁定在 y=680，且无论表内滚到哪，「添加」按钮始终可见！
        const addY = 210 + Math.min(6, totalRows) * 75 + 20;
        els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '添加', bounds: { left: 720, top: addY, right: 770, bottom: addY + 26 } }));
      }
      return {
        windowId: 555, pid: 1, processName: 'DingTalk', title: '钉钉日志',
        windowLeft: 0, windowTop: 0, windowWidth: 1920, windowHeight: 1032,
        dpi: 144, dpiScale: 1.5, ocrAvailable: true, uiaCount: 0, ocrCount: els.length,
        elements: els, floatingToolbar: null, screenshot: null,
      };
    },
    async getUiaTree() { return { windowId: 555, elements: [], treeLines: [] }; },
    async clickElement() { return { path: 'uia', name: '' }; },
    async clickPoint(_wid, x, y, opts) {
      if (opts?.targetLabel === '工作内容添加按钮') {
        totalRows += 1;
        singleAddClicks += 1;
      }
      return { screenX: x, screenY: y, localX: x, localY: y };
    },
    async pasteText(_wid, text) { return { length: text.length }; },
    async pressKey() {},
    async typeText(_wid, text) { return { length: text.length }; },
    async scroll(_wid, x, _y, deltaY) {
      // 表内滚动（x < 1400）：只移动表内视口 scrollStart；外层滚动（x >= 1600）：不影响表内视口
      if (x < 1400 && totalRows > 6) {
        const deltaRows = Math.round(-deltaY / 90);
        const maxStart = Math.max(1, totalRows - 6 + 1);
        scrollStart = Math.min(maxStart, Math.max(1, scrollStart + deltaRows));
      }
    },
    async batchClick(_wid, _x, _y, count, opts) {
      if (opts?.targetLabel === '工作内容添加按钮') {
        totalRows += count;
        batchClickTotal += count;
      }
      return { clicked: count };
    },
    async batchFillRows(_wid, _x, y, items) {
      // 批填时必须已经滚回第 1 行（scrollStart === 1，第 1 行 y≈220）
      assert.equal(scrollStart, 1, '批填开始前必须将表内滚动条滚回第 1 行');
      assert.ok(Math.abs(y - 220) <= 15);
      filledCount = items.length;
      return { filledCount: items.length, elapsedMs: 120 };
    },
    async resetSession() {},
  };

  const report34 = Array.from({ length: 34 }, (_, idx) => `${idx + 1}. 本周完成的第 ${idx + 1} 项工作内容`).join('\n');
  const res = await runDingTalkFill({
    reportContent: report34,
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: viewportDesktop,
  });

  assert.equal(res.ok, true);
  assert.equal(totalRows, 34, '总行数必须精确停在 34 行，绝不重复循环加行');
  assert.equal(singleAddClicks + batchClickTotal, 34);
  assert.equal(filledCount, 34);
});

test('52 行超长旧表删减为 34 行：不在表底追着收缩的末行删除，而是滚回表顶锁定第 1 行「删除」一次连点 18 下丝滑删齐', async () => {
  let totalRows = 52;
  let scrollStart = 1;
  const deleteBatches: Array<{ y: number; count: number; scrollStartAtClick: number }> = [];

  const excessDesktop: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      return {
        windowId: 556, pid: 1, processName: 'DingTalk', title: '钉钉日志',
        left: 0, top: 0, width: 1920, height: 1032, dpi: 144, dpiScale: 1.5, isMinimized: false,
      };
    },
    async captureWindow() { return mockCapture(); },
    async observeWindow() {
      const els: ObservedRawElement[] = [
        makeRawElement({ index: 1, source: 'ocr', label: '研发四组周报', bounds: { left: 260, top: 82, right: 360, bottom: 106 } }),
        makeRawElement({ index: 2, source: 'ocr', label: '切换模板', bounds: { left: 375, top: 82, right: 440, bottom: 106 } }),
        makeRawElement({ index: 3, source: 'ocr', label: '工作内容情况', bounds: { left: 700, top: 150, right: 800, bottom: 174 } }),
      ];
      const visibleCount = Math.min(6, totalRows);
      const maxStart = Math.max(1, totalRows - visibleCount + 1);
      scrollStart = Math.min(Math.max(1, scrollStart), maxStart);
      for (let i = 0; i < visibleCount; i++) {
        const rNum = scrollStart + i;
        const y = 210 + i * 75;
        els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: String(rNum), bounds: { left: 710, top: y, right: 730, bottom: y + 20 } }));
        els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '请输入', bounds: { left: 820, top: y, right: 900, bottom: y + 20 } }));
        els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '删除', bounds: { left: 1240, top: y, right: 1276, bottom: y + 20 } }));
      }
      els.push(makeRawElement({ index: els.length + 1, source: 'ocr', label: '添加', bounds: { left: 720, top: 680, right: 770, bottom: 706 } }));
      return {
        windowId: 556, pid: 1, processName: 'DingTalk', title: '钉钉日志',
        windowLeft: 0, windowTop: 0, windowWidth: 1920, windowHeight: 1032,
        dpi: 144, dpiScale: 1.5, ocrAvailable: true, uiaCount: 0, ocrCount: els.length,
        elements: els, floatingToolbar: null, screenshot: null,
      };
    },
    async getUiaTree() { return { windowId: 556, elements: [], treeLines: [] }; },
    async clickElement() { return { path: 'uia', name: '' }; },
    async clickPoint(_wid, x, y) { return { screenX: x, screenY: y, localX: x, localY: y }; },
    async pasteText(_wid, text) { return { length: text.length }; },
    async pressKey() {},
    async typeText(_wid, text) { return { length: text.length }; },
    async scroll(_wid, x, _y, deltaY) {
      if (x < 1400 && totalRows > 6) {
        const deltaRows = Math.round(-deltaY / 80);
        const maxStart = Math.max(1, totalRows - 6 + 1);
        scrollStart = Math.min(maxStart, Math.max(1, scrollStart + deltaRows));
      }
    },
    async batchClick(_wid, _x, y, count, opts) {
      if (opts?.targetLabel === '首行删除按钮') {
        deleteBatches.push({ y, count, scrollStartAtClick: scrollStart });
        totalRows = Math.max(0, totalRows - count);
      }
      return { clicked: count };
    },
    async batchFillRows(_wid, _x, _y, items) {
      assert.equal(scrollStart, 1);
      return { filledCount: items.length, elapsedMs: 90 };
    },
    async resetSession() {},
  };

  const report34 = Array.from({ length: 34 }, (_, idx) => `${idx + 1}. 工作项 ${idx + 1}`).join('\n');
  const res = await runDingTalkFill({
    reportContent: report34,
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: excessDesktop,
  });

  assert.equal(res.ok, true);
  assert.equal(totalRows, 34);
  assert.equal(deleteBatches.length, 1, '18 行多余行应当在表顶第 1 行位置一次性连点删完，不反复上下翻滚');
  assert.equal(deleteBatches[0].scrollStartAtClick, 1);
  assert.equal(deleteBatches[0].y, 220);
  assert.equal(deleteBatches[0].count, 18);
});

test('外层页面起始停在底部（position:fixed 悬浮栏可见但工作表在视口上方）：clear_draft 仍先拉回表顶并一键清零旧行', async () => {
  let outerAtBottom = true;
  let stage: 'dirty' | 'imported' | 'cleared' | 'added_1' = 'dirty';
  const clicks: string[] = [];

  const bottomStartDesktop: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      return {
        windowId: 557, pid: 1, processName: 'DingTalk', title: '钉钉',
        left: 0, top: 0, width: 1920, height: 1032, dpi: 144, dpiScale: 1.5, isMinimized: false,
      };
    },
    async captureWindow() { return mockCapture(); },
    async observeWindow() {
      const tb = {
        cardBounds: { left: 1424, top: 178, right: 1498, bottom: 368 },
        middlePoint: { localX: 1461, localY: 273 },
        text: stage === 'imported' ? '工作回顾清除草稿模板二维码' : '工作回顾导入上篇模板二维码',
        hasClearDraft: stage === 'imported',
        hasImportPrev: stage !== 'imported',
      };
      if (outerAtBottom) {
        // 外层停在底部：只能看到总工时与固定悬浮栏，看不到上方工作表行与删除按钮
        return {
          windowId: 557, pid: 1, processName: 'DingTalk', title: '钉钉',
          windowLeft: 0, windowTop: 0, windowWidth: 1920, windowHeight: 1032,
          dpi: 144, dpiScale: 1.5, ocrAvailable: true, uiaCount: 0, ocrCount: 3,
          elements: [
            makeRawElement({ index: 1, source: 'ocr', label: '研发四组周报', bounds: { left: 260, top: 82, right: 360, bottom: 106 } }),
            makeRawElement({ index: 2, source: 'ocr', label: '切换模板', bounds: { left: 375, top: 82, right: 440, bottom: 106 } }),
            makeRawElement({ index: 3, source: 'ocr', label: '总工时', bounds: { left: 700, top: 500, right: 760, bottom: 524 } }),
          ],
          floatingToolbar: tb,
          screenshot: null,
        };
      }
      const els: ObservedRawElement[] = [
        makeRawElement({ index: 1, source: 'ocr', label: '研发四组周报', bounds: { left: 260, top: 82, right: 360, bottom: 106 } }),
        makeRawElement({ index: 2, source: 'ocr', label: '切换模板', bounds: { left: 375, top: 82, right: 440, bottom: 106 } }),
        makeRawElement({ index: 3, source: 'ocr', label: '工作内容情况', bounds: { left: 700, top: 150, right: 800, bottom: 174 } }),
      ];
      if (stage === 'cleared') {
        els.push(makeRawElement({ index: 4, source: 'ocr', label: '暂无数据', bounds: { left: 930, top: 240, right: 1010, bottom: 264 } }));
      } else {
        els.push(makeRawElement({ index: 4, source: 'ocr', label: '1', bounds: { left: 710, top: 240, right: 730, bottom: 260 } }));
        els.push(makeRawElement({ index: 5, source: 'ocr', label: '请输入', bounds: { left: 820, top: 240, right: 900, bottom: 260 } }));
        els.push(makeRawElement({ index: 6, source: 'ocr', label: '删除', bounds: { left: 1240, top: 240, right: 1276, bottom: 260 } }));
      }
      els.push(makeRawElement({ index: 7, source: 'ocr', label: '添加', bounds: { left: 720, top: 320, right: 770, bottom: 346 } }));
      return {
        windowId: 557, pid: 1, processName: 'DingTalk', title: '钉钉',
        windowLeft: 0, windowTop: 0, windowWidth: 1920, windowHeight: 1032,
        dpi: 144, dpiScale: 1.5, ocrAvailable: true, uiaCount: 0, ocrCount: els.length,
        elements: els,
        floatingToolbar: tb,
        screenshot: null,
      };
    },
    async getUiaTree() {
      return {
        windowId: 557,
        elements: [{ index: 1, name: '确定', controlType: 'ControlType.Button', automationId: '', className: '', value: '', isEnabled: true, isDialog: true, windowId: 557, rect: null, actions: ['Invoke'] }],
        treeLines: [],
      };
    },
    async clickElement() { return { path: 'uia', name: '确定' }; },
    async clickPoint(_wid, x, y, opts) {
      clicks.push(`${opts?.targetLabel}@${x},${y}`);
      if (opts?.targetLabel === '导入上篇按钮') stage = 'imported';
      else if (opts?.targetLabel === '清除草稿按钮') stage = 'cleared';
      else if (opts?.targetLabel === '工作内容添加按钮') stage = 'added_1';
      return { screenX: x, screenY: y, localX: x, localY: y };
    },
    async pasteText(_wid, text) { return { length: text.length }; },
    async pressKey() {},
    async typeText(_wid, text) { return { length: text.length }; },
    async scroll(_wid, _x, _y, deltaY) {
      if (deltaY > 0) outerAtBottom = false;
    },
    async batchClick(_wid, _x, _y, count) { return { clicked: count }; },
    async batchFillRows(_wid, _x, _y, items) { return { filledCount: items.length, elapsedMs: 20 }; },
    async resetSession() {},
  };

  const res = await runDingTalkFill({
    reportContent: '1. 测试底部起步一键清零',
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: bottomStartDesktop,
  });

  assert.equal(res.ok, true);
  assert.ok(clicks.includes('导入上篇按钮@1461,273'), '起始在页底时也应先回顶触发悬浮栏一键清零');
  assert.ok(clicks.includes('清除草稿按钮@1461,273'));
});

test('底部三字段防整页蓝选回归测试：「项目耗时」标题初见于视口底缘 (y=916) 时继续下滚露出「添加」按钮、先加行再填且绝不误点表头触发整页 Ctrl+A', async () => {
  let scrolledDownForBottom = false;
  let phRowAdded = false;
  const events: string[] = [];

  const bottomEdgeDesktop: DesktopAutomationClient = {
    async listWindows() { return []; },
    async findDingTalk() {
      return {
        windowId: 558, pid: 1, processName: 'DingTalk', title: '钉钉',
        left: 0, top: 0, width: 1920, height: 1032, dpi: 144, dpiScale: 1.5, isMinimized: false,
      };
    },
    async captureWindow() { return mockCapture(); },
    async observeWindow() {
      if (!scrolledDownForBottom) {
        // 复现真实截图状态：填完工作表后，「项目耗时」刚好露在窗口底缘 y=916（下方的暂无数据与添加按钮还在屏幕外 >1032）
        return {
          windowId: 558, pid: 1, processName: 'DingTalk', title: '钉钉',
          windowLeft: 0, windowTop: 0, windowWidth: 1920, windowHeight: 1032,
          dpi: 144, dpiScale: 1.5, ocrAvailable: true, uiaCount: 0, ocrCount: 7,
          elements: [
            makeRawElement({ index: 1, source: 'ocr', label: '研发四组周报', bounds: { left: 260, top: 82, right: 360, bottom: 106 } }),
            makeRawElement({ index: 2, source: 'ocr', label: '工作内容情况', bounds: { left: 700, top: 150, right: 800, bottom: 174 } }),
            makeRawElement({ index: 3, source: 'ocr', label: '1', bounds: { left: 710, top: 250, right: 728, bottom: 270 } }),
            makeRawElement({ index: 4, source: 'ocr', label: '请输入', bounds: { left: 820, top: 250, right: 900, bottom: 270 } }),
            makeRawElement({ index: 5, source: 'ocr', label: '删除', bounds: { left: 1240, top: 250, right: 1276, bottom: 270 } }),
            makeRawElement({ index: 6, source: 'ocr', label: '添加', bounds: { left: 720, top: 816, right: 770, bottom: 840 } }),
            makeRawElement({ index: 7, source: 'ocr', label: '项目耗时', bounds: { left: 700, top: 906, right: 780, bottom: 928 } }),
          ],
          floatingToolbar: null,
          screenshot: null,
        };
      }
      // 下滚后露出完整的「项目耗时」表、「下周工作简单说明」（测试缺首字“周工作简单说明”且无“请输入”OCR 识别）与「总工时」
      const els: ObservedRawElement[] = [
        makeRawElement({ index: 1, source: 'ocr', label: '研发四组周报', bounds: { left: 260, top: 82, right: 360, bottom: 106 } }),
        makeRawElement({ index: 2, source: 'ocr', label: '目耗时', bounds: { left: 700, top: 218, right: 760, bottom: 234 } }),
        makeRawElement({ index: 3, source: 'ocr', label: '序号', bounds: { left: 700, top: 312, right: 728, bottom: 325 } }),
        makeRawElement({ index: 4, source: 'ocr', label: '*项目', bounds: { left: 800, top: 312, right: 842, bottom: 325 } }),
        makeRawElement({ index: 5, source: 'ocr', label: '*耗时（小时）', bounds: { left: 1050, top: 312, right: 1130, bottom: 325 } }),
      ];
      if (!phRowAdded) {
        els.push(makeRawElement({ index: 6, source: 'ocr', label: '暫无数据', bounds: { left: 950, top: 446, right: 1010, bottom: 460 } }));
        els.push(makeRawElement({ index: 7, source: 'ocr', label: '添加', bounds: { left: 716, top: 536, right: 760, bottom: 550 } }));
      } else {
        // 点击添加后出现第 1 行删除按钮（即使无“请输入”OCR，也能靠删除按钮与表头精确算出输入框坐标 y=382！）
        els.push(makeRawElement({ index: 6, source: 'ocr', label: '删除', bounds: { left: 1230, top: 372, right: 1266, bottom: 392 } }));
        els.push(makeRawElement({ index: 7, source: 'ocr', label: '添加', bounds: { left: 716, top: 450, right: 760, bottom: 466 } }));
      }
      els.push(makeRawElement({ index: 8, source: 'ocr', label: '周工作简单说明', bounds: { left: 700, top: 622, right: 820, bottom: 639 } }));
      els.push(makeRawElement({ index: 9, source: 'ocr', label: '*总工时', bounds: { left: 700, top: 750, right: 760, bottom: 767 } }));
      return {
        windowId: 558, pid: 1, processName: 'DingTalk', title: '钉钉',
        windowLeft: 0, windowTop: 0, windowWidth: 1920, windowHeight: 1032,
        dpi: 144, dpiScale: 1.5, ocrAvailable: true, uiaCount: 0, ocrCount: els.length,
        elements: els, floatingToolbar: null, screenshot: null,
      };
    },
    async getUiaTree() { return { windowId: 558, elements: [], treeLines: [] }; },
    async clickElement() { return { path: 'uia', name: '' }; },
    async clickPoint(_wid, x, y, opts) {
      events.push(`click:${opts?.targetLabel}@${x},${y}`);
      if (opts?.targetLabel === '项目耗时添加按钮') phRowAdded = true;
      // 严禁点在表头行 y=312..330！
      if (opts?.targetLabel?.startsWith('项目耗时') && opts?.targetLabel !== '项目耗时添加按钮') {
        assert.ok(y >= 365, `项目耗时输入点击 y=${y} 绝不能落在表头 y=318 上`);
      }
      return { screenX: x, screenY: y, localX: x, localY: y };
    },
    async pasteText(_wid, text) {
      events.push(`paste:${text}`);
      return { length: text.length };
    },
    async pressKey(_wid, key) {
      events.push(`key:${key}`);
    },
    async typeText(_wid, text) {
      events.push(`type:${text}`);
      return { length: text.length };
    },
    async scroll(_wid, _x, _y, deltaY) {
      if (deltaY < 0) scrolledDownForBottom = true;
      else scrolledDownForBottom = false;
    },
    async batchClick(_wid, _x, _y, count) { return { clicked: count }; },
    async batchFillRows(_wid, _x, _y, items) { return { filledCount: items.length, elapsedMs: 20 }; },
    async resetSession() {},
  };

  const report = [
    '**工作内容情况：**',
    '1. 完成全部 25 条工作内容填报',
    '**项目耗时：**',
    '科研管理赋能平台/生成式his，40 小时',
    '**下周工作简单说明：**',
    '继续处理科研管理赋能平台/生成式his需求',
    '**总工时：**',
    '40',
  ].join('\n');

  const res = await runDingTalkFill({
    reportContent: report,
    settings: { providers: [], activeProviderId: '' } as any,
    desktop: bottomEdgeDesktop,
  });

  assert.equal(res.ok, true);
  assert.deepEqual(res.filledBottomFields, ['项目耗时', '下周工作简单说明', '总工时']);
  assert.ok(events.some((e) => e.startsWith('click:项目耗时添加按钮@')), '必须先滚出并点击项目耗时的添加按钮');
  assert.ok(events.includes('paste:科研管理赋能平台/生成式his'));
  assert.ok(events.includes('type:40'));
  assert.ok(events.includes('paste:继续处理科研管理赋能平台/生成式his需求'));
});
