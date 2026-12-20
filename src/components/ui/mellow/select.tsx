import { Select as SelectPrimitive } from 'radix-ui';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { CheckIcon, ChevronDownIcon } from '@animateicons/react/lucide';
import { cn } from '@/lib/utils';

export interface SelectOption {
  value: string;
  label: string;
  icon?: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
  /** 在该选项之前插入一条分隔线 */
  separatorBefore?: boolean;
  itemClassName?: string;
}

export interface SelectProps extends Omit<ComponentProps<typeof SelectPrimitive.Root>, 'children'> {
  options: SelectOption[];
  size?: 'sm' | 'md' | 'lg';
  themeVariant?: 'classic' | 'agent';
  label?: ReactNode;
  optional?: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  placeholder?: string;
  /** 固定展示在触发器左侧的前置图标（如模型/作者/模板图标） */
  triggerIcon?: ReactNode;
  triggerClassName?: string;
  triggerTitle?: string;
  triggerDataAttrs?: Record<string, string | boolean | undefined>;
  contentClassName?: string;
  className?: string;
  id?: string;
  ref?: ComponentProps<typeof SelectPrimitive.Trigger>['ref'];
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: ComponentProps<typeof SelectPrimitive.Trigger>['aria-invalid'];
}

/**
 * 改编自 Mellow UI `select`（基于 radix-ui Select + Tailwind 3.4 + @animateicons/react/lucide），
 * 颜色变量通过 data-mellow-theme 映射至项目经典/设置(--sp-*)与 Agent(--ag-*)浅深双主题。
 */
