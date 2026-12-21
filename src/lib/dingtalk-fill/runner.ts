import {
  desktopClient,
  type DesktopAutomationClient,
  type DesktopWindowInfo,
  type UiaElementInfo,
  type WindowCaptureResult,
} from '../computer.ts';
import { callVisionModel } from '../glm.ts';
import type { AppSettings } from '../../types/index.ts';
import { runDingTalkAgentLoop, type AgentTurnCallFn } from './agent-loop.ts';
import { FallbackToAgentError, runDingTalkOcrFastFill } from './ocr-fast-runner.ts';
import type { WindowLocalPoint } from './coords.ts';
import { parseDingTalkWeeklyReport, splitProjectHoursPair, type ParsedDingTalkReport } from './parser.ts';
import { assertClickTargetAllowed } from './safety.ts';
import {
  buildBottomFieldsPrompt,
  buildPageNavPrompt,
  buildTableControlsPrompt,
  parseBottomFieldsResponse,
  parsePageNavResponse,
  parseTableControlsResponse,
  type BottomFieldsLocateResult,
  type LocatedTarget,
  type TableControlsLocateResult,
  type WindowLocalRect,
} from './vision.ts';

export type FillStepId =
  | 'find_window'
  | 'navigate_form'
  | 'clear_draft'
  | 'fill_work_items'
  | 'fill_bottom_fields'
  | 'verify_draft';

export type FillStepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed';

export interface FillStepProgress {
  id: FillStepId;
  title: string;
  status: FillStepStatus;
  detail?: string;
  durationMs?: number;
  visionCalls?: number;
  thumbnailDataUrl?: string;
}

export interface FillTimingBreakdown {
  totalMs: number;
  screenshotMs: number;
  modelMs: number;
  actionMs: number;
  waitMs: number;
  visionCalls: number;
  steps: Array<{
    id: FillStepId;
    title: string;
    status: FillStepStatus;
    durationMs: number;
    visionCalls: number;
    detail?: string;
  }>;
}

export interface DingTalkFillResult {
  ok: boolean;
  aborted?: boolean;
  error?: string;
  failedStep?: string;
  parsed?: ParsedDingTalkReport;
  filledWorkItemCount: number;
  filledBottomFields: string[];
  skippedBottomFields: string[];
  visionProviderName?: string;
  visionModel?: string;
  finalScreenshotDataUrl?: string;
  timings: FillTimingBreakdown;
}

export type VisionCallFn = (
  prompt: string,
  images: string[],
  signal?: AbortSignal,
) => Promise<{ text: string; providerName: string; model: string }>;

export interface RunDingTalkFillOptions {
  reportContent: string;
  settings: AppSettings;
  signal?: AbortSignal;
  onProgress?: (steps: FillStepProgress[]) => void;
  desktop?: DesktopAutomationClient;
  /** 新版 DeftHand 风格多轮 Tool-Calling Agent 回调（默认使用 callAgentTurn） */
  agentTurnCall?: AgentTurnCallFn;
  /** 执行引擎模式：默认 'auto'（优先本地 UIA+OCR 零模型极速引擎，未知界面自动切 DeftHand 风格 AI Agent） */
  mode?: 'auto' | 'ocr_fast' | 'agent' | 'legacy';
  maxRounds?: number;
  actionSettleMs?: number;
  visionAvailable?: boolean;
  /** 旧版看图坐标定位回调（仅兼容旧单测/降级场景） */
  visionCall?: VisionCallFn;
  pollIntervalMs?: number;
  changeTimeoutMs?: number;
  uiaConfirmTimeoutMs?: number;
}

export interface RowAdjustmentPlan {
  action: 'exact' | 'add' | 'trim_tail';
  count: number;
}

export interface ProjectHoursOverflowCheck {
  overflow: boolean;
  reason?: string;
}

