import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { follow } from '@/lib/motion';

interface TooltipState {
  text: string;
  shortcut?: string;
  x: number;
  y: number;
  placement: 'top' | 'bottom';
}

const TOOLTIP_ATTR = 'data-kettu-tip';
const SHOW_DELAY_MS = 280;
const WARM_WINDOW_MS = 420;

// 将 "搜索对话与命令 (Ctrl+K)" 拆成正文与快捷键键帽
function splitTooltipText(raw: string): { text: string; shortcut?: string } {
  const m = raw.match(/^(.*?)\s*[（(]((?:Ctrl|Cmd|⌘|Alt|Shift|Esc|Enter|Tab)[^)）]{0,16})[)）]$/i);
  if (m && m[1].trim()) {
    return { text: m[1].trim(), shortcut: m[2].trim() };
  }
  return { text: raw };
}

function claimNativeTitle(el: Element): string | null {
  const nativeTitle = el.getAttribute('title');
  if (nativeTitle && nativeTitle.trim()) {
    el.setAttribute(TOOLTIP_ATTR, nativeTitle.trim());
    el.removeAttribute('title');
    return nativeTitle.trim();
  }
  const stored = el.getAttribute(TOOLTIP_ATTR);
  return stored && stored.trim() ? stored.trim() : null;
}

function findTooltipHost(start: EventTarget | null): { el: HTMLElement; raw: string } | null {
  let node = start instanceof Element ? start : null;
  while (node && node !== document.body) {
    if (node instanceof HTMLElement) {
      const raw = claimNativeTitle(node);
      if (raw) return { el: node, raw };
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * 全局 Kettu 风格 Tooltip 引擎：
 * 自动接管全站所有带原生 title 的元素，彻底替换掉浏览器丑陋的原生白框 hover 提示。
 */
export function GlobalTooltipHost() {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastClosedAtRef = useRef<number>(0);

  useEffect(() => {
    const clearTimer = () => {
      if (showTimerRef.current !== null) {
        clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
    };

    const hideNow = () => {
      clearTimer();
      if (activeElRef.current) {
        activeElRef.current = null;
        lastClosedAtRef.current = Date.now();
      }
      setTip(null);
    };

    const computePosition = (el: HTMLElement, raw: string): TooltipState => {
      const rect = el.getBoundingClientRect();
      const { text, shortcut } = splitTooltipText(raw);
      const placement: 'top' | 'bottom' = rect.top < 46 ? 'bottom' : 'top';
      const y = placement === 'top' ? rect.top - 7 : rect.bottom + 7;
      const centerX = rect.left + rect.width / 2;
      const x = Math.max(16, Math.min(window.innerWidth - 16, centerX));
      return { text, shortcut, x, y, placement };
    };

    const onPointerOver = (e: PointerEvent) => {
      const found = findTooltipHost(e.target);
      if (!found) {
        if (activeElRef.current) hideNow();
        return;
      }
      if (found.el === activeElRef.current) return;

      clearTimer();
      activeElRef.current = found.el;

      const warm = Date.now() - lastClosedAtRef.current < WARM_WINDOW_MS;
      const delay = warm ? 40 : SHOW_DELAY_MS;

      showTimerRef.current = setTimeout(() => {
        if (activeElRef.current !== found.el || !found.el.isConnected) return;
        // 再次同步可能被 React 动态更新过的 title
        const latest = claimNativeTitle(found.el) ?? found.raw;
        setTip(computePosition(found.el, latest));
      }, delay);
    };

    const onPointerOut = (e: PointerEvent) => {
      const cur = activeElRef.current;
      if (!cur) return;
      const related = e.relatedTarget as Node | null;
      if (related && cur.contains(related)) return;
      hideNow();
    };

    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('pointerdown', hideNow, true);
    document.addEventListener('scroll', hideNow, true);
    document.addEventListener('keydown', hideNow, true);
    window.addEventListener('blur', hideNow);

    return () => {
      clearTimer();
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('pointerdown', hideNow, true);
      document.removeEventListener('scroll', hideNow, true);
      document.removeEventListener('keydown', hideNow, true);
      window.removeEventListener('blur', hideNow);
    };
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {tip && (
        <motion.div
          key={`${tip.text}-${tip.x}-${tip.y}`}
          role="tooltip"
          initial={{
            opacity: 0,
            y: tip.placement === 'top' ? 3 : -3,
            scale: 0.96,
          }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.1 } }}
          transition={follow}
          style={{
            position: 'fixed',
            left: tip.x,
            top: tip.y,
            transform: tip.placement === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
          }}
          className="pointer-events-none z-[120] flex max-w-[300px] items-center gap-1.5 rounded-[7px] bg-[#1c1c1e] px-2.5 py-1 text-[11.5px] font-medium leading-[1.35] text-[#f5f5f7] shadow-[0_6px_20px_rgba(0,0,0,0.22)] dark:border dark:border-white/10 dark:bg-[#2a2a2e] dark:text-[#f2f2f5]"
        >
          <span className="truncate">{tip.text}</span>
          {tip.shortcut && (
            <kbd className="shrink-0 rounded-[4px] bg-white/15 px-1 py-0.5 font-mono text-[10px] leading-none text-white/90">
              {tip.shortcut}
            </kbd>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
