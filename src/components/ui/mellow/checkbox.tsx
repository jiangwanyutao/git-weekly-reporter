import { Checkbox as CheckboxPrimitive } from 'radix-ui';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { CheckIcon, MinusIcon } from '@animateicons/react/lucide';
import { cn } from '@/lib/utils';

export type CheckedState = boolean | 'indeterminate';

export interface CheckboxProps
  extends Omit<ComponentProps<typeof CheckboxPrimitive.Root>, 'checked' | 'defaultChecked' | 'onCheckedChange'> {
  checked?: CheckedState;
  defaultChecked?: CheckedState;
  onCheckedChange?: (checked: CheckedState) => void;
  label?: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  tone?: 'default' | 'danger';
  themeVariant?: 'classic' | 'agent';
  checkboxClassName?: string;
}

/**
 * 改编自 Mellow UI `checkbox`（基于 radix-ui Checkbox，无原生 `<input type="checkbox">`），
 * 支持默认色与删除确认危险色（tone="danger"）及浅深双主题。
 */
export function Checkbox({
  className,
  checkboxClassName,
  id,
  checked,
  defaultChecked,
  onCheckedChange,
  label,
  description,
  error,
  tone = 'default',
  themeVariant = 'classic',
  disabled = false,
  ...props
}: CheckboxProps) {
  const autoId = useId();
  const inputId = id ?? `${autoId}-checkbox`;
  const isDanger = tone === 'danger';

  const box = (
    <CheckboxPrimitive.Root
      id={inputId}
      data-slot="checkbox-control"
      data-mellow-theme={themeVariant}
      data-tone={tone}
      checked={checked}
      defaultChecked={defaultChecked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      className={cn(
        'peer grid size-4 shrink-0 cursor-pointer place-items-center rounded-[5px] border border-[var(--chk-border)] bg-[var(--chk-surface)] transition-[background-color,border-color,box-shadow] [transition-duration:140ms] outline-none',
        'focus-visible:[outline:2px_solid_var(--chk-focus)] focus-visible:[outline-offset:2px]',
        'disabled:cursor-not-allowed disabled:opacity-50',
        isDanger
          ? 'hover:enabled:border-[var(--chk-danger)] data-[state=checked]:border-[var(--chk-danger)] data-[state=checked]:bg-[var(--chk-danger)] data-[state=checked]:text-[color:var(--chk-danger-ink)] data-[state=indeterminate]:border-[var(--chk-danger)] data-[state=indeterminate]:bg-[var(--chk-danger)] data-[state=indeterminate]:text-[color:var(--chk-danger-ink)]'
          : 'hover:enabled:border-[var(--chk-border-hover)] data-[state=checked]:border-[var(--chk-checked)] data-[state=checked]:bg-[var(--chk-checked)] data-[state=checked]:text-[color:var(--chk-checked-ink)] data-[state=indeterminate]:border-[var(--chk-checked)] data-[state=indeterminate]:bg-[var(--chk-checked)] data-[state=indeterminate]:text-[color:var(--chk-checked-ink)]',
        checkboxClassName,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-items-center text-current"
      >
        {checked === 'indeterminate' ? <MinusIcon size={11} /> : <CheckIcon size={11} />}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );

  if (label == null && description == null && error == null) {
    return (
      <span
        data-slot="checkbox"
        data-mellow-theme={themeVariant}
        className={cn('inline-flex align-middle', className)}
      >
        {box}
      </span>
    );
  }

  return (
    <div
      data-slot="checkbox-field"
      data-mellow-theme={themeVariant}
      data-disabled={disabled ? 'true' : undefined}
      className={cn('flex flex-col gap-1', className)}
    >
      <label
        htmlFor={inputId}
        data-slot="checkbox-row"
        className={cn(
          'inline-flex select-none items-center gap-2 text-[color:var(--chk-ink)]',
          disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer',
        )}
      >
        {box}
        <span className="min-w-0 flex-1">
          {label != null && <span data-slot="checkbox-label" className="block truncate">{label}</span>}
          {description != null && (
            <span
              data-slot="checkbox-description"
              className="mt-0.5 block text-xs text-[color:var(--chk-subtle)]"
            >
              {description}
            </span>
          )}
        </span>
      </label>
      {error != null && (
        <p data-slot="checkbox-error" className="m-0 text-xs text-[color:var(--chk-danger)]" aria-live="polite">
          {error}
        </p>
      )}
    </div>
  );
}
