// 三层融合感知层（对标 DeftHand ScreenPerceiver / ElementQualityScorer / ElementFusion / ScreenDescriber / ObservationStore）
// UIA/AX 节点树 + 系统原生离线 OCR 融合去重 -> 结构化编号元素表 + 可选 Set-of-Mark 红框标注图 + observation_id 快照门禁。

import type {
  ObservedBounds,
  ObservedRawElement,
  ObservedScreenshot,
  UiaElementInfo,
  WindowObserveResult,
} from '../computer.ts';
import { findForbiddenClickKeyword } from './safety.ts';

export interface ObservedElement extends ObservedRawElement {
  forbidden: boolean;
  forbiddenKeyword?: string;
}

export interface WindowObservation {
  observationId: string;
  createdAt: number;
  windowId: number;
  windowTitle: string;
  windowWidth: number;
  windowHeight: number;
  ocrAvailable: boolean;
  uiaCount: number;
  ocrCount: number;
  qualityScore: number;
  elements: ObservedElement[];
  elementTable: string;
  signature: string;
  screenshot: ObservedScreenshot | null;
}

export const OBSERVATION_TTL_MS = 45_000;
export const QUALITY_VISION_THRESHOLD = 0.45;

// 计算元素表质量分（0..1，对标 DeftHand ElementQualityScorer）
// 文本覆盖率 * 0.5 + 可点击覆盖率 * 0.3 + 元素密度 * 0.2
export function scoreElementQuality(elements: Pick<ObservedRawElement, 'label' | 'value' | 'clickable' | 'editable'>[]): number {
  if (!elements.length) return 0;
  const withText = elements.filter((e) => e.label.trim().length > 0 || e.value.trim().length > 0).length;
  const interactive = elements.filter((e) => e.clickable || e.editable).length;
  const labelRatio = withText / elements.length;
  const clickableRatio = interactive / elements.length;
  const density = Math.min(1, elements.length / 20);
  return Number((labelRatio * 0.5 + clickableRatio * 0.3 + density * 0.2).toFixed(3));
}

function rectArea(b: ObservedBounds): number {
  return Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
}

function overlapRatio(a: ObservedBounds, b: ObservedBounds): number {
  const ix1 = Math.max(a.left, b.left);
  const iy1 = Math.max(a.top, b.top);
  const ix2 = Math.min(a.right, b.right);
  const iy2 = Math.min(a.bottom, b.bottom);
  if (ix2 <= ix1 || iy2 <= iy1) return 0;
  const inter = (ix2 - ix1) * (iy2 - iy1);
  const minArea = Math.min(rectArea(a), rectArea(b));
  if (minArea <= 0) return 0;
  return inter / minArea;
}

// TS 侧纯函数元素融合器（与原生脚本融合规则保持一致：UIA 优先、OCR 补盲、按阅读顺序 1..N 编号）
export function fuseObservedElements(
  uiaElements: ObservedRawElement[],
  ocrElements: ObservedRawElement[],
  windowWidth: number,
  windowHeight: number,
  maxElements = 90,
): ObservedRawElement[] {
  const winArea = Math.max(1, windowWidth * windowHeight);
  const merged: ObservedRawElement[] = [];

  for (const u of uiaElements) {
    if (merged.length >= maxElements) break;
    const w = u.bounds.right - u.bounds.left;
    const h = u.bounds.bottom - u.bounds.top;
    if (w < 4 || h < 4) continue;
    if ((w * h) / winArea > 0.75 && !u.editable) continue;
    if (!u.label.trim() && !u.value.trim() && !u.editable && !u.clickable) continue;
    merged.push(u);
  }

  for (const o of ocrElements) {
    if (merged.length >= maxElements) break;
    const oArea = Math.max(1, rectArea(o.bounds));
    const covered = merged.some((ex) => {
      const eArea = Math.max(1, rectArea(ex.bounds));
      const ratio = overlapRatio(o.bounds, ex.bounds);
      if (ratio > 0.6) {
        if (ex.source === 'ocr' || eArea <= oArea * 4 || ex.label.trim() === o.label.trim()) {
          return true;
        }
      }
      return (
        ex.label.trim() === o.label.trim() &&
        Math.abs(ex.center.localX - o.center.localX) < 10 &&
        Math.abs(ex.center.localY - o.center.localY) < 10
      );
    });
    if (!covered) merged.push(o);
  }

  merged.sort((a, b) => {
    const rowA = Math.floor(a.bounds.top / 18);
    const rowB = Math.floor(b.bounds.top / 18);
    return rowA !== rowB ? rowA - rowB : a.bounds.left - b.bounds.left;
  });

  return merged.map((item, idx) => ({ ...item, index: idx + 1 }));
}

