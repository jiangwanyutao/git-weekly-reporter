import { Popover } from 'radix-ui';
import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { CheckIcon, ChevronDownIcon, ClockIcon } from '@animateicons/react/lucide';
import { cn } from '@/lib/utils';

export interface TimePickerProps
  extends Omit<
    ComponentProps<'input'>,
    'value' | 'defaultValue' | 'onChange' | 'type' | 'size' | 'min' | 'max' | 'step'
  > {
  value?: string | null;
  defaultValue?: string | null;
  onChange?: (value: string | null) => void;
  step?: number;
  min?: string;
  max?: string;
  hourCycle?: 12 | 24;
  locale?: string;
  themeVariant?: 'classic' | 'agent';
  label?: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  optionalLabel?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}

function toMinutes(value: string | null | undefined) {
  return value && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
    : null;
}

function currentMinutes() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function formatHHMM(value: number) {
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

/**
 * 改编自 Mellow UI `time-picker`（基于 radix-ui Popover + Tailwind 3.4 + @animateicons/react/lucide），
 * 支持直接输入或下拉列表点选时间，完全替代原生 `<input type="time">`。
 */
export function TimePicker({
  value,
  defaultValue = null,
  onChange,
  step = 15,
  min,
  max,
  hourCycle = 24,
  locale = 'zh-CN',
  themeVariant = 'classic',
  label,
  description,
  error,
  optional,
  optionalLabel = '可选',
  size = 'lg',
  id,
  className,
  disabled,
  readOnly,
  name,
  form,
  required,
  ref,
  placeholder,
  onKeyDown,
  onBlur,
  onFocus,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  ...props
}: TimePickerProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => inputRef.current!, []);
  const [inner, setInner] = useState(defaultValue);
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [navigating, setNavigating] = useState(false);

  const lower = toMinutes(min) ?? 0;
  const maximum = toMinutes(max);
  const upper = maximum !== null && maximum >= lower ? maximum : 1439;
  const interval = Number.isFinite(step) ? Math.max(1, Math.min(1440, Math.floor(step))) : 15;
  const chosen = toMinutes(value === undefined ? inner : value);
  const current = chosen !== null && chosen >= lower && chosen <= upper ? formatHHMM(chosen) : null;

  const formatter = new Intl.DateTimeFormat(locale, {
    hour: hourCycle === 12 ? 'numeric' : '2-digit',
    minute: '2-digit',
    hourCycle: hourCycle === 24 ? 'h23' : 'h12',
  });
  const formatOption = (n: number) =>
    hourCycle === 24
      ? formatHHMM(n)
      : formatter.format(new Date(2000, 0, 1, Math.floor(n / 60), n % 60));
  const options = Array.from(
    { length: Math.floor((upper - lower) / interval) + 1 },
    (_, i) => lower + i * interval,
  );

  const parse = (text: string) => {
    let source = text.trim().toLocaleLowerCase(locale);
    if (!source) return null;
    let period: number | undefined;
    for (const hour of [1, 13]) {
      const localized = formatter
        .formatToParts(new Date(2000, 0, 1, hour))
        .find((part) => part.type === 'dayPeriod')
        ?.value.toLocaleLowerCase(locale);
      for (const marker of [hour === 1 ? 'am' : 'pm', localized].filter((s): s is string => Boolean(s))) {
        if (source.endsWith(marker)) {
          period = hour === 1 ? 0 : 12;
          source = source.slice(0, -marker.length).trim();
          break;
        }
      }
    }
    const match = /^(\d{1,2})(?:[:.：](\d{2}))?$/.exec(source) ?? /^(\d{1,2})(\d{2})$/.exec(source);
    if (!match) return undefined;
    let hour = Number(match[1]);
    const minute = Number(match[2] ?? 0);
    if (period !== undefined) {
      if (hour < 1 || hour > 12) return undefined;
      hour = (hour % 12) + period;
    }
    const result = hour * 60 + minute;
    return hour < 24 && minute < 60 && result >= lower && result <= upper ? formatHHMM(result) : undefined;
  };

  const commit = (next: string | null) => {
    if (disabled || readOnly) return;
    if (value === undefined) setInner(next);
    if (next !== current) onChange?.(next);
  };

  const keep = () => {
    if (draft !== null) {
      const next = parse(draft);
      if (next !== undefined) commit(next);
    }
    setDraft(null);
  };

  const show = () => {
    if (disabled || readOnly) return;
    const typed = draft === null ? current : parse(draft);
    const target = toMinutes(typed) ?? currentMinutes();
    const idx = options.findIndex((n) => n >= target);
    setNavigating(true);
    setActive(Math.max(0, idx < 0 ? options.length - 1 : idx));
    setOpen(true);
  };

  useEffect(() => {
    if (open) listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  useEffect(() => {
    const owner = inputRef.current?.form;
    const reset = () => {
      if (value === undefined) setInner(defaultValue);
      setDraft(null);
      setOpen(false);
    };
    owner?.addEventListener('reset', reset);
    return () => owner?.removeEventListener('reset', reset);
  }, [value, defaultValue, form]);

  const message = error || description;
  const describedBy = [ariaDescribedBy, message ? `${inputId}-message` : undefined].filter(Boolean).join(' ') || undefined;
  const invalid = Boolean(error) || ariaInvalid === true || ariaInvalid === 'true';
  const isOpen = open && !disabled && !readOnly;

  return (
    <div
      data-slot="time-picker"
      data-mellow-theme={themeVariant}
      data-size={size}
      data-open={isOpen ? 'true' : undefined}
      data-invalid={invalid ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      className={cn(
        'flex min-w-0 flex-col gap-[6px] text-[13px] leading-[20px] text-[color:var(--tpkc-ink)]',
        disabled && 'opacity-[0.55]',
        className,
      )}
    >
      {(label || optional) && (
        <div data-slot="time-picker-head" className="flex min-w-0 items-baseline gap-[6px]">
          {label && (
            <label
              id={`${inputId}-label`}
              htmlFor={inputId}
              data-slot="time-picker-label"
              className="min-w-0 cursor-default font-medium text-[color:var(--tpkc-title)] [overflow-wrap:anywhere]"
            >
              {label}
            </label>
          )}
          {optional && (
            <span
              data-slot="time-picker-optional"
              className="shrink-0 text-[12px] leading-[16px] text-[color:var(--tpkc-subtle)]"
            >
              {optionalLabel}
            </span>
          )}
        </div>
      )}

      <Popover.Root open={isOpen} onOpenChange={setOpen}>
        <Popover.Anchor asChild>
          <div
            data-slot="time-picker-box"
            className="box-border flex w-full min-w-0 cursor-text items-center gap-[8px] bg-[var(--tpkc-surface)]"
            onClick={(event) => {
              if (event.target === event.currentTarget && !disabled) {
                inputRef.current?.focus();
              }
            }}
          >
            <span
              data-slot="time-picker-icon"
              aria-hidden="true"
              className="grid size-4 shrink-0 place-items-center text-[color:var(--tpkc-icon)]"
            >
              <ClockIcon size={15} />
            </span>

            <input
              {...props}
              ref={inputRef}
              id={inputId}
              data-slot="time-picker-input"
              type="text"
              role="combobox"
              inputMode="text"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              aria-label={props['aria-label'] ?? (label ? undefined : '时间')}
              aria-autocomplete="list"
              aria-expanded={isOpen}
              aria-controls={`${inputId}-list`}
              aria-activedescendant={isOpen ? `${inputId}-option-${active}` : undefined}
              aria-describedby={describedBy}
              aria-invalid={error ? true : ariaInvalid}
              aria-required={required}
              required={required}
              form={form}
              disabled={disabled}
              readOnly={readOnly}
              value={draft ?? (current === null ? '' : formatOption(toMinutes(current)!))}
              placeholder={placeholder ?? formatOption(540)}
              className="m-0 h-full w-full min-w-0 flex-1 border-0 bg-transparent p-0 font-[inherit] text-[length:var(--tpkc-fs,13px)] leading-[inherit] text-[color:var(--tpkc-ink)] text-ellipsis tabular-nums outline-none placeholder:text-[color:var(--tpkc-faint)] placeholder:opacity-100 disabled:cursor-not-allowed"
              onChange={(event) => {
                setNavigating(false);
                setDraft(event.target.value);
                const parsed = toMinutes(parse(event.target.value));
                if (parsed !== null) {
                  setActive(Math.min(options.length - 1, Math.max(0, Math.round((parsed - lower) / interval))));
                }
              }}
              onFocus={onFocus}
              onBlur={(event) => {
                onBlur?.(event);
                if (!event.defaultPrevented) {
                  keep();
                  setOpen(false);
                }
              }}
              onKeyDown={(event) => {
                onKeyDown?.(event);
                if (event.defaultPrevented || event.nativeEvent.isComposing || disabled || readOnly) return;
                if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(event.key)) {
                  event.preventDefault();
                  if (!open) show();
                  else {
                    setNavigating(true);
                    setActive((n) =>
                      Math.max(
                        0,
                        Math.min(
                          options.length - 1,
                          n +
                            (event.key === 'ArrowDown'
                              ? 1
                              : event.key === 'ArrowUp'
                                ? -1
                                : (event.key === 'PageDown' ? 1 : -1) * Math.max(1, Math.round(60 / interval))),
                        ),
                      ),
                    );
                  }
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  if (open && navigating) {
                    commit(formatHHMM(options[active]));
                    setDraft(null);
                  } else {
                    keep();
                  }
                  setOpen(false);
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  if (open) setOpen(false);
                  else setDraft(null);
                } else if (event.key === 'Tab') {
                  keep();
                  setOpen(false);
                }
              }}
            />

            <button
              type="button"
              data-slot="time-picker-toggle"
              tabIndex={-1}
              disabled={disabled || readOnly}
              aria-label={isOpen ? '收起时间列表' : '选择时间'}
              className="m-0 grid size-[24px] shrink-0 cursor-pointer place-items-center rounded-[5px] border-0 bg-transparent p-0 text-[color:var(--tpkc-icon)] transition-[background-color,color] [transition-duration:120ms] hover:bg-[var(--tpkc-glow)] hover:text-[color:var(--tpkc-ink)] focus-visible:[outline:2px_solid_var(--tpkc-focus)] focus-visible:[outline-offset:-2px] disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[color:var(--tpkc-icon)]"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                inputRef.current?.focus();
                if (open) setOpen(false);
                else show();
              }}
            >
              <ChevronDownIcon
                size={14}
                className={cn(
                  'block transition-transform [transition-duration:240ms] [transition-timing-function:var(--inputs-ease)]',
                  isOpen && 'rotate-180',
                )}
              />
            </button>
          </div>
        </Popover.Anchor>

        <Popover.Portal>
          <Popover.Content
            data-slot="time-picker-content"
            data-mellow-theme={themeVariant}
            aria-label={typeof label === 'string' ? label : (props['aria-label'] ?? '选择时间')}
            sideOffset={6}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              requestAnimationFrame(() =>
                listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'center' }),
              );
            }}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => {
              event.preventDefault();
              setOpen(false);
            }}
            className="z-[1000] box-border w-[var(--radix-popover-trigger-width)] min-w-32 max-w-[calc(100vw-16px)] [transform-origin:center_top] rounded-[10px] border-0 bg-[var(--tpkc-menu)] p-[4px] text-[13px] leading-[20px] text-[color:var(--tpkc-ink)] outline-none"
          >
            <div
              ref={listRef}
              id={`${inputId}-list`}
              role="listbox"
              aria-labelledby={label ? `${inputId}-label` : undefined}
              aria-label={label ? undefined : (props['aria-label'] ?? '时间')}
              className="relative max-h-[min(256px,var(--radix-popover-content-available-height))] overflow-y-auto overscroll-contain [scrollbar-width:thin]"
            >
              <span
                data-slot="time-picker-glow"
                aria-hidden="true"
                style={{ transform: `translateY(${active * 32}px)`, height: '32px' }}
                className="pointer-events-none absolute left-0 right-0 top-0 rounded-[6px] bg-[var(--tpkc-glow)]"
              />
              {options.map((option, index) => {
                const isSelected = current === formatHHMM(option);
                return (
                  <div
                    key={option}
                    id={`${inputId}-option-${index}`}
                    data-slot="time-picker-option"
                    role="option"
                    aria-selected={isSelected}
                    data-active={index === active ? 'true' : undefined}
                    className="relative flex h-[32px] cursor-pointer items-center gap-[8px] rounded-[6px] px-[8px] text-[13px] leading-[20px] whitespace-nowrap tabular-nums select-none"
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={() => setActive(index)}
                    onClick={() => {
                      commit(formatHHMM(option));
                      setDraft(null);
                      setOpen(false);
                      inputRef.current?.focus();
                    }}
                  >
                    <span className={cn('min-w-0 flex-1 overflow-hidden text-ellipsis', isSelected && 'font-medium')}>
                      {formatOption(option)}
                    </span>
                    <span className="grid size-4 shrink-0 place-items-center text-[color:var(--tpkc-ink)]" aria-hidden="true">
                      {isSelected && <CheckIcon size={14} />}
                    </span>
                  </div>
                );
              })}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {name && <input type="hidden" name={name} form={form} disabled={disabled} value={current ?? ''} />}

      {message && (
        <p
          id={`${inputId}-message`}
          data-slot="time-picker-message"
          dir="auto"
          aria-live={error ? 'polite' : undefined}
          className={cn(
            'm-0 text-[12px] leading-[16px] [overflow-wrap:anywhere] [animation:tpkc-message_260ms_var(--inputs-ease)]',
            invalid ? 'text-[color:var(--tpkc-danger)]' : 'text-[color:var(--tpkc-subtle)]',
          )}
        >
          {message}
        </p>
      )}
    </div>
  );
}
