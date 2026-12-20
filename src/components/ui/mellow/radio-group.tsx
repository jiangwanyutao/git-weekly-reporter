import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';

export type RadioGroupVariant = 'default' | 'card' | 'pill';
export type RadioGroupSize = 'sm' | 'md' | 'lg';
export type RadioGroupOrientation = 'vertical' | 'horizontal';

export interface RadioGroupOption {
  value: string;
  label: ReactNode;
  description?: ReactNode;
  badge?: ReactNode;
  meta?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps
  extends Omit<ComponentProps<'div'>, 'children' | 'onChange' | 'defaultValue'> {
  options: RadioGroupOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  variant?: RadioGroupVariant;
  size?: RadioGroupSize;
  orientation?: RadioGroupOrientation;
  columns?: 1 | 2 | 3;
  themeVariant?: 'classic' | 'agent';
  name?: string;
  label?: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  disabled?: boolean;
  required?: boolean;
  ariaLabel?: string;
}

interface PillThumbRect {
  left: number;
  width: number;
  ready: boolean;
}

/**
 * 改编自 Mellow UI `radio-group`（纯 WAI-ARIA role="radiogroup" / role="radio"，无原生 `<input type="radio">`），
 * 支持说明卡片（variant="card"）、列表与胶囊三种视觉形态，并映射到经典/Agent 双主题。
 */
export function RadioGroup({
  options,
  value,
  defaultValue,
  onValueChange,
  variant = 'default',
  size = 'md',
  orientation,
  columns = 1,
  themeVariant = 'classic',
  name,
  label,
  description,
  error,
  disabled = false,
  required = false,
  ariaLabel,
  className,
  ...props
}: RadioGroupProps) {
  const uid = useId();
  const labelId = label ? `${uid}-label` : undefined;
  const descId = description ? `${uid}-desc` : undefined;
  const errorId = error ? `${uid}-error` : undefined;
  const describedBy = [descId, errorId].filter(Boolean).join(' ') || undefined;

  const resolvedOrientation: RadioGroupOrientation =
    orientation ?? (variant === 'pill' ? 'horizontal' : 'vertical');

  const [innerValue, setInnerValue] = useState<string>(() => {
    if (defaultValue !== undefined) return defaultValue;
    return '';
  });

  const isControlled = value !== undefined;
  const currentValue = isControlled ? value : innerValue;
  const invalid = Boolean(error);

  const listRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [thumb, setThumb] = useState<PillThumbRect>({ left: 0, width: 0, ready: false });

  const activeIndex = options.findIndex((opt) => opt.value === currentValue);
  const firstEnabledIndex = options.findIndex((opt) => !disabled && !opt.disabled);
  const tabStopIndex =
    activeIndex >= 0 && !disabled && !options[activeIndex]?.disabled
      ? activeIndex
      : firstEnabledIndex;

  const measureThumb = useCallback(() => {
    if (variant !== 'pill') return;
    const listEl = listRef.current;
    const activeBtn = activeIndex >= 0 ? itemRefs.current[activeIndex] : null;
    if (!listEl || !activeBtn) {
      setThumb((prev) => (prev.ready ? { left: 0, width: 0, ready: false } : prev));
      return;
    }
    const left = activeBtn.offsetLeft;
    const width = activeBtn.offsetWidth;
    setThumb((prev) =>
      prev.left === left && prev.width === width && prev.ready
        ? prev
        : { left, width, ready: true },
    );
  }, [variant, activeIndex]);

  useLayoutEffect(() => {
    measureThumb();
  }, [measureThumb, options, size]);

  useEffect(() => {
    if (variant !== 'pill') return;
    const listEl = listRef.current;
    if (!listEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measureThumb());
    observer.observe(listEl);
    for (const btn of itemRefs.current) {
      if (btn) observer.observe(btn);
    }
    return () => observer.disconnect();
  }, [variant, measureThumb, options.length]);

  function selectOption(option: RadioGroupOption) {
    if (disabled || option.disabled) return;
    if (!isControlled) {
      setInnerValue(option.value);
    }
    if (option.value !== currentValue) {
      onValueChange?.(option.value);
    }
  }

  function findNextEnabled(startIndex: number, step: 1 | -1): number {
    const total = options.length;
    if (total === 0) return -1;
    for (let offset = 1; offset <= total; offset += 1) {
      const idx = (startIndex + step * offset + total) % total;
      if (!disabled && !options[idx]?.disabled) return idx;
    }
    return -1;
  }

  function handleItemKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (disabled) return;

    let targetIndex = -1;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault();
      targetIndex = findNextEnabled(index, 1);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault();
      targetIndex = findNextEnabled(index, -1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      targetIndex = options.findIndex((opt) => !opt.disabled);
    } else if (event.key === 'End') {
      event.preventDefault();
      for (let i = options.length - 1; i >= 0; i -= 1) {
        if (!options[i]?.disabled) {
          targetIndex = i;
          break;
        }
      }
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      const currentOption = options[index];
      if (currentOption) selectOption(currentOption);
      return;
    }

    if (targetIndex >= 0) {
      const targetOption = options[targetIndex];
      if (targetOption) {
        selectOption(targetOption);
        itemRefs.current[targetIndex]?.focus();
      }
    }
  }

