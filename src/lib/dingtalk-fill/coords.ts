import type { WindowCaptureResult } from '../computer.ts';

export interface ImagePoint {
  x: number;
  y: number;
}

export interface WindowLocalPoint {
  localX: number;
  localY: number;
}

export interface ScreenPoint {
  screenX: number;
  screenY: number;
}

// 截图像素坐标 -> 窗口内物理像素坐标（兼容任意 DPI 缩放与等比/非等比下采样）
export function imagePointToWindowLocal(
  point: ImagePoint,
  capture: Pick<WindowCaptureResult, 'imageWidth' | 'imageHeight' | 'windowWidth' | 'windowHeight'>,
): WindowLocalPoint {
  const { imageWidth, imageHeight, windowWidth, windowHeight } = capture;
  if (imageWidth <= 0 || imageHeight <= 0 || windowWidth <= 0 || windowHeight <= 0) {
    throw new Error('截图或窗口尺寸无效，无法换算坐标');
  }
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error('模型返回的坐标不是有效数值');
  }
  if (point.x < 0 || point.y < 0 || point.x > imageWidth || point.y > imageHeight) {
    throw new Error(
      `截图像素坐标 (${point.x}, ${point.y}) 超出截图尺寸 (${imageWidth}x${imageHeight})`,
    );
  }
  const scaleX = windowWidth / imageWidth;
  const scaleY = windowHeight / imageHeight;
  const localX = Math.max(0, Math.min(windowWidth - 1, Math.round(point.x * scaleX)));
  const localY = Math.max(0, Math.min(windowHeight - 1, Math.round(point.y * scaleY)));
  return { localX, localY };
}

export function windowLocalToScreen(
  local: WindowLocalPoint,
  capture: Pick<WindowCaptureResult, 'windowLeft' | 'windowTop'>,
): ScreenPoint {
  return {
    screenX: capture.windowLeft + local.localX,
    screenY: capture.windowTop + local.localY,
  };
}

export function imagePointToScreen(
  point: ImagePoint,
  capture: Pick<
    WindowCaptureResult,
    'imageWidth' | 'imageHeight' | 'windowLeft' | 'windowTop' | 'windowWidth' | 'windowHeight'
  >,
): WindowLocalPoint & ScreenPoint {
  const local = imagePointToWindowLocal(point, capture);
  const screen = windowLocalToScreen(local, capture);
  return { ...local, ...screen };
}

// 归一化坐标（0..999，兼容 0..1 浮点）-> 窗口内物理像素坐标（对标 DeftHand normalized 坐标空间）
export function normalizedPointToWindowLocal(
  point: { x: number; y: number },
  windowSize: { windowWidth: number; windowHeight: number },
): WindowLocalPoint {
  const { windowWidth, windowHeight } = windowSize;
  if (windowWidth <= 0 || windowHeight <= 0) {
    throw new Error('窗口尺寸无效，无法换算归一化坐标');
  }
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error('归一化坐标不是有效数值');
  }
  // 容错：若模型返回 [0,1] 浮点归一化坐标，自动映射到 0..999
  const isUnit = point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 && (point.x < 1 || point.y < 1);
  const nx = isUnit ? point.x * 999 : point.x;
  const ny = isUnit ? point.y * 999 : point.y;
  if (nx < 0 || ny < 0 || nx > 1000 || ny > 1000) {
    throw new Error(`归一化坐标 (${point.x}, ${point.y}) 超出有效范围 (0..999)`);
  }
  const localX = Math.max(0, Math.min(windowWidth - 1, Math.round((nx / 999) * (windowWidth - 1))));
  const localY = Math.max(0, Math.min(windowHeight - 1, Math.round((ny / 999) * (windowHeight - 1))));
  return { localX, localY };
}
