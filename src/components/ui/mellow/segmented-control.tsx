import { RadioGroup as RadioGroupPrimitive } from 'radix-ui';
import {
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';

/** 标签的键盘激活复用点击入口，保留各组件已有的受控状态与回调。 */
export function handleTabKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const group = event.currentTarget;
  const tabs = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="tab"]')).filter(
    (tab) =>
      !tab.disabled &&
      tab.getAttribute('aria-disabled') !== 'true' &&
      tab.closest('[role="tablist"]') === group,
  );
  const index = tabs.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  const rtl = getComputedStyle(group).direction === 'rtl';
  const step =
    event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? tabs.length - 1
        : step
          ? (index + step + tabs.length) % tabs.length
          : -1;
  if (next < 0) return;
  event.preventDefault();
  tabs[next].focus({ preventScroll: true });
  tabs[next].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (tabs[next].getAttribute('aria-selected') !== 'true') tabs[next].click();
}

/** 父容器需为 relative；选项使用选中语义，或由 selector 指定当前项。 */
export function SlidingIndicator({
  className,
  selector = '[aria-selected="true"], [aria-pressed="true"], [data-state="checked"]',
}: {
  className?: string;
  selector?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const indicator = ref.current;
    const group = indicator?.parentElement;
    if (!indicator || !group) return;
    let initialized = false;
    const measure = () => {
      const selected = group.querySelector<HTMLElement>(selector);
      if (!selected || !selected.getClientRects().length) {
        indicator.style.visibility = 'hidden';
        initialized = false;
        return;
      }
      const parent = group.getBoundingClientRect();
      const bounds = selected.getBoundingClientRect();
      const style = getComputedStyle(group);
      const scale = parent.width / (parseFloat(style.width) || parent.width);
      const x =
        (bounds.left - parent.left) / scale +
        group.scrollLeft -
        parseFloat(style.borderLeftWidth);
      const y =
        (bounds.top - parent.top) / scale +
        group.scrollTop -
        parseFloat(style.borderTopWidth);
      if (!initialized) indicator.style.transition = 'none';
      Object.assign(indicator.style, {
        visibility: 'visible',
        transform: `translate(${x}px, ${y}px)`,
        width: `${bounds.width / scale}px`,
        height: `${bounds.height / scale}px`,
        opacity: getComputedStyle(selected).opacity,
      });
      if (!initialized) {
        indicator.getBoundingClientRect();
        indicator.style.removeProperty('transition');
        initialized = true;
      }
    };
    const resize = new ResizeObserver(measure);
    const observe = () => {
      resize.disconnect();
      resize.observe(group);
      Array.from(group.children).forEach((child) => {
        if (child !== indicator) resize.observe(child);
      });
      measure();
    };
    const mutations = new MutationObserver(observe);
    mutations.observe(group, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        'aria-selected',
        'aria-pressed',
        'data-state',
        'data-active',
        'disabled',
        'data-disabled',
      ],
    });
    observe();
    return () => {
      resize.disconnect();
      mutations.disconnect();
    };
  }, [selector]);
  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-slot="sliding-indicator"
      className={cn(
        'pointer-events-none absolute left-0 top-0 transition-[transform,width,height] [transition-duration:200ms] [transition-timing-function:cubic-bezier(0.25,0.9,0.3,1)] motion-reduce:transition-none',
        className,
      )}
      style={{ visibility: 'hidden' }}
    />
  );
}

export interface SegmentOption {
  value: string;
  label: ReactNode;
  icon?: ReactNode;
  count?: number | string;
  badge?: ReactNode;
  disabled?: boolean;
  'aria-label'?: string;
  /** 透传到单项按钮上的自定义 data-* 属性（如 data-hist-scope / data-hist-kind / data-right-tab） */
  itemDataAttrs?: Record<string, string | undefined>;
}

