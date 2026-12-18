import { ChevronDownIcon, CircleAlertIcon, SettingsIcon } from '@animateicons/react/lucide';
import { cn } from '@/lib/utils';
import { SETTINGS_INPUT, SETTINGS_INPUT_ERR, jsonObjectError } from './shared';

interface Props {
  open: boolean;
  customHeaders: string;
  customBody: string;
  onToggle: () => void;
  onHeadersChange: (value: string) => void;
  onBodyChange: (value: string) => void;
}

export function ProviderAdvancedSection({
  open,
  customHeaders,
  customBody,
  onToggle,
  onHeadersChange,
  onBodyChange,
}: Props) {
  const headersErr = jsonObjectError(customHeaders);
  const bodyErr = jsonObjectError(customBody);

  return (
    <div className="rounded-[11px] border border-[var(--sp-line)]">
      <button
        type="button"
        data-toggle-advanced
        onClick={onToggle}
        className="flex w-full items-center gap-2 px-3.5 py-[11px] text-[13px] font-medium text-[var(--sp-ink)]"
      >
        <SettingsIcon size={15} />
        <span>高级设置</span>
        <span className="ml-1 text-xs font-normal text-[var(--sp-ink-3)]">
          自定义请求头和请求体
        </span>
        <ChevronDownIcon
          size={15}
          className={cn('ml-auto text-[var(--sp-ink-3)] transition-transform', open && 'rotate-180')}
        />
      </button>

      {open && (
        <div className="flex flex-col gap-3.5 px-3.5 pb-3.5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="prov-headers" className="text-[13px] font-medium">
              自定义请求头 JSON
            </label>
            <textarea
              id="prov-headers"
              rows={3}
              spellCheck={false}
              value={customHeaders}
              onChange={(e) => onHeadersChange(e.target.value)}
              placeholder='{"x-session": "{{sessionId}}"}'
              className={cn(
                SETTINGS_INPUT,
                'h-auto resize-y py-2 font-mono text-xs leading-relaxed',
                headersErr && SETTINGS_INPUT_ERR,
              )}
            />
            {headersErr ? (
              <span
                data-headers-error
                role="alert"
                className="flex items-center gap-1.5 text-xs text-[var(--sp-bad)]"
              >
                <CircleAlertIcon size={14} className="shrink-0" />
                {headersErr}
              </span>
            ) : (
              <span className="text-xs text-[var(--sp-ink-3)]">
                值可使用 {'{{apiKey}}'} 和 {'{{sessionId}}'} 占位符
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="prov-body" className="text-[13px] font-medium">
              额外请求体 JSON
            </label>
            <textarea
              id="prov-body"
              rows={3}
              spellCheck={false}
              value={customBody}
              onChange={(e) => onBodyChange(e.target.value)}
              placeholder='{"temperature": 0.3}'
              className={cn(
                SETTINGS_INPUT,
                'h-auto resize-y py-2 font-mono text-xs leading-relaxed',
                bodyErr && SETTINGS_INPUT_ERR,
              )}
            />
            {bodyErr ? (
              <span
                data-body-error
                role="alert"
                className="flex items-center gap-1.5 text-xs text-[var(--sp-bad)]"
              >
                <CircleAlertIcon size={14} className="shrink-0" />
                {bodyErr}
              </span>
            ) : (
              <span className="text-xs text-[var(--sp-ink-3)]">
                null 可移除默认可选参数；不能覆盖 model、messages、input、contents 或 stream
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