export function Select({
  options,
  size = 'md',
  themeVariant = 'classic',
  label,
  optional,
  description,
  error,
  placeholder = '请选择',
  triggerIcon,
  triggerClassName,
  triggerTitle,
  triggerDataAttrs,
  contentClassName,
  className,
  id,
  ref,
  value,
  defaultValue,
  onValueChange,
  disabled,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  ...props
}: SelectProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const messageId = error ? `${inputId}-error` : description ? `${inputId}-desc` : undefined;
  const describedBy = [ariaDescribedBy, messageId].filter(Boolean).join(' ') || undefined;

  const [internalValue, setInternalValue] = useState(defaultValue ?? '');
  const currentValue = value !== undefined ? value : internalValue;
  const selectedOption = options.find((opt) => opt.value === currentValue);
  const isInvalid = Boolean(error || ariaInvalid === true || ariaInvalid === 'true');
  const displayIcon = selectedOption?.icon ?? triggerIcon;

  const handleValueChange = (next: string) => {
    if (value === undefined) setInternalValue(next);
    onValueChange?.(next);
  };

  return (
    <div
      data-slot="select"
      data-mellow-theme={themeVariant}
      data-size={size}
      data-invalid={isInvalid ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      className={cn(
        'flex min-w-0 flex-col gap-[6px] font-sans text-[13px] leading-5 text-[color:var(--sel-ink)] antialiased',
        size === 'sm' && '[--sel-h:28px] [--sel-px:8px] [--sel-fs:13px] [--sel-r:6px]',
        size === 'md' && '[--sel-h:34px] [--sel-px:10px] [--sel-fs:13px] [--sel-r:8px]',
        size === 'lg' && '[--sel-h:36px] [--sel-px:12px] [--sel-fs:13px] [--sel-r:9px]',
        disabled && 'opacity-[0.55]',
        className,
      )}
    >
      {(label || optional) && (
        <div data-slot="select-head" className="flex min-w-0 items-baseline gap-[6px]">
          {label && (
            <label
              htmlFor={inputId}
              data-slot="select-label"
              className="min-w-0 cursor-default font-medium text-[color:var(--sel-title)] [overflow-wrap:anywhere]"
            >
              {label}
            </label>
          )}
          {optional && (
            <span className="shrink-0 text-xs leading-4 text-[color:var(--sel-subtle)]">
              {optional}
            </span>
          )}
        </div>
      )}
      <SelectPrimitive.Root
        value={value}
        defaultValue={defaultValue}
        onValueChange={handleValueChange}
        disabled={disabled}
        {...props}
      >
        <SelectPrimitive.Trigger
          ref={ref}
          id={inputId}
          title={triggerTitle}
          data-slot="select-trigger"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={describedBy}
          aria-invalid={error ? true : ariaInvalid}
          {...triggerDataAttrs}
          className={cn(
            'group/trig box-border m-0 flex h-[var(--sel-h)] w-full min-w-0 cursor-pointer items-center gap-2 rounded-[var(--sel-r)] border-0 bg-[var(--sel-surface)] pl-[var(--sel-px)] pr-[calc(var(--sel-px)-2px)] text-start font-[inherit] text-[length:var(--sel-fs)] leading-5 text-[color:var(--sel-ink)] [box-shadow:var(--sel-shadow)] outline-none [-webkit-tap-highlight-color:transparent] transition-[box-shadow,background-color] [transition-duration:140ms] motion-reduce:[transition-duration:1ms]',
            'hover:[box-shadow:var(--sel-shadow-hover)]',
            'data-[state=open]:[box-shadow:var(--sel-shadow-open)]',
            'focus-visible:[outline:2px_solid_var(--sel-focus)] focus-visible:[outline-offset:2px]',
            'aria-[invalid=true]:[box-shadow:0_0_0_1px_var(--sel-danger-edge),0_1px_2px_0_rgba(0,0,0,0.05)]',
            'disabled:cursor-not-allowed disabled:bg-[var(--sel-readonly)]',
            'data-[placeholder]:text-[color:var(--sel-faint)]',
            triggerClassName,
          )}
        >
          {displayIcon ? (
            <span
              data-slot="select-icon"
              aria-hidden="true"
              className="grid size-4 shrink-0 place-items-center text-[color:var(--sel-icon)] [&>svg]:block"
            >
              {displayIcon}
            </span>
          ) : null}
          <span
            data-slot="select-value"
            className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap"
          >
            <SelectPrimitive.Value placeholder={placeholder} />
          </span>
          <SelectPrimitive.Icon
            aria-hidden="true"
            className="grid size-4 shrink-0 place-items-center text-[color:var(--sel-icon)] transition-transform [transition-duration:240ms] [transition-timing-function:var(--inputs-ease)] group-data-[state=open]/trig:rotate-180 motion-reduce:[transition-duration:1ms]"
          >
            <ChevronDownIcon size={14} />
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>
        <SelectPrimitive.Portal>
          <SelectPrimitive.Content
            data-slot="select-content"
            data-mellow-theme={themeVariant}
            position="popper"
            sideOffset={4}
            className={cn(
              'z-[1000] box-border m-0 max-h-[min(320px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-[10px] border-0 bg-[var(--sel-menu)] p-1 font-sans text-[13px] leading-5 font-normal text-[color:var(--sel-ink)] [box-shadow:var(--sel-shadow-menu)] antialiased [scrollbar-width:thin] outline-none',
              'origin-top [animation:sel-in_200ms_cubic-bezier(0.22,1,0.36,1)_both]',
              'data-[side=top]:origin-bottom data-[side=top]:[animation-name:sel-in-up]',
              'motion-reduce:[animation-duration:1ms]',
              contentClassName,
            )}
          >
            <SelectPrimitive.Viewport className="p-0">
              {options.map((option) => (
                <div key={option.value}>
                  {option.separatorBefore && (
                    <SelectPrimitive.Separator className="my-1 h-px bg-[var(--sel-line)]" />
                  )}
                  <SelectPrimitive.Item
                    data-slot="select-item"
                    value={option.value}
                    disabled={option.disabled}
                    textValue={option.label}
                    className={cn(
                      'group/opt relative box-border flex min-h-8 cursor-pointer items-center gap-2 rounded-[6px] px-2 py-[6px] text-[13px] leading-5 select-none outline-none',
                      'data-[highlighted]:bg-[var(--sel-glow)]',
                      'data-[disabled]:pointer-events-none data-[disabled]:cursor-default data-[disabled]:text-[color:var(--sel-faint)]',
                      option.itemClassName,
                    )}
                  >
                    {option.icon ? (
                      <span
                        aria-hidden="true"
                        className="grid size-4 shrink-0 place-items-center text-[color:var(--sel-icon)] group-data-[disabled]/opt:opacity-50"
                      >
                        {option.icon}
                      </span>
                    ) : null}
                    <span className="grid min-w-0 flex-1">
                      <span className="overflow-hidden text-ellipsis whitespace-nowrap group-data-[state=checked]/opt:font-medium">
                        <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                      </span>
                      {option.hint ? (
                        <span className="overflow-hidden text-xs leading-4 text-ellipsis whitespace-nowrap text-[color:var(--sel-subtle)]">
                          {option.hint}
                        </span>
                      ) : null}
                    </span>
                    <span
                      aria-hidden="true"
                      className="grid size-4 shrink-0 place-items-center text-[color:var(--sel-ink)]"
                    >
                      <SelectPrimitive.ItemIndicator>
                        <CheckIcon size={14} />
                      </SelectPrimitive.ItemIndicator>
                    </span>
                  </SelectPrimitive.Item>
                </div>
              ))}
            </SelectPrimitive.Viewport>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      </SelectPrimitive.Root>
      {error ? (
        <p
          id={`${inputId}-error`}
          data-slot="select-message"
          aria-live="polite"
          className="m-0 text-xs leading-4 text-[color:var(--sel-danger)] [overflow-wrap:anywhere] [animation:sel-message_260ms_cubic-bezier(0.22,1,0.36,1)] motion-reduce:[animation-duration:1ms]"
        >
          {error}
        </p>
      ) : description ? (
        <p
          id={`${inputId}-desc`}
          data-slot="select-message"
          className="m-0 text-xs leading-4 text-[color:var(--sel-subtle)] [overflow-wrap:anywhere] [animation:sel-message_260ms_cubic-bezier(0.22,1,0.36,1)] motion-reduce:[animation-duration:1ms]"
        >
          {description}
        </p>
      ) : null}
    </div>
  );
}
