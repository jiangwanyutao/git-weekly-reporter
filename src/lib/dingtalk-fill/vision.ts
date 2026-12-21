import type { WindowCaptureResult } from '../computer.ts';
import { imagePointToWindowLocal, type ImagePoint, type WindowLocalPoint } from './coords.ts';
import { assertClickTargetAllowed } from './safety.ts';

export interface LocatedTarget {
  found: boolean;
  imagePoint?: ImagePoint;
  localPoint?: WindowLocalPoint;
  note?: string;
}

export interface ImageRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface WindowLocalRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type DingTalkPageState = 'weekly_form' | 'log_home' | 'template_list' | 'other';

export interface PageNavLocateResult {
  pageState: DingTalkPageState;
  targets: {
    logNav: LocatedTarget;
    writeLogTab: LocatedTarget;
    rd4Template: LocatedTarget;
    clearDraftBtn: LocatedTarget;
  };
}

export interface TableControlsLocateResult {
  isEmptyTable: boolean;
  visibleRowCount: number;
  minRowNumber: number;
  maxRowNumber: number;
  hasInternalScroll: boolean;
  atScrollBottom: boolean;
  atScrollTop: boolean;
  lastRowContentPreview: string;
  tableRect: ImageRect | null;
  tableLocalRect: WindowLocalRect | null;
  addBtnBetweenTables: boolean;
  projectHoursVisible: boolean;
  projectHoursContentText: string;
  targets: {
    firstDeleteBtn: LocatedTarget;
    lastDeleteBtn: LocatedTarget;
    addRowBtn: LocatedTarget;
    firstContentInput: LocatedTarget;
    scrollbarThumb?: LocatedTarget;
  };
}

export interface BottomFieldsLocateResult {
  projectHoursEmpty: boolean;
  projectHoursContentText: string;
  headingsConfirmed: {
    projectHours: boolean;
    nextWeek: boolean;
    totalHours: boolean;
  };
  targets: {
    projectHoursAddBtn: LocatedTarget;
    projectHoursDeleteBtn: LocatedTarget;
    projectHoursInput: LocatedTarget;
    projectHoursValueInput: LocatedTarget;
    nextWeekInput: LocatedTarget;
    totalHoursInput: LocatedTarget;
  };
}

// 从模型返回文本中提取 JSON 对象（兼容 ```json 代码块）
export function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`看图模型未返回有效 JSON：${trimmed.slice(0, 160)}`);
  }
  const jsonText = candidate.slice(start, end + 1);
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('根节点不是 JSON 对象');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `看图模型返回的 JSON 无法解析：${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function parseSingleTarget(
  raw: unknown,
  label: string,
  capture: Pick<WindowCaptureResult, 'imageWidth' | 'imageHeight' | 'windowWidth' | 'windowHeight'>,
): LocatedTarget {
  assertClickTargetAllowed(label);
  if (!raw || typeof raw !== 'object') {
    return { found: false };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.found === false) {
    return { found: false, note: typeof obj.note === 'string' ? obj.note : undefined };
  }
  const x = typeof obj.x === 'number' ? obj.x : Number(obj.x);
  const y = typeof obj.y === 'number' ? obj.y : Number(obj.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { found: false };
  }
  // 容错：极少数模型忽略像素要求返回 [0,1] 归一化坐标时自动还原为截图像素
  const imgX = x > 0 && x <= 1 && y > 0 && y <= 1 ? x * capture.imageWidth : x;
  const imgY = x > 0 && x <= 1 && y > 0 && y <= 1 ? y * capture.imageHeight : y;
  if (imgX < 0 || imgY < 0 || imgX > capture.imageWidth || imgY > capture.imageHeight) {
    return { found: false, note: `坐标越界 (${Math.round(imgX)}, ${Math.round(imgY)})` };
  }
  const imagePoint = { x: Math.round(imgX), y: Math.round(imgY) };
  const localPoint = imagePointToWindowLocal(imagePoint, capture);
  return {
    found: true,
    imagePoint,
    localPoint,
    note: typeof obj.note === 'string' ? obj.note : undefined,
  };
}

function parseImageRect(
  raw: unknown,
  capture: Pick<WindowCaptureResult, 'imageWidth' | 'imageHeight' | 'windowWidth' | 'windowHeight'>,
): { imageRect: ImageRect | null; localRect: WindowLocalRect | null } {
  if (!raw || typeof raw !== 'object') {
    return { imageRect: null, localRect: null };
  }
  const obj = raw as Record<string, unknown>;
  const left = Number(obj.left);
  const top = Number(obj.top);
  const right = Number(obj.right);
  const bottom = Number(obj.bottom);
  if (
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    !Number.isFinite(right) ||
    !Number.isFinite(bottom)
  ) {
    return { imageRect: null, localRect: null };
  }
  const isNormalized =
    left >= 0 && left <= 1 && top >= 0 && top <= 1 && right > 0 && right <= 1 && bottom > 0 && bottom <= 1;
  const l = Math.max(0, Math.min(capture.imageWidth, Math.round(isNormalized ? left * capture.imageWidth : left)));
  const t = Math.max(0, Math.min(capture.imageHeight, Math.round(isNormalized ? top * capture.imageHeight : top)));
  const r = Math.max(0, Math.min(capture.imageWidth, Math.round(isNormalized ? right * capture.imageWidth : right)));
  const b = Math.max(0, Math.min(capture.imageHeight, Math.round(isNormalized ? bottom * capture.imageHeight : bottom)));
  if (r - l < 40 || b - t < 30) {
    return { imageRect: null, localRect: null };
  }
  const tl = imagePointToWindowLocal({ x: l, y: t }, capture);
  const br = imagePointToWindowLocal({ x: r, y: b }, capture);
  return {
    imageRect: { left: l, top: t, right: r, bottom: b },
    localRect: { left: tl.localX, top: tl.localY, right: br.localX, bottom: br.localY },
  };
}

// 批量视觉定位 Prompt 1：一次调用判断当前页面状态并返回导航按钮像素坐标
export function buildPageNavPrompt(capture: Pick<WindowCaptureResult, 'imageWidth' | 'imageHeight'>): string {
  const { imageWidth: w, imageHeight: h } = capture;
  return `你是桌面 UI 坐标定位助手。这张截图是钉钉桌面客户端，分辨率为 ${w}x${h} 像素（左上角为 (0,0)，右下角为 (${w},${h})）。
