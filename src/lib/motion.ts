import type { Transition } from 'motion/react';

/**
 * 统一动效原语（对齐 Kettu 桌面交互手感）
 * - card: 悬浮卡片、气泡、弹窗主体的弹簧曲线
 * - panel: 右侧工作台面板展开/收起的紧凑弹簧
 * - glide / cardIn / cardOut: 顺滑五次/四次缓出过渡
 */
export const springs = {
  card: { type: 'spring', stiffness: 320, damping: 28, mass: 1 },
  panel: { type: 'spring', stiffness: 420, damping: 36, mass: 0.7 },
  toast: { type: 'spring', stiffness: 380, damping: 30, mass: 0.9 },
} satisfies Record<string, Transition>;

export const follow = {
  type: 'tween',
  duration: 0.12,
  ease: [0.165, 0.84, 0.44, 1],
} satisfies Transition;

export const glide = {
  type: 'tween',
  duration: 0.2,
  ease: [0.165, 0.84, 0.44, 1],
} satisfies Transition;

export const cardIn = {
  type: 'tween',
  duration: 0.24,
  ease: [0.22, 1, 0.36, 1],
} satisfies Transition;

export const cardOut = {
  type: 'tween',
  duration: 0.18,
  ease: [0.22, 1, 0.36, 1],
} satisfies Transition;

export const fadeExit = {
  opacity: 0,
  transition: { duration: 0.14 },
};
