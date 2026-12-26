import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CircleCheckIcon,
  CircleAlertIcon,
  InfoIcon,
  TriangleAlertIcon,
  LoaderCircleIcon,
  XIcon,
} from '@animateicons/react/lucide';
import { springs } from '@/lib/motion';
import { cn } from '@/lib/utils';

export type ToastId = string | number;
export type ToastType = 'default' | 'success' | 'error' | 'info' | 'warning' | 'loading';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  id?: ToastId;
  description?: ReactNode;
  duration?: number;
  action?: ToastAction;
}

interface ToastItem {
  id: ToastId;
  type: ToastType;
  title: ReactNode;
  description?: ReactNode;
  duration: number;
  action?: ToastAction;
  createdAt: number;
  remaining: number;
  startedAt: number | null;
}

const DEFAULT_DURATION: Record<ToastType, number> = {
  default: 3500,
  success: 3500,
  info: 3500,
  warning: 4000,
  error: 4500,
  loading: Infinity,
};

const MAX_VISIBLE = 3;

let items: ToastItem[] = [];
let paused = false;
let seq = 0;
const timers = new Map<ToastId, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

function clearTimer(id: ToastId) {
  const t = timers.get(id);
  if (t !== undefined) {
    clearTimeout(t);
    timers.delete(id);
  }
}

function scheduleClose(item: ToastItem) {
  clearTimer(item.id);
  if (paused || !Number.isFinite(item.remaining) || item.remaining <= 0) return;
  item.startedAt = Date.now();
  const handle = setTimeout(() => {
    dismissToast(item.id);
  }, item.remaining);
  timers.set(item.id, handle);
}

function pauseAll() {
  if (paused) return;
  paused = true;
  const now = Date.now();
  items = items.map((item) => {
    clearTimer(item.id);
    if (!Number.isFinite(item.remaining) || item.startedAt === null) {
      return { ...item, startedAt: null };
    }
    const elapsed = now - item.startedAt;
    return {
      ...item,
      remaining: Math.max(250, item.remaining - elapsed),
      startedAt: null,
    };
  });
  emit();
}

function resumeAll() {
  if (!paused) return;
  paused = false;
  const now = Date.now();
  items = items.map((item) => {
    const next = { ...item, startedAt: Number.isFinite(item.remaining) ? now : null };
    scheduleClose(next);
    return next;
  });
  emit();
}

function dismissToast(id?: ToastId) {
  if (id === undefined) {
    timers.forEach((t) => clearTimeout(t));
    timers.clear();
    if (items.length === 0) return;
    items = [];
    emit();
    return;
  }
  clearTimer(id);
  const next = items.filter((t) => t.id !== id);
  if (next.length !== items.length) {
    items = next;
    emit();
  }
}

function pushToast(type: ToastType, title: ReactNode, opts: ToastOptions = {}): ToastId {
  const duration = opts.duration ?? DEFAULT_DURATION[type];
  const id = opts.id ?? `toast-${++seq}`;
  const existingIdx = items.findIndex((t) => t.id === id);

  // 短时间内相同标题+描述+类型的重复触发直接刷新计时而不重复堆叠
  if (existingIdx === -1 && opts.id === undefined && typeof title === 'string') {
    const dup = items.find(
      (t) =>
        t.type === type &&
        t.title === title &&
        t.description === opts.description &&
        Date.now() - t.createdAt < 1800,
    );
    if (dup) {
      const refreshed: ToastItem = {
        ...dup,
        duration,
        remaining: duration,
        startedAt: paused ? null : Date.now(),
        createdAt: Date.now(),
      };
      items = [...items.filter((t) => t.id !== dup.id), refreshed];
      scheduleClose(refreshed);
      emit();
      return dup.id;
    }
  }

  const nextItem: ToastItem = {
    id,
    type,
    title,
    description: opts.description,
    duration,
    action: opts.action,
    createdAt: Date.now(),
    remaining: duration,
    startedAt: paused ? null : Date.now(),
  };

  if (existingIdx >= 0) {
    clearTimer(id);
    items = items.map((t, i) => (i === existingIdx ? nextItem : t));
  } else {
    items = [...items, nextItem].slice(-6);
  }

  scheduleClose(nextItem);
  emit();
  return id;
}