请仔细观察整张截图，找出下面 4 个按钮中**当前画面可见**的全部目标，并返回每个目标的**中心整数像素坐标**（0~${w} 和 0~${h}；绝对不要返回「提交」「发送」按钮坐标）。

4 个目标按钮说明：
1. logNav：最左侧灰色应用栏（x < 100）里的「日志」图标
2. writeLogTab：「钉钉日志」列表栏顶部的**宽蓝色按钮「+ 写日志」**（通常在 x=120~260 区域；注意最左侧应用栏 x<100 里的「写日志」标签页不是这个按钮，请不要返回左侧标签页！）
3. rd4Template：顶部或模板选择区里的「研发四组周报」模板按钮（如果中央白色纸张上已有大标题「研发四组周报」和「* 工作内容情况」，说明已在表单内，无需再选模板）
4. clearDraftBtn：表单白纸右侧竖排白色悬浮工具条里**从上往下第 2 个（正中间、橡皮擦图标、上方是「工作回顾」、下方是「模板二维码」）且明确写着「清除草稿」**的按钮坐标（务必瞄准第 2 个**橡皮擦图标正中央**，不要偏下点到按钮底缘或第 3 个「模板二维码」；如果中间第 2 个按钮写的是「导入上篇」，必须填 {"found": false}）

pageState 判断规则（严禁把只读日志列表预览页误判成 weekly_form！）：
- 若左上角有宽蓝色「+ 写日志」按钮，或能看到「我收到的」「我发出的」「只看未读」「全部已读」「评论…的日志」：即使右侧预览了历史「xxx的研发四组周报 / 工作内容情况 / 项目耗时」，这也是只读列表页，pageState **必须是 "log_home"**！
- 仅当画面上**没有**左上角「+ 写日志」列表栏，且中央是可编辑表单（有「切换模板」「删除」「添加」「请输入」「清除草稿 / 导入上篇」等编辑控件）时：pageState 才是 "weekly_form"
- 否则若画面为日志模板选择卡片列表：pageState 是 "template_list"
- 否则：pageState 是 "other"

