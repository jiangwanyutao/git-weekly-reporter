import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

export interface AnimatedNumberProps {
  value: number;
  active: boolean;
  reducedMotion: boolean;
  durationMs?: number;
  className?: string;
}

/**
 * 进场从 0 滚动到目标值的数字展示；开启 prefers-reduced-motion 时直接展示终值。
 */
export function AnimatedNumber({
  value,
  active,
  reducedMotion,
  durationMs = 720,
  className,
}: AnimatedNumberProps) {
  const [display, setDisplay] = useState<number>(() => (reducedMotion ? value : 0));
  const completedValueRef = useRef<number | null>(reducedMotion ? value : null);

  useEffect(() => {
    if (reducedMotion) {
      setDisplay(value);
      completedValueRef.current = value;
      return;
    }

    if (!active) {
      if (completedValueRef.current !== value) {
        setDisplay(0);
      }
      return;
    }

    if (completedValueRef.current === value) {
      setDisplay(value);
      return;
    }

    if (value === 0) {
      setDisplay(0);
      completedValueRef.current = 0;
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(value * eased));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setDisplay(value);
        completedValueRef.current = value;
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [active, value, reducedMotion, durationMs]);

  return (
    <span data-animated-target={value} className={cn('tabular-nums', className)}>
      {display.toLocaleString()}
    </span>
  );
}
