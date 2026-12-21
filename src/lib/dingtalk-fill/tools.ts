// 钉钉桌面 Agent 工具目录与执行器（对标 DeftHand AgentScreenToolCatalog + AgentGestureToolCatalog）
// 兼顾通用自主控制（UIA+OCR 融合编号 + SoM 视觉兜底）与高速批处理（batch_fill_work_items）。

import type { DesktopAutomationClient, DesktopWindowInfo } from '../computer.ts';
import type { AgentToolDefinition } from '../provider-protocol.ts';
import { normalizedPointToWindowLocal } from './coords.ts';
import type { ParsedDingTalkReport } from './parser.ts';
import {
  buildWindowObservation,
  fuseObservedElements,
  ObservationStore,
  QUALITY_VISION_THRESHOLD,
  uiaElementsToObservedRaw,
  type WindowObservation,
} from './perception.ts';
import { assertClickTargetAllowed } from './safety.ts';

export const DINGTALK_AGENT_TOOLS: AgentToolDefinition[] = [
  {
    name: 'observe_window',
    description:
      '观察当前钉钉窗口并生成最新 observation_id 与融合元素表（原生 UIA 节点 + 系统离线 OCR 文字块，按阅读顺序 1..N 编号）。' +
      '默认不附截图以节省耗时；当元素表信息不足、需要看图标（如右侧悬浮条橡皮擦）、滚动条位置或表格空间布局时，传 include_screenshot=true 获取带红框编号的 SoM 标注图。' +
      '所有按 index 的操作必须携带同一次最新 observation_id。',
    parameters: {
      type: 'object',
      properties: {
        include_screenshot: {
          type: 'boolean',
          description: '是否附带红框编号（Set-of-Mark）截图，默认 false。',
        },
        query: {
          type: 'string',
          description: '可选：按关键词筛选返回的元素（例如 "添加"、"清除"、"总工时"）。',
        },
        max_nodes: {
          type: 'integer',
          description: '最多返回的元素数量（30~140，默认 90）。',
        },
      },
    },
  },
  {
    name: 'click_element',
    description:
      '按 observe_window 返回的元素编号 index 点击目标控件。严禁点击带 [禁止点击-严禁提交] 标记的元素。',
    parameters: {
      type: 'object',
      properties: {
        observation_id: { type: 'string', description: '同一次最新 observe_window 返回的 observation_id。' },
        index: { type: 'integer', description: '元素编号（1..N）。' },
        click_count: { type: 'integer', description: '点击次数（1 单击 / 2 双击，默认 1）。' },
      },
      required: ['observation_id', 'index'],
    },
  },
  {
    name: 'click_normalized',
    description:
      '仅在元素表中没有对应编号时使用（如无文字图标、空白表格输入框内部）。使用 0..999 归一化窗口坐标，左上角 (0,0)、右下角 (999,999)。',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: '水平归一化坐标（0..999）。' },
        y: { type: 'number', description: '垂直归一化坐标（0..999）。' },
        reason: { type: 'string', description: '点击目标名称说明（严禁包含提交/发送）。' },
        click_count: { type: 'integer', description: '点击次数，默认 1。' },
      },
      required: ['x', 'y', 'reason'],
    },
  },
  {
    name: 'input_text',
    description:
      '向指定输入框写入文本：先点击聚焦，默认全选清空再填入（中文/长文本走剪贴板粘贴，短数字/英文走键盘输入）。适用于「项目耗时」「下周工作简单说明」「总工时」或单行补录。',
    parameters: {
      type: 'object',
      properties: {
        observation_id: { type: 'string', description: '最新 observation_id。' },
        index: { type: 'integer', description: '输入框元素编号（若输入框无独立节点，可传入其占位符如「请输入」的 OCR 编号）。' },
        text: { type: 'string', description: '要填入的完整文本。' },
        clear_first: { type: 'boolean', description: '写入前是否全选清空原有内容，默认 true。' },
      },
      required: ['observation_id', 'index', 'text'],
    },
  },
  {
    name: 'press_key',
    description: '向钉钉窗口发送按键或快捷键（如 enter、tab、escape、backspace、home、a/c/v 配合 cmdorctrl/shift）。',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: '按键名（enter/tab/escape/backspace/delete/home/end/up/down/left/right/a/c/v 等）。' },
        modifiers: {
          type: 'array',
          items: { type: 'string' },
          description: '可选修饰键：cmdorctrl、shift、alt。',
        },
      },
      required: ['key'],
    },
  },
  {
    name: 'scroll_window',
    description:
      '在窗口或表格内部滚动滚轮。滚「工作内容情况」表内部时，请传表内某行序号元素的 target_index（避免滚到外层页面）；滚外层整页时可不传 target_index（默认在窗口右侧空白处 x=880, y=500 滚）。',
    parameters: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['up', 'down'], description: '滚动方向：down 向下查看下方内容，up 向上返回顶部。' },
        amount: { type: 'string', enum: ['small', 'medium', 'page'], description: '滚动幅度，默认 medium。' },
        observation_id: { type: 'string', description: '传 target_index 时必填最新 observation_id。' },
        target_index: { type: 'integer', description: '可选：把光标定位到该元素中心后再滚轮（用于表内滚动）。' },
        x: { type: 'number', description: '可选：自定义滚轮位置归一化 X（0..999）。' },
        y: { type: 'number', description: '可选：自定义滚轮位置归一化 Y（0..999）。' },
      },
      required: ['direction'],
    },
  },
  {
    name: 'drag_normalized',
    description: '在窗口内按 0..999 归一化坐标执行鼠标拖拽（例如拖动表格右侧垂直滚动条滑块直达底部或顶部）。',
    parameters: {
      type: 'object',
      properties: {
        start_x: { type: 'number', description: '起点 X（0..999）。' },
        start_y: { type: 'number', description: '起点 Y（0..999）。' },
        end_x: { type: 'number', description: '终点 X（0..999）。' },
        end_y: { type: 'number', description: '终点 Y（0..999）。' },
      },
      required: ['start_x', 'start_y', 'end_x', 'end_y'],
    },
  },
  {
    name: 'batch_click_element',
    description:
      '连续点击同一个固定位置的元素多次（最多 30 次）。适合连续点击第 1 行「删除」清空旧行，或表高已锁定时连点按钮。',
    parameters: {
      type: 'object',
      properties: {
        observation_id: { type: 'string', description: '最新 observation_id。' },
        index: { type: 'integer', description: '目标按钮元素编号。' },
        count: { type: 'integer', description: '连续点击次数（1..30）。' },
        delay_ms: { type: 'integer', description: '每次点击间隔毫秒（默认 120）。' },
      },
      required: ['observation_id', 'index', 'count'],
    },
  },
  {
    name: 'smart_add_rows',
    description:
      '智能高速加行工具（强烈推荐用于给「工作内容情况」表加多行！）：自动跟踪会下移的「添加」按钮坐标，待表高固定后自动连点补齐剩余全部行数。一次调用即可从 0 行或少量行精准加出目标行数，无需逐行循环。',
    parameters: {
      type: 'object',
      properties: {
        observation_id: { type: 'string', description: '最新 observation_id。' },
        add_button_index: { type: 'integer', description: '「工作内容情况」表下方「添加」按钮的元素编号（切勿选下方「项目耗时」的添加按钮）。' },
        count: { type: 'integer', description: '总共需要点击「添加」增加的行数（1..40）。' },
      },
      required: ['observation_id', 'add_button_index', 'count'],
    },
  },
  {
    name: 'batch_fill_work_items',
    description:
      '高速批填工具：把本次周报已解析好的全部工作内容条目，从第 1 行的「工作内容」输入框开始，通过剪贴板+Tab 一次性依次填入并填写进度（默认 100）。' +
      '调用前必须确认表格当前实际行数等于本周周报条数且第 1 行输入框可见。优先传 start_index（第 1 行工作内容输入框或「请输入」占位符的编号），若无编号可传归一化坐标 start_x, start_y。',
    parameters: {
      type: 'object',
      properties: {
        observation_id: { type: 'string', description: '最新 observation_id。' },
        start_index: { type: 'integer', description: '序号 1 行的「工作内容」输入框元素编号。' },
        start_x: { type: 'number', description: '备用：序号 1 行输入框归一化 X（0..999）。' },
        start_y: { type: 'number', description: '备用：序号 1 行输入框归一化 Y（0..999）。' },
        progress_value: { type: 'string', description: '每条默认进度数值，默认 "100"。' },
      },
      required: ['observation_id'],
    },
  },
  {
    name: 'finish_draft',
    description:
      '当所有工作内容及底部字段（若有）都已填入并核对无误、且未点击提交按钮时调用，结束任务并保留草稿状态。',
    parameters: {
      type: 'object',
      properties: {
        filled_work_item_count: { type: 'integer', description: '实际已填入的工作内容条数。' },
        filled_bottom_fields: {
          type: 'array',
          items: { type: 'string' },
          description: '实际已填入的底部字段名列表，例如 ["项目耗时", "下周工作简单说明", "总工时"]。',
        },
        summary: { type: 'string', description: '简短完成说明。' },
      },
      required: ['filled_work_item_count', 'summary'],
    },
  },
  {
    name: 'abort_task',
    description: '当确实无法继续完成（如未登录、找不到表单入口、权限不足等）时调用，说明受阻环节。',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: '受阻原因与建议用户手动处理的说明。' },
      },
      required: ['reason'],
    },
  },
];