type ToastFn = ((title: ReactNode, opts?: ToastOptions) => ToastId) & {
  success: (title: ReactNode, opts?: ToastOptions) => ToastId;
  error: (title: ReactNode, opts?: ToastOptions) => ToastId;
  info: (title: ReactNode, opts?: ToastOptions) => ToastId;
  warning: (title: ReactNode, opts?: ToastOptions) => ToastId;
  loading: (title: ReactNode, opts?: ToastOptions) => ToastId;
  dismiss: (id?: ToastId) => void;
};

export const toast: ToastFn = Object.assign(
  (title: ReactNode, opts?: ToastOptions) => pushToast('default', title, opts),
  {
    success: (title: ReactNode, opts?: ToastOptions) => pushToast('success', title, opts),
    error: (title: ReactNode, opts?: ToastOptions) => pushToast('error', title, opts),
    info: (title: ReactNode, opts?: ToastOptions) => pushToast('info', title, opts),
    warning: (title: ReactNode, opts?: ToastOptions) => pushToast('warning', title, opts),
    loading: (title: ReactNode, opts?: ToastOptions) => pushToast('loading', title, opts),
    dismiss: (id?: ToastId) => dismissToast(id),
  },
);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return items;
}

function ToastStatusIcon({ type }: { type: ToastType }) {
  switch (type) {
    case 'success':
      return <CircleCheckIcon size={15} className="mt-0.5 shrink-0 text-[var(--ag-landed)]" />;
    case 'error':
      return <CircleAlertIcon size={15} className="mt-0.5 shrink-0 text-[var(--ag-cutaway)]" />;
    case 'warning':
      return <TriangleAlertIcon size={15} className="mt-0.5 shrink-0 text-[var(--ag-hold)]" />;
    case 'loading':
      return <LoaderCircleIcon size={15} className="mt-0.5 shrink-0 animate-spin text-[var(--ag-canopy)]" />;
    case 'info':
    default:
      return <InfoIcon size={15} className="mt-0.5 shrink-0 text-[var(--ag-sky)]" />;
  }
}

