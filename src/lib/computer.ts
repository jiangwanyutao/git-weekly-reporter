import { invoke } from '@tauri-apps/api/core';

export const DESKTOP_ONLY_ERROR = '自动操作桌面窗口仅桌面版可用，请使用桌面客户端运行';

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function assertDesktopRuntime(): void {
  if (!isTauriDesktop()) {
    throw new Error(DESKTOP_ONLY_ERROR);
  }
}

export interface DesktopWindowInfo {
  windowId: number;
  pid: number;
  processName: string;
  title: string;
  left: number;
  top: number;
  width: number;
  height: number;
  dpi: number;
  dpiScale: number;
  isMinimized: boolean;
}

export interface WindowCaptureResult {
  windowId: number;
  pid: number;
  processName: string;
  title: string;
  windowLeft: number;
  windowTop: number;
  windowWidth: number;
  windowHeight: number;
  dpi: number;
  dpiScale: number;
  imageWidth: number;
  imageHeight: number;
  pixelToWindowScaleX: number;
  pixelToWindowScaleY: number;
  format: 'jpeg';
  sha256: string;
  dataUrl: string;
}

export interface UiaElementRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface UiaElementInfo {
  index: number;
  name: string;
  controlType: string;
  automationId: string;
  className: string;
  value: string;
  isEnabled: boolean;
  isDialog: boolean;
  windowId: number;
  rect: UiaElementRect | null;
  actions: string[];
}

export interface UiaTreeResult {
  windowId: number;
  elements: UiaElementInfo[];
  treeLines: string[];
}

export interface ObservedBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ObservedCenter {
  localX: number;
  localY: number;
}

export interface ObservedRawElement {
  index: number;
  source: 'uia' | 'ocr';
  label: string;
  value: string;
  controlType: string;
  clickable: boolean;
  editable: boolean;
  focused: boolean;
  isDialog: boolean;
  isEnabled: boolean;
  uiaIndex: number | null;
  states: string[];
  bounds: ObservedBounds;
  center: ObservedCenter;
}

export interface ObservedScreenshot {
  imageWidth: number;
  imageHeight: number;
  pixelToWindowScaleX: number;
  pixelToWindowScaleY: number;
  format: 'jpeg';
  annotated: boolean;
  sha256: string;
  dataUrl: string;
}

export interface FloatingToolbarInfo {
  cardBounds: ObservedBounds;
  middlePoint: ObservedCenter;
  text: string;
  hasClearDraft: boolean;
  hasImportPrev: boolean;
}

export interface WindowObserveResult {
  windowId: number;
  pid: number;
  processName: string;
  title: string;
  windowLeft: number;
  windowTop: number;
  windowWidth: number;
  windowHeight: number;
  dpi: number;
  dpiScale: number;
  ocrAvailable: boolean;
  uiaCount: number;
  ocrCount: number;
  elements: ObservedRawElement[];
  floatingToolbar?: FloatingToolbarInfo | null;
  screenshot: ObservedScreenshot | null;
}

export interface ObserveWindowOptions {
  includeUia?: boolean;
  includeOcr?: boolean;
  includeScreenshot?: boolean;
  annotate?: boolean;
  maxNodes?: number;
  maxEdge?: number;
  jpegQuality?: number;
  bringToFront?: boolean;
  query?: string;
}

