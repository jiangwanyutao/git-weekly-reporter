// 本地 UIA + 1.5x 原生离线 OCR 确定性极速填表引擎
// 常规「研发四组周报」流程全程 0 次大模型调用、10~20 秒完成，像素级精度；
// 仅当 OCR 不可用、遇到未知弹窗或非已知表单模板时，抛出 FallbackToAgentError 交由 DeftHand 风格 AI Agent 接管。

import type {
  DesktopAutomationClient,
  DesktopWindowInfo,
  ObservedRawElement,
  UiaElementInfo,
} from '../computer.ts';
import type { AppSettings } from '../../types/index.ts';
import { parseDingTalkWeeklyReport, splitProjectHoursPair, type ParsedDingTalkReport } from './parser.ts';
import { assertClickTargetAllowed } from './safety.ts';
import type {
  DingTalkFillResult,
  FillStepId,
  FillStepProgress,
  FillTimingBreakdown,
} from './runner.ts';

export class FallbackToAgentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FallbackToAgentError';
  }
}

class FastAbortedError extends Error {
  constructor() {
    super('用户已中止自动填写');
    this.name = 'AbortError';
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new FastAbortedError();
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
      reject(new FastAbortedError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface DetectedWorkRow {
  rowNumber: number;
  rowY: number;
  numEl: ObservedRawElement;
  deleteBtn: ObservedRawElement | null;
  contentClickX: number;
}

export interface OcrFormLayout {
  pageKind: 'weekly_form' | 'log_home' | 'template_list' | 'other';
  logNavBtn: ObservedRawElement | null;
  writeLogBtn: ObservedRawElement | null;
  rd4TemplateBtn: ObservedRawElement | null;
  switchTemplateBtn: ObservedRawElement | null;
  clearDraftBtn: ObservedRawElement | null;
  workTitle: ObservedRawElement | null;
  workColHeader: ObservedRawElement | null;
  seqColHeader: ObservedRawElement | null;
  projectHoursTitle: ObservedRawElement | null;
  nextWeekTitle: ObservedRawElement | null;
  totalHoursTitle: ObservedRawElement | null;
  workEmptyHint: ObservedRawElement | null;
  projectHoursEmptyHint: ObservedRawElement | null;
  workAddBtn: ObservedRawElement | null;
  projectHoursAddBtn: ObservedRawElement | null;
  rows: DetectedWorkRow[];
  minRowNumber: number;
  maxRowNumber: number;
  isEmptyWorkTable: boolean;
  workDeleteBtns: ObservedRawElement[];
  tableScrollPoint: { localX: number; localY: number } | null;
}

function cleanLabel(s: string): string {
  return s.replace(/\s+/g, '').trim();
}

// 从融合观察元素列表纯本地解析钉钉周报页面布局与控件几何坐标（0 次模型调用）
export function extractFormLayoutFromElements(
  elements: ObservedRawElement[],
  winWidth: number,
  winHeight: number,
  hasFloatingToolbar = false,
): OcrFormLayout {
  const contentMinX = Math.round(winWidth * 0.14);
  const contentEls = elements.filter((e) => e.center.localX >= contentMinX && e.center.localY >= 40);

  const workTitle =
    contentEls.find((e) => /工作内容情况/.test(cleanLabel(e.label))) ?? null;
  const projectHoursTitle =
    contentEls.find((e) => /^[*＊•·]?(?:项目耗时|目耗时)/.test(cleanLabel(e.label))) ?? null;
  const nextWeekTitle =
    contentEls.find((e) => /^[*＊•·]?(?:下周工作|周工作简单说明|下周计划)/.test(cleanLabel(e.label))) ?? null;
  const totalHoursTitle =
    contentEls.find((e) => /^[*＊•·]?总工时/.test(cleanLabel(e.label))) ?? null;
  const workBottomLimitForHeader = projectHoursTitle ? projectHoursTitle.bounds.top - 4 : winHeight;
  const seqColHeader =
    contentEls.find((e) => /^序号$/.test(cleanLabel(e.label)) && e.center.localY < workBottomLimitForHeader) ?? null;
  const workColHeader =
    contentEls.find((e) => {
      const lbl = cleanLabel(e.label);
      return (
        /工作内容$/.test(lbl) &&
        !/工作内容情况/.test(lbl) &&
        lbl.length <= 8 &&
        e.center.localY < workBottomLimitForHeader
      );
    }) ?? null;

  // 「+ 写日志」宽蓝色按钮：在独立「钉钉日志」窗口中位于左上角 (x≈105, y≈72)，在主窗口内嵌时位于 (x≈195, y≈95)；
  // 通过 y <= 0.25*H 严格排除钉钉主窗口左下角灰色应用栏里的「写日志」小页签（y > 0.45*H）
  const writeLogBtn =
    elements.find(
      (e) =>
        e.center.localX >= 12 &&
        e.center.localX <= winWidth * 0.44 &&
        e.center.localY >= 24 &&
        e.center.localY <= winHeight * 0.25 &&
        /写日志/.test(cleanLabel(e.label)),
    ) ?? null;

  const logNavBtn =
    elements.find(
      (e) =>
        e.center.localX <= winWidth * 0.14 &&
        e.center.localY >= 120 &&
        /^日志$/.test(cleanLabel(e.label)),
    ) ?? null;

  // 区分「日志列表/我收到的只读预览页」与真正的「写日志可编辑表单页」：
  // 列表页右侧会预览已提交的「xxx的研发四组周报」（同样含“工作内容情况/项目耗时/总工时”文字），绝不能误判成编辑页！
  const hasLogListOrReadOnlyMarkers = elements.some((e) => {
    const lbl = cleanLabel(e.label);
    if (
      e.center.localX <= winWidth * 0.48 &&
      /^(?:我收到的|我发出的|我的团队|只看未读|定时日志|统计导出|模板管理)$/.test(lbl)
    ) {
      return true;
    }
    if (e.center.localY <= winHeight * 0.16 && /搜索全部日志/.test(lbl)) {
      return true;
    }
    if (e.center.localX >= winWidth * 0.18 && /全部已读|评论.{0,15}日志|日志接收人/.test(lbl)) {
      return true;
    }
    return false;
  });

  // 仅在真正可编辑表单页才会出现的专属控件（只读预览页绝对不会有这些元素）
  const hasEditableFormControls =
    hasFloatingToolbar ||
    contentEls.some((e) => {
      const lbl = cleanLabel(e.label);
      return (
        /切换模板|本地自动保存|保存草稿|清除草稿|清草稿|导入上篇|导入上以|工作回顾|模板二维码/.test(lbl) ||
        (/^(?:删除|亂除)$/.test(lbl) && e.center.localX >= winWidth * 0.45) ||
        /^[\+＋]?添加$/.test(lbl) ||
        /^请[输]?入$|^0-100$|^暂无数据$/.test(lbl)
      );
    });

  const switchTemplateBtn =
    contentEls.find(
      (e) => e.center.localY <= winHeight * 0.22 && /切换模板/.test(cleanLabel(e.label)),
    ) ?? null;

  // 排除列表页里「余涛的研发四组周报」这类已提交日志标题，只匹配真正的「研发四组周报」模板入口/面包屑
  const rd4Matches = contentEls.filter((e) => {
    const lbl = cleanLabel(e.label);
    return /研发[四匹]组周报/.test(lbl) && !/的研发[四匹]组周报/.test(lbl);
  });

  const hasSectionMarkers = Boolean(
    workTitle || projectHoursTitle || nextWeekTitle || totalHoursTitle || workColHeader,
  );

  // 若已在编辑页但顶部有「切换模板」且既无「研发四组周报」标题又无研发四组专属表头（说明点进的是日报等其他模板），需先点切换模板
  const isWrongEditableTemplate =
    hasEditableFormControls &&
    Boolean(switchTemplateBtn) &&
    rd4Matches.length === 0 &&
    !workTitle &&
    !projectHoursTitle &&
    !nextWeekTitle;

  const isTrueWeeklyForm =
    !writeLogBtn &&
    !hasLogListOrReadOnlyMarkers &&
    !isWrongEditableTemplate &&
    ((hasEditableFormControls && (hasSectionMarkers || rd4Matches.length > 0)) ||
      (hasSectionMarkers && Boolean(workColHeader || seqColHeader)));

  const rd4TemplateBtn = !isTrueWeeklyForm && rd4Matches.length > 0 ? rd4Matches[0] : null;

  let pageKind: OcrFormLayout['pageKind'] = 'other';
  if (writeLogBtn || (hasLogListOrReadOnlyMarkers && !hasEditableFormControls)) {
    pageKind = 'log_home';
  } else if (isTrueWeeklyForm) {
    pageKind = 'weekly_form';
  } else if (rd4TemplateBtn || isWrongEditableTemplate) {
    pageKind = 'template_list';
  }

  // 右侧悬浮工具条的「清除草稿」按钮（排除「导入上篇」）
  const clearDraftBtn =
    contentEls.find(
      (e) =>
        e.center.localX >= winWidth * 0.62 &&
        /清除草稿|清草稿/.test(cleanLabel(e.label)),
    ) ?? null;

  // 工作内容表的纵向区间（严格限制在「项目耗时」标题之上，防串表）
  const workTopY = workTitle
    ? workTitle.bounds.bottom
    : workColHeader
      ? workColHeader.bounds.bottom
      : Math.round(winHeight * 0.12);
  const workBottomY = projectHoursTitle ? projectHoursTitle.bounds.top - 4 : winHeight - 16;

  // 「工作内容情况」表内的「删除」按钮列（位于右侧、纵向在工作表范围内）
  const workDeleteBtns = contentEls
    .filter((e) => {
      const lbl = cleanLabel(e.label);
      return (
        /^(?:删除|亂除)$/.test(lbl) &&
        e.center.localX >= winWidth * 0.48 &&
        e.center.localY > workTopY &&
        e.center.localY < workBottomY
      );
    })
    .sort((a, b) => a.center.localY - b.center.localY);

  // 识别工作表内的所有纯数字序号候选（1..200）
  const deleteColX =
    workDeleteBtns.length > 0
      ? workDeleteBtns[0].center.localX
      : Math.round(winWidth * 0.66);

  const numCandidates = contentEls.filter((e) => {
    const lbl = cleanLabel(e.label);
    if (!/^[1-9]\d{0,2}$/.test(lbl)) return false;
    const n = Number(lbl);
    if (n < 1 || n > 200) return false;
    if (e.center.localY <= workTopY || e.center.localY >= workBottomY) return false;
    // 序号列位于表单左侧（肯定在删除列左侧至少 140px，且在左侧导航栏右侧）
    if (e.center.localX < Math.max(contentMinX, winWidth * 0.2)) return false;
    if (e.center.localX > deleteColX - 140) return false;
    if (seqColHeader && Math.abs(e.center.localX - seqColHeader.center.localX) > 48) return false;
    return true;
  });

  // 按 X 聚类找到最左且对齐度最高的一列作为「序号列」（避免把工作内容里的数字或进度 100 当序号）
  let seqColX: number | null = seqColHeader ? seqColHeader.center.localX : null;
  if (seqColX === null && numCandidates.length > 0) {
    // 优先与删除按钮水平对齐的纯数字候选
    const alignedNums =
      workDeleteBtns.length > 0
        ? numCandidates.filter((n) =>
            workDeleteBtns.some((d) => Math.abs(d.center.localY - n.center.localY) <= 30),
          )
        : numCandidates;
    const pool = alignedNums.length > 0 ? alignedNums : numCandidates;
    let bestCluster: ObservedRawElement[] = [];
    for (const c of pool) {
      const cluster = pool.filter((o) => Math.abs(o.center.localX - c.center.localX) <= 28);
      if (
        cluster.length > bestCluster.length ||
        (cluster.length === bestCluster.length &&
          bestCluster.length > 0 &&
          c.center.localX < bestCluster[0].center.localX)
      ) {
        bestCluster = cluster;
      }
    }
    if (bestCluster.length > 0) {
      seqColX = Math.round(
        bestCluster.reduce((acc, el) => acc + el.center.localX, 0) / bestCluster.length,
      );
    }
  }

  const rows: DetectedWorkRow[] = [];
  const calcContentClickX = (numEl: ObservedRawElement | null, del: ObservedRawElement | null, rowY: number): number => {
    const minLeft = numEl ? numEl.bounds.right + 16 : Math.round(winWidth * 0.36);
    const maxRight = del ? del.bounds.left - 80 : deleteColX - 80;
    const sameRowPlaceholder = contentEls.find(
      (e) =>
        /请[输]?入/.test(cleanLabel(e.label)) &&
        Math.abs(e.center.localY - rowY) <= 34 &&
        e.center.localX > minLeft &&
        e.center.localX < maxRight,
    );
    if (sameRowPlaceholder) return sameRowPlaceholder.center.localX;
    if (workColHeader) return workColHeader.center.localX;
    if (numEl) return Math.round(numEl.bounds.right + Math.max(90, (deleteColX - numEl.bounds.right) * 0.34));
    return Math.round(deleteColX - 380);
  };

  // 以「删除」按钮为可靠行骨架 + OCR 数字序号为锚点，自动插值补全被 OCR 漏认的单/双位序号（如漏认 1、45、47、49）
  if (workDeleteBtns.length > 0 && seqColX !== null) {
    const seqEls = numCandidates
      .filter((e) => Math.abs(e.center.localX - seqColX!) <= 36)
      .sort((a, b) => a.center.localY - b.center.localY);

    const anchors: Array<{ idx: number; rowNumber: number; numEl: ObservedRawElement }> = [];
    for (let di = 0; di < workDeleteBtns.length; di++) {
      const del = workDeleteBtns[di];
      const matched = seqEls.find((n) => Math.abs(n.center.localY - del.center.localY) <= 32);
      if (matched) {
        anchors.push({ idx: di, rowNumber: Number(cleanLabel(matched.label)), numEl: matched });
      }
    }

    if (anchors.length > 0) {
      // 取出现频率最高（最一致）的 base = rowNumber - idx，避免偶发单个数字误识干扰
      const baseVotes = new Map<number, number>();
      for (const a of anchors) {
        const b = a.rowNumber - a.idx;
        baseVotes.set(b, (baseVotes.get(b) ?? 0) + 1);
      }
      let bestBase = anchors[0].rowNumber - anchors[0].idx;
      let bestCount = -1;
      for (const [b, cnt] of baseVotes.entries()) {
        if (cnt > bestCount) {
          bestCount = cnt;
          bestBase = b;
        }
      }

      for (let di = 0; di < workDeleteBtns.length; di++) {
        const del = workDeleteBtns[di];
        const anchor = anchors.find((a) => a.idx === di);
        const inferredNum = bestBase + di;
        if (inferredNum < 1) continue;
        const rowY = anchor
          ? Math.round((anchor.numEl.center.localY + del.center.localY) / 2)
          : del.center.localY;
        const syntheticNumEl: ObservedRawElement = anchor?.numEl ?? {
          index: -di - 1,
          source: 'ocr',
          label: String(inferredNum),
          value: '',
          controlType: 'OcrText',
          clickable: false,
          editable: false,
          focused: false,
          isDialog: false,
          isEnabled: true,
          uiaIndex: null,
          states: [],
          bounds: { left: seqColX - 12, top: rowY - 10, right: seqColX + 12, bottom: rowY + 10 },
          center: { localX: seqColX, localY: rowY },
        };
        rows.push({
          rowNumber: inferredNum,
          rowY,
          numEl: syntheticNumEl,
          deleteBtn: del,
          contentClickX: calcContentClickX(syntheticNumEl, del, rowY),
        });
      }
    }
  }

  // 兜底：若画面无删除按钮但有序号列（例如删除列滚出视口），仍按序号列构造行
  if (rows.length === 0 && seqColX !== null) {
    const seqEls = numCandidates
      .filter((e) => Math.abs(e.center.localX - seqColX!) <= 32)
      .sort((a, b) => a.center.localY - b.center.localY);
    const seenRowNums = new Set<number>();
    for (const numEl of seqEls) {
      const rowNumber = Number(cleanLabel(numEl.label));
      if (seenRowNums.has(rowNumber)) continue;
      seenRowNums.add(rowNumber);
      const del =
        workDeleteBtns.find((d) => Math.abs(d.center.localY - numEl.center.localY) <= 30) ?? null;
      const rowY = del ? Math.round((numEl.center.localY + del.center.localY) / 2) : numEl.center.localY;
      rows.push({
        rowNumber,
        rowY,
        numEl,
        deleteBtn: del,
        contentClickX: calcContentClickX(numEl, del, rowY),
      });
    }
  }

  // 所有「添加」按钮，按位于「项目耗时」上方/下方严格分离
  const addButtons = contentEls
    .filter((e) => /^[\+＋]?添加$/.test(cleanLabel(e.label)))
    .sort((a, b) => a.center.localY - b.center.localY);

  const workAddBtn =
    addButtons.find(
      (b) =>
        b.center.localY > workTopY &&
        (projectHoursTitle ? b.center.localY < projectHoursTitle.bounds.top - 4 : true),
    ) ?? null;

  const projectHoursAddBtn = projectHoursTitle
    ? addButtons.find(
        (b) =>
          b.center.localY > projectHoursTitle.bounds.bottom &&
          (nextWeekTitle ? b.center.localY < nextWeekTitle.bounds.top - 4 : true),
      ) ?? null
    : null;

  const emptyHints = contentEls.filter((e) => /[暂暫]无数据/.test(cleanLabel(e.label)));
  const workEmptyHint =
    emptyHints.find(
      (h) => h.center.localY > workTopY && h.center.localY < workBottomY,
    ) ?? null;
  const projectHoursEmptyHint = projectHoursTitle
    ? emptyHints.find(
        (h) =>
          h.center.localY > projectHoursTitle.bounds.bottom &&
          (nextWeekTitle ? h.center.localY < nextWeekTitle.bounds.top : true),
      ) ?? null
    : null;

  const isEmptyWorkTable =
    Boolean(workEmptyHint) && rows.length === 0 && workDeleteBtns.length === 0;

  const minRowNumber = rows.length > 0 ? Math.min(...rows.map((r) => r.rowNumber)) : 0;
  const maxRowNumber = rows.length > 0 ? Math.max(...rows.map((r) => r.rowNumber)) : 0;

  // 表内滚动点：定在序号列正中（纯静态文本区，不会滚到 textarea 内部，也不会滚到外层页面）
  let tableScrollPoint: { localX: number; localY: number } | null = null;
  if (rows.length > 0) {
    const mid = rows[Math.floor(rows.length / 2)];
    tableScrollPoint = { localX: mid.numEl.center.localX, localY: mid.rowY };
  } else if (workDeleteBtns.length > 0) {
    const midDel = workDeleteBtns[Math.floor(workDeleteBtns.length / 2)];
    tableScrollPoint = {
      localX: Math.max(contentMinX + 40, midDel.center.localX - 380),
      localY: midDel.center.localY,
    };
  }

  return {
    pageKind,
    logNavBtn,
    writeLogBtn,
    rd4TemplateBtn,
    switchTemplateBtn,
    clearDraftBtn,
    workTitle,
    workColHeader,
    seqColHeader,
    projectHoursTitle,
    nextWeekTitle,
    totalHoursTitle,
    workEmptyHint,
    projectHoursEmptyHint,
    workAddBtn,
    projectHoursAddBtn,
    rows,
    minRowNumber,
    maxRowNumber,
    isEmptyWorkTable,
    workDeleteBtns,
    tableScrollPoint,
  };
}

function findConfirmUiaBtn(elements: UiaElementInfo[]): UiaElementInfo | null {
  const candidates = elements.filter((el) => {
    if (!el.isEnabled) return false;
    const name = el.name.trim();
    if (!name) return false;
    const isBtn = /Button|按钮|Pane|Custom/i.test(el.controlType) || el.actions.includes('Invoke');
    if (!isBtn) return false;
    return /^(确定|确认|清除|清空|好的|是|OK|Confirm)$/i.test(name);
  });
  return candidates.find((el) => el.isDialog) ?? candidates[0] ?? null;
}

function createFastSteps(): FillStepProgress[] {
  return [
    { id: 'find_window', title: '定位钉钉窗口', status: 'pending' },
    { id: 'navigate_form', title: '进入「研发四组周报」表单', status: 'pending' },
    { id: 'clear_draft', title: '检查并清除旧草稿', status: 'pending' },
    { id: 'fill_work_items', title: '本地 OCR 校准行数并高速批填工作内容', status: 'pending' },
    { id: 'fill_bottom_fields', title: '填写项目耗时、下周说明与总工时', status: 'pending' },
    { id: 'verify_draft', title: '核对草稿状态（不提交）', status: 'pending' },
  ];
}

export interface RunDingTalkOcrFastOptions {
  reportContent: string;
  settings: AppSettings;
  signal?: AbortSignal;
  onProgress?: (steps: FillStepProgress[]) => void;
  desktop: DesktopAutomationClient;
}

export async function runDingTalkOcrFastFill(
  options: RunDingTalkOcrFastOptions,
): Promise<DingTalkFillResult> {
  const desktop = options.desktop;
  if (!desktop.observeWindow) {
    throw new FallbackToAgentError('当前桌面环境不支持原生 observeWindow，切换 AI Agent 模式');
  }

  const expectedProcess = 'DingTalk';
  const steps = createFastSteps();
  const stepDurations: Partial<Record<FillStepId, number>> = {};
  const startedAt = Date.now();
  let screenshotMs = 0;
  let actionMs = 0;
  let waitMs = 0;
  let currentStepId: FillStepId = 'find_window';

  const emit = () => options.onProgress?.(steps.map((s) => ({ ...s })));
  const setStep = (id: FillStepId, patch: Partial<FillStepProgress>) => {
    const t = steps.find((s) => s.id === id);
    if (t) Object.assign(t, patch);
    emit();
  };

  const runStep = async <T>(id: FillStepId, fn: () => Promise<T>): Promise<T> => {
    currentStepId = id;
    throwIfAborted(options.signal);
    const t0 = Date.now();
    setStep(id, { status: 'running' });
    try {
      const res = await fn();
      const dur = Date.now() - t0;
      stepDurations[id] = dur;
      const cur = steps.find((s) => s.id === id);
      if (cur && cur.status === 'running') {
        setStep(id, { status: 'done', durationMs: dur });
      } else if (cur) {
        cur.durationMs = dur;
        emit();
      }
      return res;
    } catch (err) {
      if (err instanceof FallbackToAgentError) throw err;
      const dur = Date.now() - t0;
      stepDurations[id] = dur;
      setStep(id, {
        status: 'failed',
        durationMs: dur,
        detail: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  };

  const buildTimings = (): FillTimingBreakdown => ({
    totalMs: Date.now() - startedAt,
    screenshotMs,
    modelMs: 0,
    actionMs,
    waitMs,
    visionCalls: 0,
    steps: steps.map((s) => ({
      id: s.id,
      title: s.title,
      status: s.status,
      durationMs: stepDurations[s.id] ?? s.durationMs ?? 0,
      visionCalls: 0,
      detail: s.detail,
    })),
  });

  const parsed: ParsedDingTalkReport = parseDingTalkWeeklyReport(options.reportContent);
  const filledBottomFields: string[] = [];
  const skippedBottomFields: string[] = [];
  let filledWorkItemCount = 0;
  let finalScreenshotDataUrl: string | undefined;

  try {
    let win!: DesktopWindowInfo;
    await runStep('find_window', async () => {
      const t0 = Date.now();
      win = await desktop.findDingTalk();
      actionMs += Date.now() - t0;
      void desktop.updateHud?.(win.windowId, '✦ AI 周报助手 · 已连接钉钉窗口，准备自动填表').catch(() => {});
      setStep('find_window', {
        status: 'done',
        detail: `${win.title || '钉钉'}（${win.width}x${win.height}，DPI ${Math.round(win.dpiScale * 100)}%）`,
      });
    });

    const updateHudSafe = async (
      text: string,
      tone: 'normal' | 'success' | 'error' = 'normal',
      marker?: { localX: number; localY: number },
    ) => {
      if (!desktop.updateHud) return;
      try {
        await desktop.updateHud(win.windowId, text, {
          tone,
          markerLocalX: marker?.localX,
          markerLocalY: marker?.localY,
        });
      } catch {}
    };

    let outerX = 0;
    let outerY = 0;
    const syncWindowGeometry = (nextWin: DesktopWindowInfo) => {
      win = nextWin;
      outerX = Math.round(win.width * 0.88);
      outerY = Math.round(win.height * 0.5);
    };
    syncWindowGeometry(win);

    // 钉钉点击「日志」或「+ 写日志」时可能弹出独立「钉钉日志」子窗口或关闭小弹窗，自动跟随最新窗口句柄
    const refreshActiveDingTalkWindow = async (): Promise<boolean> => {
      try {
        const latest = await desktop.findDingTalk();
        if (latest && latest.windowId !== win.windowId) {
          void desktop.hideHud?.().catch(() => {});
          syncWindowGeometry(latest);
          return true;
        }
      } catch {}
      return false;
    };

    const observeFast = async (includeUia = false, includeScreenshot = false) => {
      throwIfAborted(options.signal);
      const t0 = Date.now();
      let res;
      try {
        res = await desktop.observeWindow!(win.windowId, {
          includeUia,
          includeOcr: true,
          includeScreenshot,
          annotate: false,
          maxNodes: 180,
          bringToFront: true,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/窗口句柄无效|已关闭|最小化|尺寸无效/.test(msg)) {
          const switched = await refreshActiveDingTalkWindow();
          if (switched) {
            res = await desktop.observeWindow!(win.windowId, {
              includeUia,
              includeOcr: true,
              includeScreenshot,
              annotate: false,
              maxNodes: 180,
              bringToFront: true,
            });
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
      screenshotMs += Date.now() - t0;
      if (!res.ocrAvailable) {
        throw new FallbackToAgentError('系统原生离线 OCR 不可用，自动切换 AI Agent 视觉模式');
      }
      const layout = extractFormLayoutFromElements(
        res.elements,
        res.windowWidth,
        res.windowHeight,
        Boolean(res.floatingToolbar),
      );
      return { res, layout };
    };

    const clickPt = async (localX: number, localY: number, label: string) => {
      assertClickTargetAllowed(label);
      const t0 = Date.now();
      await desktop.clickPoint(win.windowId, localX, localY, {
        bringToFront: true,
        expectedProcess,
        targetLabel: label,
      });
      actionMs += Date.now() - t0;
    };

    const scrollAt = async (localX: number, localY: number, deltaY: number, times = 1) => {
      for (let i = 0; i < times; i++) {
        const t0 = Date.now();
        await desktop.scroll(win.windowId, localX, localY, deltaY, {
          bringToFront: true,
          expectedProcess,
        });
        actionMs += Date.now() - t0;
      }
      const w0 = Date.now();
      await sleepAbortable(180, options.signal);
      waitMs += Date.now() - w0;
    };

    // 封装弹窗「确定」确认辅助（清除草稿 / 导入上篇通用）
    const confirmDialogPrompt = async (): Promise<boolean> => {
      const deadline = Date.now() + 2600;
      while (Date.now() < deadline) {
        throwIfAborted(options.signal);
        const tUia = Date.now();
        const tree = await desktop.getUiaTree(win.windowId, { includeOwnedDialogs: true, maxNodes: 300 });
        actionMs += Date.now() - tUia;
        const okBtn = findConfirmUiaBtn(tree.elements);
        if (okBtn) {
          assertClickTargetAllowed(okBtn.name);
          const tClick = Date.now();
          await desktop.clickElement(win.windowId, okBtn.index, {
            expectedLabel: okBtn.name,
            expectedProcess,
            bringToFront: true,
          });
          actionMs += Date.now() - tClick;
          return true;
        }
        const w0 = Date.now();
        await sleepAbortable(160, options.signal);
        waitMs += Date.now() - w0;
      }
      await desktop.pressKey(win.windowId, 'enter', { expectedProcess, delayMs: 120 });
      return false;
    };

    // 第 2 步：进入「研发四组周报」表单（自动识别并跳过「钉钉日志 → 我收到的」只读列表页，主动点击「+ 写日志」）
    let { res: curObs, layout } = await runStep('navigate_form', async () => {
      await updateHudSafe('✦ 正在识别钉钉页面并进入「研发四组周报」编辑页...');
      let state = await observeFast(false, false);
      for (let round = 0; round < 6; round++) {
        if (state.layout.pageKind === 'weekly_form') {
          setStep('navigate_form', {
            status: 'done',
            detail: round === 0 ? '已在「研发四组周报」编辑表单页' : '已从列表页自动进入「研发四组周报」编辑表单页',
          });
          return state;
        }
        if (state.layout.writeLogBtn) {
          await updateHudSafe('✦ 当前在日志列表页，正在点击左上角「+ 写日志」...', 'normal', state.layout.writeLogBtn.center);
          await clickPt(
            state.layout.writeLogBtn.center.localX,
            state.layout.writeLogBtn.center.localY,
            '写日志按钮',
          );
        } else if (state.layout.pageKind === 'template_list' && state.layout.rd4TemplateBtn) {
          await updateHudSafe('✦ 正在选择「研发四组周报」模板...', 'normal', state.layout.rd4TemplateBtn.center);
          await clickPt(
            state.layout.rd4TemplateBtn.center.localX,
            state.layout.rd4TemplateBtn.center.localY,
            '研发四组周报模板',
          );
        } else if (state.layout.pageKind === 'template_list' && state.layout.switchTemplateBtn) {
          await updateHudSafe('✦ 当前为其他日志模板，正在点击「切换模板」...', 'normal', state.layout.switchTemplateBtn.center);
          await clickPt(
            state.layout.switchTemplateBtn.center.localX,
            state.layout.switchTemplateBtn.center.localY,
            '切换模板按钮',
          );
        } else if (state.layout.logNavBtn) {
          await updateHudSafe('✦ 正在打开钉钉「日志」应用...', 'normal', state.layout.logNavBtn.center);
          await clickPt(
            state.layout.logNavBtn.center.localX,
            state.layout.logNavBtn.center.localY,
            '日志入口',
          );
        } else {
          throw new FallbackToAgentError('未识别到钉钉日志标准入口，切换 AI Agent 自主导航');
        }
        const w0 = Date.now();
        await sleepAbortable(580, options.signal);
        waitMs += Date.now() - w0;
        // 点击「日志」或「+ 写日志」后若弹出了独立「钉钉日志」窗口，自动切换目标窗口句柄与 HUD
        await refreshActiveDingTalkWindow();
        state = await observeFast(false, false);
      }
      if (state.layout.pageKind !== 'weekly_form') {
        throw new FallbackToAgentError('未能自动进入研发四组周报表单，切换 AI Agent 接管');
      }
      return state;
    });

    // 第 3 步：一键秒清旧草稿（支持直接点「清除草稿」，或当残留大量空行只显示「导入上篇」时通过「导入上篇 → 清除草稿」1 秒一键归零！）
    await runStep('clear_draft', async () => {
      // 关键：钉钉右侧悬浮工具栏是 CSS position:fixed（外层滚到底部时 curObs.floatingToolbar 依然非空！），
      // 因此只要尚未在视口内看到顶部「工作内容情况」表（既无行也无暂无数据，或未见悬浮栏），必须先把外层页面拉回最顶部！
      if (
        !curObs.floatingToolbar ||
        (!layout.isEmptyWorkTable &&
          layout.workDeleteBtns.length === 0 &&
          layout.rows.length === 0)
      ) {
        await scrollAt(outerX, outerY, 1800, 3);
        ({ res: curObs, layout } = await observeFast(false, false));
      }

      const tb = curObs.floatingToolbar;
      const clearPt =
        (tb?.hasClearDraft ? tb.middlePoint : null) ??
        (layout.clearDraftBtn ? layout.clearDraftBtn.center : null);

      // 情况 A：直接看到「清除草稿」按钮 -> 一键清空！
      if (clearPt) {
        await updateHudSafe('✦ 正在一键清除旧草稿...', 'normal', clearPt);
        await clickPt(clearPt.localX, clearPt.localY, '清除草稿按钮');
        const confirmed = await confirmDialogPrompt();
        const w0 = Date.now();
        await sleepAbortable(480, options.signal);
        waitMs += Date.now() - w0;
        await scrollAt(outerX, outerY, 1800, 2);
        ({ res: curObs, layout } = await observeFast(false, false));
        setStep('clear_draft', {
          status: 'done',
          detail: confirmed ? '已一键清除旧草稿，得到 0 行干净空模板' : '已清除草稿，得到空模板',
        });
        return;
      }

      // 情况 B：当前已是 0 行空表 -> 无需任何清理，直接跳过！
      if (layout.isEmptyWorkTable) {
        setStep('clear_draft', {
          status: 'skipped',
          detail: '当前已是 0 行干净空模板，直接开始填写',
        });
        return;
      }

      // 情况 C：表内并非空表（残留旧行），且右侧悬浮栏已定位到第 2 格中心点：
      // 第 1 次点击 + 确认：若原本就是「清除草稿」则直接变成 0 行空表；若原本是「导入上篇」则按钮立即切换为「清除草稿」，再补点 1 次 + 确认即 100% 归零！
      const midPt = tb?.middlePoint ?? null;
      if (midPt && !layout.isEmptyWorkTable) {
        await updateHudSafe('✦ 检测到残留旧行，正在通过右侧悬浮栏一键清零...', 'normal', midPt);
        setStep('clear_draft', { detail: '正在通过右侧悬浮栏一键清空残留旧行' });
        await clickPt(midPt.localX, midPt.localY, tb?.hasImportPrev ? '导入上篇按钮' : '清除草稿按钮');
        await confirmDialogPrompt();
        const w1 = Date.now();
        await sleepAbortable(500, options.signal);
        waitMs += Date.now() - w1;
        await scrollAt(outerX, outerY, 1800, 2);
        ({ res: curObs, layout } = await observeFast(false, false));

        if (!layout.isEmptyWorkTable) {
          // 第 1 次点击是「导入上篇」，此时同一位置已切换为「清除草稿」，再点 1 次即可彻底归零
          await updateHudSafe('✦ 正在点击「清除草稿」一键归零...', 'normal', midPt);
          await clickPt(midPt.localX, midPt.localY, '清除草稿按钮');
          await confirmDialogPrompt();
          const w2 = Date.now();
          await sleepAbortable(500, options.signal);
          waitMs += Date.now() - w2;
          await scrollAt(outerX, outerY, 1800, 2);
          ({ res: curObs, layout } = await observeFast(false, false));
        }

        setStep('clear_draft', {
          status: 'done',
          detail: '已通过右侧悬浮栏一键清空全部残留旧行，得到空模板',
        });
        return;
      }

      setStep('clear_draft', {
        status: 'skipped',
        detail: '未检测到「清除草稿」按钮，将在下一步自动校准表格行数',
      });
    });

    // 第 4 步：本地 OCR 精准测量并校准行数 -> 滚回第 1 行 -> 高速批填全部工作内容
    await runStep('fill_work_items', async () => {
      const targetRows = parsed.workItems.length;

      // 把外层页面滚到顶部，确保「工作内容情况」表完整可见
      if (!layout.workTitle && layout.rows.length === 0 && layout.workDeleteBtns.length === 0 && !layout.isEmptyWorkTable) {
        await scrollAt(outerX, outerY, 1800, 3);
        ({ res: curObs, layout } = await observeFast(false, false));
      }

      // 将外层页面与表内滚动条同时拉回最顶部（确保第 1 行及其右侧固定「删除」按钮稳定出现在视口顶部）
      const scrollTableToTop = async (expectSmallCount?: number) => {
        for (let up = 0; up < 8; up++) {
          const atTop =
            (layout.minRowNumber === 1 && layout.rows.some((r) => r.rowNumber === 1) && Boolean(layout.workTitle || layout.workDeleteBtns.length > 0)) ||
            (expectSmallCount !== undefined &&
              expectSmallCount <= 4 &&
              layout.workDeleteBtns.length === expectSmallCount &&
              Boolean(layout.workTitle));
          if (atTop) break;
          if (layout.tableScrollPoint) {
            await scrollAt(layout.tableScrollPoint.localX, layout.tableScrollPoint.localY, 1080, 3);
          }
          await scrollAt(outerX, outerY, 1800, 2);
          ({ res: curObs, layout } = await observeFast(false, false));
          if (layout.isEmptyWorkTable) break;
        }
      };

      // 测量当前真实总行数（自适应步长 + 外层锚点防穿透，避免到底后把外层页面猛甩到最下方）：
      const measureActualRows = async (): Promise<number> => {
        if (layout.isEmptyWorkTable) return 0;
        if (layout.rows.length === 0 && layout.workDeleteBtns.length === 0) {
          await scrollAt(outerX, outerY, 1800, 2);
          ({ res: curObs, layout } = await observeFast(false, false));
          if (layout.isEmptyWorkTable) return 0;
        }
        // 仅当从第 1 行开始且可见总行数 <= 4 行时，不可能存在表内滚动条，可直接返回
        if (
          layout.maxRowNumber > 0 &&
          layout.maxRowNumber <= 4 &&
          layout.workDeleteBtns.length <= 4 &&
          layout.minRowNumber <= 1
        ) {
          return Math.max(layout.maxRowNumber, layout.workDeleteBtns.length);
        }

        await updateHudSafe('✦ 正在平滑滚到表内底部核对总行数...');
        let stableRounds = 0;
        let bestMax = Math.max(layout.maxRowNumber, layout.workDeleteBtns.length);
        const refAddY = layout.workAddBtn?.center.localY ?? null;

        for (let r = 0; r < 14; r++) {
          const pt = layout.tableScrollPoint;
          if (!pt) break;
          const wheelX =
            stableRounds === 1 ? Math.min(win.width - 140, pt.localX + 90) : pt.localX;
          // 离目标行数还远时快速滑行，接近底部或探测触底时改用单步轻滚，绝不把外层页面猛甩到底部
          const farFromBottom = bestMax + 14 < targetRows && stableRounds === 0;
          const deltaY = farFromBottom ? -960 : stableRounds >= 1 ? -360 : -640;
          const times = farFromBottom ? 2 : 1;
          await scrollAt(wheelX, pt.localY, deltaY, times);
          ({ res: curObs, layout } = await observeFast(false, false));
          if (layout.isEmptyWorkTable) return 0;

          if (layout.rows.length === 0 && layout.workDeleteBtns.length === 0) {
            // 表内滚动条已触底且余量带动了外层，一次拉回外层顶部区并结束
            await scrollAt(outerX, outerY, 1200, 1);
            ({ res: curObs, layout } = await observeFast(false, false));
            bestMax = Math.max(bestMax, layout.maxRowNumber);
            break;
          }

          const curMax = layout.maxRowNumber;
          if (curMax > bestMax) {
            bestMax = curMax;
            stableRounds = 0;
          } else {
            stableRounds += 1;
          }

          // 若表外「添加」按钮纵坐标明显上移，说明表内滚动条已 100% 触底并开始轻微带动外层，立刻扶正外层并退出！
          if (
            refAddY !== null &&
            layout.workAddBtn &&
            layout.workAddBtn.center.localY < refAddY - 18
          ) {
            await scrollAt(outerX, outerY, 480, 1);
            ({ res: curObs, layout } = await observeFast(false, false));
            bestMax = Math.max(bestMax, layout.maxRowNumber);
            break;
          }

          if ((bestMax > 6 || layout.minRowNumber > 1) && stableRounds >= 1) break;
          if (stableRounds >= 2) break;
        }
        return bestMax;
      };

      // 确保工作表下方的「添加」按钮在视口内（不再抛 FallbackToAgentError，防止在表单内误切去跑 20 轮慢模型）
      const ensureWorkAddBtn = async (): Promise<ObservedRawElement> => {
        if (layout.workAddBtn) return layout.workAddBtn;
        // 先回顶再适度微滚寻找工作表下方的「添加」
        await scrollAt(outerX, outerY, 1800, 2);
        ({ res: curObs, layout } = await observeFast(false, false));
        if (layout.workAddBtn) return layout.workAddBtn;
        for (let i = 0; i < 4; i++) {
          await scrollAt(outerX, outerY, -320, 1);
          ({ res: curObs, layout } = await observeFast(false, false));
          if (layout.workAddBtn) return layout.workAddBtn;
        }
        throw new Error('未能定位「工作内容情况」表下方的「添加」按钮，请确认表单未被弹窗遮挡后重试');
      };

      let actualRows = await measureActualRows();
      let totalAddedInRun = 0;
      const maxAllowedTotalAdd = targetRows + 6;
      await updateHudSafe(`✦ 正在校准工作内容行数（当前 ${actualRows} 行 → 目标 ${targetRows} 条）...`);
      setStep('fill_work_items', {
        detail: `检测到当前 ${actualRows} 行，目标 ${targetRows} 条，正在校准行数`,
      });

      for (let adjust = 0; adjust < 12 && actualRows !== targetRows; adjust++) {
        if (actualRows < targetRows) {
          const diff = targetRows - actualRows;
          if (totalAddedInRun + diff > maxAllowedTotalAdd) {
            throw new Error(
              `本轮累计加行（${totalAddedInRun} + ${diff}）超过安全上限（${maxAllowedTotalAdd}），已立即停止防止重复加行`,
            );
          }
          await updateHudSafe(`✦ 正在智能添加 ${diff} 行工作内容...`);
          setStep('fill_work_items', {
            detail: `当前 ${actualRows} 行，正在本地智能加行 +${diff} 行`,
          });
          const btn = await ensureWorkAddBtn();
          let curX = btn.center.localX;
          let curY = btn.center.localY;
          let clicked = 0;
          let locked = actualRows >= 6;

          while (clicked < diff) {
            throwIfAborted(options.signal);
            const remaining = diff - clicked;
            if (locked && remaining > 1) {
              await updateHudSafe(`✦ 表高已锁定，正在高速连点补齐剩余 ${remaining} 行...`, 'normal', { localX: curX, localY: curY });
              const tB = Date.now();
              const bRes = await desktop.batchClick(win.windowId, curX, curY, remaining, {
                delayMs: 115,
                expectedProcess,
                targetLabel: '工作内容添加按钮',
              });
              actionMs += Date.now() - tB;
              clicked += bRes.clicked;
              break;
            }
            await clickPt(curX, curY, '工作内容添加按钮');
            clicked += 1;
            if (clicked >= diff) break;
            const w0 = Date.now();
            await sleepAbortable(140, options.signal);
            waitMs += Date.now() - w0;
            ({ res: curObs, layout } = await observeFast(false, false));
            if (layout.workAddBtn) {
              const dy = Math.abs(layout.workAddBtn.center.localY - curY);
              curX = layout.workAddBtn.center.localX;
              curY = layout.workAddBtn.center.localY;
              if (dy <= 6 && (actualRows + clicked >= 6 || clicked >= 2)) {
                locked = true;
              }
            } else {
              await scrollAt(outerX, outerY, -320, 1);
              ({ res: curObs, layout } = await observeFast(false, false));
              if (!layout.workAddBtn) break;
              curX = layout.workAddBtn.center.localX;
              curY = layout.workAddBtn.center.localY;
            }
          }
          totalAddedInRun += clicked;
          const wAfter = Date.now();
          await sleepAbortable(200, options.signal);
          waitMs += Date.now() - wAfter;
          ({ res: curObs, layout } = await observeFast(false, false));
          actualRows = await measureActualRows();
        } else {
          const excess = actualRows - targetRows;
          await updateHudSafe(`✦ 当前多出 ${excess} 行，正在回到表顶固定位置一次性高速删除...`);
          setStep('fill_work_items', {
            detail: `当前多出 ${excess} 行（${actualRows} vs ${targetRows}），正在表顶固定位置高速连删`,
          });
          // 关键优化：绝不在表底点最后一行「删除」（点完最后一行表格高度回缩会导致按钮跑掉、画面上下反复抽动）！
          // 先统一滚回表顶，锁定第 1 行「删除」按钮：删掉第 1 行后下方行会自动上移补位到完全相同的像素坐标，一次连点丝滑删完！
          await scrollTableToTop();
          const firstDel = layout.workDeleteBtns[0];
          if (!firstDel) {
            throw new Error('未能定位表格顶部的「删除」按钮，请手动清除草稿后重试');
          }
          const batchCount = Math.min(excess, 60);
          await updateHudSafe(
            `✦ 正在表顶固定坐标高速连删多余的 ${batchCount} 行...`,
            'normal',
            firstDel.center,
          );
          const tDel = Date.now();
          await desktop.batchClick(win.windowId, firstDel.center.localX, firstDel.center.localY, batchCount, {
            delayMs: 110,
            expectedProcess,
            targetLabel: '首行删除按钮',
          });
          actionMs += Date.now() - tDel;
          const wAfter = Date.now();
          await sleepAbortable(220, options.signal);
          waitMs += Date.now() - wAfter;
          ({ res: curObs, layout } = await observeFast(false, false));
          actualRows = await measureActualRows();
        }
      }

      if (actualRows !== targetRows) {
        throw new Error(
          `工作内容表实际行数为 ${actualRows} 行，与本周周报条数（${targetRows} 条）不一致，已停止填写防止溢出`,
        );
      }

      // 滚回表顶确认第 1 行可见
      await updateHudSafe(`✦ 行数已精确对准 ${targetRows} 行，正在回到第 1 行开始批填...`);
      setStep('fill_work_items', { detail: `行数已校准为 ${targetRows} 行，正在滚回第 1 行准备批填` });
      await scrollTableToTop(targetRows);

      // 确定第 1 行「工作内容」输入框精确坐标（即使单数字 1 被 OCR 漏认，已滚回表顶时的第 1 个删除按钮水平线 100% 即为第 1 行！）
      let startX: number | null = null;
      let startY: number | null = null;
      const row1 = layout.rows.find((r) => r.rowNumber === 1) ?? (layout.minRowNumber <= 1 ? layout.rows[0] : undefined);
      if (row1) {
        startX = row1.contentClickX;
        startY = row1.rowY;
      } else if (layout.workDeleteBtns.length > 0) {
        const firstDel = layout.workDeleteBtns[0];
        startY = firstDel.center.localY;
        const sameRowPh = curObs.elements.find(
          (e) =>
            /请[输]?入/.test(cleanLabel(e.label)) &&
            Math.abs(e.center.localY - firstDel.center.localY) <= 34 &&
            e.center.localX < firstDel.bounds.left - 80,
        );
        startX = sameRowPh
          ? sameRowPh.center.localX
          : layout.workColHeader
            ? layout.workColHeader.center.localX
            : Math.max(Math.round(win.width * 0.42), firstDel.center.localX - 410);
      }

      if (startX === null || startY === null) {
        throw new Error('滚回表顶后未能定位第 1 行工作内容输入框，请手动检查表单位置后重试');
      }

      await updateHudSafe(`✦ 正在高速填入全部 ${targetRows} 条工作内容（进度 100%）...`, 'normal', { localX: startX, localY: startY });
      setStep('fill_work_items', { detail: `正在高速批填 ${targetRows} 条工作内容（进度 100%）` });
      const tFill = Date.now();
      const fillRes = await desktop.batchFillRows(
        win.windowId,
        startX,
        startY,
        parsed.workItems,
        {
          progressValue: '100',
          clipboardDelayMs: 40,
          pasteDelayMs: 130,
          tabDelayMs: 65,
          expectedProcess,
        },
      );
      await desktop.pressKey(win.windowId, 'tab', {
        modifiers: ['shift'],
        expectedProcess,
        delayMs: 55,
      });
      await desktop.pressKey(win.windowId, 'home', {
        modifiers: ['cmdorctrl'],
        expectedProcess,
        delayMs: 55,
      });
      actionMs += Date.now() - tFill;
      filledWorkItemCount = fillRes.filledCount;

      const wDone = Date.now();
      await sleepAbortable(180, options.signal);
      waitMs += Date.now() - wDone;
      ({ res: curObs, layout } = await observeFast(false, false));

      setStep('fill_work_items', {
        status: 'done',
        detail: `已精确校准 ${targetRows} 行并高速填入 ${filledWorkItemCount} 条工作内容（进度 100%）`,
      });
    });

    // 第 5 步：填写底部三字段（「项目耗时」「下周工作简单说明」「总工时」）
    await runStep('fill_bottom_fields', async () => {
      const hasAnyBottom =
        Boolean(parsed.projectHoursText) ||
        Boolean(parsed.nextWeekSummary) ||
        Boolean(parsed.totalHours);
      if (!hasAnyBottom) {
        skippedBottomFields.push(...parsed.missingBottomFields);
        setStep('fill_bottom_fields', {
          status: 'skipped',
          detail: '非研发四组模板（缺少底部三字段），跳过',
        });
        return;
      }

      await updateHudSafe('✦ 正在填写底部项目耗时、下周说明与总工时...');
      // 辅助：滚动外层不仅要让标题出现，还要在标题下方留出足够高度（例如「项目耗时」下方需留 ~360px 才能完整露出其表体与「添加」按钮）
      const ensureHeadingVisible = async (
        picker: (l: OcrFormLayout) => ObservedRawElement | null,
        requiredSpaceBelowPx = 110,
      ): Promise<ObservedRawElement | null> => {
        for (let i = 0; i < 8; i++) {
          const found = picker(layout);
          if (found && found.bounds.bottom + requiredSpaceBelowPx <= win.height) {
            return found;
          }
          const prevTop = found?.bounds.top ?? null;
          await scrollAt(outerX, outerY, -540, 1);
          ({ res: curObs, layout } = await observeFast(false, false));
          const after = picker(layout);
          // 外层已滚到最底部无法再下移时，直接返回当前可见标题
          if (after && prevTop !== null && Math.abs(after.bounds.top - prevTop) <= 8) {
            return after;
          }
        }
        return picker(layout);
      };

      const pasteAt = async (x: number, y: number, text: string, label: string, useType = false) => {
        await clickPt(x, y, label);
        const t0 = Date.now();
        await desktop.pressKey(win.windowId, 'a', {
          modifiers: ['cmdorctrl'],
          expectedProcess,
          delayMs: 45,
        });
        await desktop.pressKey(win.windowId, 'backspace', { expectedProcess, delayMs: 35 });
        if (useType) {
          await desktop.typeText(win.windowId, text, { expectedProcess, delayMs: 40 });
        } else {
          await desktop.pasteText(win.windowId, text, { expectedProcess });
        }
        actionMs += Date.now() - t0;
      };

      // 1) 项目耗时（必须先滚出下方 360px 空间露出「暂无数据 + 添加」按钮；空表先点「添加」出第 1 行，绝不在无输入框时对表头按 Ctrl+A 导致整页蓝选！）
      if (parsed.projectHoursText) {
        const phTitle = await ensureHeadingVisible((l) => l.projectHoursTitle, 360);
        if (phTitle) {
          let phRef = layout.projectHoursTitle ?? phTitle;
          let phNextY = layout.nextWeekTitle ? layout.nextWeekTitle.bounds.top : win.height - 16;

          const findPhDataSignals = () => {
            const rowDel =
              curObs.elements.find(
                (e) =>
                  /^(?:删除|亂除)$/.test(cleanLabel(e.label)) &&
                  e.center.localX >= win.width * 0.45 &&
                  e.center.localY > phRef.bounds.bottom + 40 &&
                  e.center.localY < phNextY,
              ) ?? null;
            const placeholders = curObs.elements
              .filter(
                (e) =>
                  /请[输]?入/.test(cleanLabel(e.label)) &&
                  e.center.localY > phRef.bounds.bottom + 40 &&
                  e.center.localY < phNextY &&
                  e.center.localX >= win.width * 0.2,
              )
              .sort((a, b) => a.center.localX - b.center.localX);
            return { rowDel, placeholders };
          };

          let { rowDel: phRowDel, placeholders: phPlaceholders } = findPhDataSignals();
          const needClickPhAdd =
            Boolean(layout.projectHoursEmptyHint) ||
            (!phRowDel && phPlaceholders.length === 0 && Boolean(layout.projectHoursAddBtn));

          if (needClickPhAdd && layout.projectHoursAddBtn) {
            await updateHudSafe('✦ 正在为「项目耗时」添加数据行...', 'normal', layout.projectHoursAddBtn.center);
            await clickPt(
              layout.projectHoursAddBtn.center.localX,
              layout.projectHoursAddBtn.center.localY,
              '项目耗时添加按钮',
            );
            const wPh = Date.now();
            await sleepAbortable(280, options.signal);
            waitMs += Date.now() - wPh;
            ({ res: curObs, layout } = await observeFast(false, false));
            phRef = layout.projectHoursTitle ?? phRef;
            phNextY = layout.nextWeekTitle ? layout.nextWeekTitle.bounds.top : win.height - 16;
            ({ rowDel: phRowDel, placeholders: phPlaceholders } = findPhDataSignals());
          }

          // 若仍为「暂无数据」空表（没有任何可编辑行），绝不盲点按 Ctrl+A，防止触发整页全选变蓝
          if (layout.projectHoursEmptyHint && !phRowDel && phPlaceholders.length === 0) {
            skippedBottomFields.push('项目耗时');
          } else {
            const phHeaderEls = curObs.elements.filter(
              (e) =>
                e.center.localY > phRef.bounds.bottom + 20 &&
                e.center.localY < phRef.bounds.bottom + 135 &&
                e.center.localX >= win.width * 0.2,
            );
            const phProjHeader = phHeaderEls.find((e) => /项目$/.test(cleanLabel(e.label))) ?? null;
            const phHoursHeader =
              phHeaderEls.find((e) => /耗时|小时/.test(cleanLabel(e.label))) ?? null;
            const phHeaderBottom =
              phProjHeader?.bounds.bottom ??
              phHoursHeader?.bounds.bottom ??
              phRef.bounds.bottom + 92;

            // 第 1 行输入框的真实纵坐标：优先对齐该行右侧「删除」按钮或占位符，兜底取表头底边下方 +54px（严禁点在 +92 表头上！）
            const rowY =
              phRowDel?.center.localY ??
              phPlaceholders[0]?.center.localY ??
              Math.min(phNextY - 24, phHeaderBottom + 54);
            const projX =
              phPlaceholders[0]?.center.localX ??
              (phProjHeader ? phProjHeader.bounds.left + 65 : phRef.bounds.left + 165);
            const hoursX =
              phPlaceholders[1]?.center.localX ??
              (phHoursHeader ? phHoursHeader.center.localX : projX + 225);

            const { project, hours } = splitProjectHoursPair(parsed.projectHoursText);
            if (hours) {
              await pasteAt(projX, rowY, project, '项目耗时项目列', false);
              await pasteAt(hoursX, rowY, hours, '项目耗时数值列', true);
            } else {
              await pasteAt(projX, rowY, parsed.projectHoursText, '项目耗时输入框', false);
            }
            filledBottomFields.push('项目耗时');
          }
        } else {
          skippedBottomFields.push('项目耗时');
        }
      } else {
        skippedBottomFields.push('项目耗时');
      }

      // 2) 下周工作简单说明（无边框内联输入区位于标题正下方 +32px、左起 +42px）
      if (parsed.nextWeekSummary) {
        const nwTitle = await ensureHeadingVisible((l) => l.nextWeekTitle, 100);
        if (nwTitle) {
          const nwPlaceholder = curObs.elements.find(
            (e) =>
              /请[输]?入/.test(cleanLabel(e.label)) &&
              e.center.localY > nwTitle.bounds.bottom &&
              e.center.localY < nwTitle.bounds.bottom + 95 &&
              e.center.localX >= win.width * 0.2,
          );
          const x = nwPlaceholder?.center.localX ?? nwTitle.bounds.left + 42;
          const y = nwPlaceholder?.center.localY ?? Math.min(win.height - 28, nwTitle.bounds.bottom + 32);
          await pasteAt(x, y, parsed.nextWeekSummary, '下周工作简单说明输入框', false);
          filledBottomFields.push('下周工作简单说明');
        } else {
          skippedBottomFields.push('下周工作简单说明');
        }
      } else {
        skippedBottomFields.push('下周工作简单说明');
      }

      // 3) 总工时（位于标题正下方 +32px、左起 +42px；填完按一次方向右键收起光标，确保整页无任何蓝底选区）
      if (parsed.totalHours) {
        const thTitle = await ensureHeadingVisible((l) => l.totalHoursTitle, 90);
        if (thTitle) {
          const thPlaceholder = curObs.elements.find(
            (e) =>
              /请[输]?入/.test(cleanLabel(e.label)) &&
              e.center.localY > thTitle.bounds.bottom &&
              e.center.localY < thTitle.bounds.bottom + 85 &&
              e.center.localX >= win.width * 0.2,
          );
          const x = thPlaceholder?.center.localX ?? thTitle.bounds.left + 42;
          const y = thPlaceholder?.center.localY ?? Math.min(win.height - 28, thTitle.bounds.bottom + 32);
          await pasteAt(x, y, parsed.totalHours, '总工时输入框', true);
          await desktop.pressKey(win.windowId, 'right', { expectedProcess, delayMs: 30 });
          filledBottomFields.push('总工时');
        } else {
          skippedBottomFields.push('总工时');
        }
      } else {
        skippedBottomFields.push('总工时');
      }

      setStep('fill_bottom_fields', {
        status: 'done',
        detail:
          filledBottomFields.length > 0
            ? `已填写：${filledBottomFields.join('、')}`
            : '未定位到底部字段，已跳过',
      });
    });

    // 第 6 步：截取最终草稿留底截图（绝不点击提交）
    await runStep('verify_draft', async () => {
      const tCap = Date.now();
      const cap = await desktop.captureWindow(win.windowId, {
        bringToFront: false,
        maxEdge: 1280,
        jpegQuality: 80,
      });
      screenshotMs += Date.now() - tCap;
      finalScreenshotDataUrl = cap.dataUrl;
      await updateHudSafe(`✓ 周报草稿已填好（共 ${filledWorkItemCount} 条），请核对后手动提交`, 'success');
      setTimeout(() => {
        void desktop.hideHud?.().catch(() => {});
      }, 1800);
      setStep('verify_draft', {
        status: 'done',
        detail: '已停留在草稿状态，未点击提交，请核对后手动提交（全程 0 次模型推理）',
        thumbnailDataUrl: finalScreenshotDataUrl,
      });
    });

    return {
      ok: true,
      parsed,
      filledWorkItemCount,
      filledBottomFields,
      skippedBottomFields,
      visionProviderName: '本地 UIA + 离线 OCR',
      visionModel: 'native-ocr',
      finalScreenshotDataUrl,
      timings: buildTimings(),
    };
  } catch (err) {
    if (err instanceof FallbackToAgentError) throw err;
    const isAbort = err instanceof FastAbortedError || (err instanceof Error && err.name === 'AbortError');
    const message = err instanceof Error ? err.message : String(err);
    if (desktop.updateHud) {
      try {
        const wInfo = await desktop.findDingTalk().catch(() => null);
        if (wInfo) {
          await desktop.updateHud(
            wInfo.windowId,
            isAbort ? '✕ 已停止自动填写' : `✕ 自动填写未完成：${message.slice(0, 36)}`,
            { tone: 'error' },
          );
        }
      } catch {}
      setTimeout(() => {
        void desktop.hideHud?.().catch(() => {});
      }, 1800);
    }
    const failedObj = steps.find((s) => s.id === currentStepId);
    return {
      ok: false,
      aborted: isAbort,
      failedStep: failedObj?.title ?? currentStepId,
      error: isAbort ? '已按你的要求停止自动填写，请手动检查钉钉草稿' : `${message}（请手动完成剩余部分）`,
      parsed,
      filledWorkItemCount,
      filledBottomFields,
      skippedBottomFields,
      finalScreenshotDataUrl,
      timings: buildTimings(),
    };
  }
}
