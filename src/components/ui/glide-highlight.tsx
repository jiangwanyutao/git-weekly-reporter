import { useCallback, useRef, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { follow } from '@/lib/motion';
import { cn } from '@/lib/utils';

interface HighlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Kettu 风格磁吸滑行高亮容器（支持横向工具栏与纵向菜单/侧栏列表）：
 * 鼠标在带有 [data-glide-item] 的子元素间移动时，柔和浅灰底块平滑滑行跟随。
 */
export function GlideHighlight({
  children,
  className,
  radius = 7,
  vertical = false,
}: {
  children: ReactNode;
  className?: string;
  radius?: number;
  vertical?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<HighlightRect | null>(null);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    if (!container) return;
    const item = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-glide-item]');
    if (!item || !container.contains(item) || item.hasAttribute('disabled')) {
      setRect(null);
      return;
    }
    const cBox = container.getBoundingClientRect();
    const iBox = item.getBoundingClientRect();
    setRect({
      left: iBox.left - cBox.left + container.scrollLeft,
      top: iBox.top - cBox.top + container.scrollTop,
      width: iBox.width,
      height: iBox.height,
    });
  }, []);

  const handleMouseLeave = useCallback(() => {
    setRect(null);
  }, []);

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onScroll={() => setRect(null)}
      className={cn(
        'relative',
        vertical ? 'flex flex-col' : 'inline-flex items-center',
        className,
      )}
    >
      {rect && (
        <motion.span
          aria-hidden="true"
          initial={{ opacity: 0, ...rect }}
          animate={{ opacity: 1, ...rect }}
          transition={follow}
          style={{ borderRadius: radius }}
          className="pointer-events-none absolute left-0 top-0 bg-[var(--ag-wash)]"
        />
      )}
      {children}
    </div>
  );
}