只输出严格 JSON（所有坐标必须按截图真实像素测量；不可见填 {"found": false}）：
{
  "pageState": "log_home|weekly_form|template_list|other",
  "targets": {
    "logNav": {"found": false},
    "writeLogTab": {"found": false},
    "rd4Template": {"found": false},
    "clearDraftBtn": {"found": false}
  }
}`;
}

export function parsePageNavResponse(
  raw: string,
  capture: Pick<WindowCaptureResult, 'imageWidth' | 'imageHeight' | 'windowWidth' | 'windowHeight'>,
): PageNavLocateResult {
  const obj = extractJsonObject(raw);
  const rawState = String(obj.pageState ?? 'other');
  const pageState: DingTalkPageState =
    rawState === 'weekly_form' || rawState === 'template_list' || rawState === 'log_home'
      ? rawState
      : 'other';
  const t = (obj.targets && typeof obj.targets === 'object' ? obj.targets : {}) as Record<string, unknown>;
  return {
    pageState,
    targets: {
      logNav: parseSingleTarget(t.logNav, '日志入口', capture),
      writeLogTab: parseSingleTarget(t.writeLogTab, '写日志按钮', capture),
      rd4Template: parseSingleTarget(t.rd4Template, '研发四组周报模板', capture),
      clearDraftBtn: parseSingleTarget(t.clearDraftBtn, '清除草稿按钮', capture),
    },
  };
}

// 批量视觉定位 Prompt 2：读取「工作内容情况」表的真实序号、表体矩形边界、滚动位置与控件坐标
export function buildTableControlsPrompt(
  capture: Pick<WindowCaptureResult, 'imageWidth' | 'imageHeight'>,
): string {
  const { imageWidth: w, imageHeight: h } = capture;
  return `你是桌面 UI 坐标与内容读取助手。这张截图是钉钉「研发四组周报」表单，分辨率为 ${w}x${h} 像素（左上角 (0,0)，右下角 (${w},${h})）。
请仔细查看顶部「工作内容情况」明细表（表头为「序号 | * 工作内容 | * 进度（%） | 操作」），绝对不要与下方「项目耗时」表混淆，也绝对不要返回「提交」「发送」按钮坐标。

字段说明：
- isEmptyTable：「工作内容情况」表本身在画面上且显示「暂无数据」且没有任何数据行（boolean；切勿把下方「项目耗时」表的「暂无数据」当成本表空表；若「工作内容情况」表已滚出画面填 false）
- visibleRowCount：「工作内容情况」表当前在画面上可见的数据行数（整数，暂无数据填 0）
- minRowNumber：当前可见行里最上方那一行「序号」列的整数数字（如最上面一行序号是 1 填 1，如果是 19 填 19；暂无数据填 0）
- maxRowNumber：当前可见行里最下方那一行「序号」列的整数数字（如最下面一行序号是 6 填 6，如果是 25 填 25；暂无数据填 0）
- hasInternalScroll：「工作内容情况」表右侧是否出现可滚动的垂直滚动条滑块（注意：如果滑块占满整条轨道或没有轨道，说明没有溢出可滚内容，填 false）
- atScrollBottom：当没有表内滚动条，或表内右侧垂直滚动条滑块已经贴近最底部箭头时填 true；滑块下方仍有空白轨道可继续往下滚时填 false
- atScrollTop：当没有表内滚动条，或当前最上方完整可见行的序号为 1 且滑块在顶部时填 true；否则填 false
- lastRowContentPreview：当前可见最下面那一行（序号等于 maxRowNumber 的那一行）「工作内容」输入框里当前肉眼可见的文字原文（原样抄写，不要改写；空框或暂无数据填 ""）
- tableRect：「工作内容情况」明细表数据行区域（仅包含行数据 1..N，不含上方大标题也不含下方「添加」按钮；right 必须包含表体最右侧灰色垂直滚动条轨道外边缘）在截图中的矩形边界 {"left": 整数, "top": 整数, "right": 整数, "bottom": 整数}；若表格未出现在画面上填 null
- addBtnBetweenTables：「工作内容情况」表的「添加」按钮是否在当前视口内、位于「工作内容情况」表格底边之下，且在下方「项目耗时」标题之上（boolean；注意不能错认成「项目耗时」下面的「添加」按钮）
- projectHoursVisible：当前画面上是否能看到下方「项目耗时」标题或表格（boolean）
- projectHoursTitleY：若画面上能看到「项目耗时」标题，返回「项目耗时」文字的纵坐标 Y（整数像素）；看不到填 null
- projectHoursContentText：若画面上能看到「项目耗时」表的数据行，原样抄写其「* 项目」列和「* 耗时（小时）」列中的全部文字（空表显示「暂无数据」或看不到则填 ""）
- targets.firstDeleteBtn：「工作内容情况」表当前可见最上方第 1 行右侧蓝色「删除」文字中心坐标
- targets.lastDeleteBtn：「工作内容情况」表当前可见最下方最后一行（序号=maxRowNumber）右侧蓝色「删除」文字中心坐标
- targets.addRowBtn：「工作内容情况」表灰色横向滚动条**正下方**独立圆角矩形按钮「添加」的两个字中心坐标（不是「项目耗时」的添加按钮）
- targets.firstContentInput：序号列明确写着「1」的那一行中、**写着占位符「请输入」的「* 工作内容」矩形输入框的正中心坐标**（务必瞄准输入框内部正中央，不要点到左侧空白边距或右侧写着「0-100」的「* 进度（%）」输入框！若序号 1 未完整显示在当前视口内，必须填 {"found": false}）
- targets.scrollbarThumb：「工作内容情况」表最右侧灰色垂直滚动条滑块（深灰色可拖动条）的正中心坐标；若无滚动条滑块填 {"found": false}

