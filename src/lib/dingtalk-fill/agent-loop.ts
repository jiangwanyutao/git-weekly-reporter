// DeftHand 风格桌面 Agent 主循环（对标 DeftHand AgentLoop.kt）
// 融合感知（UIA + 系统离线 OCR + 按需 Set-of-Mark 红框编号）+ 多轮 Tool Calling + 停滞/无效操作纠偏 + 双层防提交守卫。

import type { AppSettings } from '../../types/index.ts';
import {
  desktopClient,
  type DesktopAutomationClient,
  type DesktopWindowInfo,
} from '../computer.ts';
import { callAgentTurn } from '../glm.ts';
import type {
  AgentChatMessage,
  AgentToolDefinition,
  ParsedAgentResponse,
} from '../provider-protocol.ts';
import { parseDingTalkWeeklyReport, splitProjectHoursPair, type ParsedDingTalkReport } from './parser.ts';
import { ObservationStore } from './perception.ts';
import type {
  DingTalkFillResult,
  FillStepId,
  FillStepProgress,
  FillTimingBreakdown,
} from './runner.ts';
import {
  describeDesktopToolCall,
  DINGTALK_AGENT_TOOLS,
  executeDesktopTool,
  performWindowObserve,
  type ToolExecutionContext,
  type ToolRuntimeTracker,
} from './tools.ts';

export type AgentTurnCallFn = (
  messages: AgentChatMessage[],
  tools: AgentToolDefinition[],
  signal?: AbortSignal,
) => Promise<ParsedAgentResponse & { providerName: string; model: string }>;

export interface RunDingTalkAgentOptions {
  reportContent: string;
  settings: AppSettings;
  signal?: AbortSignal;
  onProgress?: (steps: FillStepProgress[]) => void;
  desktop?: DesktopAutomationClient;
  agentTurnCall?: AgentTurnCallFn;
  maxRounds?: number;
  actionSettleMs?: number;
  visionAvailable?: boolean;
}

const MAX_STAGNANT_OBSERVES = 3;
const WARN_STAGNANT_OBSERVES = 2;
const MAX_EMPTY_TURNS = 3;
const MAX_INEFFECTIVE_TRACKED = 5;

class AgentAbortedError extends Error {
  constructor() {
    super('用户已中止自动填写');
    this.name = 'AbortError';
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AgentAbortedError();
}

async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    throwIfAborted(signal);
    return;
  }
  throwIfAborted(signal);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AgentAbortedError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isVisionUnsupportedError(message: string): boolean {
  return /vision|image_url|multimodal|does not support image|不支持图片|不支持视觉|invalid.*image/i.test(
    message,
  );
}

// 剥离早期轮次的截图，仅保留最近 1 条带图消息，避免多轮对话上下文膨胀（对标 DeftHand AgentContextCompactor）
export function compactMessagesImages(messages: AgentChatMessage[], keepLatestImages = 1): AgentChatMessage[] {
  let kept = 0;
  const result = new Array<AgentChatMessage>(messages.length);
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if ((msg.role === 'tool' || msg.role === 'user') && msg.images && msg.images.length > 0) {
      if (kept < keepLatestImages) {
        kept += 1;
        result[i] = msg;
      } else {
        result[i] = { ...msg, images: undefined };
      }
    } else {
      result[i] = msg;
    }
  }
  return result;
}

