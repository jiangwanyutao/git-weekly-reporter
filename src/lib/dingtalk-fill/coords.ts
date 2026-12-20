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