只输出严格 JSON（所有坐标必须按截图真实像素测量，不可见填 {"found": false}）：
{
  "isEmptyTable": false,
  "visibleRowCount": 0,
  "minRowNumber": 0,
  "maxRowNumber": 0,
  "hasInternalScroll": false,
  "atScrollBottom": true,
  "atScrollTop": true,
  "lastRowContentPreview": "",
  "tableRect": null,
  "addBtnBetweenTables": false,
  "projectHoursVisible": false,
  "projectHoursTitleY": null,
  "projectHoursContentText": "",
  "targets": {
    "firstDeleteBtn": {"found": false},
    "lastDeleteBtn": {"found": false},
    "addRowBtn": {"found": false},
    "firstContentInput": {"found": false},
    "scrollbarThumb": {"found": false}
  }
}`;
}

export function parseTableControlsResponse(
  raw: string,
  capture: Pick<WindowCaptureResult, 'imageWidth' | 'imageHeight' | 'windowWidth' | 'windowHeight'>,
): TableControlsLocateResult {
  const obj = extractJsonObject(raw);
  const t = (obj.targets && typeof obj.targets === 'object' ? obj.targets : {}) as Record<string, unknown>;
  const visibleRowCount = Math.max(0, Math.round(Number(obj.visibleRowCount) || 0));
  const rawMax = Math.max(0, Math.round(Number(obj.maxRowNumber) || 0));
  const maxRowNumber = visibleRowCount === 0 && Boolean(obj.isEmptyTable) ? 0 : Math.max(visibleRowCount, rawMax);
  const rawMin = Math.max(0, Math.round(Number(obj.minRowNumber) || 0));
  const minRowNumber =
    maxRowNumber === 0
      ? 0
      : rawMin > 0 && rawMin <= maxRowNumber
        ? rawMin
        : Math.max(1, maxRowNumber - Math.max(1, visibleRowCount) + 1);
  const rawPhY = Number(obj.projectHoursTitleY);
  const projectHoursTitleY =
    obj.projectHoursTitleY !== null &&
    obj.projectHoursTitleY !== undefined &&
    Number.isFinite(rawPhY) &&
    rawPhY > 0 &&
    rawPhY <= capture.imageHeight
      ? Math.round(rawPhY)
      : null;

  const { imageRect: rawTableRect, localRect: rawTableLocalRect } = parseImageRect(obj.tableRect, capture);
  // 若识别出的表格矩形中心已落到「项目耗时」标题下方，说明误把「项目耗时」表当成了「工作内容情况」表，直接丢弃
  const tableAboveProjectHours =
    !rawTableRect ||
    projectHoursTitleY === null ||
    (rawTableRect.top + rawTableRect.bottom) / 2 < projectHoursTitleY;
  const tableRect = tableAboveProjectHours ? rawTableRect : null;
  const tableLocalRect = tableAboveProjectHours ? rawTableLocalRect : null;

  // 若「工作内容情况」已被滚出屏幕上方（tableRect 为 null 且未在项目耗时上方看到添加按钮，或项目耗时标题已滚到上半区），绝不能误判为空表
  const scrolledPastWorkTable =
    !tableLocalRect &&
    (!Boolean(obj.addBtnBetweenTables) ||
      (projectHoursTitleY !== null && projectHoursTitleY < capture.imageHeight * 0.45));
  const isEmptyTable =
    !scrolledPastWorkTable &&
    (Boolean(obj.isEmptyTable) || (Boolean(tableLocalRect) && visibleRowCount === 0 && maxRowNumber === 0));
  // 只要首可见行序号 > 1 或最大序号 > 可见行数，表内必然存在溢出滚动（兜底模型漏标 hasInternalScroll）
  const hasInternalScroll =
    !isEmptyTable && (Boolean(obj.hasInternalScroll) || minRowNumber > 1 || maxRowNumber > visibleRowCount);
  const atScrollBottom = isEmptyTable || !hasInternalScroll || Boolean(obj.atScrollBottom);
  const atScrollTop = isEmptyTable || !hasInternalScroll || Boolean(obj.atScrollTop) || minRowNumber === 1;

  const addRowBtn = parseSingleTarget(t.addRowBtn, '工作内容添加按钮', capture);
  // 硬围栏：当画面可见「项目耗时」标题时，「工作内容情况」的「添加」按钮 Y 坐标必须严格在「项目耗时」标题之上
  const addStrictlyAboveProjectHours =
    !addRowBtn.found ||
    !addRowBtn.imagePoint ||
    projectHoursTitleY === null ||
    addRowBtn.imagePoint.y < projectHoursTitleY - 6;
  const addBtnBetweenTables =
    addRowBtn.found &&
    addStrictlyAboveProjectHours &&
    (obj.addBtnBetweenTables === undefined ? true : Boolean(obj.addBtnBetweenTables));

  const firstDeleteBtn = parseSingleTarget(t.firstDeleteBtn, '第一行删除按钮', capture);
  const scrollbarThumb = parseSingleTarget(t.scrollbarThumb, '表内垂直滚动条滑块', capture);
  const rawFirstContent = parseSingleTarget(t.firstContentInput, '第一行工作内容输入框', capture);
  // 硬围栏：「* 工作内容」textarea 实际落在表格 20%~48% 宽度区间，防止偏左点到空白边距（导致首格失焦串 Tab）或偏右点到进度列
  const firstContentInWorkCol =
    !tableRect ||
    !rawFirstContent.found ||
    !rawFirstContent.imagePoint ||
    (rawFirstContent.imagePoint.x >= tableRect.left + (tableRect.right - tableRect.left) * 0.2 &&
      rawFirstContent.imagePoint.x <= tableRect.left + (tableRect.right - tableRect.left) * 0.48);
  let firstContentInput: LocatedTarget = firstContentInWorkCol
    ? rawFirstContent
    : { found: false, note: '坐标落入表内非工作内容输入框区域，已拒收' };
  // 同一行第 1 行的「工作内容」输入框与蓝色「删除」按钮纵坐标水平对齐，若 Y 偏移超过 18px（例如漂到表头）则对齐到第 1 行中心 Y
  if (
    minRowNumber === 1 &&
    firstContentInput.found &&
    firstContentInput.imagePoint &&
    firstDeleteBtn.found &&
    firstDeleteBtn.imagePoint &&
    Math.abs(firstContentInput.imagePoint.y - firstDeleteBtn.imagePoint.y) > 18
  ) {
    const alignedImg = { x: firstContentInput.imagePoint.x, y: firstDeleteBtn.imagePoint.y };
    firstContentInput = {
      found: true,
      imagePoint: alignedImg,
      localPoint: imagePointToWindowLocal(alignedImg, capture),
      note: '已按第 1 行删除按钮水平对齐纵坐标',
    };
  }

  return {
    isEmptyTable,
    visibleRowCount: isEmptyTable ? 0 : visibleRowCount,
    minRowNumber,
    maxRowNumber: isEmptyTable ? 0 : maxRowNumber,
    hasInternalScroll,
    atScrollBottom,
    atScrollTop,
    lastRowContentPreview: typeof obj.lastRowContentPreview === 'string' ? obj.lastRowContentPreview.trim() : '',
    tableRect,
    tableLocalRect,
    addBtnBetweenTables,
    projectHoursVisible: Boolean(obj.projectHoursVisible),
    projectHoursContentText:
      typeof obj.projectHoursContentText === 'string' ? obj.projectHoursContentText.trim() : '',
    targets: {
      firstDeleteBtn,
      lastDeleteBtn: parseSingleTarget(t.lastDeleteBtn, '末行删除按钮', capture),
      addRowBtn,
      firstContentInput,
      scrollbarThumb,
    },
  };
}

// 批量视觉定位 Prompt 3：读取下方三个字段的标题确认、现有内容与输入框坐标（严禁定位提交按钮）
export function buildBottomFieldsPrompt(
  capture: Pick<WindowCaptureResult, 'imageWidth' | 'imageHeight'>,
): string {
  const { imageWidth: w, imageHeight: h } = capture;
  return `你是桌面 UI 坐标与内容读取助手。这张截图是钉钉「研发四组周报」表单的中下半部分，分辨率为 ${w}x${h} 像素（左上角 (0,0)，右下角 (${w},${h})）。