export function buildDingTalkAgentSystemPrompt(parsed: ParsedDingTalkReport): string {
  const workCount = parsed.workItems.length;
  const firstPreview = (parsed.workItems[0] ?? '').replace(/\s+/g, ' ').slice(0, 36);
  const lastPreview = (parsed.workItems[workCount - 1] ?? '').replace(/\s+/g, ' ').slice(0, 36);
  const phPair = parsed.projectHoursText ? splitProjectHoursPair(parsed.projectHoursText) : null;

  const bottomLines: string[] = [];
  if (parsed.projectHoursText) {
    bottomLines.push(
      `- 项目耗时：完整文本「${parsed.projectHoursText}」` +
        (phPair?.hours ? `（若是两列表格：项目列填「${phPair.project}」，耗时列填「${phPair.hours}」）` : ''),
    );
  } else {
    bottomLines.push('- 项目耗时：无（跳过，保持原样）');
  }
  bottomLines.push(
    parsed.nextWeekSummary
      ? `- 下周工作简单说明：「${parsed.nextWeekSummary}」`
      : '- 下周工作简单说明：无（跳过）',
  );
  bottomLines.push(
    parsed.totalHours ? `- 总工时：「${parsed.totalHours}」` : '- 总工时：无（跳过）',
  );

  return `你是桌面 UI 自动化助手，负责把本周周报自动填入已打开的钉钉桌面客户端「日志 → 写日志 → 周报表单（默认研发四组周报）」草稿中。

## 绝对安全红线（最高优先级）
1. **严禁点击「提交」「发送」「立即提交」「确认提交」等任何提交按钮**（元素表中带 [禁止点击-严禁提交] 标记的绝对不能碰）。
2. 所有内容填完并核对后，必须停留在草稿状态并调用 finish_draft。
3. 遇到意外弹窗（更新提示、新手指引等），先关闭或绕过，绝不乱点无关系统按钮。

## 感知与提速原则（务必遵守！）
1. **自动附带最新观察**：每次操作工具（点击、滚动、智能加行、批填等）执行完后，工具结果里**已经自动附带了最新的 observation_id 与 elements_table**！**不要**在普通动作后多余地再调用 observe_window()，直接用返回的最新 observation_id 进行下一步！
2. **仅在必要时看图**：仅当你看不清表格结构、需要找无字图标（如右侧悬浮条橡皮擦）或操作两次无效时，才显式调用 observe_window(include_screenshot=true) 看带红框编号的 SoM 图。
3. **支持同轮批处理**：若底部「项目耗时」「下周工作简单说明」「总工时」的输入框同时可见，可以在同一轮连续发起多个 input_text 工具调用（共用同一个 observation_id），一轮填完！
4. **严禁空转**：发现动作后界面没变化时，立刻换目标、换滚动方向或开 include_screenshot=true 看图。

## 本次待填写的周报数据
- 工作内容条数：共 **${workCount} 条**（全部正文已内置在 batch_fill_work_items 工具里，你只需定位序号 1 的工作内容框并调用一次即可）
  - 第 1 条开头：「${firstPreview}」
  - 第 ${workCount} 条（末条）开头：「${lastPreview}」
- 底部字段：
${bottomLines.join('\n')}

## 最短路径执行指南（通常 4~8 轮即可完成）
1. **确认在真正的「写日志编辑表单页」（切勿把只读列表页当成编辑页！）**：
   - **关键防坑**：在「钉钉日志 → 我收到的 / 我发出的」列表界面中，右侧会只读预览过去提交的「xxx的研发四组周报」（同样带有“工作内容情况、项目耗时、全部已读、评论…的日志”文字，但没有「删除」「添加」「切换模板」「清除草稿/导入上篇」），左上角有蓝色**「+ 写日志」**按钮。只要看到左上角「+ 写日志」或「我收到的 / 我发出的 / 全部已读」，必须**先点左上角「+ 写日志」**！
   - 进入可编辑页（能看到顶部「切换模板」或表内「删除 / 添加 / 请输入」或右侧悬浮栏「清除草稿 / 导入上篇」）且模板为「研发四组周报」后，再进入第 2 步；否则依次点击「日志」→「+ 写日志」→「研发四组周报」。
2. **清理旧内容 / 校准行数到正好 ${workCount} 行**：
   - 若右侧悬浮栏有「清除草稿」，点它并在弹出确认框点「确定」得到 0 行空模板；
   - 若右侧显示的是「导入上篇」（无「清除草稿」），检查当前表内实际行数：
     - **若是 0 行（暂无数据）**：直接调用 smart_add_rows(observation_id, add_button_index=工作内容表下的添加按钮, count=${workCount}) 一次性加齐 ${workCount} 行！
     - **若已有旧行（例如 1..K 行）**：算出与目标 ${workCount} 行的差值：少了就调 smart_add_rows 补齐差额；多了就调 batch_click_element 连点末尾或第 1 行「删除」删到正好 ${workCount} 行（注意：后续 batch_fill_work_items 每格都会全选覆盖，所以不必把旧行删成 0 再重加，只要把总行数调成正好等于 ${workCount} 行即可，极大提速！）。
3. **高速批填全部 ${workCount} 条工作内容**：
   - 确保序号 1 可见（不在顶部就表内 scroll_window(direction="up")）；
   - 找到序号 1 右侧的「工作内容」列元素（占位符「请输入」或第 1 行原有文字），调用 batch_fill_work_items(observation_id, start_index=该元素编号, progress_value="100") 一次性填完全部 ${workCount} 条！
   - 从返回的最新元素表核对末行内容开头与「${lastPreview.slice(0, 10)}」一致。
4. **填写底部字段**（若有）：
   - 用 scroll_window(direction="down", amount="page") 向下滚动外层页面露出「项目耗时」「下周工作简单说明」「总工时」；
   - 「项目耗时」若是空表（暂无数据），先点其下方的「添加」按钮；然后用 input_text 填入有值的字段。
5. **验收收尾**：确认全部完成且未点击提交，立即调用 finish_draft。`;
}