export interface SegmentedControlProps
  extends Omit<ComponentProps<typeof RadioGroupPrimitive.Root>, 'children'> {
  options: SegmentOption[];
  size?: 'sm' | 'md' | 'lg';
  variant?: 'tray' | 'buttons' | 'underline';
  themeVariant?: 'classic' | 'agent';
  fullWidth?: boolean;
}

/**
 * 改编自 Mellow UI `segmented-control`（基于 radix-ui RadioGroup + SlidingIndicator + Tailwind 3.4），
 * 保留各选项的 data-* 属性以兼容现有探针和自动化定位。
 */
export function SegmentedControl({
  className,
  options,
  defaultValue,
  size = 'md',
  variant = 'tray',
  themeVariant = 'classic',
  fullWidth = false,
  disabled,
  ...props
}: SegmentedControlProps) {
  return (
    <div
      data-slot="segmented-control"
      data-mellow-theme={themeVariant}
      data-size={size}
      data-variant={variant}
      data-full={fullWidth ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
      className={cn(
        'group/seg box-border inline-flex max-w-full min-w-0 align-middle font-sans font-medium antialiased text-[color:var(--seg-text)]',
        size === 'sm' &&
          '[--seg-h:28px] [--seg-px:8px] [--seg-fs:11.5px] [--seg-lh:16px] [--seg-icon:14px] [--seg-gap:4px] [--seg-pad:2px]',
        size === 'md' &&
          '[--seg-h:32px] [--seg-px:10px] [--seg-fs:12.5px] [--seg-lh:18px] [--seg-icon:15px] [--seg-gap:6px] [--seg-pad:2px]',
        size === 'lg' &&
          '[--seg-h:36px] [--seg-px:12px] [--seg-fs:13px] [--seg-lh:20px] [--seg-icon:16px] [--seg-gap:8px] [--seg-pad:3px]',
        'text-[length:var(--seg-fs)] leading-[var(--seg-lh)]',
        variant === 'tray' && 'rounded-[8px] bg-[var(--seg-track)]',
        variant === 'buttons' && 'rounded-[8px] [--seg-pad:4px] -m-1 max-w-[calc(100%+8px)]',
        variant === 'underline' &&
          'rounded-none shadow-[inset_0_-0.5px_0_var(--seg-line)] [--seg-px:2px] [--seg-gap:20px] [--seg-pad:0px]',
        fullWidth && 'flex w-full',
        fullWidth && variant === 'buttons' && 'w-[calc(100%+8px)]',
        fullWidth && variant === 'underline' && '[--seg-px:10px]',
        disabled && 'pointer-events-none opacity-50',
        className,
      )}
    >
      <div
        data-slot="segmented-control-scroller"
        className="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden rounded-[inherit] p-[var(--seg-pad)] [overscroll-behavior-x:contain] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <RadioGroupPrimitive.Root
          data-slot="segmented-control-track"
          orientation="horizontal"
          disabled={disabled}
          defaultValue={defaultValue ?? options.find((option) => !option.disabled)?.value}
          className={cn(
            'relative flex w-max min-w-full select-none [-webkit-tap-highlight-color:transparent]',
            (variant === 'buttons' || (variant === 'underline' && !fullWidth)) &&
              'gap-[var(--seg-gap)]',
            fullWidth && 'grid auto-cols-fr grid-flow-col',
          )}
          {...props}
        >
          <SlidingIndicator
            className={cn(
              'z-0 rounded-[6px]',
              variant === 'tray' && 'bg-[var(--seg-card)] [box-shadow:var(--seg-card-shadow)]',
              variant === 'buttons' && 'bg-[var(--seg-fill)]',
              variant === 'underline' &&
                'rounded-none bg-transparent after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:rounded-t-[1.5px] after:bg-[var(--seg-ink)] after:content-[""]',
            )}
          />
          {options.map((option) => (
            <RadioGroupPrimitive.Item
              key={option.value}
              data-slot="segmented-control-item"
              value={option.value}
              disabled={option.disabled}
              aria-label={option['aria-label']}
              {...option.itemDataAttrs}
              className={cn(
                'group/seg-opt relative z-[1] m-0 flex shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[6px] border-0 bg-transparent px-[var(--seg-px)] font-[inherit] whitespace-nowrap text-inherit outline-none transition-[color,background-color] [transition-duration:90ms] motion-reduce:transition-none',
                'data-[state=checked]:font-semibold data-[state=checked]:text-[color:var(--seg-ink)]',
                'disabled:cursor-not-allowed disabled:opacity-40 group-data-[disabled]/seg:disabled:opacity-100',
                'focus-visible:[outline:2px_solid_var(--seg-focus)]',
                variant === 'tray' && [
                  'h-[calc(var(--seg-h)-var(--seg-pad)*2)]',
                  'hover:enabled:data-[state=unchecked]:bg-[var(--seg-wash)]',
                  'focus-visible:[outline-offset:-2px]',
                ],
                variant === 'buttons' && [
                  'h-[var(--seg-h)] shadow-[inset_0_0_0_0.5px_var(--seg-line)]',
                  'hover:enabled:data-[state=unchecked]:bg-[var(--seg-wash)]',
                  'focus-visible:[outline-offset:2px]',
                ],
                variant === 'underline' && [
                  'h-[calc(var(--seg-h)+6px)]',
                  'hover:enabled:data-[state=unchecked]:bg-transparent hover:enabled:data-[state=unchecked]:text-[color:var(--seg-hover-text)]',
                  'focus-visible:[outline-offset:-2px]',
                ],
              )}
            >
              <span
                className={cn(
                  'inline-flex shrink-0 items-center',
                  size === 'sm' ? 'gap-[5px]' : 'gap-[6px]',
                )}
              >
                {option.icon ? (
                  <span
                    aria-hidden="true"
                    className="grid size-[var(--seg-icon)] place-items-center overflow-hidden text-[color:var(--seg-icon)] transition-colors [transition-duration:90ms] group-data-[state=checked]/seg-opt:text-[color:var(--seg-ink)] [&>svg]:block [&>svg]:size-full"
                  >
                    {option.icon}
                  </span>
                ) : null}
                <span className="block" dir="auto">
                  {option.label}
                </span>
                {option.count !== undefined ? (
                  <span
                    className={cn(
                      'inline-grid place-items-center bg-[var(--seg-fill)] font-medium tabular-nums text-[color:var(--seg-text)] [animation:seg-in_200ms_cubic-bezier(0.25,0.9,0.3,1)_both] motion-reduce:animate-none',
                      'group-data-[state=checked]/seg-opt:bg-[var(--seg-card)] group-data-[state=checked]/seg-opt:text-[color:var(--seg-ink)] group-data-[state=checked]/seg-opt:shadow-[0_0_0_0.5px_var(--seg-line)]',
                      size === 'sm'
                        ? 'h-[14px] min-w-[14px] rounded-[4px] px-[3px] text-[10px] leading-[14px]'
                        : 'h-4 min-w-4 rounded-[5px] px-1 text-[11px] leading-4',
                    )}
                  >
                    {option.count}
                  </span>
                ) : null}
                {option.badge !== undefined ? (
                  <span
                    className={cn(
                      'inline-flex items-center rounded-[5px] bg-[var(--seg-accent-soft)] font-medium text-[color:var(--seg-accent)]',
                      size === 'sm'
                        ? 'h-4 px-[5px] text-[10px] leading-4'
                        : 'h-[18px] px-[6px] text-[11px] leading-4',
                    )}
                  >
                    {option.badge}
                  </span>
                ) : null}
              </span>
            </RadioGroupPrimitive.Item>
          ))}
        </RadioGroupPrimitive.Root>
      </div>
    </div>
  );
}