请一次性返回当前画面上**可见**的目标像素坐标（0~${w} 和 0~${h} 整数像素；不可见设 found:false；绝对不要定位「提交」「发送」按钮）：

- projectHoursEmpty：「项目耗时」表格当前是否显示「暂无数据」（boolean；若画面看不到「项目耗时」填 false）
- projectHoursContentText：当前「项目耗时」表格中所有数据行的「* 项目」列与「* 耗时（小时）」列文字原样抄写（空表或看不到填 ""）
- headingsConfirmed.projectHours：画面上是否清晰可见「项目耗时」标题且位于对应表格上方（boolean）
- headingsConfirmed.nextWeek：画面上是否清晰可见「* 下周工作简单说明」标题且位于对应输入框上方（boolean）
- headingsConfirmed.totalHours：画面上是否清晰可见「* 总工时」标题且位于对应输入框上方（boolean）
- targets.projectHoursAddBtn：「项目耗时」表格正下方的「添加」按钮中心坐标（注意不是上方「工作内容情况」的添加按钮）
- targets.projectHoursDeleteBtn：「项目耗时」表格第 1 行右侧蓝色「删除」文字中心坐标（空表或不可见填 found:false）
- targets.projectHoursInput：「项目耗时」表格第 1 行「* 项目」列输入框中心坐标（空表填 found:false）
- targets.projectHoursValueInput：「项目耗时」表格第 1 行「* 耗时（小时）」列输入框中心坐标（空表填 found:false）
- targets.nextWeekInput：「* 下周工作简单说明」标题正下方的文本输入框可点击坐标（仅当标题与输入框都可见时返回）
- targets.totalHoursInput：「* 总工时」标题正下方的数字输入框中心坐标（仅当标题与输入框都可见时返回）

