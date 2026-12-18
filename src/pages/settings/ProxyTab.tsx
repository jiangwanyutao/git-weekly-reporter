import type { RefObject } from 'react';
import { CircleAlertIcon, GlobeIcon, PlugIcon } from '@animateicons/react/lucide';
import { DEFAULT_PROXY_URL, validateProxyUrl } from '@/lib/proxy';
import { cn } from '@/lib/utils';
import {
  ResultBanner,
  SETTINGS_BTN,
  SETTINGS_BTN_GHOST,
  SETTINGS_BTN_SM,
  SETTINGS_CARD,
  SETTINGS_INPUT,
  SETTINGS_INPUT_ERR,
  SettingsChip,
  SettingsSwitch,
  type SimpleTestResult,
  tileToneStyle,
} from './shared';

interface Props {
  proxyEnabled: boolean;
  proxyUrl: string;
  touched: boolean;
  testResult: SimpleTestResult | null;
  inputRef: RefObject<HTMLInputElement | null>;
  onToggle: (enabled: boolean) => void;
  onUrlChange: (url: string) => void;
  onResetDefault: () => void;
  onTest: () => void;
}

const PROXIED_TARGETS = ['桌面端模型请求', 'Notion 同步', '检查更新'];

export function ProxyTab({
  proxyEnabled,
  proxyUrl,
  touched,
  testResult,
  inputRef,
  onToggle,
  onUrlChange,
  onResetDefault,
  onTest,
}: Props) {
  const formatError = proxyEnabled && touched ? validateProxyUrl(proxyUrl) : null;

  return (
    <div className="flex max-w-[820px] flex-col gap-4">
      <section className={cn(SETTINGS_CARD, 'px-6 py-[22px]')}>
        <div className="mb-[18px] flex items-center gap-3">
          <span
            style={tileToneStyle(4)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]"
          >
            <GlobeIcon size={16} />
          </span>
          <div>
            <b className="block text-[15px] font-semibold text-[var(--sp-ink)]">网络代理</b>
            <small className="text-xs text-[var(--sp-ink-3)]">
              访问海外模型、Notion 或 GitHub 不稳定时开启
            </small>
          </div>
        </div>

        <div className="flex items-center gap-3.5 pb-3.5">
          <div className="flex-1">
            <b className="block text-[13px] font-medium text-[var(--sp-ink)]">启用代理</b>
            <small className="text-xs text-[var(--sp-ink-3)]">
              {proxyEnabled ? '以下请求会经过代理' : '所有请求直接连接'}
            </small>
          </div>
          <SettingsSwitch
            checked={proxyEnabled}
            onCheckedChange={onToggle}
            ariaLabel="启用代理"
          />
        </div>

        <div className="flex flex-col gap-1.5 border-t border-[var(--sp-line)] pt-3.5">
          <label htmlFor="proxy-url-input" className="text-[13px] font-medium text-[var(--sp-ink)]">
            代理地址
          </label>
          <div className="flex gap-2">
            <input
              ref={inputRef}
              id="proxy-url-input"
              disabled={!proxyEnabled}
              spellCheck={false}
              value={proxyUrl}
              onChange={(e) => onUrlChange(e.target.value)}
              placeholder={DEFAULT_PROXY_URL}
              className={cn(
                SETTINGS_INPUT,
                'flex-1 font-mono text-xs',
                formatError && SETTINGS_INPUT_ERR,
              )}
            />
            <button
              type="button"
              disabled={!proxyEnabled || testResult?.state === 'run'}
              onClick={onTest}
              className={cn(SETTINGS_BTN, 'h-9 shrink-0')}
            >
              <PlugIcon size={14} />
              测试代理
            </button>
          </div>

          {formatError && (
            <span data-proxy-error role="alert" className="flex items-center gap-1.5 text-xs text-[var(--sp-bad)]">
              <CircleAlertIcon size={14} className="shrink-0" />
              {formatError}
            </span>
          )}

          <div className="flex items-center gap-2 text-xs text-[var(--sp-ink-3)]">
            <span>Clash Verge 默认 {DEFAULT_PROXY_URL}</span>
            <button
              type="button"
              disabled={!proxyEnabled}
              onClick={onResetDefault}
              className={cn(SETTINGS_BTN_GHOST, SETTINGS_BTN_SM, 'h-6 px-2')}
            >
              恢复默认
            </button>
          </div>
        </div>

        <ResultBanner result={testResult} runText="正在通过代理连接 api.github.com…" />

        <div className="mt-4">
          <span className="text-[13px] font-medium text-[var(--sp-ink)]">经过代理的请求</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {PROXIED_TARGETS.map((label) => (
              <SettingsChip key={label} tone={proxyEnabled ? 'pri' : 'default'}>
                {label}
              </SettingsChip>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