  const listStyle: CSSProperties | undefined =
    variant === 'card'
      ? ({ '--m-rg-cols': String(columns) } as CSSProperties)
      : undefined;

  return (
    <div
      data-slot="radio-group"
      data-mellow-theme={themeVariant}
      data-variant={variant}
      data-size={size}
      data-orientation={resolvedOrientation}
      data-disabled={disabled ? 'true' : undefined}
      data-invalid={invalid ? 'true' : undefined}
      className={cn('m-rg', className)}
      {...props}
    >
      {(label || description) && (
        <div data-slot="radio-group-header" className="m-rg__head">
          {label && (
            <span id={labelId} className="m-rg__label">
              {label}
              {required && (
                <span className="m-rg__required" aria-hidden="true">
                  *
                </span>
              )}
            </span>
          )}
          {description && (
            <p id={descId} className="m-rg__desc">
              {description}
            </p>
          )}
        </div>
      )}

      {name && <input type="hidden" name={name} value={currentValue} disabled={disabled} />}

      <div
        ref={listRef}
        role="radiogroup"
        data-slot="radio-group-list"
        aria-labelledby={labelId}
        aria-label={!labelId ? (ariaLabel ?? '单选项组') : undefined}
        aria-describedby={describedBy}
        aria-orientation={resolvedOrientation}
        aria-invalid={invalid || undefined}
        aria-required={required || undefined}
        aria-disabled={disabled || undefined}
        className="m-rg__list"
        style={listStyle}
      >
        {variant === 'pill' && (
          <span
            data-slot="radio-group-indicator"
            aria-hidden="true"
            className="m-rg__pill-thumb"
            style={{
              width: `${thumb.width}px`,
              transform: `translateX(${thumb.left}px)`,
              opacity: thumb.ready ? 1 : 0,
            }}
          />
        )}

        {options.map((option, index) => {
          const isChecked = option.value === currentValue;
          const isOptionDisabled = disabled || Boolean(option.disabled);
          const isTabStop = index === tabStopIndex;

          return (
            <button
              key={option.value}
              ref={(el) => {
                itemRefs.current[index] = el;
              }}
              type="button"
              role="radio"
              data-slot="radio-group-item"
              data-state={isChecked ? 'checked' : 'unchecked'}
              aria-checked={isChecked}
              disabled={isOptionDisabled}
              tabIndex={isOptionDisabled ? -1 : isTabStop ? 0 : -1}
              className="m-rg__item"
              onClick={() => selectOption(option)}
              onKeyDown={(e) => handleItemKeyDown(e, index)}
            >
              {variant !== 'pill' && (
                <span className="m-rg__control" aria-hidden="true">
                  <span className="m-rg__dot" />
                </span>
              )}

              {variant === 'pill' ? (
                <>
                  {option.icon && (
                    <span className="m-rg__icon" aria-hidden="true">
                      {option.icon}
                    </span>
                  )}
                  <span>{option.label}</span>
                  {option.badge && <span className="m-rg__badge">{option.badge}</span>}
                </>
              ) : (
                <>
                  <span className="m-rg__body">
                    <span className="m-rg__title-row">
                      {option.icon && (
                        <span className="m-rg__icon" aria-hidden="true">
                          {option.icon}
                        </span>
                      )}
                      <span className="m-rg__item-label">{option.label}</span>
                      {option.badge && <span className="m-rg__badge">{option.badge}</span>}
                    </span>
                    {option.description && (
                      <span className="m-rg__item-desc">{option.description}</span>
                    )}
                  </span>
                  {option.meta && <span className="m-rg__meta">{option.meta}</span>}
                </>
              )}
            </button>
          );
        })}
      </div>

      {error && (
        <p id={errorId} role="alert" data-slot="radio-group-error" className="m-rg__error">
          {error}
        </p>
      )}
    </div>
  );
}
