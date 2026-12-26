import { cn } from '@/lib/utils';

// 九点矩阵的交错延迟，营造 Kettu 标志性的柔和波浪运行反馈
const DOT_DELAYS = [0, 120, 240, 360, 180, 300, 240, 360, 480];

export function TurnDots({
  size = 12,
  className,
  title = '进行中',
}: {
  size?: number;
  className?: string;
  title?: string;
}) {
  return (
    <span
      role="status"
      aria-label={title}
      title={title}
      style={{ width: size, height: size }}
      className={cn('inline-grid shrink-0 grid-cols-3 grid-rows-3 gap-[1.5px]', className)}
    >
      {DOT_DELAYS.map((delay, idx) => (
        <span
          key={idx}
          style={{ animationDelay: `${delay}ms` }}
          className="kettu-turn-dot rounded-full bg-[var(--ag-canopy)]"
        />
      ))}
    </span>
  );
}