export interface DesktopAutomationClient {
  listWindows(processName?: string): Promise<DesktopWindowInfo[]>;
  findDingTalk(): Promise<DesktopWindowInfo>;
  captureWindow(
    windowId: number,
    options?: { maxEdge?: number; jpegQuality?: number; bringToFront?: boolean },
  ): Promise<WindowCaptureResult>;
  observeWindow?(
    windowId: number,
    options?: ObserveWindowOptions,
  ): Promise<WindowObserveResult>;
  getUiaTree(
    windowId: number,
    options?: { query?: string; maxNodes?: number; maxDepth?: number; includeOwnedDialogs?: boolean },
  ): Promise<UiaTreeResult>;
  clickElement(
    windowId: number,
    elementIndex: number,
    options?: { expectedLabel?: string; expectedProcess?: string; bringToFront?: boolean },
  ): Promise<{ path: string; name: string }>;
  clickPoint(
    windowId: number,
    localX: number,
    localY: number,
    options?: {
      bringToFront?: boolean;
      expectedProcess?: string;
      clickCount?: number;
      targetLabel?: string;
    },
  ): Promise<{ screenX: number; screenY: number; localX: number; localY: number }>;
  pasteText(
    windowId: number,
    text: string,
    options?: { expectedProcess?: string; clipboardDelayMs?: number; afterPasteDelayMs?: number },
  ): Promise<{ length: number }>;
  pressKey(
    windowId: number,
    key: string,
    options?: { modifiers?: string[]; expectedProcess?: string; delayMs?: number },
  ): Promise<void>;
  typeText(
    windowId: number,
    text: string,
    options?: { expectedProcess?: string; delayMs?: number },
  ): Promise<{ length: number }>;
  scroll(
    windowId: number,
    localX: number,
    localY: number,
    deltaY: number,
    options?: { bringToFront?: boolean; expectedProcess?: string },
  ): Promise<void>;
  drag?(
    windowId: number,
    startLocalX: number,
    startLocalY: number,
    endLocalX: number,
    endLocalY: number,
    options?: { steps?: number; durationMs?: number; expectedProcess?: string },
  ): Promise<void>;
  batchClick(
    windowId: number,
    localX: number,
    localY: number,
    count: number,
    options?: { delayMs?: number; expectedProcess?: string; targetLabel?: string },
  ): Promise<{ clicked: number }>;
  batchClickPoints?(
    windowId: number,
    points: Array<{ localX: number; localY: number }>,
    options?: { delayMs?: number; expectedProcess?: string; targetLabel?: string },
  ): Promise<{ clicked: number }>;
  batchFillRows(
    windowId: number,
    startLocalX: number,
    startLocalY: number,
    items: string[],
    options?: {
      progressValue?: string;
      clipboardDelayMs?: number;
      pasteDelayMs?: number;
      tabDelayMs?: number;
      expectedProcess?: string;
    },
  ): Promise<{ filledCount: number; elapsedMs: number }>;
  updateHud?(
    windowId: number,
    text: string,
    options?: { tone?: 'normal' | 'success' | 'error'; markerLocalX?: number; markerLocalY?: number },
  ): Promise<void>;
  hideHud?(): Promise<void>;
  warmup?(): Promise<void>;
  resetSession(): Promise<void>;
}