export interface ToolExecutionContext {
  desktop: DesktopAutomationClient;
  win: DesktopWindowInfo;
  parsed: ParsedDingTalkReport;
  observations: ObservationStore;
  expectedProcess: string;
  visionAvailable: boolean;
  signal?: AbortSignal;
  recordTiming: (bucket: 'screenshotMs' | 'actionMs' | 'waitMs', deltaMs: number) => void;
  onMilestone?: (milestone: {
    phase: 'navigate_form' | 'clear_draft' | 'fill_work_items' | 'fill_bottom_fields' | 'verify_draft';
    detail?: string;
    thumbnailDataUrl?: string;
  }) => void;
}

export interface ToolExecutionOutcome {
  ok: boolean;
  payload: Record<string, unknown>;
  images?: string[];
  terminal?: {
    kind: 'finish' | 'abort';
    filledWorkItemCount?: number;
    filledBottomFields?: string[];
    summary?: string;
    reason?: string;
    finalScreenshotDataUrl?: string;
  };
  mutatedUi?: boolean;
  actionKey?: string;
}

export interface ToolRuntimeTracker {
  batchFilledCount: number;
  individualInputCount: number;
  filledBottomHints: Set<string>;
  clearDraftAttempted: boolean;
  finishVerifyRejects: number;
  lastScreenshotDataUrl?: string;
}