// 检测明显重叠元素（对标 DeftHand OcclusionAdvisor），帮助模型避免误点被遮挡元素
export function detectElementOverlaps(elements: ObservedElement[]): Map<number, number[]> {
  const overlaps = new Map<number, number[]>();
  for (let i = 0; i < elements.length; i++) {
    const a = elements[i];
    for (let j = i + 1; j < elements.length; j++) {
      const b = elements[j];
      const ratio = overlapRatio(a.bounds, b.bounds);
      if (ratio > 0.65) {
        const listA = overlaps.get(a.index) ?? [];
        if (listA.length < 3) {
          listA.push(b.index);
          overlaps.set(a.index, listA);
        }
        const listB = overlaps.get(b.index) ?? [];
        if (listB.length < 3) {
          listB.push(a.index);
          overlaps.set(b.index, listB);
        }
      }
    }
  }
  return overlaps;
}

// 给元素打上禁止点击安全标记（提交 / 发送按钮显式标红）
export function annotateForbiddenElements(rawElements: ObservedRawElement[]): ObservedElement[] {
  return rawElements.map((el) => {
    const kw = findForbiddenClickKeyword(el.label) ?? findForbiddenClickKeyword(el.value);
    return {
      ...el,
      forbidden: Boolean(kw),
      forbiddenKeyword: kw ?? undefined,
    };
  });
}

// 将融合元素格式化为模型易读的编号元素表（对标 DeftHand ScreenDescriber）
export function formatElementTable(
  elements: ObservedElement[],
  windowSize: { windowWidth: number; windowHeight: number },
): string {
  if (!elements.length) {
    return '（未采集到可交互元素或文字，建议调用 observe_window(include_screenshot=true) 查看带编号截图）';
  }
  const overlaps = detectElementOverlaps(elements);
  const w = Math.max(1, windowSize.windowWidth);
  const h = Math.max(1, windowSize.windowHeight);

  return elements
    .map((el) => {
      const parts: string[] = [];
      const prefix = el.focused ? '▶ ' : '';
      parts.push(`${prefix}[${el.index}]`);
      if (el.isDialog) parts.push('[弹窗]');

      const label = el.label.replace(/\s+/g, ' ').trim();
      const val = el.value.replace(/\s+/g, ' ').trim();

      if (el.editable) {
        parts.push('[输入框]');
        if (label) parts.push(`名称:"${label.slice(0, 40)}"`);
        if (val) parts.push(`当前内容:"${val.slice(0, 50)}"`);
        parts.push('可输入');
      } else {
        if (label) {
          parts.push(`"${label.slice(0, 60)}"`);
        } else if (val) {
          parts.push(`"${val.slice(0, 60)}"`);
        } else {
          parts.push(`(无文本 ${el.controlType || el.source})`);
        }
        if (el.clickable && !el.forbidden) parts.push('可点击');
      }

      const nx = Math.round((el.center.localX / w) * 999);
      const ny = Math.round((el.center.localY / h) * 999);
      parts.push(`@(${nx},${ny})`);

      if (el.source === 'ocr') parts.push('[OCR]');
      if (!el.isEnabled || el.states.includes('disabled')) parts.push('[禁用]');
      if (el.forbidden) parts.push('[禁止点击-严禁提交]');

      const ov = overlaps.get(el.index);
      if (ov && ov.length > 0) {
        parts.push(`(与 ${ov.map((id) => `[${id}]`).join('、')} 重叠)`);
      }
      return parts.join(' ');
    })
    .join('\n');
}

// 构建界面指纹签名（用于等待界面稳定与检测连续无变化停滞）
export function buildObservationSignature(
  windowTitle: string,
  elements: Pick<ObservedRawElement, 'label' | 'value' | 'source'>[],
  screenshotSha?: string,
): string {
  const textPart = elements
    .slice(0, 60)
    .map((e) => `${e.source}:${e.label.trim().slice(0, 24)}=${e.value.trim().slice(0, 16)}`)
    .join('|');
  if (textPart) {
    return `${windowTitle.trim()}#${elements.length}#${textPart}`;
  }
  return `${windowTitle.trim()}#img:${screenshotSha ?? 'empty'}`;
}

// 从原生 WindowObserveResult 构建标准化 WindowObservation
export function buildWindowObservation(
  raw: WindowObserveResult,
  observationId: string,
  now = Date.now(),
): WindowObservation {
  const annotated = annotateForbiddenElements(raw.elements ?? []);
  const qualityScore = scoreElementQuality(annotated);
  const elementTable = formatElementTable(annotated, {
    windowWidth: raw.windowWidth,
    windowHeight: raw.windowHeight,
  });
  const signature = buildObservationSignature(raw.title, annotated, raw.screenshot?.sha256);

  return {
    observationId,
    createdAt: now,
    windowId: raw.windowId,
    windowTitle: raw.title,
    windowWidth: raw.windowWidth,
    windowHeight: raw.windowHeight,
    ocrAvailable: raw.ocrAvailable,
    uiaCount: raw.uiaCount,
    ocrCount: raw.ocrCount,
    qualityScore,
    elements: annotated,
    elementTable,
    signature,
    screenshot: raw.screenshot,
  };
}