只输出严格 JSON（所有坐标必须按截图真实像素测量，不可见填 {"found": false}）：
{
  "projectHoursEmpty": false,
  "projectHoursContentText": "",
  "headingsConfirmed": {
    "projectHours": false,
    "nextWeek": false,
    "totalHours": false
  },
  "targets": {
    "projectHoursAddBtn": {"found": false},
    "projectHoursDeleteBtn": {"found": false},
    "projectHoursInput": {"found": false},
    "projectHoursValueInput": {"found": false},
    "nextWeekInput": {"found": false},
    "totalHoursInput": {"found": false}
  }
}`;
}

export function parseBottomFieldsResponse(
  raw: string,
  capture: Pick<WindowCaptureResult, 'imageWidth' | 'imageHeight' | 'windowWidth' | 'windowHeight'>,
): BottomFieldsLocateResult {
  const obj = extractJsonObject(raw);
  const t = (obj.targets && typeof obj.targets === 'object' ? obj.targets : {}) as Record<string, unknown>;
  const hc = (obj.headingsConfirmed && typeof obj.headingsConfirmed === 'object'
    ? obj.headingsConfirmed
    : {}) as Record<string, unknown>;
  const projectHoursInput = parseSingleTarget(t.projectHoursInput, '项目耗时输入框', capture);
  const projectHoursValueInput = parseSingleTarget(t.projectHoursValueInput, '项目耗时数值输入框', capture);
  const nextWeekInput = parseSingleTarget(t.nextWeekInput, '下周工作简单说明输入框', capture);
  const totalHoursInput = parseSingleTarget(t.totalHoursInput, '总工时输入框', capture);

  return {
    projectHoursEmpty: Boolean(obj.projectHoursEmpty),
    projectHoursContentText:
      typeof obj.projectHoursContentText === 'string' ? obj.projectHoursContentText.trim() : '',
    headingsConfirmed: {
      projectHours: hc.projectHours === undefined ? projectHoursInput.found : Boolean(hc.projectHours),
      nextWeek: hc.nextWeek === undefined ? nextWeekInput.found : Boolean(hc.nextWeek),
      totalHours: hc.totalHours === undefined ? totalHoursInput.found : Boolean(hc.totalHours),
    },
    targets: {
      projectHoursAddBtn: parseSingleTarget(t.projectHoursAddBtn, '项目耗时添加按钮', capture),
      projectHoursDeleteBtn: parseSingleTarget(t.projectHoursDeleteBtn, '项目耗时删除按钮', capture),
      projectHoursInput,
      projectHoursValueInput,
      nextWeekInput,
      totalHoursInput,
    },
  };
}