function asInt(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function asNum(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function isSimpleAscii(text: string): boolean {
  return text.length <= 16 && /^[\x20-\x7E]+$/.test(text);
}

// 执行一次窗口融合观察（自动兼容 observeWindow 与旧版降级模式）
export async function performWindowObserve(
  ctx: ToolExecutionContext,
  options: {
    includeScreenshot?: boolean;
    query?: string;
    maxNodes?: number;
    bringToFront?: boolean;
    autoScreenshotIfLowQuality?: boolean;
  } = {},
): Promise<WindowObservation> {
  const t0 = Date.now();
  const maxNodes = Math.max(30, Math.min(180, options.maxNodes ?? 150));
  const wantImage = Boolean(options.includeScreenshot) && ctx.visionAvailable;

  if (ctx.desktop.observeWindow) {
    let raw = await ctx.desktop.observeWindow(ctx.win.windowId, {
      includeUia: true,
      includeOcr: true,
      includeScreenshot: wantImage,
      annotate: true,
      maxNodes,
      maxEdge: 1280,
      jpegQuality: 72,
      bringToFront: options.bringToFront ?? false,
      query: options.query,
    });
    let obs = buildWindowObservation(raw, ctx.observations.nextId());

    // DeftHand RecognitionMode.AUTO：如果默认没请求截图但节点+OCR 质量过低且模型支持视觉，自动补一张 SoM 截图
    if (
      !wantImage &&
      options.autoScreenshotIfLowQuality !== false &&
      ctx.visionAvailable &&
      !options.query &&
      (obs.elements.length === 0 || obs.qualityScore < QUALITY_VISION_THRESHOLD)
    ) {
      raw = await ctx.desktop.observeWindow(ctx.win.windowId, {
        includeUia: true,
        includeOcr: true,
        includeScreenshot: true,
        annotate: true,
        maxNodes,
        maxEdge: 1280,
        jpegQuality: 72,
        bringToFront: false,
      });
      obs = buildWindowObservation(raw, ctx.observations.nextId());
    }
    ctx.recordTiming('screenshotMs', Date.now() - t0);
    return ctx.observations.record(obs);
  }

  // 降级分支：若客户端未实现 observeWindow，组合 getUiaTree + captureWindow
  const uia = await ctx.desktop.getUiaTree(ctx.win.windowId, {
    query: options.query,
    maxNodes: maxNodes * 2,
    includeOwnedDialogs: true,
  });
  const mappedUia = uiaElementsToObservedRaw(uia.elements, {
    left: ctx.win.left,
    top: ctx.win.top,
    width: ctx.win.width,
    height: ctx.win.height,
  });
  const fused = fuseObservedElements(mappedUia, [], ctx.win.width, ctx.win.height, maxNodes);
  let screenshot = null;
  if (wantImage || (ctx.visionAvailable && fused.length < 4)) {
    const cap = await ctx.desktop.captureWindow(ctx.win.windowId, {
      bringToFront: options.bringToFront ?? false,
      maxEdge: 1280,
      jpegQuality: 75,
    });
    screenshot = {
      imageWidth: cap.imageWidth,
      imageHeight: cap.imageHeight,
      pixelToWindowScaleX: cap.pixelToWindowScaleX,
      pixelToWindowScaleY: cap.pixelToWindowScaleY,
      format: cap.format,
      annotated: false,
      sha256: cap.sha256,
      dataUrl: cap.dataUrl,
    };
  }
  ctx.recordTiming('screenshotMs', Date.now() - t0);
  const obs = buildWindowObservation(
    {
      windowId: ctx.win.windowId,
      pid: ctx.win.pid,
      processName: ctx.win.processName,
      title: ctx.win.title,
      windowLeft: ctx.win.left,
      windowTop: ctx.win.top,
      windowWidth: ctx.win.width,
      windowHeight: ctx.win.height,
      dpi: ctx.win.dpi,
      dpiScale: ctx.win.dpiScale,
      ocrAvailable: false,
      uiaCount: mappedUia.length,
      ocrCount: 0,
      elements: fused,
      screenshot,
    },
    ctx.observations.nextId(),
  );
  return ctx.observations.record(obs);
}

// 生成人类可读的工具调用动作摘要，供桌面 UI 实时展示每一步在干嘛
export function describeDesktopToolCall(
  toolName: string,
  args: Record<string, unknown>,
  observations: ObservationStore,
): string {
  const resolveLabel = (idxVal: unknown) => {
    const idx = asInt(idxVal, -1);
    const el = observations.latest()?.elements.find((e) => e.index === idx);
    const lbl = el?.label?.trim();
    return lbl ? `「${lbl.slice(0, 16)}」` : `#${idx}`;
  };
  switch (toolName) {
    case 'observe_window':
      return args.include_screenshot ? '看带红框标注图观察界面' : '刷新 UIA+OCR 元素表';
    case 'click_element':
      return `点击 ${resolveLabel(args.index)}`;
    case 'click_normalized':
      return `点击「${String(args.reason ?? '目标位置').slice(0, 16)}」`;
    case 'input_text':
      return `填写 ${resolveLabel(args.index)}（${String(args.text ?? '').length} 字）`;
    case 'press_key':
      return `按键 ${String(args.key ?? '')}`;
    case 'scroll_window':
      return args.direction === 'up' ? '向上滚动界面' : '向下滚动界面';
    case 'drag_normalized':
      return '拖拽表格滚动条';
    case 'batch_click_element':
      return `连点 ${resolveLabel(args.index)} × ${asInt(args.count, 1)}`;
    case 'smart_add_rows':
      return `智能加行 ${asInt(args.count, 1)} 行`;
    case 'batch_fill_work_items':
      return '高速批填全部工作内容';
    case 'finish_draft':
      return '验收草稿并完成';
    case 'abort_task':
      return `中止：${String(args.reason ?? '').slice(0, 24)}`;
    default:
      return toolName;
  }
}

export async function executeDesktopTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
  tracker: ToolRuntimeTracker,
): Promise<ToolExecutionOutcome> {
  if (args._parseError === 'invalid_json') {
    return {
      ok: false,
      payload: {
        error_code: 'INVALID_ARGUMENTS',
        message: '工具参数不是合法 JSON，请修正参数格式后重试。',
      },
    };
  }

  try {
    switch (toolName) {
      case 'observe_window': {
        const includeScreenshot = Boolean(args.include_screenshot);
        const query = typeof args.query === 'string' && args.query.trim() ? args.query.trim() : undefined;
        const maxNodes = args.max_nodes !== undefined ? asInt(args.max_nodes, 90) : 90;
        const obs = await performWindowObserve(ctx, {
          includeScreenshot,
          query,
          maxNodes,
          autoScreenshotIfLowQuality: true,
        });
        if (obs.screenshot?.dataUrl) {
          tracker.lastScreenshotDataUrl = obs.screenshot.dataUrl;
        }
        // 自动推断里程碑：看到表单内容说明已完成导航
        if (obs.elements.some((e) => /工作内容情况|研发四组周报|下周工作|总工时/.test(e.label))) {
          ctx.onMilestone?.({
            phase: 'navigate_form',
            detail: '已定位到周报表单界面',
            thumbnailDataUrl: obs.screenshot?.dataUrl,
          });
        }
        return {
          ok: true,
          images: obs.screenshot?.dataUrl ? [obs.screenshot.dataUrl] : undefined,
          payload: {
            observation_id: obs.observationId,
            window_title: obs.windowTitle,
            window_size: { width: obs.windowWidth, height: obs.windowHeight },
            ocr_available: obs.ocrAvailable,
            uia_count: obs.uiaCount,
            ocr_count: obs.ocrCount,
            element_count: obs.elements.length,
            quality_score: obs.qualityScore,
            screenshot_attached: Boolean(obs.screenshot),
            screenshot_annotated: Boolean(obs.screenshot?.annotated),
            screenshot_note: obs.screenshot
              ? '已附带红框编号（SoM）标注图，红框编号与下方 elements 编号一一对应；若需裸坐标兜底请用 0..999 归一化坐标。'
              : ctx.visionAvailable
                ? '未附截图（纯 UIA+OCR 元素表模式）；如需识别无字图标或确认空间布局可传 include_screenshot=true。'
                : '当前为纯文本模型模式，仅返回 UIA+OCR 融合元素表。',
            elements_table: obs.elementTable,
          },
        };
      }

      case 'click_element': {
        const obsId = String(args.observation_id ?? '');
        const idx = asInt(args.index, -1);
        const clickCount = Math.max(1, Math.min(2, asInt(args.click_count, 1)));
        const resolved = ctx.observations.resolveElement(obsId, idx);
        if (!resolved.ok) {
          return { ok: false, payload: { error_code: resolved.code, message: resolved.message } };
        }
        const { element } = resolved;
        const label = element.label || element.controlType || `元素#${idx}`;
        assertClickTargetAllowed(label);

        const t0 = Date.now();
        let usedPath = 'coordinate';
        if (element.source === 'uia' && element.uiaIndex !== null && clickCount === 1) {
          try {
            const res = await ctx.desktop.clickElement(ctx.win.windowId, element.uiaIndex, {
              expectedLabel: label,
              expectedProcess: ctx.expectedProcess,
              bringToFront: true,
            });
            usedPath = res.path || 'uia';
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (/forbidden_action|window_not_focused/i.test(msg)) throw err;
            await ctx.desktop.clickPoint(ctx.win.windowId, element.center.localX, element.center.localY, {
              bringToFront: true,
              expectedProcess: ctx.expectedProcess,
              clickCount,
              targetLabel: label,
            });
            usedPath = 'coordinate_fallback';
          }
        } else {
          await ctx.desktop.clickPoint(ctx.win.windowId, element.center.localX, element.center.localY, {
            bringToFront: true,
            expectedProcess: ctx.expectedProcess,
            clickCount,
            targetLabel: label,
          });
        }
        ctx.recordTiming('actionMs', Date.now() - t0);

        if (/清除草稿|确定|确认/.test(label)) {
          tracker.clearDraftAttempted = true;
          ctx.onMilestone?.({ phase: 'clear_draft', detail: `已点击「${label}」` });
        }
        return {
          ok: true,
          mutatedUi: true,
          actionKey: `click_element:${idx}:${label.slice(0, 16)}`,
          payload: {
            clicked: true,
            index: idx,
            label,
            source: element.source,
            path: usedPath,
            note: '界面可能已变化，后续如需按编号操作请重新调用 observe_window。',
          },
        };
      }

      case 'click_normalized': {
        const x = asNum(args.x);
        const y = asNum(args.y);
        const reason = String(args.reason ?? '').trim() || '归一化坐标点击';
        const clickCount = Math.max(1, Math.min(2, asInt(args.click_count, 1)));
        if (x === null || y === null) {
          return { ok: false, payload: { error_code: 'INVALID_ARGUMENTS', message: '缺少有效的 x / y 坐标。' } };
        }
        assertClickTargetAllowed(reason);
        const latest = ctx.observations.latest();
        const winSize = latest
          ? { windowWidth: latest.windowWidth, windowHeight: latest.windowHeight }
          : { windowWidth: ctx.win.width, windowHeight: ctx.win.height };
        const local = normalizedPointToWindowLocal({ x, y }, winSize);
        const t0 = Date.now();
        await ctx.desktop.clickPoint(ctx.win.windowId, local.localX, local.localY, {
          bringToFront: true,
          expectedProcess: ctx.expectedProcess,
          clickCount,
          targetLabel: reason,
        });
        ctx.recordTiming('actionMs', Date.now() - t0);
        if (/清除草稿/.test(reason)) {
          tracker.clearDraftAttempted = true;
          ctx.onMilestone?.({ phase: 'clear_draft', detail: `已点击「${reason}」` });
        }
        return {
          ok: true,
          mutatedUi: true,
          actionKey: `click_norm:${Math.round(x)},${Math.round(y)}`,
          payload: { clicked: true, localX: local.localX, localY: local.localY, reason },
        };
      }

      case 'input_text': {
        const obsId = String(args.observation_id ?? '');
        const idx = asInt(args.index, -1);
        const text = typeof args.text === 'string' ? args.text : String(args.text ?? '');
        const clearFirst = args.clear_first !== false;
        const resolved = ctx.observations.resolveElement(obsId, idx);
        if (!resolved.ok) {
          return { ok: false, payload: { error_code: resolved.code, message: resolved.message } };
        }
        const { element } = resolved;
        const label = element.label || '输入框';
        assertClickTargetAllowed(label);

        const t0 = Date.now();
        await ctx.desktop.clickPoint(ctx.win.windowId, element.center.localX, element.center.localY, {
          bringToFront: true,
          expectedProcess: ctx.expectedProcess,
          targetLabel: label,
        });
        if (clearFirst) {
          await ctx.desktop.pressKey(ctx.win.windowId, 'a', {
            modifiers: ['cmdorctrl'],
            expectedProcess: ctx.expectedProcess,
            delayMs: 40,
          });
          await ctx.desktop.pressKey(ctx.win.windowId, 'backspace', {
            expectedProcess: ctx.expectedProcess,
            delayMs: 35,
          });
        }
        if (text.length > 0) {
          if (isSimpleAscii(text)) {
            await ctx.desktop.typeText(ctx.win.windowId, text, {
              expectedProcess: ctx.expectedProcess,
              delayMs: 40,
            });
          } else {
            await ctx.desktop.pasteText(ctx.win.windowId, text, {
              expectedProcess: ctx.expectedProcess,
            });
          }
        }
        ctx.recordTiming('actionMs', Date.now() - t0);
        tracker.individualInputCount += 1;

        if (ctx.parsed.totalHours && text.trim() === ctx.parsed.totalHours.trim()) {
          tracker.filledBottomHints.add('总工时');
          ctx.onMilestone?.({ phase: 'fill_bottom_fields', detail: '已填写总工时' });
        } else if (ctx.parsed.nextWeekSummary && text.includes(ctx.parsed.nextWeekSummary.slice(0, 8))) {
          tracker.filledBottomHints.add('下周工作简单说明');
          ctx.onMilestone?.({ phase: 'fill_bottom_fields', detail: '已填写下周工作简单说明' });
        } else if (ctx.parsed.projectHoursText) {
          const head = ctx.parsed.projectHoursText.slice(0, 6);
          if (head && text.includes(head)) {
            tracker.filledBottomHints.add('项目耗时');
            ctx.onMilestone?.({ phase: 'fill_bottom_fields', detail: '已填写项目耗时' });
          }
        }

        return {
          ok: true,
          mutatedUi: true,
          actionKey: `input:${idx}:${text.slice(0, 12)}`,
          payload: {
            ok: true,
            index: idx,
            length: text.length,
            method: isSimpleAscii(text) ? 'type' : 'clipboard_paste',
          },
        };
      }

      case 'press_key': {
        const key = String(args.key ?? '').trim();
        if (!key) {
          return { ok: false, payload: { error_code: 'INVALID_ARGUMENTS', message: '缺少 key 参数。' } };
        }
        const modifiers = Array.isArray(args.modifiers)
          ? args.modifiers.map((m) => String(m))
          : undefined;
        const t0 = Date.now();
        await ctx.desktop.pressKey(ctx.win.windowId, key, {
          modifiers,
          expectedProcess: ctx.expectedProcess,
          delayMs: 60,
        });
        ctx.recordTiming('actionMs', Date.now() - t0);
        return {
          ok: true,
          mutatedUi: true,
          actionKey: `key:${(modifiers ?? []).join('+')}+${key}`,
          payload: { pressed: key, modifiers: modifiers ?? [] },
        };
      }

      case 'scroll_window': {
        const direction = args.direction === 'up' ? 'up' : 'down';
        const amount = args.amount === 'small' || args.amount === 'page' ? args.amount : 'medium';
        const deltaMag = amount === 'small' ? 280 : amount === 'page' ? 960 : 520;
        const deltaY = direction === 'up' ? deltaMag : -deltaMag;

        const latest = ctx.observations.latest();
        const winSize = latest
          ? { windowWidth: latest.windowWidth, windowHeight: latest.windowHeight }
          : { windowWidth: ctx.win.width, windowHeight: ctx.win.height };

        let localX = Math.round(winSize.windowWidth * 0.88);
        let localY = Math.round(winSize.windowHeight * 0.5);

        if (args.target_index !== undefined && args.target_index !== null) {
          const obsId = String(args.observation_id ?? '');
          const resolved = ctx.observations.resolveElement(obsId, asInt(args.target_index, -1));
          if (!resolved.ok) {
            return { ok: false, payload: { error_code: resolved.code, message: resolved.message } };
          }
          localX = resolved.element.center.localX;
          localY = resolved.element.center.localY;
        } else if (asNum(args.x) !== null && asNum(args.y) !== null) {
          const pt = normalizedPointToWindowLocal({ x: asNum(args.x)!, y: asNum(args.y)! }, winSize);
          localX = pt.localX;
          localY = pt.localY;
        }

        const t0 = Date.now();
        await ctx.desktop.scroll(ctx.win.windowId, localX, localY, deltaY, {
          bringToFront: true,
          expectedProcess: ctx.expectedProcess,
        });
        ctx.recordTiming('actionMs', Date.now() - t0);
        return {
          ok: true,
          mutatedUi: true,
          actionKey: `scroll:${direction}:${amount}:${localX},${localY}`,
          payload: { scrolled: direction, amount, localX, localY, deltaY },
        };
      }

      case 'drag_normalized': {
        if (!ctx.desktop.drag) {
          return {
            ok: false,
            payload: { error_code: 'UNSUPPORTED', message: '当前客户端不支持 drag，请改用 scroll_window。' },
          };
        }
        const sx = asNum(args.start_x);
        const sy = asNum(args.start_y);
        const ex = asNum(args.end_x);
        const ey = asNum(args.end_y);
        if (sx === null || sy === null || ex === null || ey === null) {
          return { ok: false, payload: { error_code: 'INVALID_ARGUMENTS', message: '缺少拖拽起止归一化坐标。' } };
        }
        const latest = ctx.observations.latest();
        const winSize = latest
          ? { windowWidth: latest.windowWidth, windowHeight: latest.windowHeight }
          : { windowWidth: ctx.win.width, windowHeight: ctx.win.height };
        const p0 = normalizedPointToWindowLocal({ x: sx, y: sy }, winSize);
        const p1 = normalizedPointToWindowLocal({ x: ex, y: ey }, winSize);
        const t0 = Date.now();
        await ctx.desktop.drag(ctx.win.windowId, p0.localX, p0.localY, p1.localX, p1.localY, {
          steps: 12,
          durationMs: 200,
          expectedProcess: ctx.expectedProcess,
        });
        ctx.recordTiming('actionMs', Date.now() - t0);
        return {
          ok: true,
          mutatedUi: true,
          actionKey: `drag:${Math.round(sx)},${Math.round(sy)}->${Math.round(ex)},${Math.round(ey)}`,
          payload: { dragged: true, from: p0, to: p1 },
        };
      }

      case 'batch_click_element': {
        const obsId = String(args.observation_id ?? '');
        const idx = asInt(args.index, -1);
        const count = Math.max(1, Math.min(30, asInt(args.count, 1)));
        const delayMs = Math.max(80, Math.min(400, asInt(args.delay_ms, 120)));
        const resolved = ctx.observations.resolveElement(obsId, idx);
        if (!resolved.ok) {
          return { ok: false, payload: { error_code: resolved.code, message: resolved.message } };
        }
        const label = resolved.element.label || `元素#${idx}`;
        assertClickTargetAllowed(label);
        const t0 = Date.now();
        const res = await ctx.desktop.batchClick(
          ctx.win.windowId,
          resolved.element.center.localX,
          resolved.element.center.localY,
          count,
          { delayMs, expectedProcess: ctx.expectedProcess, targetLabel: label },
        );
        ctx.recordTiming('actionMs', Date.now() - t0);
        return {
          ok: true,
          mutatedUi: true,
          actionKey: `batch_click:${idx}:${count}`,
          payload: { clicked: res.clicked, label },
        };
      }

      case 'smart_add_rows': {
        const obsId = String(args.observation_id ?? '');
        const idx = asInt(args.add_button_index, -1);
        const count = Math.max(1, Math.min(40, asInt(args.count, 1)));
        const resolved = ctx.observations.resolveElement(obsId, idx);
        if (!resolved.ok) {
          return { ok: false, payload: { error_code: resolved.code, message: resolved.message } };
        }
        const label = resolved.element.label || '添加';
        assertClickTargetAllowed(label);

        let curX = resolved.element.center.localX;
        let curY = resolved.element.center.localY;
        let clicked = 0;
        let locked = false;

        ctx.onMilestone?.({
          phase: 'fill_work_items',
          detail: `智能加行：目标增加 ${count} 行`,
        });

        // 逐行跟踪「添加」按钮下移（最多跟踪前 6 次），一旦连续两次 Y 坐标锁定不变，直接 batchClick 点完剩余全部次数
        for (let step = 0; step < count; step++) {
          const remaining = count - clicked;
          if (locked && remaining > 1) {
            const tBatch = Date.now();
            const res = await ctx.desktop.batchClick(ctx.win.windowId, curX, curY, remaining, {
              delayMs: 115,
              expectedProcess: ctx.expectedProcess,
              targetLabel: label,
            });
            ctx.recordTiming('actionMs', Date.now() - tBatch);
            clicked += res.clicked;
            break;
          }

          const tClick = Date.now();
          await ctx.desktop.clickPoint(ctx.win.windowId, curX, curY, {
            bringToFront: true,
            expectedProcess: ctx.expectedProcess,
            targetLabel: label,
          });
          ctx.recordTiming('actionMs', Date.now() - tClick);
          clicked += 1;

          if (clicked >= count) break;

          // 本地纯 OCR 快速重定位移动后的「添加」按钮（0 次模型调用）
          if (ctx.desktop.observeWindow) {
            await new Promise((r) => setTimeout(r, 150));
            const tOcr = Date.now();
            const fastObs = await ctx.desktop.observeWindow(ctx.win.windowId, {
              includeUia: false,
              includeOcr: true,
              includeScreenshot: false,
              maxNodes: 140,
              bringToFront: false,
            });
            ctx.recordTiming('screenshotMs', Date.now() - tOcr);
            const candidates = (fastObs.elements ?? [])
              .filter(
                (e) =>
                  /添加/.test(e.label) &&
                  Math.abs(e.center.localX - curX) <= 100 &&
                  e.center.localY >= curY - 20,
              )
              .sort((a, b) => Math.abs(a.center.localY - curY) - Math.abs(b.center.localY - curY));
            const nextBtn = candidates[0];
            if (nextBtn) {
              const dy = Math.abs(nextBtn.center.localY - curY);
              curX = nextBtn.center.localX;
              curY = nextBtn.center.localY;
              if (dy <= 6 && clicked >= 2) {
                locked = true;
              }
            } else {
              // 按钮可能已滚出底缘，向下轻微滚动外层页面后再继续
              await ctx.desktop.scroll(
                ctx.win.windowId,
                Math.round(ctx.win.width * 0.88),
                Math.round(ctx.win.height * 0.5),
                -360,
                { bringToFront: true, expectedProcess: ctx.expectedProcess },
              );
              await new Promise((r) => setTimeout(r, 180));
              const retryObs = await ctx.desktop.observeWindow(ctx.win.windowId, {
                includeUia: false,
                includeOcr: true,
                includeScreenshot: false,
                maxNodes: 140,
                bringToFront: false,
              });
              const retryBtn = (retryObs.elements ?? [])
                .filter((e) => /添加/.test(e.label) && Math.abs(e.center.localX - curX) <= 120)
                .sort((a, b) => a.center.localY - b.center.localY)[0];
              if (!retryBtn) break;
              curX = retryBtn.center.localX;
              curY = retryBtn.center.localY;
            }
          } else {
            locked = true;
          }
        }

        return {
          ok: true,
          mutatedUi: true,
          actionKey: `smart_add_rows:${clicked}`,
          payload: {
            requested: count,
            clicked,
            locked_after_growth: locked,
            note: '已完成智能加行，请查看附带的最新元素表确认行数，并滚动回序号 1 后调用 batch_fill_work_items。',
          },
        };
      }

      case 'batch_fill_work_items': {
        const obsId = String(args.observation_id ?? '');
        const progressValue =
          typeof args.progress_value === 'string' && args.progress_value.trim()
            ? args.progress_value.trim()
            : '100';

        let startX: number;
        let startY: number;

        if (args.start_index !== undefined && args.start_index !== null) {
          const resolved = ctx.observations.resolveElement(obsId, asInt(args.start_index, -1));
          if (!resolved.ok) {
            return { ok: false, payload: { error_code: resolved.code, message: resolved.message } };
          }
          startX = resolved.element.center.localX;
          startY = resolved.element.center.localY;
        } else if (asNum(args.start_x) !== null && asNum(args.start_y) !== null) {
          const cur = ctx.observations.latest();
          if (!cur || cur.observationId !== obsId) {
            return {
              ok: false,
              payload: {
                error_code: 'STALE_OBSERVATION',
                message: '请先调用 observe_window 获取最新 observation_id 再批量填写。',
              },
            };
          }
          const pt = normalizedPointToWindowLocal(
            { x: asNum(args.start_x)!, y: asNum(args.start_y)! },
            { windowWidth: cur.windowWidth, windowHeight: cur.windowHeight },
          );
          startX = pt.localX;
          startY = pt.localY;
        } else {
          return {
            ok: false,
            payload: {
              error_code: 'INVALID_ARGUMENTS',
              message: '请提供 start_index（第 1 行工作内容输入框编号）或 start_x/start_y 归一化坐标。',
            },
          };
        }

        const t0 = Date.now();
        const fillRes = await ctx.desktop.batchFillRows(
          ctx.win.windowId,
          startX,
          startY,
          ctx.parsed.workItems,
          {
            progressValue,
            clipboardDelayMs: 40,
            pasteDelayMs: 130,
            tabDelayMs: 65,
            expectedProcess: ctx.expectedProcess,
          },
        );
        // 把末行工作内容滚动回开头方便观察核对
        await ctx.desktop.pressKey(ctx.win.windowId, 'tab', {
          modifiers: ['shift'],
          expectedProcess: ctx.expectedProcess,
          delayMs: 60,
        });
        await ctx.desktop.pressKey(ctx.win.windowId, 'home', {
          modifiers: ['cmdorctrl'],
          expectedProcess: ctx.expectedProcess,
          delayMs: 60,
        });
        ctx.recordTiming('actionMs', Date.now() - t0);

        tracker.batchFilledCount = fillRes.filledCount;
        ctx.onMilestone?.({
          phase: 'fill_work_items',
          detail: `已高速批填 ${fillRes.filledCount} 条工作内容（进度 ${progressValue}%）`,
        });

        const lastItemPreview = (ctx.parsed.workItems[ctx.parsed.workItems.length - 1] ?? '').slice(0, 24);
        return {
          ok: true,
          mutatedUi: true,
          actionKey: `batch_fill:${fillRes.filledCount}`,
          payload: {
            filled_count: fillRes.filledCount,
            elapsed_ms: fillRes.elapsedMs,
            expected_last_item_preview: lastItemPreview,
            next_hint:
              '请调用 observe_window 核对末行序号、末行工作内容开头是否匹配且「项目耗时」未溢出，然后填写底部字段（若有）。',
          },
        };
      }

      case 'finish_draft': {
        const reportedCount = asInt(args.filled_work_item_count, tracker.batchFilledCount);
        const reportedBottom = Array.isArray(args.filled_bottom_fields)
          ? args.filled_bottom_fields.map((s) => String(s).trim()).filter(Boolean)
          : Array.from(tracker.filledBottomHints);
        const summary = String(args.summary ?? '').trim() || '已完成草稿填写（未提交）';

        // 完成前验收守卫（对标 DeftHand AgentTaskVerifier）：最多驳回 1 次让模型自检补漏
        const actualWorkFilled = Math.max(tracker.batchFilledCount, tracker.individualInputCount > 0 ? reportedCount : 0);
        if (actualWorkFilled <= 0 && tracker.finishVerifyRejects < 1) {
          tracker.finishVerifyRejects += 1;
          return {
            ok: false,
            payload: {
              error_code: 'VERIFICATION_FAILED',
              message:
                '完成校验未通过：尚未检测到任何工作内容写入动作（batch_fill_work_items 或 input_text）。请先实际填入本周工作内容后再调用 finish_draft。',
            },
          };
        }

        // 截取最终草稿留底截图（绝不点击提交）
        let finalShot = tracker.lastScreenshotDataUrl;
        try {
          const tCap = Date.now();
          const cap = await ctx.desktop.captureWindow(ctx.win.windowId, {
            bringToFront: false,
            maxEdge: 1280,
            jpegQuality: 80,
          });
          ctx.recordTiming('screenshotMs', Date.now() - tCap);
          finalShot = cap.dataUrl;
        } catch {
          // 保留最后一张观察截图即可
        }

        ctx.onMilestone?.({
          phase: 'verify_draft',
          detail: '已停留在草稿状态，未点击提交，请核对后手动提交',
          thumbnailDataUrl: finalShot,
        });

        const mergedBottom = Array.from(new Set([...reportedBottom, ...tracker.filledBottomHints]));
        return {
          ok: true,
          payload: { finished: true, summary },
          terminal: {
            kind: 'finish',
            filledWorkItemCount: tracker.batchFilledCount > 0 ? tracker.batchFilledCount : Math.max(reportedCount, 0),
            filledBottomFields: mergedBottom,
            summary,
            finalScreenshotDataUrl: finalShot,
          },
        };
      }

      case 'abort_task': {
        const reason = String(args.reason ?? '').trim() || '自动填写受阻，已中止';
        return {
          ok: true,
          payload: { aborted: true, reason },
          terminal: {
            kind: 'abort',
            reason,
            finalScreenshotDataUrl: tracker.lastScreenshotDataUrl,
          },
        };
      }

      default:
        return {
          ok: false,
          payload: {
            error_code: 'UNKNOWN_TOOL',
            message: `未知工具「${toolName}」，请只调用工具声明中列出的工具。`,
          },
        };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // 前台切走或用户中止属于不可继续的硬中断，直接往上抛
    if (/window_not_focused|AbortError/i.test(msg)) {
      throw err;
    }
    if (/forbidden_action/i.test(msg)) {
      return {
        ok: false,
        payload: {
          error_code: 'FORBIDDEN_ACTION',
          message: msg,
        },
      };
    }
    return {
      ok: false,
      payload: {
        error_code: 'EXECUTION_ERROR',
        message: msg,
      },
    };
  }
}