class AbortedError extends Error {
  constructor() {
    super('用户已中止自动填写');
    this.name = 'AbortError';
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new AbortedError();
  }
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AbortedError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// 规范化文本用于前缀/子串核对（去掉空白和换行）
function normalizeCompactText(text: string): string {
  return text.replace(/\s+/g, '').trim();
}

// 计算表内滚轮坐标，严格限制在「工作内容情况」表格矩形内部（选在左侧序号列纯文本区，避开 textarea 与数字输入框）
export function getTableInteriorScrollPoint(tableLocalRect: WindowLocalRect | null): WindowLocalPoint {
  if (!tableLocalRect) {
    throw new Error('未识别到「工作内容情况」表格边界矩形，禁止在表格外部滚动冒充表内滚动');
  }
  const width = tableLocalRect.right - tableLocalRect.left;
  const height = tableLocalRect.bottom - tableLocalRect.top;
  if (width < 40 || height < 30) {
    throw new Error(`「工作内容情况」表格边界过小（${width}x${height}），无法执行表内滚动`);
  }
  const localX = Math.round(tableLocalRect.left + width * 0.1);
  const localY = Math.round(tableLocalRect.top + height * 0.5);
  if (
    localX <= tableLocalRect.left ||
    localX >= tableLocalRect.right ||
    localY <= tableLocalRect.top ||
    localY >= tableLocalRect.bottom
  ) {
    throw new Error('表内滚动坐标超出表格矩形边界');
  }
  return { localX, localY };
}

export interface TableScrollbarDragCoords {
  trackX: number;
  topY: number;
  bottomY: number;
  upStartY: number;
  upEndY: number;
}

// 计算「工作内容情况」表右侧垂直滚动条滑块的拖拽起止坐标（纯表内操作，绝不穿透到外层页面）
export function getTableScrollbarDragCoords(
  tableLocalRect: WindowLocalRect | null,
): TableScrollbarDragCoords {
  if (!tableLocalRect) {
    throw new Error('未识别到「工作内容情况」表格边界矩形，无法计算表内滚动条坐标');
  }
  const width = tableLocalRect.right - tableLocalRect.left;
  const height = tableLocalRect.bottom - tableLocalRect.top;
  if (width < 40 || height < 80) {
    throw new Error(`「工作内容情况」表格尺寸过小（${width}x${height}），无法拖拽表内滚动条`);
  }
  const trackX = Math.round(tableLocalRect.right - 10);
  // 无论模型返回的 tableRect.top 是否含表头（~66px），top+112 左右均落在顶部滑块正文内
  const topY = Math.round(tableLocalRect.top + Math.min(120, Math.max(92, height * 0.14)));
  const bottomY = Math.round(tableLocalRect.bottom - 14);
  const upStartY = Math.round(tableLocalRect.bottom - Math.min(90, Math.max(60, height * 0.11)));
  const upEndY = Math.round(tableLocalRect.top + 16);
  return { trackX, topY, bottomY, upStartY, upEndY };
}

export interface SteppedAddPlan {
  points: WindowLocalPoint[];
  fixedAddPoint: WindowLocalPoint;
}

// 用运行时实测的单行行高，算出从当前行数到表高固定（第 7 行）以及之后所有剩余差额的两批点击坐标
export function computeSteppedAddClickPoints(params: {
  currentRows: number;
  targetRows: number;
  addBtnAtCurrent: WindowLocalPoint;
  measuredRowHeight: number;
  maxScrollLockRows?: number;
  windowHeight: number;
}): SteppedAddPlan | null {
  const { currentRows, targetRows, addBtnAtCurrent, measuredRowHeight, windowHeight } = params;
  const lockRows = params.maxScrollLockRows ?? 7;
  if (targetRows <= currentRows) return null;
  if (!Number.isFinite(measuredRowHeight) || measuredRowHeight < 20 || measuredRowHeight > 300) {
    return null;
  }

  const maxSafeY = windowHeight - 24;
  const points: WindowLocalPoint[] = [];
  const growingEnd = Math.min(targetRows, lockRows);
  for (let r = currentRows; r < growingEnd; r++) {
    // 钉钉空表前 5 行每次按完整 1 倍行高下移，第 6 行（r=6）距满高仅余 ~0.85 倍行高，第 7 行起彻底锁高
    const offsetRows =
      r >= 6 ? 5 - currentRows + (r - 5) * 0.85 : r - currentRows;
    const y = Math.round(addBtnAtCurrent.localY + offsetRows * measuredRowHeight);
    if (y < 20 || y > maxSafeY) return null;
    points.push({ localX: Math.round(addBtnAtCurrent.localX), localY: y });
  }

  // 第 7 行后按钮纵坐标彻底锁定不动
  const lockOffsetRows = Math.max(0, Math.min(5, lockRows) - currentRows + Math.max(0, lockRows - 5) * 0.65);
  const fixedY = Math.round(addBtnAtCurrent.localY + lockOffsetRows * measuredRowHeight);
  if (fixedY < 20 || fixedY > maxSafeY) return null;
  const fixedAddPoint: WindowLocalPoint = {
    localX: Math.round(addBtnAtCurrent.localX),
    localY: fixedY,
  };

  const remainingAfterLock = Math.max(0, targetRows - Math.max(currentRows, lockRows));
  for (let i = 0; i < remainingAfterLock; i++) {
    points.push(fixedAddPoint);
  }
  return { points, fixedAddPoint };
}

// 根据画面读到的实际行数与目标条数决定动作（少了继续加，多了从末尾删，正好则就绪）
export function planRowAdjustment(actualRows: number, targetRows: number): RowAdjustmentPlan {
  const safeActual = Math.max(0, Math.floor(actualRows));
  const safeTarget = Math.max(0, Math.floor(targetRows));
  if (safeActual === safeTarget) {
    return { action: 'exact', count: 0 };
  }
  if (safeActual < safeTarget) {
    return { action: 'add', count: safeTarget - safeActual };
  }
  return { action: 'trim_tail', count: safeActual - safeTarget };
}

// 填写前置硬门禁——实际行数不等于待填条数，严禁开始填写
export function assertExactRowCountBeforeFill(actualRows: number, targetRows: number): void {
  if (actualRows !== targetRows) {
    throw new Error(
      `「工作内容情况」实际行数为 ${actualRows} 行，与本周周报条数（${targetRows} 条）不一致，为防止内容溢出已停止填写`,
    );
  }
}

// 填完后核对最后一行序号与最后一条工作内容开头（前 8 个字）
export function verifyLastWorkItemRow(
  actualLastRowNumber: number,
  expectedRowCount: number,
  observedLastRowText: string,
  expectedLastWorkItem: string,
): void {
  if (actualLastRowNumber !== expectedRowCount) {
    throw new Error(
      `填写后核对失败：表内最后一行序号为 ${actualLastRowNumber}，预期为 ${expectedRowCount}`,
    );
  }
  const expectedCompact = normalizeCompactText(expectedLastWorkItem);
  const observedCompact = normalizeCompactText(observedLastRowText);
  if (!expectedCompact) {
    return;
  }
  const prefixLen = Math.min(8, expectedCompact.length);
  const expectedPrefix = expectedCompact.slice(0, prefixLen);
  if (!observedCompact || !observedCompact.includes(expectedPrefix)) {
    throw new Error(
      `填写后核对失败：第 ${expectedRowCount} 行内容与最后一条周报开头「${expectedPrefix}」不匹配（实际读到：「${observedLastRowText.slice(0, 30)}」）`,
    );
  }
}

// 对比填写前后「项目耗时」表内容，检测工作内容文字或以「100」结尾的项目名溢出
export function detectProjectHoursOverflow(
  beforeText: string,
  afterText: string,
  workItems: string[],
): ProjectHoursOverflowCheck {
  const beforeCompact = normalizeCompactText(beforeText);
  const afterCompact = normalizeCompactText(afterText);
  if (!afterCompact) {
    return { overflow: false };
  }

  const segments = afterText
    .split(/[\r\n|｜,，;；\t]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const seg of segments) {
    if (/[^\d]100$/.test(seg)) {
      return {
        overflow: true,
        reason: `「项目耗时」表出现以「100」结尾的异常项目名（「${seg}」），判定工作内容/进度已溢出`,
      };
    }
  }

  for (const item of workItems) {
    const rawCompact = normalizeCompactText(item);
    const bodyCompact = normalizeCompactText(item.replace(/^【[^】]+】\s*/, ''));
    const probes = [rawCompact.slice(0, 8), bodyCompact.slice(0, 8)].filter((p) => p.length >= 6);
    for (const probe of probes) {
      if (afterCompact.includes(probe) && !beforeCompact.includes(probe)) {
        return {
          overflow: true,
          reason: `「项目耗时」表填写后新出现了工作内容文字（「${probe}」），判定工作内容已溢出`,
        };
      }
    }
  }

  if (!beforeCompact.includes('100') && /[^\d]100/.test(afterCompact)) {
    return {
      overflow: true,
      reason: `「项目耗时」表填写后新出现进度「100」片段（「${afterText.slice(0, 40)}」），判定发生溢出`,
    };
  }

  return { overflow: false };
}

function findConfirmUiaElement(elements: UiaElementInfo[]): UiaElementInfo | null {
  const candidates = elements.filter((el) => {
    if (!el.isEnabled) return false;
    const name = el.name.trim();
    if (!name) return false;
    const isButton = /Button|按钮|Pane|Custom/i.test(el.controlType) || el.actions.includes('Invoke');
    if (!isButton) return false;
    return /^(确定|确认|清除|清空|好的|是|OK|Confirm)$/i.test(name);
  });
  return candidates.find((el) => el.isDialog) ?? candidates[0] ?? null;
}

function createInitialSteps(): FillStepProgress[] {
  return [
    { id: 'find_window', title: '定位钉钉窗口', status: 'pending' },
    { id: 'navigate_form', title: '进入「写日志 → 研发四组周报」', status: 'pending' },
    { id: 'clear_draft', title: '清除草稿，得到空模板', status: 'pending' },
    { id: 'fill_work_items', title: '校准行数、填写本周工作内容并核对防溢出', status: 'pending' },
    { id: 'fill_bottom_fields', title: '核对标题并填写项目耗时、下周说明与总工时', status: 'pending' },
    { id: 'verify_draft', title: '截图核对草稿状态（不提交）', status: 'pending' },
  ];
}

export async function runDingTalkFill(options: RunDingTalkFillOptions): Promise<DingTalkFillResult> {
  // 1) 兼容旧版单测/显式 legacy
  const useLegacy =
    options.mode === 'legacy' ||
    (Boolean(options.visionCall) && !options.agentTurnCall && options.mode !== 'agent' && options.mode !== 'ocr_fast');
  if (useLegacy) {
    return runDingTalkFillLegacy(options);
  }

  // 2) 显式指定 agent 或注入了 agentTurnCall 钩子时直接走 DeftHand 风格多轮 Tool-Calling Agent Loop
  if (options.mode === 'agent' || (Boolean(options.agentTurnCall) && options.mode !== 'ocr_fast')) {
    return runDingTalkAgentLoop({
      reportContent: options.reportContent,
      settings: options.settings,
      signal: options.signal,
      onProgress: options.onProgress,
      desktop: options.desktop,
      agentTurnCall: options.agentTurnCall,
      maxRounds: options.maxRounds,
      actionSettleMs: options.actionSettleMs,
      visionAvailable: options.visionAvailable,
    });
  }

  // 3) 默认 'auto'：先走本地 UIA + 1.5x 离线 OCR 确定性极速引擎（0 模型调用，~10-20s）；
  // 若系统无 OCR 或遇到未知弹窗/非标准模板，自动无缝移交 DeftHand 风格 AI Agent Loop 接管。
  const desktop = options.desktop ?? desktopClient;
  try {
    return await runDingTalkOcrFastFill({
      reportContent: options.reportContent,
      settings: options.settings,
      signal: options.signal,
      onProgress: options.onProgress,
      desktop,
    });
  } catch (err) {
    if (err instanceof FallbackToAgentError && options.mode !== 'ocr_fast') {
      return runDingTalkAgentLoop({
        reportContent: options.reportContent,
        settings: options.settings,
        signal: options.signal,
        onProgress: options.onProgress,
        desktop,
        agentTurnCall: options.agentTurnCall,
        maxRounds: options.maxRounds,
        actionSettleMs: options.actionSettleMs,
        visionAvailable: options.visionAvailable,
      });
    }
    throw err;
  }
}

async function runDingTalkFillLegacy(options: RunDingTalkFillOptions): Promise<DingTalkFillResult> {
  const desktop = options.desktop ?? desktopClient;
  const pollIntervalMs = options.pollIntervalMs ?? 200;
  const changeTimeoutMs = options.changeTimeoutMs ?? 3500;
  const uiaConfirmTimeoutMs = options.uiaConfirmTimeoutMs ?? 3500;
  const expectedProcess = 'DingTalk';

  const visionCall: VisionCallFn =
    options.visionCall ??
    (async (prompt, images, signal) => {
      const res = await callVisionModel(options.settings, prompt, images, {
        signal,
        maxTokens: 1536,
        jsonMode: true,
      });
      return { text: res.text, providerName: res.providerName, model: res.model };
    });

  const steps = createInitialSteps();
  const stepDurations: Partial<Record<FillStepId, number>> = {};
  const stepVisionCalls: Partial<Record<FillStepId, number>> = {};
  const startedAt = Date.now();
  let screenshotMs = 0;
  let modelMs = 0;
  let actionMs = 0;
  let waitMs = 0;
  let visionCalls = 0;
  let visionProviderName: string | undefined;
  let visionModel: string | undefined;
  let currentStepId: FillStepId = 'find_window';

  const emit = () => {
    options.onProgress?.(steps.map((s) => ({ ...s })));
  };

  const setStep = (id: FillStepId, patch: Partial<FillStepProgress>) => {
    const target = steps.find((s) => s.id === id);
    if (target) Object.assign(target, patch);
    emit();
  };

  const runTimedStep = async <T>(id: FillStepId, fn: () => Promise<T>): Promise<T> => {
    currentStepId = id;
    throwIfAborted(options.signal);
    const t0 = Date.now();
    const v0 = visionCalls;
    setStep(id, { status: 'running', detail: undefined });
    try {
      const result = await fn();
      const dur = Date.now() - t0;
      const vDiff = visionCalls - v0;
      stepDurations[id] = dur;
      stepVisionCalls[id] = vDiff;
      const cur = steps.find((s) => s.id === id);
      if (cur && cur.status === 'running') {
        setStep(id, { status: 'done', durationMs: dur, visionCalls: vDiff });
      } else if (cur) {
        cur.durationMs = dur;
        cur.visionCalls = vDiff;
        emit();
      }
      return result;
    } catch (err) {
      const dur = Date.now() - t0;
      const vDiff = visionCalls - v0;
      stepDurations[id] = dur;
      stepVisionCalls[id] = vDiff;
      setStep(id, {
        status: 'failed',
        durationMs: dur,
        visionCalls: vDiff,
        detail: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  };

  const captureTimed = async (windowId: number, bringToFront = false): Promise<WindowCaptureResult> => {
    throwIfAborted(options.signal);
    const t0 = Date.now();
    try {
      return await desktop.captureWindow(windowId, {
        bringToFront,
        maxEdge: 1280,
        jpegQuality: 80,
      });
    } finally {
      screenshotMs += Date.now() - t0;
    }
  };

  const askVisionTimed = async (prompt: string, imageDataUrl: string): Promise<string> => {
    throwIfAborted(options.signal);
    const t0 = Date.now();
    visionCalls += 1;
    try {
      const res = await visionCall(prompt, [imageDataUrl], options.signal);
      visionProviderName = res.providerName;
      visionModel = res.model;
      return res.text;
    } finally {
      modelMs += Date.now() - t0;
    }
  };

  const actionTimed = async <T>(fn: () => Promise<T>): Promise<T> => {
    throwIfAborted(options.signal);
    const t0 = Date.now();
    try {
      return await fn();
    } finally {
      actionMs += Date.now() - t0;
    }
  };

  const clickTarget = async (
    windowId: number,
    target: LocatedTarget,
    label: string,
    bringToFront = true,
  ) => {
    assertClickTargetAllowed(label);
    if (!target.found || !target.localPoint) {
      throw new Error(`未能定位到「${label}」`);
    }
    await actionTimed(() =>
      desktop.clickPoint(windowId, target.localPoint!.localX, target.localPoint!.localY, {
        bringToFront,
        expectedProcess,
        targetLabel: label,
      }),
    );
  };

  const waitForScreenChange = async (
    windowId: number,
    prevSha256: string,
    timeoutMs = changeTimeoutMs,
    settleMs = 0,
  ): Promise<WindowCaptureResult> => {
    const deadline = Date.now() + timeoutMs;
    let latest = await captureTimed(windowId, false);
    while (latest.sha256 === prevSha256 && Date.now() < deadline) {
      const w0 = Date.now();
      await sleep(pollIntervalMs, options.signal);
      waitMs += Date.now() - w0;
      latest = await captureTimed(windowId, false);
    }
    if (settleMs > 0 && latest.sha256 !== prevSha256) {
      const wSettle = Date.now();
      await sleep(settleMs, options.signal);
      waitMs += Date.now() - wSettle;
      latest = await captureTimed(windowId, false);
    }
    return latest;
  };

  const buildTimings = (): FillTimingBreakdown => ({
    totalMs: Date.now() - startedAt,
    screenshotMs,
    modelMs,
    actionMs,
    waitMs,
    visionCalls,
    steps: steps.map((s) => ({
      id: s.id,
      title: s.title,
      status: s.status,
      durationMs: stepDurations[s.id] ?? s.durationMs ?? 0,
      visionCalls: stepVisionCalls[s.id] ?? s.visionCalls ?? 0,
      detail: s.detail,
    })),
  });

  const filledBottomFields: string[] = [];
  const skippedBottomFields: string[] = [];
  let parsed: ParsedDingTalkReport | undefined;
  let filledWorkItemCount = 0;
  let finalScreenshotDataUrl: string | undefined;

  try {
    parsed = parseDingTalkWeeklyReport(options.reportContent);
    emit();

    // 第 1 步：定位钉钉窗口并首帧截图（若确认弹窗已预热常驻脚本，本步仅需 ~0.3s）
    let win!: DesktopWindowInfo;
    let capture!: WindowCaptureResult;
    await runTimedStep('find_window', async () => {
      win = await actionTimed(() => desktop.findDingTalk());
      capture = await captureTimed(win.windowId, true);
      setStep('find_window', {
        status: 'done',
        detail: `${win.title || '钉钉'}（${win.width}x${win.height}，DPI ${Math.round(win.dpiScale * 100)}%）`,
        thumbnailDataUrl: capture.dataUrl,
      });
    });

    const outerScrollX = () => Math.round(capture.windowWidth * 0.88);
    const outerScrollY = () => Math.round(capture.windowHeight * 0.5);

    const scrollSettleMs = Math.min(180, pollIntervalMs * 2);

    const scrollOuterPage = async (deltaY: number, times = 1) => {
      const prevHash = capture.sha256;
      for (let i = 0; i < times; i++) {
        await actionTimed(() =>
          desktop.scroll(win.windowId, outerScrollX(), outerScrollY(), deltaY, {
            bringToFront: true,
            expectedProcess,
          }),
        );
      }
      capture = await waitForScreenChange(win.windowId, prevHash, 1600, scrollSettleMs);
    };

    const readTableState = async (): Promise<TableControlsLocateResult> => {
      const raw = await askVisionTimed(buildTableControlsPrompt(capture), capture.dataUrl);
      return parseTableControlsResponse(raw, capture);
    };

    const readBottomState = async (): Promise<BottomFieldsLocateResult> => {
      const raw = await askVisionTimed(buildBottomFieldsPrompt(capture), capture.dataUrl);
      return parseBottomFieldsResponse(raw, capture);
    };

    // 把「工作内容情况」表内滚到底（优先拖表内垂直滚动条滑块，绝不穿透外层页面），直接读取画面上的真实最后一行序号
    const readActualRowCountFromScreen = async (
      initialState?: TableControlsLocateResult,
      expectedRowsHint?: number,
      draggedToBottomAlready = false,
    ): Promise<{ actualRows: number; state: TableControlsLocateResult }> => {
      let st = initialState ?? (await readTableState());
      if (st.isEmptyTable && st.tableLocalRect) {
        return { actualRows: 0, state: st };
      }
      const isTableClipped = (s: TableControlsLocateResult) =>
        !s.tableLocalRect ||
        (s.tableLocalRect.bottom - s.tableLocalRect.top < 220 && s.visibleRowCount >= 3);

      if (isTableClipped(st)) {
        await scrollOuterPage(520, 1);
        st = await readTableState();
        if (isTableClipped(st)) {
          await scrollOuterPage(1800, 2);
          st = await readTableState();
        }
        if (st.isEmptyTable && st.tableLocalRect) return { actualRows: 0, state: st };
      }
      if (st.isEmptyTable && st.tableLocalRect) {
        return { actualRows: 0, state: st };
      }
      // 刚刚已把表内滚动条滑块拖到底且当前画面明确在底部，1 次看图即可直接确认真实末行序号
      if (draggedToBottomAlready && st.atScrollBottom && st.maxRowNumber > 0 && st.tableLocalRect) {
        return { actualRows: st.maxRowNumber, state: st };
      }
      // 钉钉空表前 1~4 行尚未达到表体最大高度，虽渲染占位滚动条轨道但不可能溢出，直接按画面真实序号返回
      if (
        !st.hasInternalScroll ||
        (st.minRowNumber === 1 &&
          st.maxRowNumber > 0 &&
          st.maxRowNumber <= 4 &&
          st.visibleRowCount === st.maxRowNumber &&
          st.addBtnBetweenTables)
      ) {
        return { actualRows: st.maxRowNumber, state: st };
      }

      // 优先使用表内垂直滚动条滑块一次性拖到底（不穿透外层页面，1 次看图即得末行序号）
      if (desktop.drag && st.tableLocalRect && !st.atScrollBottom) {
        const dragCoords = getTableScrollbarDragCoords(st.tableLocalRect);
        const thumbPt = st.targets.scrollbarThumb?.found ? st.targets.scrollbarThumb.localPoint : undefined;
        const dragX = thumbPt ? thumbPt.localX : dragCoords.trackX;
        const startY = thumbPt ? thumbPt.localY : st.atScrollTop ? dragCoords.topY : Math.round((st.tableLocalRect.top + st.tableLocalRect.bottom) / 2);
        // 拖过滑轨底端 120px 可把滚动条滑块 100% 钉死在绝对底部（拖拽滑块不会穿透触发外层页面滚动）
        const endY = Math.min(capture.windowHeight - 8, st.tableLocalRect.bottom + 120);
        if (endY > startY + 20) {
          const prevMax = st.maxRowNumber;
          const prevHash = capture.sha256;
          await actionTimed(() =>
            desktop.drag!(win.windowId, dragX, startY, dragX, endY, {
              steps: 12,
              durationMs: 200,
              expectedProcess,
            }),
          );
          capture = await waitForScreenChange(win.windowId, prevHash, 1500, scrollSettleMs);
          st = await readTableState();
          if (!st.isEmptyTable && st.tableLocalRect && st.atScrollBottom && st.maxRowNumber >= prevMax) {
            return { actualRows: st.maxRowNumber, state: st };
          }
        }
      }

      let stableRounds = 0;
      for (let i = 0; i < 12; i++) {
        if (isTableClipped(st)) {
          await scrollOuterPage(520, 1);
          st = await readTableState();
          if (isTableClipped(st)) {
            await scrollOuterPage(1800, 2);
            st = await readTableState();
          }
          if (!st.hasInternalScroll) {
            return { actualRows: st.maxRowNumber, state: st };
          }
        }
        const pt = getTableInteriorScrollPoint(st.tableLocalRect);
        const prevMax = st.maxRowNumber;
        const prevHash = capture.sha256;
        // 仅在真正接近目标末行或差距 <= 4 时改用轻档 -260，防止低行号误报 atScrollBottom 拖慢翻页
        const gap = expectedRowsHint && expectedRowsHint > st.maxRowNumber ? expectedRowsHint - st.maxRowNumber : 0;
        const nearExpectedBottom = Boolean(expectedRowsHint && st.maxRowNumber >= expectedRowsHint - 2);
        const useGentle = nearExpectedBottom || (st.atScrollBottom && gap <= 4);
        const bursts = !useGentle && i >= 1 && gap > 7 ? Math.min(3, Math.floor(gap / 5)) : 1;
        const wheelDelta = useGentle ? -260 : -540;
        for (let b = 0; b < bursts; b++) {
          await actionTimed(() =>
            desktop.scroll(win.windowId, pt.localX, pt.localY, wheelDelta, {
              bringToFront: true,
              expectedProcess,
            }),
          );
        }
        capture = await waitForScreenChange(win.windowId, prevHash, 1500, scrollSettleMs);
        st = await readTableState();

        // 已看到非空行后，滚轮下滚若穿透外层页面把表推出视口，先轻拉回 +520 保持末行仍在当前画面（不返回过期的旧帧坐标）
        if (st.isEmptyTable || isTableClipped(st)) {
          await scrollOuterPage(520, 1);
          st = await readTableState();
          if (st.isEmptyTable || isTableClipped(st)) {
            await scrollOuterPage(1800, 2);
            st = await readTableState();
          }
          if (st.maxRowNumber <= prevMax) {
            break;
          }
        }

        if (st.maxRowNumber <= prevMax) {
          stableRounds += 1;
          if (st.atScrollBottom || stableRounds >= 2) break;
        } else {
          stableRounds = 0;
        }
      }
      return { actualRows: st.isEmptyTable ? 0 : st.maxRowNumber, state: st };
    };

    // 将「工作内容情况」表滚回顶部并确认序号 1 的输入框完整可见（表内连滚回顶 + 外层回顶，1 次看图到位）
    const scrollTableBackToRow1 = async (
      currentState?: TableControlsLocateResult,
    ): Promise<TableControlsLocateResult> => {
      if (currentState && currentState.minRowNumber === 1 && currentState.targets.firstContentInput.found) {
        return currentState;
      }
      // 表内序号列连滚回顶 + 外层页面拉回顶部（向上滚轮穿透外层正好辅助回到表单顶部，1 次看图即可到位）
      if (currentState?.tableLocalRect && currentState.hasInternalScroll && currentState.minRowNumber > 1) {
        const pt = getTableInteriorScrollPoint(currentState.tableLocalRect);
        const upBursts = Math.max(1, Math.min(5, Math.ceil((currentState.minRowNumber - 1) / 5)));
        for (let b = 0; b < upBursts; b++) {
          await actionTimed(() =>
            desktop.scroll(win.windowId, pt.localX, pt.localY, 600, {
              bringToFront: true,
              expectedProcess,
            }),
          );
        }
      }
      await scrollOuterPage(1800, 3);
      let st = await readTableState();
      if (st.isEmptyTable) return st;

      for (let i = 0; i < 6; i++) {
        if (st.minRowNumber === 1 && st.targets.firstContentInput.found) {
          return st;
        }
        if (st.tableLocalRect && st.hasInternalScroll && st.minRowNumber > 1) {
          const pt = getTableInteriorScrollPoint(st.tableLocalRect);
          const upBursts = Math.max(1, Math.min(4, Math.ceil((st.minRowNumber - 1) / 5)));
          const prevHash = capture.sha256;
          for (let b = 0; b < upBursts; b++) {
            await actionTimed(() =>
              desktop.scroll(win.windowId, pt.localX, pt.localY, 600, {
                bringToFront: true,
                expectedProcess,
              }),
            );
          }
          capture = await waitForScreenChange(win.windowId, prevHash, 1500, scrollSettleMs);
          st = await readTableState();
        } else {
          await scrollOuterPage(600, 1);
          st = await readTableState();
        }
      }
      return st;
    };

    // 确保「添加」按钮在视口内且位于「工作内容情况」表与「项目耗时」标题之间
    const ensureAddButtonVisibleBetweenTables = async (
      initialState: TableControlsLocateResult,
      requireSafeBatchMargin = false,
    ): Promise<TableControlsLocateResult> => {
      let st = initialState;
      for (let i = 0; i < 6; i++) {
        const addImgY = st.targets.addRowBtn.imagePoint?.y ?? Infinity;
        const safeMarginOk = !requireSafeBatchMargin || addImgY <= capture.imageHeight - 150;
        if (st.targets.addRowBtn.found && st.addBtnBetweenTables && safeMarginOk) {
          return st;
        }
        if (!st.tableLocalRect && !st.targets.addRowBtn.found) {
          await scrollOuterPage(1800, 3);
        } else {
          await scrollOuterPage(-340, 1);
        }
        st = await readTableState();
      }
      throw new Error('未能确认「添加」按钮位于「工作内容情况」表与「项目耗时」标题之间，已停止加行');
    };

    // 读取「项目耗时」表的当前文本内容（若当前表格截图已包含项目耗时则直接复用，0 次额外看图）
    const readProjectHoursSnapshot = async (
      currentTableState?: TableControlsLocateResult,
    ): Promise<string> => {
      if (currentTableState?.projectHoursVisible) {
        return currentTableState.projectHoursContentText;
      }
      await scrollOuterPage(-520, 1);
      let b = await readBottomState();
      if (!b.headingsConfirmed.projectHours) {
        const overshot = b.headingsConfirmed.nextWeek || b.headingsConfirmed.totalHours;
        await scrollOuterPage(overshot ? 460 : -460, 1);
        b = await readBottomState();
      }
      return b.projectHoursContentText;
    };

    // 第 2 步：进入「日志 → 写日志 → 研发四组周报」（同时拿到右侧「清除草稿」按钮坐标，省去下一步看图）
    let clearDraftBtn: LocatedTarget = { found: false };
    await runTimedStep('navigate_form', async () => {
      for (let round = 0; round < 5; round++) {
        const navRaw = await askVisionTimed(buildPageNavPrompt(capture), capture.dataUrl);
        const nav = parsePageNavResponse(navRaw, capture);

        const hasRealWriteLogBtn =
          nav.targets.writeLogTab.found &&
          (nav.targets.writeLogTab.imagePoint?.x ?? 0) > 100;
        const isActuallyLogHome = hasRealWriteLogBtn && !nav.targets.clearDraftBtn.found && nav.pageState !== 'weekly_form';
        if (nav.pageState === 'weekly_form' && !isActuallyLogHome) {
          clearDraftBtn = nav.targets.clearDraftBtn;
          setStep('navigate_form', {
            status: 'done',
            detail: round === 0 ? '已在「研发四组周报」表单页' : '已进入「研发四组周报」表单页',
            thumbnailDataUrl: capture.dataUrl,
          });
          return;
        }

        if (isActuallyLogHome && hasRealWriteLogBtn) {
          const prevHash = capture.sha256;
          await clickTarget(win.windowId, nav.targets.writeLogTab, '写日志按钮');
          capture = await waitForScreenChange(win.windowId, prevHash);
          continue;
        }

        if (nav.pageState === 'template_list' && nav.targets.rd4Template.found) {
          const prevHash = capture.sha256;
          await clickTarget(win.windowId, nav.targets.rd4Template, '研发四组周报模板');
          capture = await waitForScreenChange(win.windowId, prevHash);
          continue;
        }

        if (nav.pageState === 'log_home' && nav.targets.writeLogTab.found) {
          const prevHash = capture.sha256;
          await clickTarget(win.windowId, nav.targets.writeLogTab, '写日志按钮');
          capture = await waitForScreenChange(win.windowId, prevHash);
          continue;
        }

        if (nav.targets.rd4Template.found) {
          const prevHash = capture.sha256;
          await clickTarget(win.windowId, nav.targets.rd4Template, '研发四组周报模板');
          capture = await waitForScreenChange(win.windowId, prevHash);
          continue;
        }

        if (nav.targets.writeLogTab.found) {
          const prevHash = capture.sha256;
          await clickTarget(win.windowId, nav.targets.writeLogTab, '写日志按钮');
          capture = await waitForScreenChange(win.windowId, prevHash);
          continue;
        }

        if (nav.targets.logNav.found) {
          const prevHash = capture.sha256;
          await clickTarget(win.windowId, nav.targets.logNav, '日志入口');
          capture = await waitForScreenChange(win.windowId, prevHash);
          continue;
        }

        throw new Error(
          `当前页面（${nav.pageState}）未找到「日志」「写日志」或「研发四组周报」入口，请先在钉钉打开「日志 → 写日志 → 研发四组周报」后重试`,
        );
      }
      throw new Error('多次跳转后仍未进入「研发四组周报」表单页，请手动打开表单后重试');
    });

    // 第 3 步：清除草稿，得到空模板（复用第 2 步坐标 + UIA 确认弹窗，本步 0 次额外看图）
    await runTimedStep('clear_draft', async () => {
      if (!clearDraftBtn.found) {
        // 右侧浮动栏无「清除草稿」（显示的是「导入上篇」），说明当前已是空模板，直接跳过
        setStep('clear_draft', {
          status: 'skipped',
          detail: '当前已是空模板（未显示「清除草稿」），直接开始填写',
        });
        return;
      }

      const beforeClickHash = capture.sha256;
      await clickTarget(win.windowId, clearDraftBtn, '清除草稿按钮');

      // 优先通过 UIA 树寻找确认弹窗里的「确定」按钮（不调看图模型）
      const startClearAt = Date.now();
      const deadline = startClearAt + uiaConfirmTimeoutMs;
      let confirmedViaUia = false;
      let retriedSlightlyHigher = false;
      while (Date.now() < deadline) {
        throwIfAborted(options.signal);
        const tUia = Date.now();
        const tree = await desktop.getUiaTree(win.windowId, {
          includeOwnedDialogs: true,
          maxNodes: 400,
        });
        actionMs += Date.now() - tUia;
        const confirmBtn = findConfirmUiaElement(tree.elements);
        if (confirmBtn) {
          assertClickTargetAllowed(confirmBtn.name);
          await actionTimed(() =>
            desktop.clickElement(win.windowId, confirmBtn.index, {
              expectedLabel: confirmBtn.name,
              expectedProcess,
              bringToFront: true,
            }),
          );
          confirmedViaUia = true;
          break;
        }
        // 若视觉返回点落在「清除草稿」文字下缘未触发弹窗，1.4s 后向上微调 16px 重击一次橡皮擦图标中心
        if (!retriedSlightlyHigher && clearDraftBtn.localPoint && Date.now() - startClearAt >= Math.min(1400, uiaConfirmTimeoutMs * 0.4)) {
          retriedSlightlyHigher = true;
          const retryY = Math.max(20, clearDraftBtn.localPoint.localY - 16);
          await actionTimed(() =>
            desktop.clickPoint(win.windowId, clearDraftBtn.localPoint!.localX, retryY, {
              bringToFront: true,
              expectedProcess,
              targetLabel: '清除草稿按钮',
            }),
          );
        }
        const w0 = Date.now();
        await sleep(pollIntervalMs, options.signal);
        waitMs += Date.now() - w0;
      }

      if (!confirmedViaUia) {
        await actionTimed(() =>
          desktop.pressKey(win.windowId, 'enter', { expectedProcess, delayMs: 120 }),
        );
      }

      capture = await waitForScreenChange(win.windowId, beforeClickHash, changeTimeoutMs);
      const w0 = Date.now();
      await sleep(550, options.signal);
      waitMs += Date.now() - w0;
      // 滚回顶部后适度下滚 -340，使空模板「添加」按钮居中偏上、下方留足 6 行展开空间（省去后续再下滚看图）
      await scrollOuterPage(1800, 2);
      await scrollOuterPage(-340, 1);
      capture = await captureTimed(win.windowId, false);
      setStep('clear_draft', {
        status: 'done',
        detail: confirmedViaUia
          ? '已通过 UIA 确认清除草稿，得到空模板（工作内容 0 行、项目耗时 0 行）'
          : '已清除旧草稿，得到空模板',
        thumbnailDataUrl: capture.dataUrl,
      });
    });

    // 第 4 步：从空模板校准精确行数 -> 门禁校验 -> 滚回序号 1 填写 -> 核对末行与项目耗时防溢出
    let tableState!: TableControlsLocateResult;
    await runTimedStep('fill_work_items', async () => {
      const neededRows = parsed!.workItems.length;
      tableState = await readTableState();
      // 清除草稿后的空模板同屏即露出「项目耗时（暂无数据）」，顺便记录前快照省 1 次看图
      const projectHoursBefore = tableState.projectHoursVisible ? tableState.projectHoursContentText : '';
      let hasProjectHoursBefore = tableState.projectHoursVisible;
      let actualRows = tableState.isEmptyTable ? 0 : tableState.maxRowNumber;
      let draggedToBottomAlready = false;

      // 空模板快路径：实测单行行高（加第 1 行与加第 2 行「添加」按钮纵坐标差，不写死像素）-> 第 1 批步进点满 6 行（表高固定）-> 第 2 批原地一次点完剩余差额 -> 拖表内滚动条到底只读一次行数
      if (tableState.isEmptyTable && neededRows >= 3 && desktop.batchClickPoints) {
        if (!tableState.targets.addRowBtn.found || !tableState.targets.addRowBtn.localPoint) {
          tableState = await ensureAddButtonVisibleBetweenTables(tableState);
        }
        // 0 -> 1 行：空表「暂无数据」占位框比单行高，先点一次生成第 1 行；若按钮偏低再下滚外层留足 6 行展开空间
        const addImgY0 = tableState.targets.addRowBtn.imagePoint?.y ?? 0;
        const prevHash0 = capture.sha256;
        await clickTarget(win.windowId, tableState.targets.addRowBtn, '工作内容添加按钮');
        const w0Add = Date.now();
        await sleep(180, options.signal);
        waitMs += Date.now() - w0Add;
        capture = await waitForScreenChange(win.windowId, prevHash0, 1500);
        if (addImgY0 > capture.imageHeight * 0.45) {
          await scrollOuterPage(-340, 1);
        }
        const stRow1 = await readTableState();

        if (
          !stRow1.isEmptyTable &&
          stRow1.maxRowNumber === 1 &&
          stRow1.targets.addRowBtn.found &&
          stRow1.targets.addRowBtn.localPoint
        ) {
          const addPt1 = stRow1.targets.addRowBtn.localPoint;
          const prevHash1 = capture.sha256;
          await clickTarget(win.windowId, stRow1.targets.addRowBtn, '工作内容添加按钮');
          const w1 = Date.now();
          await sleep(180, options.signal);
          waitMs += Date.now() - w1;
          capture = await waitForScreenChange(win.windowId, prevHash1, 1500);
          const stRow2 = await readTableState();

          if (
            !stRow2.isEmptyTable &&
            stRow2.maxRowNumber === 2 &&
            stRow2.targets.addRowBtn.found &&
            stRow2.targets.addRowBtn.localPoint
          ) {
            const addPt2 = stRow2.targets.addRowBtn.localPoint;
            const measuredRowHeight = Math.round(addPt2.localY - addPt1.localY);
            const lockRows = 7;
            const batch1Target = Math.min(neededRows, lockRows);
            const batch1Plan = computeSteppedAddClickPoints({
              currentRows: 2,
              targetRows: batch1Target,
              addBtnAtCurrent: addPt2,
              measuredRowHeight,
              maxScrollLockRows: lockRows,
              windowHeight: capture.windowHeight,
            });
            if (batch1Plan && batch1Plan.points.length > 0) {
              // 第 1 批：用实测行高算出前 7 行坐标，一次点完直到表高完全固定（2 -> min(neededRows, 7)）
              const prevHashB1 = capture.sha256;
              await actionTimed(() =>
                desktop.batchClickPoints!(win.windowId, batch1Plan.points, {
                  delayMs: 115,
                  expectedProcess,
                  targetLabel: '工作内容添加按钮',
                }),
              );
              const wB1 = Date.now();
              await sleep(220, options.signal);
              waitMs += Date.now() - wB1;
              capture = await waitForScreenChange(win.windowId, prevHashB1, 1500);

              if (neededRows > lockRows) {
                // 读一次锁定高度（满 7 行）后的精确「添加」按钮与表体矩形，再用第 2 批一次点完所有剩余差额（零偏差）
                const stLocked = await readTableState();
                const lockedAddPt = stLocked.targets.addRowBtn.localPoint;
                const remaining = Math.max(0, neededRows - Math.max(lockRows, stLocked.maxRowNumber));
                if (lockedAddPt && remaining > 0) {
                  const prevHashB2 = capture.sha256;
                  await actionTimed(() =>
                    desktop.batchClick(win.windowId, lockedAddPt.localX, lockedAddPt.localY, remaining, {
                      delayMs: 110,
                      expectedProcess,
                      targetLabel: '工作内容添加按钮',
                    }),
                  );
                  const wB2 = Date.now();
                  await sleep(240, options.signal);
                  waitMs += Date.now() - wB2;
                  capture = await waitForScreenChange(win.windowId, prevHashB2, 1500);
                }

                // 两批加行完成后表内仍在顶部（25 行滑块缩回顶部），用精确滚动条 X + 顶部滑块 Y 一把拖过轨底钉死在绝对末行
                if (desktop.drag && stLocked.tableLocalRect && stLocked.tableLocalRect.bottom - stLocked.tableLocalRect.top >= 220) {
                  const dragCoords = getTableScrollbarDragCoords(stLocked.tableLocalRect);
                  const thumbPt = stLocked.targets.scrollbarThumb?.found
                    ? stLocked.targets.scrollbarThumb.localPoint
                    : undefined;
                  const dragX = thumbPt ? thumbPt.localX : dragCoords.trackX;
                  const startY = thumbPt
                    ? Math.max(stLocked.tableLocalRect.top - 50, Math.min(dragCoords.topY, thumbPt.localY))
                    : dragCoords.topY;
                  const endY = Math.min(capture.windowHeight - 8, stLocked.tableLocalRect.bottom + 120);
                  const prevDragHash = capture.sha256;
                  await actionTimed(() =>
                    desktop.drag!(
                      win.windowId,
                      dragX,
                      startY,
                      dragX,
                      endY,
                      { steps: 12, durationMs: 200, expectedProcess },
                    ),
                  );
                  capture = await waitForScreenChange(win.windowId, prevDragHash, 1500, scrollSettleMs);
                  draggedToBottomAlready = true;
                }
              }
              tableState = await readTableState();
              actualRows = tableState.isEmptyTable ? 0 : tableState.maxRowNumber;
            } else {
              tableState = stRow2;
              actualRows = 2;
            }
          } else {
            tableState = stRow2;
            actualRows = stRow2.isEmptyTable ? 0 : stRow2.maxRowNumber;
          }
        } else {
          tableState = stRow1;
          actualRows = stRow1.isEmptyTable ? 0 : stRow1.maxRowNumber;
        }
      }

      // 循环补齐/删减行：每批动作后一律按画面真实序号复读（零推算）
      let prevAddAttemptRows = -1;
      for (let adjustRound = 0; adjustRound < 20; adjustRound++) {
        if (adjustRound > 0 || !tableState.isEmptyTable) {
          const measured = await readActualRowCountFromScreen(
            adjustRound === 0 ? tableState : undefined,
            neededRows,
            adjustRound === 0 && draggedToBottomAlready,
          );
          draggedToBottomAlready = false;
          actualRows = measured.actualRows;
          tableState = measured.state;
        }
        if (!hasProjectHoursBefore && tableState.projectHoursVisible) {
          hasProjectHoursBefore = true;
        }

        const plan = planRowAdjustment(actualRows, neededRows);
        if (plan.action === 'exact') {
          break;
        }

        if (plan.action === 'add') {
          if (prevAddAttemptRows === actualRows) {
            await scrollOuterPage(-260, 1);
            tableState = await readTableState();
          }
          prevAddAttemptRows = actualRows;
          const willBatchAdd = tableState.hasInternalScroll && actualRows >= 6 && plan.count > 1;
          tableState = await ensureAddButtonVisibleBetweenTables(tableState, willBatchAdd);
          const addPt = tableState.targets.addRowBtn.localPoint!;
          const prevHash = capture.sha256;
          // 空表前 1~5 行每次点「添加」按钮坐标会随表高下移；满 6 行真正进入表内滚动区后高度完全固定，一次性批量点击差额补齐
          const clicksNow = tableState.hasInternalScroll && actualRows >= 6 ? plan.count : 1;
          if (clicksNow === 1) {
            await clickTarget(win.windowId, tableState.targets.addRowBtn, '工作内容添加按钮');
          } else {
            await actionTimed(() =>
              desktop.batchClick(win.windowId, addPt.localX, addPt.localY, clicksNow, {
                delayMs: 120,
                expectedProcess,
                targetLabel: '工作内容添加按钮',
              }),
            );
          }
          const w0 = Date.now();
          await sleep(220, options.signal);
          waitMs += Date.now() - w0;
          capture = await waitForScreenChange(win.windowId, prevHash, 1500);
          continue;
        }

        // 行数超出时从末尾删到正好等于目标条数
        if (!tableState.targets.lastDeleteBtn.found || !tableState.targets.lastDeleteBtn.localPoint) {
          throw new Error(`工作内容表多出 ${plan.count} 行，但未能定位末行「删除」按钮`);
        }
        const prevHash = capture.sha256;
        const trimCount = actualRows > 7 && plan.count > 1 ? Math.min(plan.count, 4) : 1;
        if (trimCount === 1) {
          await clickTarget(win.windowId, tableState.targets.lastDeleteBtn, '末行删除按钮');
        } else {
          await actionTimed(() =>
            desktop.batchClick(
              win.windowId,
              tableState.targets.lastDeleteBtn.localPoint!.localX,
              tableState.targets.lastDeleteBtn.localPoint!.localY,
              trimCount,
              { delayMs: 140, expectedProcess, targetLabel: '末行删除按钮' },
            ),
          );
        }
        capture = await waitForScreenChange(win.windowId, prevHash, 1600);
      }

      if (actualRows !== neededRows) {
        const finalMeasured = await readActualRowCountFromScreen(undefined, neededRows);
        actualRows = finalMeasured.actualRows;
        tableState = finalMeasured.state;
      }

      // 填写前置硬门禁：实际行数必须等于待填条数，不等立刻报错停止
      assertExactRowCountBeforeFill(actualRows, neededRows);

      const beforePhText = hasProjectHoursBefore
        ? projectHoursBefore
        : await readProjectHoursSnapshot(tableState);

      // 表内滚回顶部，确认序号 1 的「工作内容」输入框在可视区内
      tableState = await scrollTableBackToRow1(tableState);
      if (
        tableState.minRowNumber !== 1 ||
        !tableState.targets.firstContentInput.found ||
        !tableState.targets.firstContentInput.localPoint
      ) {
        throw new Error('滚回表顶后仍未能定位序号 1 的「工作内容」输入框，已停止填写');
      }
      const startPt = tableState.targets.firstContentInput.localPoint;

      // 从序号 1 开始按 Tab 批量填入所有工作内容与进度 100
      const fillRes = await actionTimed(() =>
        desktop.batchFillRows(win.windowId, startPt.localX, startPt.localY, parsed!.workItems, {
          progressValue: '100',
          clipboardDelayMs: 40,
          pasteDelayMs: 130,
          tabDelayMs: 65,
          expectedProcess,
        }),
      );
      filledWorkItemCount = fillRes.filledCount;

      // 把末行「工作内容」多行输入框滚动回开头第 1 行，确保看图能清晰核对前 8 个字
      await actionTimed(() =>
        desktop.pressKey(win.windowId, 'tab', { modifiers: ['shift'], expectedProcess, delayMs: 60 }),
      );
      await actionTimed(() =>
        desktop.pressKey(win.windowId, 'home', { modifiers: ['cmdorctrl'], expectedProcess, delayMs: 60 }),
      );

      capture = await captureTimed(win.windowId, false);
      // 刚填完末行时画面通常已在表格最底部且同时露出下方「项目耗时」，1 次看图即可同时核对末行与防溢出
      tableState = await readTableState();
      let observedLastRow = tableState.maxRowNumber;
      if (!tableState.atScrollBottom || tableState.maxRowNumber < neededRows) {
        const afterFillMeasured = await readActualRowCountFromScreen(tableState, neededRows);
        observedLastRow = afterFillMeasured.actualRows;
        tableState = afterFillMeasured.state;
      }

      verifyLastWorkItemRow(
        observedLastRow,
        neededRows,
        tableState.lastRowContentPreview,
        parsed!.workItems[neededRows - 1] ?? '',
      );

      const projectHoursAfter = await readProjectHoursSnapshot(tableState);
      const overflowCheck = detectProjectHoursOverflow(
        beforePhText,
        projectHoursAfter,
        parsed!.workItems,
      );
      if (overflowCheck.overflow) {
        throw new Error(overflowCheck.reason ?? '检测到工作内容溢出到「项目耗时」表，已立即停止');
      }

      setStep('fill_work_items', {
        status: 'done',
        detail: `已精确校准 ${neededRows} 行、填入 ${filledWorkItemCount} 条（进度 100%）并通过末行与防溢出核对`,
        thumbnailDataUrl: capture.dataUrl,
      });
    });

    // 第 5 步：核对标题并填写「项目耗时」「下周工作简单说明」「总工时」（一次滚入同屏，仅 2 次看图）
    await runTimedStep('fill_bottom_fields', async () => {
      const hasAnyBottom =
        Boolean(parsed!.nextWeekSummary) ||
        Boolean(parsed!.totalHours) ||
        Boolean(parsed!.projectHoursText);

      if (!hasAnyBottom) {
        skippedBottomFields.push(...parsed!.missingBottomFields);
        setStep('fill_bottom_fields', {
          status: 'skipped',
          detail: '非研发四组模板（缺少下周说明/总工时/项目耗时），保持空模板默认',
        });
        return;
      }

      // 空模板下「项目耗时」「下周工作简单说明」「总工时」非常紧凑，适度下滚一屏让三者同时露出，避免过滚跳过项目耗时
      await scrollOuterPage(-420, 1);
      let bottom = await readBottomState();

      // 若需要填「项目耗时」且当前为空表，先点其「添加」生成第 1 行，再统一读一次三字段坐标
      if (parsed!.projectHoursText) {
        for (let i = 0; i < 3 && !bottom.headingsConfirmed.projectHours; i++) {
          const overshot = bottom.headingsConfirmed.nextWeek || bottom.headingsConfirmed.totalHours;
          await scrollOuterPage(overshot ? 460 : -460, 1);
          bottom = await readBottomState();
        }
        if (!bottom.headingsConfirmed.projectHours) {
          throw new Error('未能确认「项目耗时」标题与对应表格在视口内');
        }
        if (bottom.projectHoursEmpty && !bottom.targets.projectHoursAddBtn.found) {
          await scrollOuterPage(-360, 1);
          bottom = await readBottomState();
        }
        for (let addTry = 0; addTry < 2 && bottom.projectHoursEmpty && bottom.targets.projectHoursAddBtn.found; addTry++) {
          const hAdd = capture.sha256;
          await clickTarget(win.windowId, bottom.targets.projectHoursAddBtn, '项目耗时添加按钮');
          const wPh = Date.now();
          await sleep(280, options.signal);
          waitMs += Date.now() - wPh;
          capture = await waitForScreenChange(win.windowId, hAdd, 2200, scrollSettleMs);
          bottom = await readBottomState();
          if (bottom.projectHoursEmpty) {
            await scrollOuterPage(-220, 1);
            bottom = await readBottomState();
          }
        }
      }

      // 尽量从下往上填（先「总工时」、再「下周工作简单说明」、最后「项目耗时」），避免上方元素变化偏移下方坐标，省去重复看图
      let totalHoursDone = false;
      if (parsed!.totalHours && bottom.headingsConfirmed.totalHours && bottom.targets.totalHoursInput.found) {
        await clickTarget(win.windowId, bottom.targets.totalHoursInput, '总工时输入框');
        await actionTimed(() =>
          desktop.pressKey(win.windowId, 'a', { modifiers: ['cmdorctrl'], expectedProcess, delayMs: 50 }),
        );
        await actionTimed(() =>
          desktop.pressKey(win.windowId, 'backspace', { expectedProcess, delayMs: 40 }),
        );
        await actionTimed(() =>
          desktop.typeText(win.windowId, parsed!.totalHours!, { expectedProcess }),
        );
        filledBottomFields.push('总工时');
        totalHoursDone = true;
      }

      let nextWeekDone = false;
      if (parsed!.nextWeekSummary && bottom.headingsConfirmed.nextWeek && bottom.targets.nextWeekInput.found) {
        await clickTarget(win.windowId, bottom.targets.nextWeekInput, '下周工作简单说明输入框');
        await actionTimed(() =>
          desktop.pressKey(win.windowId, 'a', { modifiers: ['cmdorctrl'], expectedProcess, delayMs: 50 }),
        );
        await actionTimed(() =>
          desktop.pressKey(win.windowId, 'backspace', { expectedProcess, delayMs: 40 }),
        );
        await actionTimed(() =>
          desktop.pasteText(win.windowId, parsed!.nextWeekSummary!, { expectedProcess }),
        );
        filledBottomFields.push('下周工作简单说明');
        nextWeekDone = true;
      }

      // 填写「项目耗时」
      if (parsed!.projectHoursText) {
        if (!bottom.targets.projectHoursInput.found) {
          throw new Error('未能定位「项目耗时」输入框');
        }
        if (bottom.targets.projectHoursValueInput.found) {
          const { project, hours } = splitProjectHoursPair(parsed!.projectHoursText);
          await clickTarget(win.windowId, bottom.targets.projectHoursInput, '项目耗时项目列');
          await actionTimed(() =>
            desktop.pressKey(win.windowId, 'a', { modifiers: ['cmdorctrl'], expectedProcess, delayMs: 50 }),
          );
          await actionTimed(() =>
            desktop.pressKey(win.windowId, 'backspace', { expectedProcess, delayMs: 40 }),
          );
          await actionTimed(() => desktop.pasteText(win.windowId, project, { expectedProcess }));

          if (hours) {
            await clickTarget(
              win.windowId,
              bottom.targets.projectHoursValueInput,
              '项目耗时数值列',
            );
            await actionTimed(() =>
              desktop.pressKey(win.windowId, 'a', { modifiers: ['cmdorctrl'], expectedProcess, delayMs: 50 }),
            );
            await actionTimed(() =>
              desktop.pressKey(win.windowId, 'backspace', { expectedProcess, delayMs: 40 }),
            );
            await actionTimed(() => desktop.typeText(win.windowId, hours, { expectedProcess }));
          }
        } else {
          await clickTarget(win.windowId, bottom.targets.projectHoursInput, '项目耗时输入框');
          await actionTimed(() =>
            desktop.pressKey(win.windowId, 'a', { modifiers: ['cmdorctrl'], expectedProcess, delayMs: 50 }),
          );
          await actionTimed(() =>
            desktop.pressKey(win.windowId, 'backspace', { expectedProcess, delayMs: 40 }),
          );
          await actionTimed(() =>
            desktop.pasteText(win.windowId, parsed!.projectHoursText!, { expectedProcess }),
          );
        }
        filledBottomFields.unshift('项目耗时');
      } else {
        skippedBottomFields.push('项目耗时');
      }

      // 若小屏窗口导致「下周工作简单说明」或「总工时」首屏未露出，再向下滚动补填
      if (parsed!.nextWeekSummary && !nextWeekDone) {
        for (let i = 0; i < 4 && (!bottom.headingsConfirmed.nextWeek || !bottom.targets.nextWeekInput.found); i++) {
          await scrollOuterPage(-420, 1);
          bottom = await readBottomState();
        }
        if (!bottom.headingsConfirmed.nextWeek || !bottom.targets.nextWeekInput.found) {
          throw new Error('未能确认「下周工作简单说明」标题与输入框');
        }
        await clickTarget(win.windowId, bottom.targets.nextWeekInput, '下周工作简单说明输入框');
        await actionTimed(() =>
          desktop.pressKey(win.windowId, 'a', { modifiers: ['cmdorctrl'], expectedProcess, delayMs: 50 }),
        );
        await actionTimed(() =>
          desktop.pressKey(win.windowId, 'backspace', { expectedProcess, delayMs: 40 }),
        );
        await actionTimed(() =>
          desktop.pasteText(win.windowId, parsed!.nextWeekSummary!, { expectedProcess }),
        );
        filledBottomFields.push('下周工作简单说明');
      } else if (!parsed!.nextWeekSummary) {
        skippedBottomFields.push('下周工作简单说明');
      }

      if (parsed!.totalHours && !totalHoursDone) {
        capture = await captureTimed(win.windowId, false);
        bottom = await readBottomState();
        for (let i = 0; i < 4 && (!bottom.headingsConfirmed.totalHours || !bottom.targets.totalHoursInput.found); i++) {
          await scrollOuterPage(-420, 1);
          bottom = await readBottomState();
        }
        if (!bottom.headingsConfirmed.totalHours || !bottom.targets.totalHoursInput.found) {
          throw new Error('未能确认「总工时」标题与输入框');
        }
        await clickTarget(win.windowId, bottom.targets.totalHoursInput, '总工时输入框');
        await actionTimed(() =>
          desktop.pressKey(win.windowId, 'a', { modifiers: ['cmdorctrl'], expectedProcess, delayMs: 50 }),
        );
        await actionTimed(() =>
          desktop.pressKey(win.windowId, 'backspace', { expectedProcess, delayMs: 40 }),
        );
        await actionTimed(() =>
          desktop.typeText(win.windowId, parsed!.totalHours!, { expectedProcess }),
        );
        filledBottomFields.push('总工时');
      } else if (!parsed!.totalHours) {
        skippedBottomFields.push('总工时');
      }

      capture = await captureTimed(win.windowId, false);
      setStep('fill_bottom_fields', {
        status: 'done',
        detail: `已填写：${filledBottomFields.join('、')}`,
        thumbnailDataUrl: capture.dataUrl,
      });
    });

    // 第 6 步：截取最终草稿状态图（严禁点击提交）
    await runTimedStep('verify_draft', async () => {
      capture = await captureTimed(win.windowId, false);
      finalScreenshotDataUrl = capture.dataUrl;
      setStep('verify_draft', {
        status: 'done',
        detail: '已停留在草稿状态，未点击提交，请核对后手动提交',
        thumbnailDataUrl: capture.dataUrl,
      });
    });

    return {
      ok: true,
      parsed,
      filledWorkItemCount,
      filledBottomFields,
      skippedBottomFields,
      visionProviderName,
      visionModel,
      finalScreenshotDataUrl,
      timings: buildTimings(),
    };
  } catch (err) {
    const isAbort = err instanceof AbortedError || (err instanceof Error && err.name === 'AbortError');
    const message = err instanceof Error ? err.message : String(err);
    const failedStepObj = steps.find((s) => s.id === currentStepId);
    return {
      ok: false,
      aborted: isAbort,
      failedStep: failedStepObj?.title ?? currentStepId,
      error: isAbort ? '已按你的要求停止自动填写，请手动检查钉钉草稿' : `${message}（请手动完成剩余部分）`,
      parsed,
      filledWorkItemCount,
      filledBottomFields,
      skippedBottomFields,
      visionProviderName,
      visionModel,
      finalScreenshotDataUrl,
      timings: buildTimings(),
    };
  }
}