function createAgentSteps(): FillStepProgress[] {
  return [
    { id: 'find_window', title: '定位钉钉窗口', status: 'pending' },
    { id: 'navigate_form', title: '融合感知并进入周报表单', status: 'pending' },
    { id: 'clear_draft', title: '检查并清除旧草稿', status: 'pending' },
    { id: 'fill_work_items', title: '校准行数并高速批填本周工作内容', status: 'pending' },
    { id: 'fill_bottom_fields', title: '填写项目耗时、下周说明与总工时', status: 'pending' },
    { id: 'verify_draft', title: '核对草稿状态（不提交）', status: 'pending' },
  ];
}

const PHASE_ORDER: FillStepId[] = [
  'find_window',
  'navigate_form',
  'clear_draft',
  'fill_work_items',
  'fill_bottom_fields',
  'verify_draft',
];

export async function runDingTalkAgentLoop(options: RunDingTalkAgentOptions): Promise<DingTalkFillResult> {
  const desktop = options.desktop ?? desktopClient;
  const maxRounds = Math.max(6, options.maxRounds ?? 20);
  const actionSettleMs = options.actionSettleMs ?? 160;
  const expectedProcess = 'DingTalk';

  const agentTurnCall: AgentTurnCallFn =
    options.agentTurnCall ??
    (async (messages, tools, signal) => {
      return callAgentTurn(options.settings, messages, tools, {
        signal,
        maxTokens: 2048,
        temperature: 0.1,
      });
    });

  const steps = createAgentSteps();
  const stepStartAt: Partial<Record<FillStepId, number>> = {};
  const stepDurations: Partial<Record<FillStepId, number>> = {};
  const stepVisionCalls: Partial<Record<FillStepId, number>> = {};
  const startedAt = Date.now();
  let screenshotMs = 0;
  let modelMs = 0;
  let actionMs = 0;
  let waitMs = 0;
  let modelCalls = 0;
  let visionCalls = 0;
  let visionProviderName: string | undefined;
  let visionModel: string | undefined;
  let currentStepId: FillStepId = 'find_window';
  let visionAvailable = options.visionAvailable ?? true;

  const emit = () => {
    options.onProgress?.(steps.map((s) => ({ ...s })));
  };

  const setStep = (id: FillStepId, patch: Partial<FillStepProgress>) => {
    const target = steps.find((s) => s.id === id);
    if (target) Object.assign(target, patch);
    emit();
  };

  const advanceToPhase = (
    targetId: FillStepId,
    detail?: string,
    thumbnailDataUrl?: string,
    markTargetDone = false,
  ) => {
    const targetIdx = PHASE_ORDER.indexOf(targetId);
    const now = Date.now();
    for (let i = 0; i < targetIdx; i++) {
      const prevId = PHASE_ORDER[i];
      const prev = steps.find((s) => s.id === prevId);
      if (!prev) continue;
      if (prev.status === 'pending' || prev.status === 'running') {
        const dur = stepStartAt[prevId] ? now - stepStartAt[prevId]! : 0;
        stepDurations[prevId] = (stepDurations[prevId] ?? 0) + dur;
        prev.status = prevId === 'clear_draft' && prev.status === 'pending' ? 'skipped' : 'done';
        prev.durationMs = stepDurations[prevId];
      }
    }
    const cur = steps.find((s) => s.id === targetId);
    if (cur) {
      if (!stepStartAt[targetId]) stepStartAt[targetId] = now;
      if (markTargetDone) {
        stepDurations[targetId] = now - (stepStartAt[targetId] ?? now);
        cur.status = 'done';
        cur.durationMs = stepDurations[targetId];
      } else if (cur.status === 'pending') {
        cur.status = 'running';
      }
      if (detail) cur.detail = detail;
      if (thumbnailDataUrl) cur.thumbnailDataUrl = thumbnailDataUrl;
    }
    currentStepId = targetId;
    emit();
  };

  const buildTimings = (): FillTimingBreakdown => ({
    totalMs: Date.now() - startedAt,
    screenshotMs,
    modelMs,
    actionMs,
    waitMs,
    visionCalls: modelCalls,
    steps: steps.map((s) => ({
      id: s.id,
      title: s.title,
      status: s.status,
      durationMs: stepDurations[s.id] ?? s.durationMs ?? 0,
      visionCalls: stepVisionCalls[s.id] ?? s.visionCalls ?? 0,
      detail: s.detail,
    })),
  });

  let parsed: ParsedDingTalkReport | undefined;
  let finalScreenshotDataUrl: string | undefined;
  const tracker: ToolRuntimeTracker = {
    batchFilledCount: 0,
    individualInputCount: 0,
    filledBottomHints: new Set<string>(),
    clearDraftAttempted: false,
    finishVerifyRejects: 0,
  };

  try {
    parsed = parseDingTalkWeeklyReport(options.reportContent);
    emit();

    // 第 1 步：定位钉钉窗口并执行首次零图融合观察（UIA + 本地 OCR）
    let win!: DesktopWindowInfo;
    stepStartAt.find_window = Date.now();
    setStep('find_window', { status: 'running' });
    const tFind = Date.now();
    win = await desktop.findDingTalk();
    actionMs += Date.now() - tFind;
    throwIfAborted(options.signal);

    const observations = new ObservationStore();
    const toolCtx: ToolExecutionContext = {
      desktop,
      win,
      parsed,
      observations,
      expectedProcess,
      visionAvailable,
      signal: options.signal,
      recordTiming: (bucket, delta) => {
        if (bucket === 'screenshotMs') screenshotMs += delta;
        else if (bucket === 'actionMs') actionMs += delta;
        else waitMs += delta;
      },
      onMilestone: ({ phase, detail, thumbnailDataUrl }) => {
        advanceToPhase(phase, detail, thumbnailDataUrl, phase === 'verify_draft');
      },
    };

    const initialObs = await performWindowObserve(toolCtx, {
      // 首帧若支持视觉则直接附带 1 张带红框编号的 SoM 图，让模型第一轮即精准看清钉钉 WebView 布局；
      // 若为纯文本模型报错，下方循环会自动无缝降级为纯 UIA+OCR 文本元素表模式。
      includeScreenshot: visionAvailable,
      bringToFront: true,
      autoScreenshotIfLowQuality: true,
    });
    if (initialObs.screenshot?.dataUrl) {
      tracker.lastScreenshotDataUrl = initialObs.screenshot.dataUrl;
    }
    stepDurations.find_window = Date.now() - (stepStartAt.find_window ?? startedAt);
    setStep('find_window', {
      status: 'done',
      durationMs: stepDurations.find_window,
      detail: `${win.title || '钉钉'}（UIA ${initialObs.uiaCount} + OCR ${initialObs.ocrCount} → ${initialObs.elements.length} 个元素）`,
      thumbnailDataUrl: initialObs.screenshot?.dataUrl,
    });
    // 如果首帧已经位于周报表单页，直接进入下一步，不卡在“导航”阶段
    const alreadyInForm = initialObs.elements.some((e) => /工作内容情况|研发四组周报|下周工作|总工时/.test(e.label));
    if (alreadyInForm) {
      advanceToPhase('navigate_form', '已在周报表单页', initialObs.screenshot?.dataUrl, true);
      advanceToPhase('fill_work_items', '第 1 轮：分析表单行数与旧内容');
    } else {
      advanceToPhase('navigate_form', '第 1 轮：正在寻找周报表单入口');
    }

    const messages: AgentChatMessage[] = [
      { role: 'system', content: buildDingTalkAgentSystemPrompt(parsed) },
      {
        role: 'user',
        content: [
          `请开始把本周周报填入钉钉周报草稿（严禁点击提交）。`,
          `当前窗口初始观察结果：`,
          `- observation_id: ${initialObs.observationId}`,
          `- 窗口标题: ${initialObs.windowTitle || '钉钉'} (${initialObs.windowWidth}x${initialObs.windowHeight})`,
          `- 感知统计: UIA=${initialObs.uiaCount}, OCR=${initialObs.ocrCount} (ocrAvailable=${initialObs.ocrAvailable}), 融合元素=${initialObs.elements.length}, 质量分=${initialObs.qualityScore}`,
          initialObs.screenshot ? `- 已附带红框编号（SoM）标注截图` : `- 未附截图（如需看图标或表格布局请调 observe_window(include_screenshot=true)）`,
          `当前界面元素表：`,
          initialObs.elementTable,
        ].join('\n'),
        images: initialObs.screenshot?.dataUrl ? [initialObs.screenshot.dataUrl] : undefined,
      },
    ];

    let lastObservedSignature = initialObs.signature;
    let stagnantRounds = 0;
    let emptyTurns = 0;
    const ineffectiveActions: string[] = [];
    const actionTrace: string[] = [];

    const pushTrace = (entry: string) => {
      actionTrace.push(entry);
      if (actionTrace.length > 8) actionTrace.shift();
    };

    for (let round = 1; round <= maxRounds; round++) {
      throwIfAborted(options.signal);
      toolCtx.visionAvailable = visionAvailable;

      const compacted = compactMessagesImages(messages, visionAvailable ? 1 : 0);
      const hasImageInTurn = compacted.some(
        (m) => (m.role === 'user' || m.role === 'tool') && Boolean(m.images?.length),
      );

      let turnRes: ParsedAgentResponse & { providerName: string; model: string };
      const tModel = Date.now();
      modelCalls += 1;
      if (hasImageInTurn) visionCalls += 1;
      stepVisionCalls[currentStepId] = (stepVisionCalls[currentStepId] ?? 0) + 1;

      try {
        turnRes = await agentTurnCall(compacted, DINGTALK_AGENT_TOOLS, options.signal);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // 若当前模型是纯文本模型不支持图片输入，自动永久降级为纯 UIA+OCR 元素表模式并清空历史图片后重跑本轮
        if (hasImageInTurn && visionAvailable && isVisionUnsupportedError(msg)) {
          visionAvailable = false;
          toolCtx.visionAvailable = false;
          for (let mi = 0; mi < messages.length; mi++) {
            const m = messages[mi];
            if ((m.role === 'user' || m.role === 'tool') && m.images?.length) {
              messages[mi] = { ...m, images: undefined };
            }
          }
          messages.push({
            role: 'user',
            content: '注意：当前模型不支持图片输入，已自动切换为纯 UIA+OCR 融合元素表模式，请直接依据元素表编号继续操作。',
          });
          turnRes = await agentTurnCall(compactMessagesImages(messages, 0), DINGTALK_AGENT_TOOLS, options.signal);
        } else {
          throw err;
        }
      } finally {
        modelMs += Date.now() - tModel;
      }

      visionProviderName = turnRes.providerName;
      visionModel = turnRes.model;

      // 无工具调用时检查是否空转或催促调用工具
      if (!turnRes.toolCalls.length) {
        emptyTurns += 1;
        messages.push({ role: 'assistant', content: turnRes.text || '' });
        if (emptyTurns >= MAX_EMPTY_TURNS) {
          throw new Error('模型连续多轮未发起有效桌面操作工具，已安全停止');
        }
        messages.push({
          role: 'user',
          content:
            '请通过工具调用推进操作（例如 observe_window / click_element / input_text / batch_fill_work_items），若已完成草稿填写请调用 finish_draft，无法继续请调用 abort_task。',
        });
        continue;
      }
      emptyTurns = 0;

      messages.push({
        role: 'assistant',
        content: turnRes.text || '',
        toolCalls: turnRes.toolCalls,
      });

      // 找出本轮最后一个会改变界面的工具下标（同轮多工具批填时只在最后一个动作后自动刷新观察，不破坏前面的 observation_id）
      let lastMutatingIdx = -1;
      for (let ti = 0; ti < turnRes.toolCalls.length; ti++) {
        const tn = turnRes.toolCalls[ti].name;
        if (tn !== 'observe_window' && tn !== 'finish_draft' && tn !== 'abort_task') {
          lastMutatingIdx = ti;
        }
      }

      // 顺序执行本轮全部工具调用并回填结果（与 DeftHand AgentLoop 一致）
      for (let ti = 0; ti < turnRes.toolCalls.length; ti++) {
        const tc = turnRes.toolCalls[ti];
        throwIfAborted(options.signal);

        const humanAction = describeDesktopToolCall(tc.name, tc.arguments, observations);
        pushTrace(`R${round}:${humanAction}`);
        setStep(currentStepId, { detail: `第 ${round} 轮 · ${humanAction}` });
        void desktop.updateHud?.(win.windowId, `✦ AI 助手第 ${round} 轮 · ${humanAction}`).catch(() => {});

        const outcome = await executeDesktopTool(tc.name, tc.arguments, toolCtx, tracker);

        if (outcome.terminal) {
          if (outcome.terminal.kind === 'finish') {
            finalScreenshotDataUrl = outcome.terminal.finalScreenshotDataUrl ?? tracker.lastScreenshotDataUrl;
            const filledBottom = outcome.terminal.filledBottomFields ?? [];
            const skippedBottom = ['项目耗时', '下周工作简单说明', '总工时'].filter(
              (f) => !filledBottom.includes(f),
            );
            if (!tracker.clearDraftAttempted) {
              const cd = steps.find((s) => s.id === 'clear_draft');
              if (cd && cd.status === 'pending') cd.status = 'skipped';
            }
            if (filledBottom.length === 0) {
              const bf = steps.find((s) => s.id === 'fill_bottom_fields');
              if (bf && bf.status === 'pending') bf.status = 'skipped';
            }
            advanceToPhase(
              'verify_draft',
              outcome.terminal.summary || '已停留在草稿状态，未点击提交，请核对后手动提交',
              finalScreenshotDataUrl,
              true,
            );
            void desktop
              .updateHud?.(win.windowId, '✓ 周报草稿已填好，请核对后手动提交', { tone: 'success' })
              .catch(() => {});
            setTimeout(() => {
              void desktop.hideHud?.().catch(() => {});
            }, 1800);
            return {
              ok: true,
              parsed,
              filledWorkItemCount: outcome.terminal.filledWorkItemCount ?? tracker.batchFilledCount,
              filledBottomFields: filledBottom,
              skippedBottomFields: skippedBottom,
              visionProviderName,
              visionModel,
              finalScreenshotDataUrl,
              timings: buildTimings(),
            };
          }
          finalScreenshotDataUrl = outcome.terminal.finalScreenshotDataUrl ?? tracker.lastScreenshotDataUrl;
          throw new Error(outcome.terminal.reason || '自动填写受阻');
        }

        const payloadForModel: Record<string, unknown> = { ...outcome.payload };
        let attachedImages = outcome.images;

        // 动作后自动等待稳定并附带最新轻量观察（省去下一轮单独 observe_window！）
        if (outcome.mutatedUi) {
          const tWait = Date.now();
          await sleepAbortable(actionSettleMs, options.signal);
          waitMs += Date.now() - tWait;

          if (ti === lastMutatingIdx && !turnRes.toolCalls.slice(ti + 1).some((nextTc) => nextTc.name === 'observe_window')) {
            const autoObs = await performWindowObserve(toolCtx, {
              includeScreenshot: false,
              autoScreenshotIfLowQuality: false,
            });
            payloadForModel.latest_observation_id = autoObs.observationId;
            payloadForModel.observation_id = autoObs.observationId;
            payloadForModel.element_count = autoObs.elements.length;
            payloadForModel.elements_table = autoObs.elementTable;

            if (autoObs.elements.some((e) => /工作内容情况|研发四组周报|下周工作|总工时/.test(e.label))) {
              if ((currentStepId as FillStepId) === 'navigate_form') {
                advanceToPhase('navigate_form', '已进入周报表单页', undefined, true);
                advanceToPhase('fill_work_items', `第 ${round} 轮 · ${humanAction}`);
              }
            }

            if (autoObs.signature === lastObservedSignature && outcome.actionKey) {
              stagnantRounds += 1;
              if (!ineffectiveActions.includes(outcome.actionKey)) {
                ineffectiveActions.push(outcome.actionKey);
                if (ineffectiveActions.length > MAX_INEFFECTIVE_TRACKED) ineffectiveActions.shift();
              }
              if (stagnantRounds >= MAX_STAGNANT_OBSERVES) {
                throw new Error(
                  `界面连续 ${stagnantRounds} 轮操作后未变化（轨迹：${actionTrace.slice(-5).join(' → ')}），已安全停止`,
                );
              }
              if (stagnantRounds >= WARN_STAGNANT_OBSERVES) {
                payloadForModel.stagnant_warning =
                  `警告：连续 ${stagnantRounds} 次动作后界面无变化（无效动作：${ineffectiveActions.join('、')}）。请换其他按钮/滚动位置，或调 observe_window(include_screenshot=true) 看红框图。`;
              }
            } else if (autoObs.signature !== lastObservedSignature) {
              lastObservedSignature = autoObs.signature;
              stagnantRounds = 0;
            }
          }
        } else if (tc.name === 'observe_window' && outcome.ok) {
          const curObs = observations.latest();
          if (curObs) {
            if (curObs.signature !== lastObservedSignature) {
              lastObservedSignature = curObs.signature;
              stagnantRounds = 0;
            }
          }
        }

        messages.push({
          role: 'tool',
          toolCallId: tc.id,
          toolName: tc.name,
          content: JSON.stringify(payloadForModel),
          images: attachedImages,
        });
      }
    }

    throw new Error(
      `自动填写达到最大轮次上限（${maxRounds} 轮）仍未完成（最近动作：${actionTrace.slice(-5).join(' → ') || '无'}），已安全停止`,
    );
  } catch (err) {
    const isAbort = err instanceof AgentAbortedError || (err instanceof Error && err.name === 'AbortError');
    const message = err instanceof Error ? err.message : String(err);
    const curStep = steps.find((s) => s.id === currentStepId);
    if (curStep) {
      curStep.status = 'failed';
      curStep.detail = message;
      emit();
    }
    void desktop.hideHud?.().catch(() => {});
    return {
      ok: false,
      aborted: isAbort,
      failedStep: curStep?.title ?? currentStepId,
      error: isAbort ? '已按你的要求停止自动填写，请手动检查钉钉草稿' : `${message}（请手动完成剩余部分）`,
      parsed,
      filledWorkItemCount: tracker.batchFilledCount,
      filledBottomFields: Array.from(tracker.filledBottomHints),
      skippedBottomFields: ['项目耗时', '下周工作简单说明', '总工时'].filter(
        (f) => !tracker.filledBottomHints.has(f),
      ),
      visionProviderName,
      visionModel,
      finalScreenshotDataUrl: finalScreenshotDataUrl ?? tracker.lastScreenshotDataUrl,
      timings: buildTimings(),
    };
  }
}