// 降级辅助：将旧的 UIA 树（UiaElementInfo[]）映射为 ObservedRawElement[]
export function uiaElementsToObservedRaw(
  uiaElements: UiaElementInfo[],
  windowRect: { left: number; top: number; width: number; height: number },
): ObservedRawElement[] {
  const results: ObservedRawElement[] = [];
  for (const u of uiaElements) {
    if (!u.rect) continue;
    const cl = Math.max(0, Math.min(windowRect.width - 1, u.rect.left - windowRect.left));
    const ct = Math.max(0, Math.min(windowRect.height - 1, u.rect.top - windowRect.top));
    const cr = Math.max(cl + 1, Math.min(windowRect.width, u.rect.left - windowRect.left + u.rect.width));
    const cb = Math.max(ct + 1, Math.min(windowRect.height, u.rect.top - windowRect.top + u.rect.height));
    if (cr - cl < 4 || cb - ct < 4) continue;
    const editable = /Edit|Document|ComboBox|TextField|TextArea/i.test(u.controlType) || u.actions.includes('SetValue');
    const clickable =
      editable ||
      /Button|Hyperlink|MenuItem|TabItem|ListItem|CheckBox|RadioButton|Link/i.test(u.controlType) ||
      u.actions.some((a) => a === 'Invoke' || a === 'Select' || a === 'Toggle');
    results.push({
      index: results.length + 1,
      source: 'uia',
      label: u.name.trim(),
      value: u.value.trim(),
      controlType: u.controlType.replace(/^ControlType\./, ''),
      clickable,
      editable,
      focused: false,
      isDialog: u.isDialog,
      isEnabled: u.isEnabled,
      uiaIndex: u.index,
      states: u.isEnabled ? [] : ['disabled'],
      bounds: { left: cl, top: ct, right: cr, bottom: cb },
      center: { localX: Math.round((cl + cr) / 2), localY: Math.round((ct + cb) / 2) },
    });
  }
  return results;
}

export type ResolveElementResult =
  | { ok: true; observation: WindowObservation; element: ObservedElement }
  | { ok: false; code: 'NO_OBSERVATION' | 'STALE_OBSERVATION' | 'EXPIRED_OBSERVATION' | 'ELEMENT_NOT_FOUND' | 'FORBIDDEN_ACTION'; message: string };

// 观察快照仓库（对标 DeftHand AgentToolObservationStore）
// 强制所有按编号的界面动作携带同一次最新 observation_id，杜绝拿过期坐标乱点。
export class ObservationStore {
  private current: WindowObservation | null = null;
  private seq = 0;
  private readonly ttlMs: number;

  constructor(ttlMs = OBSERVATION_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  nextId(): string {
    this.seq += 1;
    return `obs_${this.seq}`;
  }

  record(obs: WindowObservation): WindowObservation {
    this.current = obs;
    return obs;
  }

  latest(): WindowObservation | null {
    return this.current;
  }

  clear(): void {
    this.current = null;
  }

  resolveElement(observationId: string, index: number, now = Date.now()): ResolveElementResult {
    const cur = this.current;
    if (!cur) {
      return {
        ok: false,
        code: 'NO_OBSERVATION',
        message: '尚未进行窗口观察，请先调用 observe_window 获取当前界面元素表与 observation_id。',
      };
    }
    if (!observationId || cur.observationId !== observationId) {
      return {
        ok: false,
        code: 'STALE_OBSERVATION',
        message: `observation_id「${observationId}」已过期（当前最新为「${cur.observationId}」），请先重新调用 observe_window 获取最新元素编号。`,
      };
    }
    if (now - cur.createdAt > this.ttlMs) {
      return {
        ok: false,
        code: 'EXPIRED_OBSERVATION',
        message: `观察快照「${observationId}」已超时失效，请重新调用 observe_window。`,
      };
    }
    const el = cur.elements.find((e) => e.index === index);
    if (!el) {
      return {
        ok: false,
        code: 'ELEMENT_NOT_FOUND',
        message: `当前观察「${observationId}」中不存在编号 [${index}]（有效范围 1..${cur.elements.length}），请核对元素表或重新 observe_window。`,
      };
    }
    if (el.forbidden) {
      return {
        ok: false,
        code: 'FORBIDDEN_ACTION',
        message: `forbidden_action: 元素 [${index}]「${el.label}」命中禁止词「${el.forbiddenKeyword}」，严禁点击提交/发送按钮！`,
      };
    }
    return { ok: true, observation: cur, element: el };
  }
}