function ToastCard({
  item,
  depth,
  expanded,
  isPaused,
}: {
  item: ToastItem;
  depth: number;
  expanded: boolean;
  isPaused: boolean;
}) {
  const [progress, setProgress] = useState(1);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!Number.isFinite(item.duration) || item.duration <= 0) {
      setProgress(0);
      return;
    }
    const tick = () => {
      if (isPaused || item.startedAt === null) {
        setProgress(Math.max(0, Math.min(1, item.remaining / item.duration)));
        return;
      }
      const left = Math.max(0, item.remaining - (Date.now() - item.startedAt));
      setProgress(Math.max(0, Math.min(1, left / item.duration)));
      if (left > 0) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [item.id, item.createdAt, item.remaining, item.startedAt, item.duration, isPaused]);

  const behind = !expanded && depth > 0;
  const stackedScale = expanded ? 1 : Math.max(0.88, 1 - depth * 0.055);
  const stackedOpacity = expanded ? 1 : Math.max(0.55, 1 - depth * 0.22);

  return (
    <motion.div
      layout
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.45}
      onDragEnd={(_, info) => {
        if (Math.abs(info.offset.x) > 72 || Math.abs(info.velocity.x) > 400) {
          dismissToast(item.id);
        }
      }}
      initial={{ opacity: 0, y: 18, scale: 0.94 }}
      animate={{
        opacity: stackedOpacity,
        y: expanded ? 0 : -depth * 10,
        scale: stackedScale,
      }}
      exit={{ opacity: 0, y: 10, scale: 0.94, transition: { duration: 0.16 } }}
      transition={springs.toast}
      style={{
        zIndex: 50 - depth,
        position: expanded ? 'relative' : depth === 0 ? 'relative' : 'absolute',
        bottom: expanded ? undefined : 0,
        right: expanded ? undefined : 0,
        left: expanded ? undefined : 0,
        transformOrigin: 'bottom center',
      }}
      role={item.type === 'error' ? 'alert' : 'status'}
      className={cn(
        'pointer-events-auto relative w-[340px] max-w-[calc(100vw-32px)] overflow-hidden rounded-[12px] border border-[var(--ag-hair-strong)] bg-[var(--ag-surface)] px-3.5 py-2.5 text-[var(--ag-ink)] shadow-[var(--ag-shadow)] select-none',
        behind && 'pointer-events-none',
      )}
    >
      <div className="flex items-start gap-2.5">
        <ToastStatusIcon type={item.type} />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium leading-[1.35] text-[var(--ag-ink)]">
            {item.title}
          </div>
          {item.description && (
            <div className="mt-0.5 break-words text-[12px] leading-[1.45] text-[var(--ag-ink2)]">
              {item.description}
            </div>
          )}
          {item.action && (
            <button
              type="button"
              onClick={() => {
                item.action?.onClick();
                dismissToast(item.id);
              }}
              className="mt-1.5 inline-flex h-6 items-center rounded-[6px] border border-[var(--ag-hair-strong)] bg-[var(--ag-card)] px-2 text-[11.5px] font-medium text-[var(--ag-ink)] transition-colors hover:bg-[var(--ag-wash)]"
            >
              {item.action.label}
            </button>
          )}
        </div>
        <button
          type="button"
          aria-label="关闭提示"
          onClick={() => dismissToast(item.id)}
          className="-mr-1 -mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-[var(--ag-ink3)] transition-colors hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
        >
          <XIcon size={13} />
        </button>
      </div>

      {/* 1.5px 底部倒计时细线 */}
      {Number.isFinite(item.duration) && item.duration > 0 && !behind && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-transparent">
          <div
            style={{
              width: `${progress * 100}%`,
              backgroundColor:
                item.type === 'error'
                  ? 'var(--ag-cutaway)'
                  : item.type === 'success'
                    ? 'var(--ag-landed)'
                    : item.type === 'warning'
                      ? 'var(--ag-hold)'
                      : 'var(--ag-ink3)',
            }}
            className="h-full opacity-45"
          />
        </div>
      )}
    </motion.div>
  );
}

export function Toaster() {
  const list = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [expanded, setExpanded] = useState(false);

  // 页面隐藏时暂停倒计时，回到页面时恢复
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) pauseAll();
      else if (!expanded) resumeAll();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && items.length > 0) {
        const latest = items[items.length - 1];
        if (latest) dismissToast(latest.id);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [expanded]);

  // 最新的在数组前面展示在栈顶，最多展示 3 层
  const visible = [...list].reverse().slice(0, MAX_VISIBLE);
  if (visible.length === 0) return null;

  return (
    <div
      data-kettu-toaster
      aria-label="通知提示"
      onMouseEnter={() => {
        setExpanded(true);
        pauseAll();
      }}
      onMouseLeave={() => {
        setExpanded(false);
        resumeAll();
      }}
      className="pointer-events-none fixed bottom-4 right-4 z-[90] flex flex-col-reverse items-end gap-2"
    >
      <div className={cn('relative flex flex-col-reverse items-end', expanded && 'gap-2')}>
        <AnimatePresence initial={false} mode="popLayout">
          {visible.map((item, depth) => (
            <ToastCard
              key={item.id}
              item={item}
              depth={depth}
              expanded={expanded}
              isPaused={paused}
            />
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