export const desktopClient: DesktopAutomationClient = {
  async listWindows(processName?: string) {
    assertDesktopRuntime();
    const res = await invoke<{ windows: DesktopWindowInfo[] }>('computer_list_windows', {
      processName: processName ?? null,
    });
    return res.windows ?? [];
  },

  async findDingTalk() {
    assertDesktopRuntime();
    const res = await invoke<{ window: DesktopWindowInfo }>('computer_find_dingtalk');
    return res.window;
  },

  async captureWindow(windowId, options) {
    assertDesktopRuntime();
    return invoke<WindowCaptureResult>('computer_capture_window', {
      windowId,
      maxEdge: options?.maxEdge ?? 1280,
      jpegQuality: options?.jpegQuality ?? 82,
      bringToFront: options?.bringToFront ?? false,
    });
  },

  async observeWindow(windowId, options) {
    assertDesktopRuntime();
    return invoke<WindowObserveResult>('computer_observe_window', {
      windowId,
      includeUia: options?.includeUia ?? true,
      includeOcr: options?.includeOcr ?? true,
      includeScreenshot: options?.includeScreenshot ?? false,
      annotate: options?.annotate ?? true,
      maxNodes: options?.maxNodes ?? 150,
      maxEdge: options?.maxEdge ?? 1280,
      jpegQuality: options?.jpegQuality ?? 72,
      bringToFront: options?.bringToFront ?? false,
      query: options?.query ?? null,
    });
  },

  async getUiaTree(windowId, options) {
    assertDesktopRuntime();
    return invoke<UiaTreeResult>('computer_get_uia_tree', {
      windowId,
      query: options?.query ?? null,
      maxNodes: options?.maxNodes ?? 220,
      maxDepth: options?.maxDepth ?? 14,
      includeOwnedDialogs: options?.includeOwnedDialogs ?? true,
    });
  },

  async clickElement(windowId, elementIndex, options) {
    assertDesktopRuntime();
    return invoke<{ path: string; name: string }>('computer_click_element', {
      windowId,
      elementIndex,
      expectedLabel: options?.expectedLabel ?? null,
      expectedProcess: options?.expectedProcess ?? null,
      bringToFront: options?.bringToFront ?? false,
    });
  },

  async clickPoint(windowId, localX, localY, options) {
    assertDesktopRuntime();
    return invoke<{ screenX: number; screenY: number; localX: number; localY: number }>(
      'computer_click_point',
      {
        windowId,
        localX,
        localY,
        bringToFront: options?.bringToFront ?? true,
        expectedProcess: options?.expectedProcess ?? null,
        clickCount: options?.clickCount ?? 1,
        targetLabel: options?.targetLabel ?? null,
      },
    );
  },

  async pasteText(windowId, text, options) {
    assertDesktopRuntime();
    return invoke<{ length: number }>('computer_paste_text', {
      windowId,
      text,
      expectedProcess: options?.expectedProcess ?? null,
      clipboardDelayMs: options?.clipboardDelayMs ?? 40,
      afterPasteDelayMs: options?.afterPasteDelayMs ?? 130,
    });
  },

  async pressKey(windowId, key, options) {
    assertDesktopRuntime();
    await invoke('computer_press_key', {
      windowId,
      key,
      modifiers: options?.modifiers ?? null,
      expectedProcess: options?.expectedProcess ?? null,
      delayMs: options?.delayMs ?? 50,
    });
  },

  async typeText(windowId, text, options) {
    assertDesktopRuntime();
    return invoke<{ length: number }>('computer_type_text', {
      windowId,
      text,
      expectedProcess: options?.expectedProcess ?? null,
      delayMs: options?.delayMs ?? 40,
    });
  },

  async scroll(windowId, localX, localY, deltaY, options) {
    assertDesktopRuntime();
    await invoke('computer_scroll', {
      windowId,
      localX,
      localY,
      deltaY,
      bringToFront: options?.bringToFront ?? true,
      expectedProcess: options?.expectedProcess ?? null,
    });
  },

  async drag(windowId, startLocalX, startLocalY, endLocalX, endLocalY, options) {
    assertDesktopRuntime();
    await invoke('computer_drag', {
      windowId,
      startLocalX,
      startLocalY,
      endLocalX,
      endLocalY,
      steps: options?.steps ?? 12,
      durationMs: options?.durationMs ?? 180,
      expectedProcess: options?.expectedProcess ?? null,
    });
  },

  async batchClick(windowId, localX, localY, count, options) {
    assertDesktopRuntime();
    return invoke<{ clicked: number }>('computer_batch_click', {
      windowId,
      localX,
      localY,
      count,
      delayMs: options?.delayMs ?? 140,
      expectedProcess: options?.expectedProcess ?? null,
      targetLabel: options?.targetLabel ?? null,
    });
  },

  async batchClickPoints(windowId, points, options) {
    assertDesktopRuntime();
    return invoke<{ clicked: number }>('computer_batch_click_points', {
      windowId,
      points,
      delayMs: options?.delayMs ?? 120,
      expectedProcess: options?.expectedProcess ?? null,
      targetLabel: options?.targetLabel ?? null,
    });
  },

  async batchFillRows(windowId, startLocalX, startLocalY, items, options) {
    assertDesktopRuntime();
    return invoke<{ filledCount: number; elapsedMs: number }>('computer_batch_fill_rows', {
      windowId,
      startLocalX,
      startLocalY,
      items,
      progressValue: options?.progressValue ?? '100',
      clipboardDelayMs: options?.clipboardDelayMs ?? 40,
      pasteDelayMs: options?.pasteDelayMs ?? 130,
      tabDelayMs: options?.tabDelayMs ?? 65,
      expectedProcess: options?.expectedProcess ?? null,
    });
  },

  async updateHud(windowId, text, options) {
    assertDesktopRuntime();
    await invoke('computer_update_hud', {
      windowId,
      text,
      tone: options?.tone ?? 'normal',
      markerLocalX: options?.markerLocalX ?? null,
      markerLocalY: options?.markerLocalY ?? null,
    });
  },

  async hideHud() {
    assertDesktopRuntime();
    await invoke('computer_hide_hud');
  },

  async warmup() {
    assertDesktopRuntime();
    await invoke('computer_warmup');
  },

  async resetSession() {
    assertDesktopRuntime();
    await invoke('computer_reset_session');
  },
};
